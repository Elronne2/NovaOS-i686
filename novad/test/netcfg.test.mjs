// Tests de netcfg.js avec de FAUX nmcli / netsh / powershell.exe placés en tête du PATH.
// Aucune configuration réseau réelle n'est touchée. Lancer : node --test novad/test/netcfg.test.mjs
// Limite : le faux powershell.exe reconnaît les scripts, il n'interprète pas PowerShell.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const MODULE = require.resolve('../netcfg.js');
const REAL = process.platform;
const skip = REAL === 'win32' ? 'les faux exécutables sont des scripts Unix' : false;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'netcfg-test-'));
const bin = path.join(root, 'bin'), tmp = path.join(root, 'Éloïse Temp');
const saved = { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR };

/* ---------- faux exécutables ---------- */
const COMMON = `
const fs = require('fs'), path = require('path'), cp = require('child_process');
const F = n => path.join(process.env.FAKE_DIR, n);
const args = process.argv.slice(2);
const S = JSON.parse(fs.readFileSync(F('state.json'), 'utf8'));
const save = () => fs.writeFileSync(F('state.json'), JSON.stringify(S));
const log = (tool, extra) => fs.appendFileSync(F('log'), JSON.stringify({ tool, args, ...extra }) + '\\n');
`;
const NETSH = COMMON + `
const { CP } = JSON.parse(fs.readFileSync(F('cp850.json'), 'utf8'));
// Vraie console française : page de code 850, sauf si l'appelant l'a passée en UTF-8
const say = (t, code = 0) => {
  t = t.replace(/\\n/g, '\\r\\n');
  fs.writeSync(1, process.env.FAKE_UTF8 ? Buffer.from(t) : Buffer.from(Array.from(t, c => c.charCodeAt(0) < 128 ? c.charCodeAt(0) : CP.indexOf(c) >= 0 ? 128 + CP.indexOf(c) : 63)));
  process.exit(code);
};
const val = k => { const a = args.find(x => x.startsWith(k + '=')); return a && a.slice(k.length + 1); };
const cmd = args.slice(0, 3).join(' ');
const xmlName = x => x.match(/<name>([^<]*)</)[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
if (cmd === 'wlan add profile') {
  const x = fs.readFileSync(val('filename'), 'utf8'); log('netsh', { xml: x, file: val('filename') });
  if ((S.refuseAuth || []).some(a => x.includes('<authentication>' + a + '<'))) say('Le profil réseau est endommagé.\\n', 1);
  S.profiles[xmlName(x)] = x; save(); say('Le profil ' + xmlName(x) + ' est ajouté sur l\\'interface Wi-Fi.\\n');
}
log('netsh');
if (S.wlanError && args[0] === 'wlan') say(S.wlanError, 1);
if (cmd === 'wlan show networks') say(S.networks);
if (cmd === 'wlan show profiles') say('\\nProfils sur l\\'interface Wi-Fi :\\n\\nProfils utilisateurs\\n--------------------\\n' + Object.keys(S.profiles).map(p => '    Profil Tous les utilisateurs    : ' + p + '\\n').join(''));
if (cmd === 'wlan show interfaces') say('\\nIl y a ' + S.cards.length + ' interface sur le système :\\n\\n' + S.cards.map(c =>
  '    Nom                   : ' + c.name + '\\n    Description            : ' + c.desc + '\\n    GUID                   : ' + c.guid + '\\n    Adresse physique       : 3c:22:fb:aa:bb:cc\\n' +
  '    État                  : ' + (c.ssid ? 'connecté' : 'déconnecté') + '\\n' + (c.ssid ? '    SSID                   : ' + c.ssid + '\\n    BSSID                  : a4:3e:51:00:11:22\\n    Type de réseau         : Infrastructure\\n    Authentification         : WPA2 - Personnel\\n    Chiffrement                 : CCMP\\n    Signal                 : 98%\\n    Profil                 : ' + (c.profile || c.ssid) + ' \\n' : '')).join('\\n') +
  '\\n    État du réseau hébergé  : Non disponible\\n\\n');
if (cmd === 'wlan export profile') { const p = S.profiles[val('name')]; fs.writeFileSync(path.join(val('folder'), 'Wi-Fi-export.xml'), p); say('Exportation réussie\\n'); }
if (cmd === 'wlan delete profile') { delete S.profiles[val('name')]; save(); say('Le profil est supprimé.\\n'); }
if (cmd === 'wlan disconnect' || args[1] === 'disconnect') { const i = val('interface'); S.cards.forEach(c => { if (!i || c.name === i) c.ssid = ''; }); save(); say('La demande de déconnexion a été effectuée correctement pour l\\'interface.\\n'); }
if (args[1] === 'connect') {
  const p = S.profiles[val('name')]; if (!p) say('Aucun profil « ' + val('name') + ' » n\\'est affecté à l\\'interface spécifiée.\\n', 1);
  if (S.cards.length > 1 && !val('interface')) say('Il existe plusieurs interfaces sans fil. Précisez le paramètre interface.\\n', 1);
  // Comme Windows : la demande « réussit » même si le mot de passe est faux
  if (!/<keyMaterial>/.test(p) || p.includes('<keyMaterial>' + S.goodKey + '<')) { const c = S.cards.find(c => !val('interface') || c.name === val('interface')); c.ssid = S.target; c.profile = val('name'); save(); }
  say('La demande de connexion a été effectuée correctement.\\n');
}
if (args[0] === 'interface') { if (S.failStep && args.join(' ').includes(S.failStep)) say('Paramètre incorrect.\\n', 1); say('\\n'); }
say('Commande introuvable : netsh ' + args.join(' ') + '\\n', 1);
`;
const PWSH = COMMON + `
const script = args[args.indexOf('-Command') + 1];
log('powershell', { script });
const netsh = (a, utf8) => { const r = cp.spawnSync(path.join(__dirname, 'netsh'), a, { env: { ...process.env, FAKE_UTF8: utf8 ? '1' : '' } }); return { code: r.status, out: r.stdout.toString('utf8').replace(/\\r\\n/g, '\\n') }; };
if (S.psBroken) { console.error('#< CLIXML'); process.exit(1); }
if (/Get-NetAdapter/.test(script)) { process.stdout.write(S.bom ? '\\uFEFF' + S.adapters : S.adapters); process.exit(0); }
if (/runas/i.test(script)) {
  const inner = script.match(/-Command "([^"]*)"/);
  const n = inner ? 1 : (script.match(/Start-Process/g) || []).length;
  S.uac = (S.uac || 0) + n; save();
  if (S.refuseUac) process.exit(inner ? Number(script.match(/-eq 1223\\) \\{ exit (\\d+)/)[1]) : 1);
  if (!inner) process.exit(0);
  for (const m of inner[1].matchAll(/netsh\\.exe (.*?); if \\(\\$LASTEXITCODE\\) \\{ exit (\\d+) \\}/g)) if (netsh(m[1].split(' ')).code) process.exit(Number(m[2]));
  process.exit(0);
}
const utf8 = /OutputEncoding=\\[Text\\.Encoding\\]::UTF8/.test(script);
const r = [...script.matchAll(/& netsh\\.exe ([^)]*)\\)/g)].map(m => netsh(m[1].split(' '), utf8));
process.stdout.write(JSON.stringify(r));
`;
const NMCLI = COMMON + `
log('nmcli', { lang: process.env.LC_ALL });
if (S.hang) { setTimeout(() => {}, 60000); return; }
const utf8 = /UTF-8/i.test(process.env.LC_ALL || ''), fr = !process.env.LC_ALL;
const say = (t, code = 0) => { fs.writeSync(code ? 2 : 1, utf8 ? t : t.replace(/[^\\x00-\\x7f]/g, '?')); process.exit(code); };
const a = args[0] === '-w' ? args.slice(2) : args, j = a.join(' ');
if (S.down) say('Error: NetworkManager is not running.\\n', 8);
if (/device$/.test(j)) say(S.devices.map(d => [d.name, d.type, fr ? (d.fr || d.state) : d.state, d.con || ''].map(x => x.replace(/[\\\\:]/g, '\\\\$&')).join(':')).join('\\n') + '\\n');
if (/device show/.test(j)) say(S.devices.find(d => d.name === a[a.length - 1]).show);
if (/device wifi list/.test(j)) say(S.list);
if (/^device wifi connect/.test(j)) {
  if (S.hiddenSsid && !/hidden yes/.test(j)) say("Error: No network with SSID '" + a[3] + "' found.\\n", 10);
  if (a.includes('password') && a[a.indexOf('password') + 1] !== S.goodKey) { S.cons.push({ uuid: 'new-1', name: a[3], type: '802-11-wireless' }); save(); say('Error: Connection activation failed: Secrets were required, but not provided.\\n', 4); }
  say("Device 'wlan0' successfully activated.\\n");
}
if (/device disconnect/.test(j)) say('ok\\n');
if (j === '-t -f UUID,TYPE,NAME connection show') say(S.cons.map(c => [c.uuid, c.type, c.name.replace(/:/g, '\\\\:')].join(':')).join('\\n') + '\\n');
const ref = () => { const i = a.findIndex(x => x === 'uuid' || x === 'id'); if (i < 0) return S.cons.filter(c => c.name === a[a.length - 1] || c.name === a[2]); return S.cons.filter(c => c[a[i] === 'id' ? 'name' : 'uuid'] === a[i + 1]); };
if (/connection show/.test(j)) { const c = ref(); if (!c.length) say('Error: no such connection profile.\\n', 10); say(/ipv4.method/.test(j) ? c.map(x => x.method || 'auto').join('\\n') + '\\n' : c[0].uuid + '\\n'); }
if (/^connection add/.test(j)) { S.cons.push({ uuid: 'add-' + S.cons.length, name: a[a.indexOf('con-name') + 1], type: '802-3-ethernet' }); save(); say('added\\n'); }
if (/^connection delete/.test(j)) { S.cons = S.cons.filter(c => c.uuid !== a[3]); save(); say('deleted\\n'); }
if (/^connection modify/.test(j)) { if (S.denied) say("Error: Failed to modify connection: Insufficient privileges\\n", 1); const c = ref(); c.forEach(x => { x.modified = a; }); save(); say(''); }
if (/^connection up/.test(j)) say('Connection successfully activated\\n');
say('Error: unexpected ' + j + '\\n', 2);
`;

/* ---------- outils de test ---------- */
const setState = s => fs.writeFileSync(path.join(root, 'state.json'), JSON.stringify(s));
const state = () => JSON.parse(fs.readFileSync(path.join(root, 'state.json'), 'utf8'));
const calls = () => fs.existsSync(path.join(root, 'log')) ? fs.readFileSync(path.join(root, 'log'), 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const leftovers = () => fs.readdirSync(tmp);
function load(platform) {
  Object.defineProperty(process, 'platform', { value: platform });
  try { delete require.cache[MODULE]; const m = require(MODULE); if (m._test.T) Object.assign(m._test.T, { poll: 20, wait: 600 }); return m; }
  finally { Object.defineProperty(process, 'platform', { value: REAL }); }
}
async function call(mod, p, body) {
  let out; const send = (res, code, b) => { out = { code, ...b }; };
  assert.equal(await mod.handle(p, { method: body === undefined ? 'GET' : 'POST' }, {}, { send, readBody: async () => body, DEMO: false }), true);
  return out;
}

const NET = (i, ssid, auth, cipher, signal) => `SSID ${i} : ${ssid}\n    Type de réseau         : Infrastructure\n    Authentification         : ${auth}\n    Chiffrement             : ${cipher} \n    BSSID 1               : a4:3e:51:00:11:2${i}\n         Signal             : ${signal}%  \n         Type de radio         : 802.11ax\n         Bande                 : 5 GHz\n         Canal            : 36 \n         Utilisation du canal : 23 (99 %)\n         Débits de base (Mbits/s) : 6 12 24\n\n`;
const NETWORKS = '\nNom de l\'interface : Wi-Fi \nIl y a 9 réseaux actuellement visibles. \n\n'
  + NET(1, 'Livebox-A1B2', 'WPA2 - Personnel', 'CCMP', 92) + NET(2, 'Café: "Chez Zoé" & fils', 'WPA2 - Personnel', 'CCMP', 71)
  + NET(3, '', 'WPA2 - Personnel', 'CCMP', 99) + NET(4, 'Gare Libre', 'Ouvrir', 'Aucun(e)', 40) + NET(5, 'Freebox 7', 'WPA3 - Personnel', 'CCMP', 65)
  + NET(6, 'Bureau', 'WPA2 - Entreprise', 'CCMP', 30) + NET(7, 'Vieux', 'Ouvrir', 'WEP', 20) + NET(8, 'Livebox-A1B2', 'WPA2 - Personnel', 'CCMP', 35) + NET(9, 'Hôtel', 'OWE', 'CCMP', 25);
const GUID = '6f0b2c1a-1111-2222-3333-444455556666', GUID2 = '7f0b2c1a-1111-2222-3333-444455556666';
const CARD = { name: 'Wi-Fi', desc: 'Intel(R) Wi-Fi 6 AX201 160MHz', guid: GUID, ssid: '' };
const ADAPTERS = [
  { index: 12, guid: '{AAAA2C1A-1111-2222-3333-444455556666}', name: "Réseau d’Éloïse & Cie", desc: 'Realtek PCIe GbE Family Controller', media: '802.3', status: 'Up', mac: '3C-22-FB-00-00-01', ipv4: ['192.168.1.42/24'], ipv6: [], gateway: '192.168.1.1', dns: ['192.168.1.1', 'fe80::1'], dhcp: 'Enabled' },
  { index: 7, guid: `{${GUID.toUpperCase()}}`, name: 'Wi-Fi', desc: 'Intel(R) Wi-Fi 6 AX201 160MHz', media: 'Native 802.11', status: 'Up', mac: '3C-22-FB-AA-BB-CC', ipv4: '192.168.1.77/24', ipv6: ['2a01:cb00::5/64'], gateway: '192.168.1.1', dns: { value: ['1.1.1.1'], Count: 1 }, dhcp: 'Disabled' },
  { index: 9, guid: `{${GUID2.toUpperCase()}}`, name: 'Wi-Fi 2', desc: 'TP-Link Wireless USB Adapter', media: 'Native 802.11', status: 'Disconnected', mac: null, ipv4: ['/'], ipv6: ['/'], gateway: '', dns: [null], dhcp: 'Enabled' },
  { index: 15, guid: '{BBBB2C1A-1111-2222-3333-444455556666}', name: 'Ethernet 6', desc: 'USB GbE', media: '802.3', status: 'Up', mac: '00-00-00-00-00-06', ipv4: ['/'], ipv6: ['2a01:cb00::6/64'], gateway: '', dns: [], dhcp: '' },
  { index: 20, guid: '{CCCC2C1A-1111-2222-3333-444455556666}', name: 'Connexion réseau Bluetooth', desc: 'Bluetooth Device (Personal Area Network)', media: 'BlueTooth', status: 'Disconnected', mac: '00-00-00-00-00-07', ipv4: ['/'], ipv6: [], gateway: '', dns: [], dhcp: 'Enabled' }
];
const win = (o = {}) => setState({ networks: NETWORKS, cards: [{ ...CARD }], profiles: {}, goodKey: 'motdepasse', adapters: JSON.stringify(ADAPTERS), ...o });
const lin = (o = {}) => setState({
  devices: [
    { name: 'eth0', type: 'ethernet', state: 'connected', fr: 'connecté', con: 'Connexion filaire 1', show: 'GENERAL.HWADDR:52:54:00:12:34:56\nGENERAL.CON-UUID:u-eth0\nIP4.ADDRESS[1]:192.168.1.42/24\nIP4.GATEWAY:192.168.1.1\nIP4.DNS[1]:192.168.1.1\n' },
    { name: 'wlan0', type: 'wifi', state: 'connected', fr: 'connecté', con: 'Café: Zoé', show: 'GENERAL.HWADDR:3C:22:FB:AA:BB:CC\nGENERAL.CON-UUID:u-wlan0\nIP4.GATEWAY:--\nIP6.ADDRESS[1]:2a01:cb00::5/64\n' },
    { name: 'eth1', type: 'ethernet', state: 'unavailable', fr: 'indisponible', con: '', show: 'GENERAL.HWADDR:52:54:00:12:34:57\nGENERAL.CON-UUID:\nIP4.GATEWAY:\n' },
    { name: 'lo', type: 'loopback', state: 'unmanaged', con: '', show: '' }],
  cons: [{ uuid: 'u-eth0', name: 'Connexion filaire 1', type: '802-3-ethernet', method: 'manual' }, { uuid: 'u-vieux', name: 'Connexion filaire 1', type: '802-3-ethernet' }, { uuid: 'u-wlan0', name: 'Café: Zoé', type: '802-11-wireless' }],
  list: '*:Café\\: Zoé:80:WPA2\n :Café\\: Zoé:95:WPA2\n ::70:WPA2\n :Libre:40:\n :Box "7":60:WPA3\n', goodKey: 'motdepasse', ...o
});

before(() => {
  fs.mkdirSync(bin); fs.mkdirSync(tmp);
  for (const [n, src] of [['netsh', NETSH], ['powershell.exe', PWSH], ['nmcli', NMCLI]]) fs.writeFileSync(path.join(bin, n), `#!${process.execPath}\n(function () {${src}})();\n`, { mode: 0o755 });
  const CP = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»';
  fs.writeFileSync(path.join(root, 'cp850.json'), JSON.stringify({ CP }));
  process.env.PATH = bin + path.delimiter + saved.PATH; process.env.TMPDIR = tmp; process.env.FAKE_DIR = root;
});
after(() => {
  process.env.PATH = saved.PATH; delete process.env.FAKE_DIR;
  if (saved.TMPDIR === undefined) delete process.env.TMPDIR; else process.env.TMPDIR = saved.TMPDIR;
  fs.rmSync(root, { recursive: true, force: true });
});
beforeEach(() => { fs.rmSync(path.join(root, 'log'), { force: true }); });

/* ---------- Windows ---------- */
test('Windows : cartes — accents, sans IP, IPv6 seul, deux Wi-Fi, Bluetooth', { skip }, async () => {
  win({ cards: [{ ...CARD, ssid: 'Livebox-A1B2' }, { ...CARD, name: 'Wi-Fi 2', guid: GUID2 }], bom: true });
  const { ifaces } = await call(load('win32'), '/api/net/ifaces');
  assert.deepEqual(ifaces.map(i => i.name), ["Réseau d’Éloïse & Cie", 'Wi-Fi', 'Wi-Fi 2', 'Ethernet 6']);
  const [eth, w1, w2, v6] = ifaces;
  assert.deepEqual([eth.type, eth.state, eth.method, eth.dns, eth.mac], ['ethernet', 'connecté', 'dhcp', ['192.168.1.1'], '3c:22:fb:00:00:01']);
  assert.deepEqual([w1.connection, w1.ipv4, w1.dns, w1.method], ['Livebox-A1B2', ['192.168.1.77/24'], ['1.1.1.1'], 'static']);
  assert.deepEqual([w2.connection, w2.ipv4, w2.dns, w2.state], ['', [], [], 'déconnecté'], 'carte sans IP : ni « / » ni SSID de l\'autre carte');
  assert.deepEqual([v6.ipv4, v6.ipv6, v6.method], [[], ['2a01:cb00::6/64'], '']);
});
test('Windows : réponse illisible ou PowerShell en panne = erreur, pas « aucune carte »', { skip }, async () => {
  win({ adapters: '[{"name":' });
  assert.match((await call(load('win32'), '/api/net/ifaces')).error, /illisible/);
  win({ psBroken: true });
  const r = await call(load('win32'), '/api/net/ifaces');
  assert.match(r.error, /Lecture des cartes réseau impossible/); assert.doesNotMatch(r.error, /CLIXML|Command failed/);
});
test('Windows en français : recherche Wi-Fi', { skip }, async () => {
  win({ cards: [{ ...CARD, ssid: 'Café: "Chez Zoé" & fils' }] });
  const { networks: n } = await call(load('win32'), '/api/net/wifi/scan');
  assert.deepEqual(n.map(x => [x.ssid, x.signal, x.security, x.inUse]), [
    ['Café: "Chez Zoé" & fils', 71, 'WPA2 - Personnel', true], ['Livebox-A1B2', 92, 'WPA2 - Personnel', false], ['Freebox 7', 65, 'WPA3 - Personnel', false],
    ['Gare Libre', 40, '', false], ['Bureau', 30, 'WPA2 - Entreprise', false], ['Hôtel', 25, 'OWE', false], ['Vieux', 20, 'WEP', false]]);
});
test('Windows : causes d\'échec de la recherche expliquées', { skip }, async () => {
  for (const [out, re] of [
    ['Le service de configuration automatique sans fil (wlansvc) ne s\'exécute pas.\n', /wlansvc.*arrêté/],
    ['Le groupe ou la ressource n\'est pas dans l\'état approprié pour effectuer l\'opération demandée.\n', /éteint/],
    ['Accès refusé. ms-settings:privacy-location\n', /localisation/i]]) {
    win({ wlanError: out }); assert.match((await call(load('win32'), '/api/net/wifi/scan')).error, re);
  }
});
test('Windows : profil XML échappé, supprimé, connexion vérifiée', { skip }, async () => {
  const ssid = 'Café: "Chez Zoé" & fils', pw = `a<b>&"c'd]]>`;
  win({ target: ssid, goodKey: 'a&lt;b&gt;&amp;&quot;c&apos;d]]&gt;' });
  const r = await call(load('win32'), '/api/net/wifi/connect', { ssid, password: pw });
  assert.equal(r.message, `Connecté à « ${ssid} »`);
  const add = calls().find(c => c.xml);
  assert.match(add.xml, /<keyMaterial>a&lt;b&gt;&amp;&quot;c&apos;d\]\]&gt;<\/keyMaterial>/);
  assert.match(add.xml, /<name>Café: &quot;Chez Zoé&quot; &amp; fils<\/name>/);
  assert.ok(add.xml.includes(`<hex>${Buffer.from(ssid).toString('hex').toUpperCase()}</hex>`));
  assert.ok(!fs.existsSync(add.file)); assert.deepEqual(leftovers(), []);
  assert.ok(!calls().some(c => c.args.join(' ').includes(pw)), 'mot de passe absent des lignes de commande');
});
test('Windows : mauvais mot de passe signalé, profil retiré ou ancien remis', { skip }, async () => {
  win({ target: 'Livebox-A1B2' });
  let r = await call(load('win32'), '/api/net/wifi/connect', { ssid: 'Livebox-A1B2', password: 'mauvais-mdp' });
  assert.equal(r.code, 500); assert.match(r.error, /mot de passe incorrect/); assert.doesNotMatch(r.error, /mauvais-mdp/);
  assert.deepEqual(state().profiles, {}); assert.deepEqual(leftovers(), []);
  const old = '<WLANProfile><name>Livebox-A1B2</name><keyMaterial>motdepasse</keyMaterial></WLANProfile>';
  win({ target: 'Livebox-A1B2', profiles: { 'Livebox-A1B2': old } });
  r = await call(load('win32'), '/api/net/wifi/connect', { ssid: 'Livebox-A1B2', password: 'mauvais-mdp' });
  assert.match(r.error, /mot de passe incorrect/); assert.equal(state().profiles['Livebox-A1B2'], old); assert.deepEqual(leftovers(), []);
});
test('Windows : sans mot de passe — profil enregistré gardé, sinon demandé', { skip }, async () => {
  const old = '<WLANProfile><name>Livebox-A1B2</name><keyMaterial>motdepasse</keyMaterial></WLANProfile>';
  win({ target: 'Livebox-A1B2', profiles: { 'Livebox-A1B2': old } });
  assert.match((await call(load('win32'), '/api/net/wifi/connect', { ssid: 'Livebox-A1B2' })).message, /^Connecté/);
  assert.equal(state().profiles['Livebox-A1B2'], old);
  win();
  const r = await call(load('win32'), '/api/net/wifi/connect', { ssid: 'Livebox-A1B2', password: '' });
  assert.equal(r.code, 400); assert.match(r.error, /saisis son mot de passe/);
});
test('Windows : ouvert, WPA3, WPA3 non géré par la carte, OWE, masqué, entreprise, WEP', { skip }, async () => {
  const go = async (ssid, password, o) => { win({ target: ssid, ...o }); fs.rmSync(path.join(root, 'log'), { force: true }); const r = await call(load('win32'), '/api/net/wifi/connect', { ssid, password }); return { r, xml: calls().filter(c => c.xml).map(c => c.xml) }; };
  let t = await go('Gare Libre', ''); assert.match(t.r.message, /^Connecté/); assert.match(t.xml[0], /<authentication>open</); assert.doesNotMatch(t.xml[0], /sharedKey|nonBroadcast/);
  t = await go('Freebox 7', 'motdepasse'); assert.match(t.r.message, /^Connecté/); assert.match(t.xml[0], /<authentication>WPA3SAE</);
  t = await go('Freebox 7', 'motdepasse', { refuseAuth: ['WPA3SAE'] }); assert.match(t.r.message, /^Connecté/); assert.match(t.xml.at(-1), /<authentication>WPA2PSK</);
  t = await go('Hôtel', ''); assert.match(t.r.message, /^Connecté/); assert.match(t.xml[0], /<authentication>OWE</);
  t = await go('Mon réseau masqué', 'motdepasse'); assert.match(t.r.message, /^Connecté/); assert.match(t.xml[0], /<nonBroadcast>true</);
  t = await go('Bureau', 'motdepasse'); assert.equal(t.r.code, 400); assert.match(t.r.error, /entreprise/);
  t = await go('Vieux', 'motdepasse'); assert.equal(t.r.code, 400); assert.match(t.r.error, /WEP/);
});
test('Windows : un SSID « * » ne vise jamais tous les profils', { skip }, async () => {
  win({ target: '*', profiles: { Maison: '<name>Maison</name>' } });
  await call(load('win32'), '/api/net/wifi/connect', { ssid: '*', password: 'mauvais-mdp' });
  assert.deepEqual(Object.keys(state().profiles), ['Maison']);
  assert.ok(!calls().some(c => c.args.includes('name=*')));
});
test('Windows : deux cartes Wi-Fi — connexion et déconnexion ciblées', { skip }, async () => {
  const cards = [{ ...CARD }, { ...CARD, name: 'Wi-Fi 2', guid: GUID2, ssid: 'Autre' }];
  win({ target: 'Livebox-A1B2', cards });
  assert.match((await call(load('win32'), '/api/net/wifi/connect', { ssid: 'Livebox-A1B2', password: 'motdepasse' })).message, /^Connecté/);
  win({ cards });
  assert.equal((await call(load('win32'), '/api/net/wifi/disconnect', { iface: 'Wi-Fi 2' })).message, 'Wi-Fi déconnecté');
  assert.ok(calls().some(c => c.args.join(' ') === 'wlan disconnect interface=Wi-Fi 2'));
  assert.equal((await call(load('win32'), '/api/net/wifi/disconnect', { iface: 'Ethernet' })).code, 400);
});
const STATIC = { iface: "Réseau d’Éloïse & Cie", mode: 'static', ip: '192.168.1.50', prefix: 24, gw: '192.168.1.1', dns: ['1.1.1.1', '8.8.8.8', '1.1.1.1'] };
test('Windows : IP fixe — une seule autorisation, carte visée par son numéro', { skip }, async () => {
  win();
  const r = await call(load('win32'), '/api/net/ip', STATIC);
  assert.equal(r.message, "Réseau d’Éloïse & Cie : 192.168.1.50/24"); assert.equal(state().uac, 1);
  assert.deepEqual(calls().filter(c => c.args[0] === 'interface').map(c => c.args.slice(2).join(' ')), [
    'set address name=12 source=static address=192.168.1.50 mask=255.255.255.0 gateway=192.168.1.1',
    'set dnsservers name=12 source=static address=1.1.1.1 register=primary validate=no',
    'add dnsservers name=12 address=8.8.8.8 index=2 validate=no']);
  assert.ok(!calls().find(c => /runas/i.test(c.script || '')).script.includes('Éloïse'), 'aucun nom de carte dans la commande élevée');
});
test('Windows : autorisation refusée, étape refusée, DHCP déjà actif', { skip }, async () => {
  win({ refuseUac: true });
  let r = await call(load('win32'), '/api/net/ip', STATIC);
  assert.equal(r.code, 403); assert.match(r.error, /administrateur refusée/); assert.equal(state().uac, 1);
  win({ failStep: 'set address' }); r = await call(load('win32'), '/api/net/ip', STATIC);
  assert.equal(r.code, 500); assert.match(r.error, /refusé cette adresse IP/);
  win({ failStep: 'dnsservers' }); assert.match((await call(load('win32'), '/api/net/ip', STATIC)).error, /DNS/);
  win({ failStep: 'set address' }); // netsh échoue si le DHCP est déjà actif
  assert.equal((await call(load('win32'), '/api/net/ip', { iface: STATIC.iface, mode: 'dhcp' })).code, 200);
  assert.equal((await call(load('win32'), '/api/net/ip', { iface: 'Wi-Fi', mode: 'dhcp' })).code, 500);
});

/* ---------- Linux ---------- */
test('Linux : cartes et recherche, accents et deux-points, états en français', { skip }, async () => {
  lin(); const m = load('linux');
  const { ifaces } = await call(m, '/api/net/ifaces');
  assert.deepEqual(ifaces.map(i => [i.name, i.state, i.connection, i.method]), [['eth0', 'connecté', 'Connexion filaire 1', 'static'], ['wlan0', 'connecté', 'Café: Zoé', 'dhcp'], ['eth1', 'indisponible', '', '']]);
  assert.deepEqual([ifaces[1].ipv4, ifaces[1].ipv6, ifaces[1].gateway, ifaces[1].mac], [[], ['2a01:cb00::5/64'], '', '3C:22:FB:AA:BB:CC']);
  const { networks } = await call(m, '/api/net/wifi/scan');
  assert.deepEqual(networks, [{ ssid: 'Café: Zoé', signal: 95, security: 'WPA2', inUse: true }, { ssid: 'Box "7"', signal: 60, security: 'WPA3', inUse: false }, { ssid: 'Libre', signal: 40, security: '', inUse: false }]);
});
test('Linux : mauvais mot de passe, réseau masqué, délai dépassé sans fuite', { skip }, async () => {
  lin(); let r = await call(load('linux'), '/api/net/wifi/connect', { ssid: 'Box "7"', password: 'mauvais-mdp' });
  assert.match(r.error, /Mot de passe Wi-Fi incorrect/); assert.doesNotMatch(r.error, /mauvais-mdp/);
  assert.ok(!state().cons.some(c => c.uuid === 'new-1')); assert.equal(state().cons.length, 3);
  lin({ hiddenSsid: true }); r = await call(load('linux'), '/api/net/wifi/connect', { ssid: 'Masqué', password: 'motdepasse' });
  assert.equal(r.message, 'Connecté à « Masqué »');
  // nmcli absent : Node recopierait la ligne de commande, mot de passe compris
  const p = process.env.PATH; process.env.PATH = '/nulle-part';
  try { r = await call(load('linux'), '/api/net/wifi/connect', { ssid: 'X', password: 'mot-secret' }); } finally { process.env.PATH = p; }
  assert.match(r.error, /n'est pas installé/); assert.doesNotMatch(r.error, /mot-secret|spawn/);
  lin({ hang: true }); r = await load('linux')._test.run('nmcli', ['password', 'mot-secret'], 1000);
  assert.equal(r.timedOut, true); assert.match(r.err, /Délai dépassé/); assert.doesNotMatch(r.err, /mot-secret/);
});
test('Linux : IP — bon profil malgré les homonymes, câble débranché, droits', { skip }, async () => {
  lin(); const m = load('linux');
  assert.equal((await call(m, '/api/net/ip', { ...STATIC, iface: 'eth0' })).message, 'eth0 : 192.168.1.50/24');
  assert.deepEqual(state().cons.filter(c => c.modified).map(c => c.uuid), ['u-eth0']);
  for (let i = 0; i < 2; i++) assert.match((await call(m, '/api/net/ip', { ...STATIC, iface: 'eth1' })).message, /dès que le câble/);
  assert.equal(state().cons.filter(c => c.name === 'NovaOS eth1').length, 1);
  lin({ denied: true }); assert.match((await call(m, '/api/net/ip', { ...STATIC, iface: 'eth0' })).error, /Droits insuffisants/);
  lin({ down: true }); assert.match((await call(m, '/api/net/ifaces')).error, /pas démarré/);
  lin(); assert.equal((await call(m, '/api/net/wifi/disconnect', { iface: 'eth0' })).code, 400, 'ne coupe pas le câble');
});

/* ---------- validation, sans système ---------- */
test('IP fixe incohérente refusée avant toute commande', { skip }, async () => {
  win(); const m = load('win32');
  for (const [o, re] of [
    [{ gw: '192.168.2.1' }, /n'est pas dans le réseau 192\.168\.1\.0\/24/], [{ gw: '192.168.1.50' }, /différente/], [{ ip: '192.168.1.0' }, /adresse du réseau/],
    [{ ip: '192.168.1.255' }, /diffusion/], [{ gw: '192.168.1.255' }, /utilisable/], [{ ip: '127.0.0.1', gw: '' }, /réservée/], [{ ip: '224.0.0.5', gw: '' }, /réservée/],
    [{ ip: '192.168.1.50; calc' }, /IP invalide/], [{ ip: '192.168.01.5' }, /IP invalide/], [{ prefix: 33 }, /Préfixe/], [{ prefix: '' }, /Préfixe/], [{ gw: '$(calc)' }, /Passerelle invalide/], [{ dns: ['1.1.1.1"'] }, /DNS/]]) {
    const r = await call(m, '/api/net/ip', { ...STATIC, ...o }); assert.equal(r.code, 400, JSON.stringify(o)); assert.match(r.error, re);
  }
  assert.equal(calls().length, 0);
  assert.equal(m._test.checkIp({ ip: '51.1.2.3', prefix: 32, gw: '51.9.9.1', dns: [] }), '');
  assert.equal(m._test.checkIp({ ip: '10.0.0.0', prefix: 31, gw: '10.0.0.1', dns: [] }), '');
  assert.equal((await call(m, '/api/net/ip', null)).code, 400);
  assert.equal((await call(m, '/api/net/ip', { iface: "x'; calc; '", mode: 'dhcp' })).error, 'Interface inconnue');
});
test('Mot de passe et SSID : limites', () => {
  const { validPass, validSsid, prefixToMask, decode } = load('win32')._test;
  assert.deepEqual(['', 'court', 'x'.repeat(63), 'x'.repeat(64), 'a'.repeat(64), 'ab\ncdefgh', 12345678].map(validPass), [true, false, true, false, true, false, false]);
  assert.deepEqual(['', 'é'.repeat(16), 'é'.repeat(17), 'a\u0000'].map(validSsid), [false, true, false, false]);
  assert.deepEqual([0, 1, 22, 24, 32].map(prefixToMask), ['0.0.0.0', '128.0.0.0', '255.255.252.0', '255.255.255.0', '255.255.255.255']);
  assert.equal(decode(Buffer.from([0x90, 0x74, 0x82])), 'Été'); // page de code 850
});
