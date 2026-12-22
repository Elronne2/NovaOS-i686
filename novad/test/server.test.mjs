// Tests de sécurité et de robustesse de novad. Aucune dépendance ajoutée, aucun accès hors de 127.0.0.1.
// Usage : node --test novad/test/server.test.mjs
// Chaque test lance son propre novad dans un dossier jetable : un plantage n'affecte que lui.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

const ICI = path.dirname(fileURLToPath(import.meta.url));
const SERVER = process.env.NOVAD_TEST_SERVER || path.join(ICI, '..', 'server.js');
const require = createRequire(path.join(ICI, '..', 'server.js'));
const { WebSocket } = require('ws');
const ssh2 = require('ssh2');
const pause = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 5000) => { for (const end = Date.now() + ms; Date.now() < end; await pause(25)) if (await f()) return true; return false; };
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)); }); });
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r(s.address().port)));

async function start(t, { env = {}, files = {}, shell } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'novad-test-')); const data = path.join(home, '.novaos');
  if (Object.keys(files).length) fs.mkdirSync(data);
  for (const [f, v] of Object.entries(files)) fs.writeFileSync(path.join(data, f), typeof v === 'string' ? v : JSON.stringify(v), { mode: 0o644 });
  const port = await freePort();
  const clean = { ...process.env }; for (const k of Object.keys(clean)) if (/^(NOVA|GEMINI)/.test(k)) delete clean[k];
  const child = spawn(process.execPath, [SERVER], { env: { ...clean, HOME: home, USERPROFILE: home, NOVAD_PORT: String(port), ...(shell ? { NOVA_SHELL_DIR: shell(home) } : {}), ...env } });
  const n = { home, data, port, child, log: '', cookie: '', alive: () => child.exitCode === null && child.signalCode === null };
  child.stdout.on('data', d => n.log += d); child.stderr.on('data', d => n.log += d);
  t.after(async () => { if (n.alive()) { child.kill('SIGKILL'); await new Promise(r => child.once('exit', r)); } fs.rmSync(home, { recursive: true, force: true }); });
  // http.request et non fetch : fetch interdit Host et normalise les chemins
  n.req = (p, { method = 'GET', body, headers = {}, nova = true } = {}) => new Promise((ok, ko) => {
    const raw = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, agent: false, headers: { ...(nova ? { 'X-Nova': '1' } : {}), ...(n.cookie ? { Cookie: n.cookie } : {}), ...(raw === null ? {} : { 'Content-Length': Buffer.byteLength(raw) }), ...headers } }, x => {
      let s = ''; x.setEncoding('utf8'); x.on('data', d => s += d); x.on('end', () => { let json; try { json = JSON.parse(s); } catch { } ok({ status: x.statusCode, headers: x.headers, text: s, json }); }); x.on('error', ko);
    });
    r.on('error', ko); if (raw !== null) r.write(raw); r.end();
  });
  n.post = (p, body, o = {}) => n.req(p, { method: 'POST', body, ...o });
  n.keep = r => { const c = r.headers['set-cookie']; if (c) n.cookie = c[0].split(';')[0]; return r; };
  n.setup = async (password = 'motdepasse') => n.keep(await n.post('/api/auth/setup', { password, user: 'test' }));
  n.raw = text => new Promise(r => { let s = ''; const c = net.connect(port, '127.0.0.1', () => c.write(text)); c.on('data', d => s += d); c.on('close', () => r(s)); c.on('error', () => r(s)); setTimeout(() => c.destroy(), 1500).unref(); });
  n.ws = (headers = {}) => new Promise((ok, ko) => {
    const w = new WebSocket(`ws://127.0.0.1:${port}/ws/ssh`, { headers: { ...(n.cookie ? { Cookie: n.cookie } : {}), ...headers } });
    w.msgs = []; w.on('message', d => w.msgs.push(JSON.parse(d))); w.on('open', () => ok(w)); w.on('error', ko);
  });
  assert.ok(await until(() => n.log.includes("à l'écoute") || !n.alive(), 8000) && n.alive(), 'novad démarre : ' + n.log);
  return n;
}
const stillUp = async n => { await pause(150); assert.ok(n.alive(), 'novad est tombé : ' + n.log.slice(-600)); assert.equal((await n.req('/api/config')).status, 200); };
const mode = f => (fs.statSync(f).mode & 0o777).toString(8);

// Serveur SSH local : accepte test/secret et renvoie ce qu'il reçoit
async function sshServer(t, onShell = st => { st.write('bonjour'); st.on('data', d => st.write(d)); }, wanted = 0) {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs1', format: 'pem' }, publicKeyEncoding: { type: 'pkcs1', format: 'pem' } });
  const S = { open: 0, size: null, auth: 0 };
  const srv = new ssh2.Server({ hostKeys: [privateKey] }, c => {
    S.open++; c.on('close', () => S.open--); c.on('error', () => { });
    c.on('authentication', a => { if (a.method === 'password') S.auth++; }); c.on('authentication', a => a.method === 'password' && a.username === 'test' && a.password === 'secret' ? a.accept() : a.reject(['password']));
    c.on('ready', () => c.on('session', ok => { const s = ok(); s.on('pty', (a, r, i) => { S.size = i; a && a(); }); s.on('window-change', (a, r, i) => { S.size = i; }); s.on('shell', a => onShell(a())); }));
  });
  S.port = await new Promise(r => srv.listen(wanted, '127.0.0.1', () => r(srv.address().port))); S.close = () => new Promise(r => srv.close(r)); t.after(() => srv.close()); return S;
}

/* ---------- fichiers ---------- */
test('fichiers : dossier voisin au même préfixe, remontées et liens refusés', async t => {
  const n = await start(t, {
    shell: home => {
      const s = path.join(home, 'shell'); fs.mkdirSync(path.join(s, 'sous'), { recursive: true }); fs.mkdirSync(path.join(home, 'shell-prive'));
      fs.writeFileSync(path.join(s, 'index.html'), 'ACCUEIL'); fs.writeFileSync(path.join(s, 'été.txt'), 'ETE'); fs.writeFileSync(path.join(home, 'shell-prive', 'x.txt'), 'SECRET'); fs.writeFileSync(path.join(home, 'x.txt'), 'SECRET');
      fs.symlinkSync(path.join(home, 'x.txt'), path.join(s, 'lien.txt')); fs.symlinkSync(home, path.join(s, 'dossier'));
      return s;
    }
  });
  for (const p of ['/..%2fshell-prive%2fx.txt', '/%2e%2e%2fshell-prive/x.txt', '/..%2fx.txt', '/sous/..%2f..%2fx.txt', '/lien.txt', '/dossier/x.txt', '/%252e%252e%2fx.txt', '/..%5cx.txt', '/x%00.txt']) {
    const r = await n.req(p); assert.ok(!r.text.includes('SECRET'), p + ' livre un fichier extérieur'); assert.ok([403, 404].includes(r.status), `${p} : ${r.status}`);
  }
  assert.equal((await n.req('/')).text, 'ACCUEIL'); assert.equal((await n.req('/%C3%A9t%C3%A9.txt')).text, 'ETE');
  assert.equal((await n.req('/sous')).status, 404); assert.equal((await n.req('/%')).status, 400);
});
test('fichiers : la vraie interface et xterm sont servis', async t => {
  const n = await start(t);
  for (const p of ['/', '/os.js', '/style.css', '/vendor/xterm.js', '/vendor/xterm.css', '/vendor/addon-fit.js']) assert.equal((await n.req(p)).status, 200, p);
});

/* ---------- origine et Host ---------- */
test('origine : autre site, autre port local et Host étranger refusés', async t => {
  const n = await start(t); await n.setup();
  const ping = `/api/net/port?host=127.0.0.1&port=${n.port}`;
  assert.equal((await n.req(ping, { nova: false, headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  assert.equal((await n.req(ping, { headers: { Origin: 'http://pirate.exemple' } })).status, 403);
  assert.equal((await n.req(ping, { headers: { Origin: 'http://127.0.0.1:3000' } })).status, 403);
  assert.equal((await n.req(ping, { headers: { Origin: 'null' } })).status, 403);
  assert.equal((await n.req('/api/config', { headers: { Host: 'pirate.exemple' } })).status, 403);
  assert.equal((await n.req('/', { headers: { Host: 'localhost.pirate.exemple' } })).status, 403);
  assert.equal((await n.post('/api/perf', { mode: 'travail' }, { nova: false })).status, 403);
  assert.equal((await n.req(ping, { headers: { Origin: `http://127.0.0.1:${n.port}` } })).status, 200);
  await assert.rejects(n.ws({ Origin: 'http://pirate.exemple' })); await assert.rejects(n.ws({ Host: 'pirate.exemple' }));
  (await n.ws({ Origin: `http://127.0.0.1:${n.port}` })).close();
});
test('mode serveur : Host quelconque accepté, WebSocket possible derrière un proxy https', async t => {
  const n = await start(t, { env: { NOVAD_HOST: '0.0.0.0' } });
  assert.ok(await until(() => /aucun mot de passe défini/.test(n.log)));
  const H = { Host: 'nova.exemple.fr' };
  assert.equal((await n.req('/api/config', { headers: H })).status, 200);
  const r = n.keep(await n.post('/api/auth/setup', { password: 'motdepasse' }, { headers: { ...H, Origin: 'https://nova.exemple.fr', 'X-Forwarded-Proto': 'https' } }));
  assert.equal(r.status, 200); assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Strict.*Secure/);
  (await n.ws({ ...H, Origin: 'https://nova.exemple.fr' })).close();
});

/* ---------- mot de passe ---------- */
test('mot de passe : aucune API ni console SSH sans connexion', async t => {
  const n = await start(t, { files: { 'config.json': { proxmox: [{ id: 'abc', name: 'pve', url: 'https://127.0.0.1:1', tokenId: 'root@pam!nova', secret: 'JETON' }] }, 'servers.json': [{ id: 's1', name: 'a', host: '127.0.0.1', port: 22, password: 'MDP' }] } });
  const closed = async () => {
    for (const p of ['/api/sys', '/api/servers', '/api/perf', '/api/store/info', '/api/net/port?host=127.0.0.1&port=9', '/api/net/dns?name=127.0.0.1', '/api/pve/abc/overview', '/api/net/ifaces', '/api/install/status']) assert.equal((await n.req(p)).status, 401, p);
    for (const p of ['/api/config', '/api/servers', '/api/perf', '/api/assistant', '/api/store/install', '/api/browser/open']) assert.equal((await n.post(p, {})).status, 401, p);
    await assert.rejects(n.ws(), /401/);
    const c = await n.req('/api/config'); assert.equal(c.status, 200); assert.ok(!/JETON|root@pam|127\.0\.0\.1/.test(c.text)); assert.deepEqual(c.json.proxmox, []);
  };
  await closed();
  assert.deepEqual((await n.post('/api/auth/login', { password: '' })).json, { ok: true, setup: true }); await closed();
  assert.equal((await n.setup()).status, 200); const good = n.cookie; assert.ok(good);
  assert.equal((await n.req('/api/servers')).status, 200);
  n.cookie = ''; await closed();
  n.cookie = good.replace(/=\d+/, '=9999999999999'); await closed();
  n.cookie = good.slice(0, -2) + (good.endsWith('00') ? '11' : '00'); await closed();
  n.cookie = ''; assert.equal((await n.post('/api/auth/setup', { password: 'autre-mdp' })).status, 403);
  assert.deepEqual((await n.post('/api/auth/login', { password: 'faux' })).json, { ok: false });
  assert.deepEqual(n.keep(await n.post('/api/auth/login', { password: 'motdepasse' })).json, { ok: true });
  assert.equal((await n.req('/api/servers')).status, 200);
});
test('mot de passe : 30 essais simultanés sont bloqués, le bon aussi pendant l\'attente', async t => {
  const n = await start(t); await n.setup(); n.cookie = '';
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) => n.post('/api/auth/login', { password: 'essai' + i })));
  assert.equal(r.filter(x => x.status === 200).length, 5); const b = r.find(x => x.status === 429);
  assert.ok(Number(b.headers['retry-after']) > 0); assert.match(b.json.error, /Trop d'essais/);
  assert.equal((await n.post('/api/auth/login', { password: 'motdepasse' })).status, 429);
});
test('mot de passe : deux premières connexions simultanées, une seule gagne', async t => {
  const n = await start(t);
  const r = await Promise.all(['mdp-un', 'mdp-deux', 'mdp-trois'].map(password => n.post('/api/auth/setup', { password })));
  assert.deepEqual(r.map(x => x.status).sort(), [200, 403, 403]);
});
test('mot de passe : une configuration abîmée ne permet pas d\'en choisir un nouveau', async t => {
  for (const bad of ['{"auth":{"hash":"ab', '', 'null', '[]']) {
    const n = await start(t, { files: { 'config.json': bad } });
    assert.equal((await n.req('/api/auth/status')).json.hasPassword, true, JSON.stringify(bad));
    assert.equal((await n.post('/api/auth/setup', { password: 'pirate' })).status, 500);
    assert.match((await n.post('/api/auth/login', { password: 'x' })).json.error, /abîmé/);
    assert.equal(fs.readFileSync(path.join(n.data, 'config.json'), 'utf8'), bad); await stillUp(n);
  }
});

/* ---------- entrées malformées ---------- */
test('robustesse : URL invalide en HTTP et en WebSocket', async t => {
  const n = await start(t);
  assert.match(await n.raw('GET // HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n'), /^HTTP\/1\.1 400/); await stillUp(n);
  await n.raw('GET // HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); await stillUp(n);
  await n.raw('n\'importe quoi\r\n\r\n'); await stillUp(n);
});
test('robustesse : corps JSON énorme, invalide, inattendu ou interrompu', async t => {
  const n = await start(t); await n.setup();
  assert.equal((await n.post('/api/servers', '{oups')).status, 400);
  for (const b of ['null', '[]', '3', '"x"']) assert.equal((await n.post('/api/servers', b)).status, 400, b);
  assert.equal((await n.post('/api/config', { proxmox: [null] })).status, 400);
  assert.match(await n.raw(`POST /api/servers HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Nova: 1\r\nCookie: ${n.cookie}\r\nContent-Length: 5000000\r\n\r\n` + 'x'.repeat(1100000)), /^HTTP\/1\.1 413/);
  await new Promise(r => { const c = net.connect(n.port, '127.0.0.1', () => { c.write(`POST /api/servers HTTP/1.1\r\nHost: 127.0.0.1\r\nX-Nova: 1\r\nCookie: ${n.cookie}\r\nContent-Length: 50\r\n\r\n{`); setTimeout(() => { c.destroy(); r(); }, 100); }); });
  await stillUp(n);
});
test('robustesse : programme absent (flatpak) ne fait pas tomber novad', { skip: process.platform === 'win32' }, async t => {
  const n = await start(t, { env: { PATH: '/nulle-part' } }); await n.setup();
  const r = await n.post('/api/store/launch', { id: 'org.exemple.App' }); assert.equal(r.status, 500); assert.match(r.json.error, /flatpak/); await stillUp(n);
});
test('robustesse : messages et trames WebSocket cassés', async t => {
  const n = await start(t); await n.setup();
  for (const bad of ['null', '3', '{oups', '{"t":"i","d":{}}', '{"t":"resize"}']) { const w = await n.ws(); w.send(bad); await pause(80); w.terminate(); }
  await stillUp(n);
  const w = await n.ws(); w._socket.write(Buffer.from([0xff, 0xff, 0xff, 0xff])); w.on('error', () => { }); await stillUp(n);
  const big = await n.ws(); big.on('error', () => { }); big.send('x'.repeat(3e6)); assert.ok(await until(() => big.readyState === 3)); await stillUp(n);
});

/* ---------- boutique et mode de performances ---------- */
// Faux outils placés en tête du PATH : rien n'est installé ni réglé sur la machine
function fakeBin(t, tools) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novad-bin-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [f, body] of Object.entries(tools)) fs.writeFileSync(path.join(dir, f), body.startsWith('#') || f.endsWith('.cjs') ? body : `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  return { dir, PATH: dir + path.delimiter + process.env.PATH };
}
const posix = { skip: process.platform === 'win32' };
test('boutique : la raison de l\'échec vient de stderr ou de stdout, nettoyée, sans la commande', posix, async t => {
  const { PATH } = fakeBin(t, {
    flatpak: `case "$*" in
      *org.err.A*) echo 'bruit sur stdout'; printf '\\033[31merreur : dépôt injoignable\\033[0m\\n' >&2; exit 1;;
      *org.out.B*) printf '  -\\r  \\\\\\r██████▒▒▒▒ 50%%\\r\\nAucun paquet ne correspond.\\r\\n'; exit 20;;
      *org.rien.C*) exit 7;;
      *org.long.D*) i=0; while [ $i -lt 3000 ]; do printf 'abcdefghi '; i=$((i+1)); done >&2; exit 1;;
    esac`
  });
  const n = await start(t, { env: { PATH } }); await n.setup(); const go = id => n.post('/api/store/install', { id });
  for (const [id, want] of [['org.err.A', 'erreur : dépôt injoignable'], ['org.out.B', 'Aucun paquet ne correspond.'], ['org.rien.C', 'flatpak a échoué sans donner de raison (code 7)']]) { const r = await go(id); assert.equal(r.status, 500); assert.equal(r.json.error, want); }
  const d = await go('org.long.D'); assert.ok(d.json.error.length <= 400); assert.ok(!/Command failed|noninteractive/.test(d.text));
  assert.deepEqual((await go('org.bon.E')).json, { ok: true });
});
test('boutique : un même paquet n\'est pas installé deux fois en même temps', posix, async t => {
  const { dir, PATH } = fakeBin(t, { flatpak: 'echo x >> "$(dirname "$0")/appels"; sleep 1' });
  const n = await start(t, { env: { PATH } }); await n.setup(); const go = id => n.post('/api/store/install', { id });
  const r = await Promise.all([go('org.a.A'), go('org.a.A'), go('ORG.A.a'), go('org.b.B')]);
  assert.deepEqual(r.map(x => x.status).sort(), [200, 200, 409, 409]); assert.match(r.find(x => x.status === 409).json.error, /déjà en cours/);
  assert.equal(fs.readFileSync(path.join(dir, 'appels'), 'utf8').trim().split('\n').length, 2);
  assert.equal((await go('org.a.A')).status, 200, 'le verrou est rendu à la fin');
});
test('boutique : l\'installation suit le backend annoncé, message clair si l\'outil manque', posix, async t => {
  const { dir, PATH } = fakeBin(t, { flatpak: 'echo flatpak >> "$(dirname "$0")/appels"', which: 'case "$1" in apt-get) [ -n "$AVEC_APT" ];; flatpak) [ -z "$SANS_FLATPAK" ];; *) exit 1;; esac', sudo: 'echo sudo >> "$(dirname "$0")/appels"', 'arch.cjs': "Object.defineProperty(process, 'arch', { value: 'ia32' });" });
  const NODE_OPTIONS = '--require ' + path.join(dir, 'arch.cjs'); const calls = () => { try { return fs.readFileSync(path.join(dir, 'appels'), 'utf8').trim(); } catch { return ''; } };
  const none = await start(t, { env: { PATH, NODE_OPTIONS, SANS_FLATPAK: '1' } }); await none.setup();
  assert.equal((await none.req('/api/store/info')).json.backend, null);
  const r = await none.post('/api/store/install', { id: 'vlc' }); assert.equal(r.status, 500); assert.match(r.json.error, /Flatpak est introuvable/); assert.equal(calls(), '');
  const apt = await start(t, { env: { PATH, NODE_OPTIONS, AVEC_APT: '1' } }); await apt.setup();
  assert.equal((await apt.req('/api/store/info')).json.backend, 'apt');
  if (!fs.existsSync('/usr/local/bin/novaos-installer-paquet')) { const q = await apt.post('/api/store/install', { id: 'vlc' }); assert.equal(q.status, 500); assert.match(q.json.error, /absent de ce système/); assert.equal(calls(), ''); }
  // 32 bits sans apt : flatpak est annoncé, c'est donc lui qui doit être lancé
  const flat = await start(t, { env: { PATH, NODE_OPTIONS } }); await flat.setup();
  assert.equal((await flat.req('/api/store/info')).json.backend, 'flatpak');
  assert.equal((await flat.post('/api/store/install', { id: 'org.videolan.VLC' })).status, 200); assert.equal(calls(), 'flatpak');
});
test('performances : un mode refusé par la machine n\'est pas enregistré', posix, async t => {
  const { dir, PATH } = fakeBin(t, { sudo: '[ -e "$(dirname "$0")/refus" ] && exit 1; exit 0' });
  const n = await start(t, { env: { PATH } }); await n.setup(); const go = mode => n.post('/api/perf', { mode }); const saved = async () => (await n.req('/api/perf')).json.mode;
  assert.deepEqual((await go('jeux')).json, { ok: true, mode: 'jeux', failed: [] }); assert.equal(await saved(), 'jeux');
  fs.writeFileSync(path.join(dir, 'refus'), ''); const r = await go('travail');
  assert.equal(r.status, 200); assert.deepEqual(r.json.failed, ['réglage du processeur']); assert.equal(r.json.mode, 'jeux'); assert.equal(await saved(), 'jeux');
});

/* ---------- SSH ---------- */
test('SSH : clé invalide, hôte invalide et identifiants refusés donnent un message, pas un plantage', async t => {
  const n = await start(t); await n.setup(); const S = await sshServer(t);
  for (const [o, re] of [[{ host: '127.0.0.1', port: S.port, user: 'test', privateKey: 'pas une clé' }, /Clé privée/], [{ host: 'a b' }, /Hôte invalide/], [{ host: '127.0.0.1', port: S.port, user: { a: 1 }, password: 'faux' }, /./], [{ host: '127.0.0.1', port: 1, user: 'x' }, /ECONNREFUSED/]]) {
    const w = await n.ws(); w.send(JSON.stringify({ t: 'open', ...o }));
    assert.ok(await until(() => w.readyState === 3), 'fermé : ' + JSON.stringify(o)); assert.match(w.msgs.find(m => m.t === 'err').d, re);
  }
  await stillUp(n); assert.ok(await until(() => S.open === 0));
});
test('SSH : session complète avec mot de passe enregistré, tailles absurdes, fermeture', async t => {
  const S = await sshServer(t); const n = await start(t, { files: { 'servers.json': [{ id: 's1', name: 'a', host: '127.0.0.1', port: S.port, user: 'test', password: 'secret' }] } }); await n.setup();
  const w = await n.ws(); w.send(JSON.stringify({ t: 'open', serverId: 's1', cols: -5, rows: 'x' }));
  const out = () => w.msgs.filter(m => m.t === 'o').map(m => Buffer.from(m.d, 'base64')).join('');
  assert.ok(await until(() => out().includes('bonjour')), JSON.stringify(w.msgs)); assert.equal(S.size.cols, 100);
  w.send(JSON.stringify({ t: 'resize', cols: 1e12, rows: {} })); w.send(JSON.stringify({ t: 'i', d: 12 })); w.send(JSON.stringify({ t: 'i', d: 'écho' }));
  assert.ok(await until(() => out().includes('écho'))); assert.equal(S.size.cols, 1000); await stillUp(n);
  w.close(); assert.ok(await until(() => S.open === 0), 'la connexion SSH reste ouverte');
});
// Le serveur parle sans jamais négocier ni raccrocher : seule une vraie destruction du socket côté novad lui est visible
test('SSH : serveur muet et navigateur disparu libèrent la connexion', async t => {
  let open = 0; const mute = net.createServer({ allowHalfOpen: true }, c => { open++; c.on('close', () => open--); c.on('error', () => { }); c.resume(); const i = setInterval(() => c.write('...\r\n'), 100); c.on('close', () => clearInterval(i)); }); const port = await listen(mute); t.after(() => mute.close());
  const n = await start(t, { env: { NOVAD_WS_PING_MS: '300' } }); await n.setup();
  const w = await n.ws(); w.send(JSON.stringify({ t: 'open', host: '127.0.0.1', port })); assert.ok(await until(() => open === 1)); w.close();
  assert.ok(await until(() => open === 0, 4000), 'serveur muet : connexion gardée');
  const g = await n.ws(); g.send(JSON.stringify({ t: 'open', host: '127.0.0.1', port })); assert.ok(await until(() => open === 1)); g._socket.pause();
  assert.ok(await until(() => open === 0, 4000), 'navigateur disparu : connexion gardée'); g.terminate();
});
test('SSH : clé d\'hôte mémorisée, refus si elle change, acceptée après retrait du serveur', async t => {
  const n = await start(t); await n.setup(); const f = path.join(n.data, 'hotes-ssh.json'); const A = await sshServer(t);
  const { id } = (await n.post('/api/servers', { host: '127.0.0.1', port: A.port, user: 'test', password: 'secret' })).json;
  const go = async (o = { serverId: id }) => { const w = await n.ws(); w.send(JSON.stringify({ t: 'open', ...o })); await until(() => w.readyState === 3 || w.msgs.some(m => m.t === 'o')); const e = w.msgs.find(m => m.t === 'err'); w.close(); return e ? e.d : 'connecté'; };
  assert.equal(await go(), 'connecté'); const saved = JSON.parse(fs.readFileSync(f, 'utf8'));
  assert.match(saved[`127.0.0.1:${A.port}`], /^SHA256:[A-Za-z0-9+/]{43}$/); if (process.platform !== 'win32') assert.equal(mode(f), '600');
  assert.equal(await go(), 'connecté'); assert.ok(await until(() => A.open === 0)); await A.close();
  const B = await sshServer(t, undefined, A.port);
  const msg = await go(); assert.match(msg, /a changé.*retire-le puis rajoute-le.*quelqu'un/s); assert.equal(B.auth, 0, 'mot de passe envoyé à un serveur inconnu'); assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), saved);
  await n.req('/api/servers/' + id, { method: 'DELETE' }); assert.equal(await go({ host: '127.0.0.1', port: B.port, user: 'test', password: 'secret' }), 'connecté');
  fs.writeFileSync(f, '{abîmé'); assert.match(await go({ host: '127.0.0.1', port: B.port, user: 'test', password: 'secret' }), /impossible à vérifier/); await stillUp(n);
});
test('SSH : une sortie énorme lue lentement ne remplit pas la mémoire', { skip: process.platform !== 'linux' }, async t => {
  let sent = 0; const chunk = Buffer.alloc(32768, 65); const S = await sshServer(t, st => { const go = () => { while (sent < 400e6 && !st.destroyed) { sent += chunk.length; if (!st.write(chunk)) return st.once('drain', go); } }; go(); });
  const n = await start(t); await n.setup(); const w = await n.ws(); w.send(JSON.stringify({ t: 'open', host: '127.0.0.1', port: S.port, user: 'test', password: 'secret' }));
  assert.ok(await until(() => w.msgs.some(m => m.t === 'o'))); w._socket.pause(); await pause(2500);
  assert.ok(sent < 60e6, `${Math.round(sent / 1e6)} Mo aspirés sans lecteur`);
  const before = sent; w._socket.resume(); assert.ok(await until(() => sent > before + 20e6, 8000), 'la sortie ne reprend pas'); w.terminate();
});

/* ---------- stockage et secrets ---------- */
test('stockage : droits 600/700, y compris sur d\'anciens fichiers, sans reste temporaire', { skip: process.platform === 'win32' }, async t => {
  const n = await start(t, { files: { 'config.json': {}, 'servers.json': [] } });
  assert.equal(mode(path.join(n.data, 'config.json')), '600'); assert.equal(mode(path.join(n.data, 'servers.json')), '600'); assert.equal(mode(n.data), '700');
  await n.setup(); await n.post('/api/servers', { host: '127.0.0.1', password: 'MDP' });
  assert.equal(mode(path.join(n.data, 'config.json')), '600'); assert.deepEqual(fs.readdirSync(n.data).sort(), ['config.json', 'servers.json']);
});
test('stockage : un arrêt brutal pendant les écritures laisse un fichier entier', async t => {
  const n = await start(t); await n.setup(); const f = path.join(n.data, 'config.json'); let torn = 0, reads = 0, stop = false;
  const model = i => 'm' + String(i).repeat(200000);
  const writer = (async () => { for (let i = 0; i < 60 && !stop; i++) await n.post('/api/config', { gemini: { model: model(i % 10) } }).catch(() => { stop = true; }); stop = true; })();
  const reader = spawn(process.execPath, ['-e', `const fs=require('fs');let r=0,b=0;const e=Date.now()+1500;while(Date.now()<e){r++;try{JSON.parse(fs.readFileSync(process.argv[1],'utf8'))}catch{b++}}console.log(r+' '+b)`, f]);
  let o = ''; reader.stdout.on('data', d => o += d); await new Promise(r => reader.on('exit', r)); [reads, torn] = o.split(' ').map(Number);
  n.child.kill('SIGKILL'); await writer; assert.ok(reads > 50); assert.equal(torn, 0, `${torn} lectures tronquées sur ${reads}`); JSON.parse(fs.readFileSync(f, 'utf8'));
});
test('secrets : jamais renvoyés, conservés quand le champ est laissé vide', async t => {
  const n = await start(t); const all = []; const keep = r => { all.push(r.text); return r; };
  keep(await n.setup('MDPNOVA1')); keep(await n.post('/api/config', { gemini: { apiKey: 'CLEGEMINI' }, proxmox: [{ name: 'p', url: 'https://127.0.0.1:1', tokenId: 'a@pam!b', secret: 'JETON' }] }));
  const { id } = keep(await n.post('/api/servers', { host: '127.0.0.1', password: 'MDPSSH', id: '"><img>' })).json; assert.match(id, /^[a-z0-9]+$/);
  const cfg = keep(await n.req('/api/config')).json; assert.equal(cfg.gemini.configured, true); assert.equal(cfg.proxmox[0].tokenId, 'a@pam!b');
  keep(await n.post('/api/config', { proxmox: cfg.proxmox.map(p => ({ ...p, secret: '' })) })); keep(await n.post('/api/servers', { id, host: '127.0.0.1', password: '' }));
  const l = keep(await n.req('/api/servers')).json; assert.equal(l.length, 1); assert.equal(l[0].hasPassword, true); assert.ok(!('password' in l[0]));
  keep(await n.req(`/api/pve/${cfg.proxmox[0].id}/overview`)); keep(await n.req('/api/auth/status'));
  assert.equal((await n.post('/api/servers', { host: '127.0.0.1', port: 99999 })).status, 400);
  assert.ok(!/CLEGEMINI|JETON|MDPSSH|MDPNOVA1|"hash"|"salt"/.test(all.join()));
  assert.equal(JSON.parse(fs.readFileSync(path.join(n.data, 'config.json'))).proxmox[0].secret, 'JETON'); assert.equal(JSON.parse(fs.readFileSync(path.join(n.data, 'servers.json')))[0].password, 'MDPSSH');
});
test('inventaire : deux ajouts sans identifiant donnent deux entrées, modifier et retirer visent la bonne', async t => {
  const n = await start(t); await n.setup();
  for (const name of ['a', 'b']) await n.post('/api/servers', { name, host: '127.0.0.1', port: 22 });
  let l = (await n.req('/api/servers')).json; assert.equal(l.length, 2); assert.notEqual(l[0].id, l[1].id); assert.ok(l.every(s => /^[0-9a-f]{10}$/.test(s.id)));
  await n.post('/api/servers', { ...l[1], name: 'b2' }); await n.req('/api/servers/' + l[0].id, { method: 'DELETE' });
  l = (await n.req('/api/servers')).json; assert.deepEqual(l.map(s => s.name), ['b2']);
  const p = (await n.post('/api/config', { proxmox: [{ name: 'x', secret: 's1' }, { name: 'y', secret: 's2' }] })).json.proxmox; assert.equal(new Set(p.map(x => x.id)).size, 2);
});
test('Proxmox : proxy fonctionnel, réponse coupée ou inattendue signalée', async t => {
  let how = 'ok'; const seen = []; const pve = http.createServer((q, r) => {
    seen.push(`${q.method} ${q.url} ${q.headers.authorization}`);
    if (how === 'cut') { r.writeHead(200, { 'Content-Length': 1000 }); r.write('{'); return setTimeout(() => r.destroy(), 50); }
    r.end(how === 'null' ? 'null' : JSON.stringify({ data: q.method === 'POST' ? 'UPID:x' : [{ type: 'node', node: 'n1' }, { type: 'qemu', vmid: 100, node: 'n1' }] }));
  }); const port = await listen(pve); t.after(() => pve.close());
  const n = await start(t, { files: { 'config.json': { proxmox: [{ id: 'abc', name: 'p', url: `http://127.0.0.1:${port}`, tokenId: 'a@pam!b', secret: 'JETON' }] } } }); await n.setup();
  const o = await n.req('/api/pve/abc/overview'); assert.equal(o.status, 200); assert.equal(o.json.guests[0].vmid, 100); assert.match(seen[0], /PVEAPIToken=a@pam!b=JETON/);
  assert.equal((await n.post('/api/pve/abc/power', { node: 'n1', type: 'qemu', vmid: 100, action: 'start' })).json.task, 'UPID:x');
  how = 'null'; assert.equal((await n.req('/api/pve/abc/overview')).status, 502);
  how = 'cut'; const r = await Promise.race([n.req('/api/pve/abc/overview'), pause(4000)]); assert.ok(r, 'la requête reste bloquée'); assert.equal(r.status, 500);
});

test('DNS : « _ » accepté pour les noms DNS seulement', async t => {
  const n = await start(t, { env: { NOVA_DEMO: '1' } });
  assert.equal((await n.req('/api/net/dns?name=_dmarc.exemple.fr&type=TXT')).status, 200);
  assert.equal((await n.req('/api/net/dns?name=a%20b')).status, 400); assert.equal((await n.req('/api/net/port?host=_dmarc.exemple.fr&port=22')).status, 400);
  const r = await start(t); await r.setup(); assert.equal((await r.req('/api/net/dns?name=_dmarc%2F..&type=TXT')).status, 400);
});
test('Nova : arrêt et redémarrage seulement après un « oui » à la question de novad', async t => {
  // Faux Gemini : https.request est détourné vers un serveur local, qui demande les appels de fonction voulus
  let calls = [], gemini = 0; const power = []; let name = 'web-01';
  const ai = http.createServer((q, r) => { gemini++; q.resume(); q.on('end', () => { const parts = calls.length ? calls.map(args => ({ functionCall: { name: 'proxmox_power', args } })) : [{ text: 'Confirmes-tu ?' }]; calls = []; r.end(JSON.stringify({ candidates: [{ content: { parts } }] })); }); });
  const pve = http.createServer((q, r) => { if (q.method === 'POST') power.push(q.url.replace('/api2/json', '')); r.end(JSON.stringify({ data: q.method === 'POST' ? 'UPID:x' : [{ type: 'qemu', vmid: 100, name, node: 'n1' }, { type: 'lxc', vmid: 101, name: 'db', node: 'n1' }] })); });
  const aiPort = await listen(ai), pvePort = await listen(pve); t.after(() => { ai.close(); pve.close(); });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'novad-ia-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'ia.cjs'), `const http=require('http');require('https').request=(u,o,cb)=>http.request('http://127.0.0.1:${aiPort}/',{method:o.method,headers:o.headers},cb);`);
  const n = await start(t, { env: { NODE_OPTIONS: '--require ' + path.join(dir, 'ia.cjs') }, files: { 'config.json': { gemini: { apiKey: 'x' }, proxmox: [{ id: 'abc', name: 'lune', url: `http://127.0.0.1:${pvePort}`, tokenId: 'a', secret: 'b' }] } } }); await n.setup();
  let h = []; const say = async (text, model = []) => { calls = model; h.push({ role: 'user', text }); const r = await n.post('/api/assistant', { history: h }); assert.equal(r.status, 200, r.text); assert.equal(typeof r.json.reply, 'string'); assert.ok(Array.isArray(r.json.actions)); h.push({ role: 'assistant', text: r.json.reply }); return r.json; };
  const stop = { vmid: 100, action: 'shutdown' };
  assert.match((await say('éteins web-01, oui je confirme', [stop])).reply, /^Confirmes-tu : arrêter proprement web-01 \(VM 100, nœud n1, lune\)/); assert.deepEqual(power, []);
  const before = gemini; const done = await say('Oui !'); assert.deepEqual(power, ['/nodes/n1/qemu/100/status/shutdown']); assert.match(done.reply, /arrêt demandé/); assert.deepEqual(done.actions, [{ type: 'refresh', app: 'proxmox' }]); assert.equal(gemini, before, 'le modèle n\'intervient pas');
  power.length = 0; h.splice(-1); h.splice(-1); await say('oui'); assert.deepEqual(power, [], 'une confirmation ne sert qu\'une fois');
  for (const no of ['non', 'oui mais pas celle-là', 'je ne confirme pas', 'merci', 'oui, et la 101 aussi']) { await say('redémarre web-01', [{ vmid: 100, action: 'reboot' }]); await say(no); assert.deepEqual(power, [], no); }
  await say('salut'); await say('oui', [stop]); assert.deepEqual(power, [], 'question posée par le modèle seulement');
  assert.match((await say('arrête tout', [stop, { vmid: 101, action: 'reboot' }])).reply, /web-01.*redémarrer db \(conteneur 101/); await say('d\'accord, vas-y'); assert.equal(power.length, 2);
  power.length = 0; await say('éteins web-01', [stop]); name = 'autre'; assert.match((await say('oui')).reply, /a changé/); assert.deepEqual(power, []);
  await say('stop', [{ vmid: 100, action: 'stop' }]); await say('oui'); assert.deepEqual(power, []);
  await say('démarre la 100', [{ vmid: 100, action: 'start' }]); assert.deepEqual(power, ['/nodes/n1/qemu/100/status/start']);
});

/* ---------- démarrage et démo ---------- */
test('démarrage : port déjà pris, message clair et code 1', async t => {
  const n = await start(t); let log = '';
  const c = spawn(process.execPath, [SERVER], { env: { ...process.env, HOME: n.home, NOVAD_PORT: String(n.port) } }); c.stderr.on('data', d => log += d);
  assert.equal(await new Promise(r => c.on('close', r)), 1); assert.match(log, /déjà utilisé/); assert.ok(!/at Server|node:/.test(log), log); await stillUp(n);
});
test('démo : ne sonde rien, ne lit rien, n\'écrit rien, n\'appelle personne', async t => {
  let hits = 0; const trap = http.createServer((q, r) => { hits++; r.end('{"data":[]}'); }); trap.on('connection', () => hits++); const port = await listen(trap); t.after(() => trap.close());
  const config = { gemini: { apiKey: 'CLEGEMINI' }, proxmox: [{ id: 'abc', name: 'LUNE', url: `http://127.0.0.1:${port}`, tokenId: 'a', secret: 'JETON' }] };
  const n = await start(t, { env: { NOVAD_HOST: '0.0.0.0', NOVA_DEMO: 'true' }, files: { 'config.json': config, 'servers.json': [{ id: 's1', name: 'PRIVE', host: '127.0.0.1' }] } });
  const before = fs.readFileSync(path.join(n.data, 'config.json'), 'utf8'); const all = [];
  for (const p of ['/api/config', '/api/sys', '/api/servers', '/api/auth/status', '/api/net/ifaces', '/api/net/wifi/scan', '/api/net/dns?name=exemple.fr', `/api/net/port?host=127.0.0.1&port=${port}`, `/api/net/ping?host=127.0.0.1&port=${port}`, '/api/perf', '/api/store/info', '/api/install/status']) { const r = await n.req(p); assert.equal(r.status, 200, p); all.push(r.text); }
  assert.equal((await n.req('/api/pve/abc/overview')).status, 403);
  for (const p of ['/api/config', '/api/servers', '/api/auth/setup', '/api/pve/abc/power', '/api/store/install', '/api/store/launch', '/api/browser/open']) assert.equal((await n.post(p, { password: 'pirate', host: '127.0.0.1' })).status, 403, p);
  assert.equal((await n.req('/api/servers/s1', { method: 'DELETE' })).status, 403);
  assert.deepEqual((await n.post('/api/perf', { mode: 'jeux' })).json, { ok: true, mode: 'jeux', failed: [] });
  const a = await n.post('/api/assistant', { history: [null, { role: 'user', text: 'ouvre le terminal' }] }); assert.deepEqual(a.json.actions, [{ type: 'open', app: 'terminal' }]);
  await assert.rejects(n.ws(), /403/);
  assert.ok(!/CLEGEMINI|JETON|LUNE|PRIVE/.test(all.join())); assert.ok(!all.join().includes(os.hostname())); assert.equal(hits, 0);
  assert.equal(fs.readFileSync(path.join(n.data, 'config.json'), 'utf8'), before); assert.deepEqual(fs.readdirSync(n.data).sort(), ['config.json', 'servers.json']);
});
