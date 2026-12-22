'use strict';
/* NovaOS — configuration réseau (Wi-Fi, Ethernet, IP)
 *   GET  /api/net/ifaces           interfaces (état, IP, MAC, type)
 *   GET  /api/net/wifi/scan        réseaux Wi-Fi visibles
 *   POST /api/net/wifi/connect     { ssid, password }
 *   POST /api/net/wifi/disconnect  { iface? }
 *   POST /api/net/ip               { iface, mode:'dhcp'|'static', ip, prefix, gw, dns[] }
 * Linux : NetworkManager (nmcli). Windows : netsh / PowerShell.
 * Aucune commande ne passe par un shell : tout est donné en argv (execFile).
 */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
const IFACE = /^[\p{L}\p{N} _.\-()#]{1,64}$/u;

function run(cmd, args, timeout = 20000) {
  return new Promise(resolve => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 4 << 20, encoding: 'utf8' },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || (err && err.message) || '') }));
  });
}

function validSsid(s) { return typeof s === 'string' && Buffer.byteLength(s, 'utf8') >= 1 && Buffer.byteLength(s, 'utf8') <= 32 && !/[\u0000-\u001f]/.test(s); }
function validPass(p) { return p === '' || (typeof p === 'string' && p.length >= 8 && p.length <= 63 && !/[\u0000-\u001f]/.test(p)); }

/* ---------- mode démo ---------- */
const demo = {
  ifaces: [
    { name: 'eth0', type: 'ethernet', state: 'connecté', connection: 'Câble filaire', mac: '52:54:00:12:34:56', ipv4: ['192.168.1.42/24'], gateway: '192.168.1.1', dns: ['1.1.1.1'], method: 'dhcp' },
    { name: 'wlan0', type: 'wifi', state: 'connecté', connection: 'Maison-5G', mac: '3c:22:fb:aa:bb:cc', ipv4: ['192.168.1.77/24'], gateway: '192.168.1.1', dns: ['192.168.1.1'], method: 'dhcp' }
  ],
  wifi: [
    { ssid: 'Maison-5G', signal: 92, security: 'WPA2', inUse: true },
    { ssid: 'Maison', signal: 80, security: 'WPA2', inUse: false },
    { ssid: 'Bureau-Invités', signal: 54, security: 'WPA2', inUse: false },
    { ssid: 'Café Libre', signal: 31, security: '', inUse: false }
  ]
};

/* ---------- Linux (nmcli) ---------- */
// Découpe une ligne « nmcli -t » (les ':' internes sont échappés en '\:')
function splitT(line) {
  const out = []; let cur = '';
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) { cur += line[++i]; continue; }
    if (c === ':') { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur); return out;
}

async function linuxIfaces() {
  const r = await run('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device']);
  if (!r.ok) throw new Error('NetworkManager indisponible : ' + r.err.trim());
  const list = [];
  for (const line of r.out.split('\n').filter(Boolean)) {
    const [name, type, state, connection] = splitT(line);
    if (!['ethernet', 'wifi'].includes(type)) continue;
    const d = await run('nmcli', ['-t', '-f', 'GENERAL.HWADDR,IP4.ADDRESS,IP4.GATEWAY,IP4.DNS', 'device', 'show', name]);
    const info = { name, type, state, connection: connection || '', mac: '', ipv4: [], gateway: '', dns: [], method: '' };
    for (const l of d.out.split('\n').filter(Boolean)) {
      const k = l.slice(0, l.indexOf(':')); const v = l.slice(l.indexOf(':') + 1).replace(/\\:/g, ':');
      if (k === 'GENERAL.HWADDR') info.mac = v;
      else if (k.startsWith('IP4.ADDRESS')) info.ipv4.push(v);
      else if (k === 'IP4.GATEWAY') info.gateway = v;
      else if (k.startsWith('IP4.DNS')) info.dns.push(v);
    }
    if (info.connection) {
      const m = await run('nmcli', ['-g', 'ipv4.method', 'connection', 'show', info.connection]);
      info.method = m.out.trim() === 'manual' ? 'static' : 'dhcp';
    }
    list.push(info);
  }
  return list;
}

async function linuxScan() {
  const r = await run('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', '--rescan', 'auto'], 30000);
  if (!r.ok) throw new Error('Recherche Wi-Fi impossible : ' + r.err.trim());
  const seen = new Map();
  for (const line of r.out.split('\n').filter(Boolean)) {
    const [inUse, ssid, signal, security] = splitT(line);
    if (!ssid) continue;
    const n = { ssid, signal: Number(signal) || 0, security: security === '--' ? '' : security, inUse: inUse === '*' };
    const old = seen.get(ssid);
    if (!old || n.signal > old.signal || n.inUse) seen.set(ssid, { ...n, inUse: n.inUse || (old && old.inUse) || false });
  }
  return [...seen.values()].sort((a, b) => b.inUse - a.inUse || b.signal - a.signal);
}

async function linuxConnect(ssid, password) {
  const args = ['device', 'wifi', 'connect', ssid];
  if (password) args.push('password', password);
  const r = await run('nmcli', args, 45000);
  if (!r.ok) throw new Error((r.err || r.out).trim() || 'Connexion impossible');
  return { message: `Connecté à « ${ssid} »` };
}

async function linuxDisconnect(iface) {
  let dev = iface;
  if (!dev) { const l = (await linuxIfaces()).find(i => i.type === 'wifi' && i.connection); if (!l) return { message: 'Aucun Wi-Fi connecté' }; dev = l.name; }
  const r = await run('nmcli', ['device', 'disconnect', dev]);
  if (!r.ok) throw new Error(r.err.trim() || 'Déconnexion impossible');
  return { message: `${dev} déconnecté` };
}

async function linuxSetIp(b) {
  const ifaces = await linuxIfaces();
  const it = ifaces.find(i => i.name === b.iface);
  if (!it) throw new Error('Interface inconnue');
  let con = it.connection;
  if (!con) {
    if (it.type !== 'ethernet') throw new Error('Connecte d\'abord ce Wi-Fi, puis règle son IP.');
    con = 'NovaOS ' + it.name;
    const c = await run('nmcli', ['connection', 'add', 'type', 'ethernet', 'ifname', it.name, 'con-name', con]);
    if (!c.ok) throw new Error(c.err.trim());
  }
  const args = b.mode === 'static'
    ? ['connection', 'modify', con, 'ipv4.method', 'manual', 'ipv4.addresses', `${b.ip}/${b.prefix}`, 'ipv4.gateway', b.gw || '', 'ipv4.dns', b.dns.join(' ')]
    : ['connection', 'modify', con, 'ipv4.method', 'auto', 'ipv4.addresses', '', 'ipv4.gateway', '', 'ipv4.dns', ''];
  const m = await run('nmcli', args);
  if (!m.ok) throw new Error(m.err.trim() || 'Modification refusée');
  const up = await run('nmcli', ['connection', 'up', con], 45000);
  if (!up.ok) throw new Error(up.err.trim() || 'Activation impossible');
  return { message: b.mode === 'static' ? `${it.name} : ${b.ip}/${b.prefix}` : `${it.name} : DHCP` };
}

/* ---------- Windows (netsh / PowerShell) ---------- */
async function winIfaces() {
  const ps = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-NetAdapter | ForEach-Object { $c = Get-NetIPConfiguration -InterfaceIndex $_.ifIndex -ErrorAction SilentlyContinue; $i = Get-NetIPInterface -InterfaceIndex $_.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue; [pscustomobject]@{ name=$_.Name; desc=$_.InterfaceDescription; media=[string]$_.PhysicalMediaType; status=[string]$_.Status; mac=$_.MacAddress; ipv4=@($c.IPv4Address | ForEach-Object { $_.IPAddress + "/" + $_.PrefixLength }); gateway=[string]($c.IPv4DefaultGateway.NextHop | Select-Object -First 1); dns=@($c.DNSServer | Where-Object AddressFamily -eq 2 | ForEach-Object { $_.ServerAddresses }); dhcp=[string]$i.Dhcp } } | ConvertTo-Json -Depth 4';
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps]);
  if (!r.ok) throw new Error('Lecture des cartes réseau impossible');
  let arr = []; try { arr = JSON.parse(r.out || '[]'); } catch { }
  if (!Array.isArray(arr)) arr = [arr];
  const wlan = await run('netsh', ['wlan', 'show', 'interfaces']);
  const ssidNow = (wlan.out.match(/^\s*SSID\s*:\s*(.+)$/m) || [])[1] || '';
  return arr.filter(Boolean).map(a => {
    const wifi = /802\.11|wireless|wi-?fi/i.test(a.media + ' ' + a.desc);
    return {
      name: a.name, type: wifi ? 'wifi' : 'ethernet', state: a.status === 'Up' ? 'connecté' : 'déconnecté',
      connection: wifi ? ssidNow.trim() : (a.status === 'Up' ? 'Câble' : ''), mac: (a.mac || '').replace(/-/g, ':').toLowerCase(),
      ipv4: (a.ipv4 || []).filter(Boolean), gateway: a.gateway || '', dns: (a.dns || []).filter(Boolean), method: a.dhcp === 'Enabled' ? 'dhcp' : 'static'
    };
  });
}

async function winScan() {
  const r = await run('netsh', ['wlan', 'show', 'networks', 'mode=bssid']);
  if (!r.ok) throw new Error('Aucune carte Wi-Fi ou service WLAN arrêté');
  const cur = ((await run('netsh', ['wlan', 'show', 'interfaces'])).out.match(/^\s*SSID\s*:\s*(.+)$/m) || [])[1];
  const nets = []; let n = null;
  for (const line of r.out.split(/\r?\n/)) {
    let m;
    if ((m = line.match(/^SSID \d+\s*:\s*(.*)$/))) { n = { ssid: m[1].trim(), signal: 0, security: '', inUse: false }; if (n.ssid) nets.push(n); continue; }
    if (!n) continue;
    if ((m = line.match(/^\s*(Authentification|Authentication)\s*:\s*(.+)$/))) n.security = /ouvert|open/i.test(m[2]) ? '' : m[2].trim();
    else if ((m = line.match(/^\s*Signal\s*:\s*(\d+)\s*%/))) n.signal = Math.max(n.signal, Number(m[1]));
  }
  nets.forEach(x => { x.inUse = !!cur && x.ssid === cur.trim(); });
  return nets.sort((a, b) => b.inUse - a.inUse || b.signal - a.signal);
}

const xml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
async function winConnect(ssid, password) {
  const sec = password
    ? `<authEncryption><authentication>WPA2PSK</authentication><encryption>AES</encryption><useOneX>false</useOneX></authEncryption><sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xml(password)}</keyMaterial></sharedKey>`
    : '<authEncryption><authentication>open</authentication><encryption>none</encryption><useOneX>false</useOneX></authEncryption>';
  const profile = `<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${xml(ssid)}</name><SSIDConfig><SSID><name>${xml(ssid)}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security>${sec}</security></MSM></WLANProfile>`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-wifi-'));
  const file = path.join(dir, 'profil.xml');
  try {
    fs.writeFileSync(file, profile, { mode: 0o600 });
    const a = await run('netsh', ['wlan', 'add', 'profile', `filename=${file}`, 'user=current']);
    if (!a.ok) throw new Error('Profil Wi-Fi refusé : ' + (a.out || a.err).trim());
  } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { } }
  const c = await run('netsh', ['wlan', 'connect', `name=${ssid}`, `ssid=${ssid}`]);
  if (!c.ok) throw new Error((c.out || c.err).trim() || 'Connexion impossible');
  return { message: `Connexion à « ${ssid} » demandée` };
}

async function winDisconnect() {
  const r = await run('netsh', ['wlan', 'disconnect']);
  if (!r.ok) throw new Error((r.out || r.err).trim());
  return { message: 'Wi-Fi déconnecté' };
}

// Changer l'IP demande les droits administrateur : on lance netsh élevé (fenêtre UAC).
async function winSetIp(b) {
  const it = (await winIfaces()).find(i => i.name === b.iface);
  if (!it) throw new Error('Interface inconnue');
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  const name = `name=${it.name}`;
  const steps = b.mode === 'static'
    ? [['interface', 'ipv4', 'set', 'address', name, 'static', b.ip, prefixToMask(b.prefix), ...(b.gw ? [b.gw] : [])],
      ['interface', 'ipv4', 'set', 'dnsservers', name, 'static', b.dns[0] || 'none', 'primary'],
      ...b.dns.slice(1).map((d, i) => ['interface', 'ipv4', 'add', 'dnsservers', name, d, `index=${i + 2}`])]
    : [['interface', 'ipv4', 'set', 'address', name, 'dhcp'], ['interface', 'ipv4', 'set', 'dnsservers', name, 'dhcp']];
  // Chaque argument est validé (IP par regex, nom = interface existante) puis cité pour PowerShell.
  const ps = steps.map(a => `Start-Process netsh -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList @(${a.map(x => q(/\s/.test(x) ? `"${x}"` : x)).join(',')})`).join('; ');
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], 120000);
  if (!r.ok) throw new Error('Modification annulée (autorisation administrateur refusée ?)');
  return { message: (b.mode === 'static' ? `${it.name} : ${b.ip}/${b.prefix}` : `${it.name} : DHCP`) + ' (confirmation Windows demandée)' };
}

function prefixToMask(p) {
  const m = p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
  return [24, 16, 8, 0].map(s => (m >>> s) & 255).join('.');
}

/* ---------- routeur ---------- */
const PATHS = ['/api/net/ifaces', '/api/net/wifi/scan', '/api/net/wifi/connect', '/api/net/wifi/disconnect', '/api/net/ip'];

async function handle(p, req, res, { send, readBody, DEMO }) {
  if (!PATHS.includes(p)) return false;
  try {
    if (p === '/api/net/ifaces') return send(res, 200, { platform: process.platform, demo: DEMO, ifaces: DEMO ? demo.ifaces : WIN ? await winIfaces() : await linuxIfaces() }), true;
    if (p === '/api/net/wifi/scan') return send(res, 200, { networks: DEMO ? demo.wifi : WIN ? await winScan() : await linuxScan() }), true;
    if (req.method !== 'POST') return send(res, 405, { error: 'POST attendu' }), true;
    const b = await readBody(req);
    if (p === '/api/net/wifi/connect') {
      const ssid = b.ssid, password = b.password == null ? '' : b.password;
      if (!validSsid(ssid)) return send(res, 400, { error: 'Nom de réseau (SSID) invalide' }), true;
      if (!validPass(password)) return send(res, 400, { error: 'Mot de passe Wi-Fi invalide (8 à 63 caractères)' }), true;
      if (DEMO) { demo.wifi.forEach(n => { n.inUse = n.ssid === ssid; }); demo.ifaces[1].connection = ssid; return send(res, 200, { ok: true, message: `Connecté à « ${ssid} » (démo)` }), true; }
      return send(res, 200, { ok: true, ...(WIN ? await winConnect(ssid, password) : await linuxConnect(ssid, password)) }), true;
    }
    if (p === '/api/net/wifi/disconnect') {
      const iface = b.iface ? String(b.iface) : '';
      if (iface && !IFACE.test(iface)) return send(res, 400, { error: 'Interface invalide' }), true;
      if (DEMO) { demo.wifi.forEach(n => { n.inUse = false; }); demo.ifaces[1].connection = ''; return send(res, 200, { ok: true, message: 'Wi-Fi déconnecté (démo)' }), true; }
      return send(res, 200, { ok: true, ...(WIN ? await winDisconnect() : await linuxDisconnect(iface)) }), true;
    }
    if (p === '/api/net/ip') {
      const iface = String(b.iface || ''); const mode = b.mode === 'static' ? 'static' : b.mode === 'dhcp' ? 'dhcp' : null;
      if (!IFACE.test(iface) || !mode) return send(res, 400, { error: 'Interface ou mode invalide' }), true;
      const cfg = { iface, mode, ip: '', prefix: 0, gw: '', dns: [] };
      if (mode === 'static') {
        cfg.ip = String(b.ip || '').trim(); cfg.prefix = Number(b.prefix); cfg.gw = String(b.gw || '').trim();
        cfg.dns = (Array.isArray(b.dns) ? b.dns : String(b.dns || '').split(/[\s,;]+/)).map(s => String(s).trim()).filter(Boolean);
        if (!IPV4.test(cfg.ip)) return send(res, 400, { error: 'Adresse IP invalide' }), true;
        if (!Number.isInteger(cfg.prefix) || cfg.prefix < 1 || cfg.prefix > 32) return send(res, 400, { error: 'Préfixe invalide (1 à 32)' }), true;
        if (cfg.gw && !IPV4.test(cfg.gw)) return send(res, 400, { error: 'Passerelle invalide' }), true;
        if (cfg.dns.length > 3 || cfg.dns.some(d => !IPV4.test(d))) return send(res, 400, { error: 'DNS invalide (3 adresses IPv4 au plus)' }), true;
      }
      if (DEMO) {
        const it = demo.ifaces.find(i => i.name === iface); if (!it) return send(res, 400, { error: 'Interface inconnue' }), true;
        Object.assign(it, mode === 'static' ? { method: 'static', ipv4: [`${cfg.ip}/${cfg.prefix}`], gateway: cfg.gw, dns: cfg.dns } : { method: 'dhcp' });
        return send(res, 200, { ok: true, message: 'Réglage appliqué (démo)' }), true;
      }
      return send(res, 200, { ok: true, ...(WIN ? await winSetIp(cfg) : await linuxSetIp(cfg)) }), true;
    }
  } catch (e) {
    return send(res, 500, { error: e.message || String(e) }), true;
  }
  return false;
}

module.exports = { handle, _test: { splitT, prefixToMask, IPV4, validSsid, validPass } };
