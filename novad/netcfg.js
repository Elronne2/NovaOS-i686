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
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const WIN = process.platform === 'win32';
const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
// Tout sauf ce que Windows interdit dans un nom de carte : apostrophes, « & », « + »… sont permis.
// Le nom est ensuite comparé aux cartes existantes, et jamais recopié dans une commande élevée.
const IFACE = /^[^\u0000-\u001f\\/:*?"<>|]{1,256}$/u;
const T = { poll: 1500, wait: 25000 }; // attente de la connexion Wi-Fi sous Windows (ms)
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fail = (msg, status = 500) => Object.assign(new Error(msg), { status });

// Les outils Windows écrivent dans la page de code de la console (850 en français), pas en UTF-8.
const CP850 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜø£Ø×ƒáíóúñÑªº¿®¬½¼¡«»░▒▓│┤ÁÂÀ©╣║╗╝¢¥┐└┴┬├─┼ãÃ╚╔╩╦╠═╬¤ðÐÊËÈıÍÎÏ┘┌█▄¦Ì▀ÓßÔÒõÕµþÞÚÛÙýÝ¯´\u00ad±‗¾¶§÷¸°¨·¹³²■\u00a0';
function decode(buf) {
  if (!Buffer.isBuffer(buf)) buf = Buffer.from(String(buf || ''));
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { }
  return WIN ? Array.from(buf, c => c < 128 ? String.fromCharCode(c) : CP850[c - 128]).join('') : buf.toString('utf8');
}

// Ne renvoie JAMAIS err.message : Node y recopie toute la ligne de commande, mot de passe Wi-Fi compris.
function run(cmd, args, timeout = 20000) {
  // nmcli : sortie en anglais (stable à analyser) mais en UTF-8, sinon les accents deviennent « ? »
  const env = WIN ? process.env : { ...process.env, LC_ALL: 'C.UTF-8', LANGUAGE: '' };
  return new Promise(resolve => {
    execFile(cmd, args, { windowsHide: true, timeout, maxBuffer: 4 << 20, encoding: 'buffer', env }, (e, stdout, stderr) => {
      const missing = !!e && e.code === 'ENOENT', timedOut = !!e && !!e.killed;
      const err = missing ? `${cmd} est introuvable sur ce système` : timedOut ? 'Délai dépassé, pas de réponse du système' : decode(stderr).trim();
      resolve({ ok: !e, code: e ? (Number.isInteger(e.code) ? e.code : -1) : 0, out: decode(stdout), err, missing, timedOut });
    });
  });
}

function validSsid(s) { return typeof s === 'string' && Buffer.byteLength(s, 'utf8') >= 1 && Buffer.byteLength(s, 'utf8') <= 32 && !/[\u0000-\u001f]/.test(s); }
const isRawKey = p => /^[0-9a-f]{64}$/i.test(p); // clé WPA brute, au lieu d'une phrase
function validPass(p) { return p === '' || (typeof p === 'string' && (isRawKey(p) || (p.length >= 8 && Buffer.byteLength(p, 'utf8') <= 63)) && !/[\u0000-\u001f]/.test(p)); }

const ipNum = ip => ip.split('.').reduce((n, o) => n * 256 + Number(o), 0);
const numIp = n => [24, 16, 8, 0].map(s => (n >>> s) & 255).join('.');
const maskNum = p => p === 0 ? 0 : (0xffffffff << (32 - p)) >>> 0;
const prefixToMask = p => numIp(maskNum(p));

// Renvoie un message d'erreur, ou '' si la configuration IP fixe se tient.
function checkIp({ ip, prefix, gw, dns }) {
  const unusable = a => { const o = Number(a.split('.')[0]); return o === 0 || o >= 224; };
  if (!IPV4.test(ip)) return 'Adresse IP invalide';
  if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) return 'Préfixe invalide (1 à 32)';
  if (gw && !IPV4.test(gw)) return 'Passerelle invalide';
  if (dns.length > 3 || dns.some(d => !IPV4.test(d) || unusable(d))) return 'DNS invalide (3 adresses IPv4 au plus)';
  if (unusable(ip) || ip.startsWith('127.')) return `${ip} est une adresse réservée : elle ne peut pas être donnée à une carte`;
  const mask = maskNum(prefix), net = (ipNum(ip) & mask) >>> 0, last = (net | ~mask) >>> 0;
  const edge = a => prefix <= 30 && (ipNum(a) === net || ipNum(a) === last);
  if (edge(ip)) return `${ip} est l'adresse ${ipNum(ip) === net ? 'du réseau' : 'de diffusion'} de ${numIp(net)}/${prefix} : choisis-en une autre`;
  if (gw && gw === ip) return "La passerelle doit être différente de l'adresse IP (c'est en général celle de la box)";
  // /32 : une passerelle hors réseau est normale (serveurs loués)
  if (gw && prefix < 32 && ((ipNum(gw) & mask) >>> 0) !== net) return `La passerelle ${gw} n'est pas dans le réseau ${numIp(net)}/${prefix} de l'adresse ${ip}`;
  if (gw && edge(gw)) return `La passerelle ${gw} n'est pas une adresse utilisable dans ${numIp(net)}/${prefix}`;
  return '';
}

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

const NM_STATES = { connected: 'connecté', disconnected: 'déconnecté', unavailable: 'indisponible', unmanaged: 'non géré', connecting: 'connexion en cours', deactivating: 'déconnexion en cours' };
function nmError(r, fallback) {
  const t = r.err || r.out.trim();
  if (r.missing) return "NetworkManager (nmcli) n'est pas installé";
  if (r.timedOut) return t;
  if (/NetworkManager is not running/i.test(t)) return "NetworkManager n'est pas démarré";
  if (/Secrets were required|\.psk: property is invalid|\.wep-key\d?: property is invalid/i.test(t)) return 'Mot de passe Wi-Fi incorrect ou manquant';
  if (/No network with SSID/i.test(t)) return 'Réseau Wi-Fi introuvable (hors de portée ?)';
  if (/No Wi-Fi device found/i.test(t)) return 'Aucune carte Wi-Fi';
  if (/Insufficient privileges|not authorized/i.test(t)) return 'Droits insuffisants pour modifier le réseau';
  if (/IP configuration could not be reserved/i.test(t)) return "Aucune adresse IP reçue : le réseau n'a pas de serveur DHCP qui répond";
  if (/Timeout \d+ sec expired|Timeout expired/i.test(t)) return 'Délai dépassé, le réseau ne répond pas';
  return t.replace(/^Error:\s*/i, '') || fallback;
}

async function linuxIfaces() {
  const r = await run('nmcli', ['-t', '-f', 'DEVICE,TYPE,STATE,CONNECTION', 'device']);
  if (!r.ok) throw new Error('Lecture des cartes réseau impossible : ' + nmError(r, 'erreur de nmcli'));
  const list = [];
  for (const line of r.out.split('\n').filter(Boolean)) {
    const [name, type, state, connection] = splitT(line);
    if (!['ethernet', 'wifi'].includes(type)) continue;
    const d = await run('nmcli', ['-t', '-f', 'GENERAL.HWADDR,GENERAL.CON-UUID,IP4.ADDRESS,IP4.GATEWAY,IP4.DNS,IP6.ADDRESS', 'device', 'show', name]);
    const info = { name, type, state: NM_STATES[state.split(' ')[0]] || state, connection: connection || '', uuid: '', mac: '', ipv4: [], ipv6: [], gateway: '', dns: [], method: '' };
    for (const l of d.out.split('\n').filter(Boolean)) {
      const k = l.slice(0, l.indexOf(':')); let v = l.slice(l.indexOf(':') + 1).replace(/\\:/g, ':');
      if (v === '--') v = '';
      if (!v) continue;
      if (k === 'GENERAL.HWADDR') info.mac = v;
      else if (k === 'GENERAL.CON-UUID') info.uuid = v;
      else if (k.startsWith('IP4.ADDRESS')) info.ipv4.push(v);
      else if (k.startsWith('IP6.ADDRESS')) info.ipv6.push(v);
      else if (k === 'IP4.GATEWAY') info.gateway = v;
      else if (k.startsWith('IP4.DNS')) info.dns.push(v);
    }
    if (info.connection) {
      const m = await run('nmcli', ['-g', 'ipv4.method', 'connection', 'show', ...conRef(info)]);
      info.method = m.out.trim() === 'manual' ? 'static' : 'dhcp';
    }
    list.push(info);
  }
  return list;
}
// Deux profils peuvent porter le même nom : on vise l'UUID.
const conRef = i => i.uuid ? ['uuid', i.uuid] : ['id', i.connection];

async function linuxScan() {
  const r = await run('nmcli', ['-t', '-f', 'IN-USE,SSID,SIGNAL,SECURITY', 'device', 'wifi', 'list', '--rescan', 'auto'], 30000);
  if (!r.ok) throw new Error('Recherche Wi-Fi impossible : ' + nmError(r, 'erreur de nmcli'));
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
  const profiles = async () => (await run('nmcli', ['-t', '-f', 'UUID,TYPE,NAME', 'connection', 'show'])).out.split('\n').filter(Boolean).map(splitT);
  const before = new Set((await profiles()).map(c => c[0]));
  const args = ['-w', '40', 'device', 'wifi', 'connect', ssid];
  if (password) args.push('password', password);
  let r = await run('nmcli', args, 45000);
  if (!r.ok && /No network with SSID/i.test(r.err)) r = await run('nmcli', [...args, 'hidden', 'yes'], 45000); // réseau masqué
  if (!r.ok) {
    // Ne pas garder un profil tout neuf avec un mauvais mot de passe : il se relancerait tout seul.
    if (before.size) for (const [uuid, type, name] of await profiles()) {
      if (!before.has(uuid) && /wireless|wifi/.test(type) && name.startsWith(ssid)) await run('nmcli', ['connection', 'delete', 'uuid', uuid]);
    }
    throw new Error(`Connexion à « ${ssid} » impossible : ${nmError(r, 'erreur inconnue')}`);
  }
  return { message: `Connecté à « ${ssid} »` };
}

async function linuxDisconnect(iface) {
  const wifi = (await linuxIfaces()).filter(i => i.type === 'wifi');
  const it = iface ? wifi.find(i => i.name === iface) : wifi.find(i => i.connection);
  if (!it) { if (iface) throw fail('Carte Wi-Fi inconnue', 400); return { message: 'Aucun Wi-Fi connecté' }; }
  const r = await run('nmcli', ['device', 'disconnect', it.name]);
  if (!r.ok) throw new Error(nmError(r, 'Déconnexion impossible'));
  return { message: `${it.name} déconnecté` };
}

async function linuxSetIp(b) {
  const ifaces = await linuxIfaces();
  const it = ifaces.find(i => i.name === b.iface);
  if (!it) throw fail('Interface inconnue', 400);
  let con = conRef(it);
  if (!it.connection) {
    if (it.type !== 'ethernet') throw fail('Connecte d\'abord ce Wi-Fi, puis règle son IP.', 400);
    const name = 'NovaOS ' + it.name; con = ['id', name];
    // Câble débranché : réutiliser le profil déjà créé, sinon chaque essai en ajoute un de plus
    if (!(await run('nmcli', ['-g', 'connection.uuid', 'connection', 'show', ...con])).ok) {
      const c = await run('nmcli', ['connection', 'add', 'type', 'ethernet', 'ifname', it.name, 'con-name', name]);
      if (!c.ok) throw new Error(nmError(c, 'Création du profil impossible'));
    }
  }
  const args = b.mode === 'static'
    ? ['connection', 'modify', ...con, 'ipv4.method', 'manual', 'ipv4.addresses', `${b.ip}/${b.prefix}`, 'ipv4.gateway', b.gw || '', 'ipv4.dns', b.dns.join(' ')]
    : ['connection', 'modify', ...con, 'ipv4.method', 'auto', 'ipv4.addresses', '', 'ipv4.gateway', '', 'ipv4.dns', ''];
  const m = await run('nmcli', args);
  if (!m.ok) throw new Error(nmError(m, 'Modification refusée'));
  const what = b.mode === 'static' ? `${it.name} : ${b.ip}/${b.prefix}` : `${it.name} : DHCP`;
  if (it.state === 'indisponible') return { message: `${what} (enregistré, appliqué dès que le câble sera branché)` };
  const up = await run('nmcli', ['-w', '40', 'connection', 'up', ...con], 45000);
  if (!up.ok) throw new Error(`Réglage enregistré mais pas activé : ${nmError(up, 'activation impossible')}`);
  return { message: what };
}

/* ---------- Windows (netsh / PowerShell) ---------- */
const PS_HEAD = "$ProgressPreference='SilentlyContinue'; try { [Console]::OutputEncoding=[Text.Encoding]::UTF8 } catch { }; ";
const list = v => v == null ? [] : Array.isArray(v) ? v : Array.isArray(v.value) ? v.value : [v]; // PowerShell 5.1 aplatit ou emballe les tableaux
async function psJson(script, what) {
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_HEAD + script], 45000);
  const bad = why => new Error(`${what} impossible${why ? ' : ' + why : ''}`);
  if (!r.ok) throw bad(r.missing || r.timedOut ? r.err : 'PowerShell a renvoyé une erreur');
  try { return list(JSON.parse(r.out.replace(/^\uFEFF/, '').trim() || '[]')); } catch { throw bad('réponse de Windows illisible'); }
}
// Lecture par netsh dans une console passée en UTF-8. Les commandes sont des constantes, jamais une saisie.
const SHOW_IF = 'wlan show interfaces', SHOW_NETS = 'wlan show networks mode=bssid', SHOW_PROFILES = 'wlan show profiles';
const netshRead = cmds => psJson('$r=@(); ' + cmds.map(c => `$o=@(& netsh.exe ${c}) -join [char]10; $r+=[pscustomobject]@{code=$LASTEXITCODE;out=$o}; `).join('') + 'ConvertTo-Json -InputObject $r -Compress', 'Lecture du Wi-Fi');

const pair = line => { const m = line.match(/^\s*([^:]+?)\s*:(?:\s(.*))?$/); return m && { k: m[1], v: (m[2] || '').trim() }; };
// Un bloc par carte. On se repère au GUID et aux « % », pas aux libellés, que Windows traduit.
function parseWlanIfaces(text) {
  return text.split(/\r?\n\s*\r?\n/).map(b => b.split(/\r?\n/).map(pair).filter(Boolean)).map(ps => {
    const g = ps.findIndex(p => /^\{?[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\}?$/i.test(p.v));
    if (g < 0) return null;
    const get = re => (ps.find(p => re.test(p.k)) || { v: '' }).v;
    const state = get(/^([ée]tat|state)$/i), ssid = get(/^SSID$/i);
    return {
      name: ps[Math.max(0, g - 2)].v, guid: ps[g].v.replace(/[{}]/g, '').toLowerCase(), ssid, values: ps.map(p => p.v),
      connected: state ? /^connect(é|e|ed)$/i.test(state) : !!ssid && ps.some(p => /^\d+\s*%$/.test(p.v))
    };
  }).filter(Boolean);
}
function parseWlanNetworks(text) {
  const nets = new Map(); let n = null, rank = 0;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^SSID \d+\s*:(?:\s(.*))?$/);
    if (h) { n = { ssid: (h[1] || '').trim(), signal: 0, auth: '', cipher: '' }; rank = 0; if (n.ssid) { const o = nets.get(n.ssid); if (o) n = o; else nets.set(n.ssid, n); } continue; }
    const p = n && pair(line); if (!p) continue;
    // Ordre fixe sous chaque SSID : type de réseau, authentification, chiffrement, puis les bornes
    rank++;
    if (rank === 2 && !n.auth) n.auth = p.v;
    else if (rank === 3 && !n.cipher) n.cipher = p.v;
    else if (/^\d{1,3}\s*%$/.test(p.v)) n.signal = Math.max(n.signal, parseInt(p.v, 10));
  }
  return [...nets.values()].map(x => {
    const wep = /WEP/i.test(x.cipher);
    // « Ouvert », « Ouvrir » (sic, Windows français), « Open », « Offen »… : on cherche plutôt les sigles, jamais traduits
    const open = !!x.auth && !wep && !/WPA|OWE|enhanced|amélior|802\.1X|shared|partag/i.test(x.auth);
    return { ...x, security: open ? '' : wep ? 'WEP' : x.auth || 'inconnue' };
  });
}
function wlanError(text, fallback) {
  if (/privacy-location|autorisation[^.]*(emplacement|localisation)|location permission/i.test(text)) return 'Windows bloque le Wi-Fi tant que la localisation est coupée : active-la dans Paramètres > Confidentialité > Localisation';
  if (/wlansvc/i.test(text)) return 'Le service Wi-Fi de Windows (wlansvc) est arrêté';
  if (/état approprié|etat approprié|correct state/i.test(text)) return 'Le Wi-Fi est éteint (mode avion ?)';
  return text.trim().replace(/\s+/g, ' ') || fallback;
}

async function winIfaces() {
  const ps = 'ConvertTo-Json -Depth 4 -InputObject @(Get-NetAdapter | ForEach-Object { $a = $_; $c = Get-NetIPConfiguration -InterfaceIndex $a.ifIndex -ErrorAction SilentlyContinue; $i = Get-NetIPInterface -InterfaceIndex $a.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue; [pscustomobject]@{ index=[int]$a.ifIndex; guid=[string]$a.InterfaceGuid; name=$a.Name; desc=$a.InterfaceDescription; media=[string]$a.PhysicalMediaType; status=[string]$a.Status; mac=$a.MacAddress; ipv4=@($c.IPv4Address | ForEach-Object { [string]$_.IPAddress + "/" + $_.PrefixLength }); ipv6=@($c.IPv6Address | ForEach-Object { [string]$_.IPAddress + "/" + $_.PrefixLength }); gateway=[string]($c.IPv4DefaultGateway.NextHop | Select-Object -First 1); dns=@($c.DNSServer | ForEach-Object { $_.ServerAddresses }); dhcp=[string]$i.Dhcp } })';
  const [arr, wl] = await Promise.all([psJson(ps, 'Lecture des cartes réseau'), netshRead([SHOW_IF]).catch(() => [])]);
  const wlan = parseWlanIfaces((wl[0] && wl[0].out) || '');
  return arr.filter(a => a && a.name && !/bluetooth|wi-?fi direct/i.test(a.media + ' ' + a.desc)).map(a => {
    const wifi = /802\.11|wireless|wi-?fi/i.test(a.media + ' ' + a.desc);
    const up = a.status === 'Up';
    const w = wlan.find(x => x.guid === String(a.guid || '').replace(/[{}]/g, '').toLowerCase()) || wlan.find(x => x.name === a.name);
    return {
      name: a.name, index: a.index, type: wifi ? 'wifi' : 'ethernet', state: up ? 'connecté' : a.status === 'Disabled' ? 'désactivé' : 'déconnecté',
      connection: !up ? '' : wifi ? (w ? w.ssid : '') : 'Câble', mac: (a.mac || '').replace(/-/g, ':').toLowerCase(),
      // Carte sans adresse : PowerShell produit « / », à écarter
      ipv4: list(a.ipv4).filter(x => IPV4.test(String(x).split('/')[0])), ipv6: list(a.ipv6).filter(x => /^[0-9a-f:.]*:[^/]*\/\d+$/i.test(x)),
      gateway: IPV4.test(a.gateway) ? a.gateway : '', dns: list(a.dns).filter(x => IPV4.test(x)),
      method: a.dhcp === 'Enabled' ? 'dhcp' : a.dhcp === 'Disabled' ? 'static' : ''
    };
  });
}

async function winScan() {
  const [ifs, r] = await netshRead([SHOW_IF, SHOW_NETS]);
  if (!r || r.code) throw new Error('Recherche Wi-Fi impossible : ' + wlanError((r && r.out) || '', 'aucune carte Wi-Fi ou service arrêté'));
  const cur = new Set(parseWlanIfaces(ifs.out || '').filter(i => i.connected).map(i => i.ssid));
  return parseWlanNetworks(r.out || '').map(({ ssid, signal, security }) => ({ ssid, signal, security, inUse: cur.has(ssid) }))
    .sort((a, b) => b.inUse - a.inUse || b.signal - a.signal);
}

const xml = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
// Nom du profil = SSID, sauf caractères que netsh interprète (« * » viserait tous les profils)
function profileName(ssid) {
  if (!/["*?=\\<>|%]|^\s|\s$/.test(ssid)) return ssid;
  return `NovaOS ${ssid.replace(/["*?=\\<>|%]/g, '_').trim()} ${crypto.createHash('sha256').update(ssid).digest('hex').slice(0, 8)}`;
}
function wifiProfile(name, ssid, password, { auth, enc, hidden }) {
  const key = auth === 'open' || auth === 'OWE' ? '' : `<sharedKey><keyType>${isRawKey(password) ? 'networkKey' : 'passPhrase'}</keyType><protected>false</protected><keyMaterial>${xml(password)}</keyMaterial></sharedKey>`;
  return `<?xml version="1.0" encoding="UTF-8"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${xml(name)}</name>`
    + `<SSIDConfig><SSID><hex>${Buffer.from(ssid, 'utf8').toString('hex').toUpperCase()}</hex><name>${xml(ssid)}</name></SSID>${hidden ? '<nonBroadcast>true</nonBroadcast>' : ''}</SSIDConfig>`
    + `<connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security><authEncryption><authentication>${auth}</authentication><encryption>${enc}</encryption><useOneX>false</useOneX></authEncryption>${key}</security></MSM></WLANProfile>`;
}
function wifiSecurities(net, password) {
  const a = net ? net.auth : '', enc = net && /TKIP/i.test(net.cipher) ? 'TKIP' : 'AES';
  if (net && net.security === 'WEP') throw fail('Réseau en WEP : ce chiffrement périmé n\'est pas pris en charge', 400);
  if (/entreprise|enterprise|802\.1X/i.test(a)) throw fail('Réseau d\'entreprise (identifiant et mot de passe) : connecte-toi depuis les paramètres de Windows', 400);
  if (/OWE|enhanced|amélior/i.test(a)) return [{ auth: 'OWE', enc: 'AES' }];
  if (net ? !net.security : !password) return [{ auth: 'open', enc: 'none' }];
  if (!password) throw fail('Ce réseau est protégé : saisis son mot de passe', 400);
  if (/WPA3/i.test(a)) return [{ auth: 'WPA3SAE', enc: 'AES' }, { auth: 'WPA2PSK', enc: 'AES' }]; // carte sans WPA3 : box en mode mixte
  if (/WPA(?!2)/i.test(a)) return [{ auth: 'WPAPSK', enc }];
  return [{ auth: 'WPA2PSK', enc }];
}

// Efface un dossier temporaire (le profil contient le mot de passe en clair). fs.rmSync est évité :
// certaines versions de Node ne suppriment rien, sans erreur, si le chemin a un accent (C:\Users\Éloïse).
async function wipe(dir) {
  for (let i = 0; i < 6; i++) {
    try {
      for (const f of fs.readdirSync(dir)) { const p = path.join(dir, f); fs.writeFileSync(p, ''); fs.unlinkSync(p); }
      fs.rmdirSync(dir); return true;
    } catch (e) { if (e.code === 'ENOENT') return true; await sleep(100); } // antivirus qui tient le fichier
  }
  return false;
}
async function wipeStale() { // restes d'un arrêt brutal
  try {
    for (const f of fs.readdirSync(os.tmpdir()).filter(f => f.startsWith('nova-wifi-'))) {
      const d = path.join(os.tmpdir(), f);
      if (Date.now() - fs.statSync(d).mtimeMs > 5 * 60000) await wipe(d);
    }
  } catch { }
}

// true : connecté ; false : échec ; null : Windows ne permet pas de le savoir
async function winWaitConnected(ssid, name) {
  for (const end = Date.now() + T.wait; Date.now() < end;) {
    await sleep(T.poll);
    const [r] = await netshRead([SHOW_IF]).catch(() => []);
    if (!r || r.code) return null;
    if (parseWlanIfaces(r.out || '').some(i => i.connected && (i.ssid === ssid || i.values.includes(name)))) return true;
  }
  return false;
}

async function winConnect(ssid, password) {
  await wipeStale();
  const [ifs, scan, saved] = await netshRead([SHOW_IF, SHOW_NETS, SHOW_PROFILES]);
  const cards = ifs && !ifs.code ? parseWlanIfaces(ifs.out || '') : [];
  if (ifs && !ifs.code && !cards.length) throw new Error('Aucune carte Wi-Fi sur cet ordinateur');
  const scanned = !!scan && !scan.code;
  const net = scanned ? parseWlanNetworks(scan.out || '').find(n => n.ssid === ssid) : null;
  const on = cards.length > 1 ? [`interface=${cards[0].name}`] : []; // obligatoire dès qu'il y a deux cartes
  const name = profileName(ssid);
  const known = !!saved && (saved.out || '').split(/\r?\n/).map(pair).some(p => p && p.v === name);
  const connect = async () => {
    const c = await run('netsh', ['wlan', 'connect', `name=${name}`, ...on]);
    if (!c.ok) throw new Error(`Connexion à « ${ssid} » impossible : ${wlanError(c.out || c.err, 'refusée par Windows')}`);
    return winWaitConnected(ssid, name);
  };
  const done = up => ({ message: up ? `Connecté à « ${ssid} »` : `Connexion à « ${ssid} » demandée` });

  if (known && !password) { // réseau déjà enregistré : ne pas écraser son mot de passe
    const up = await connect();
    if (up === false) throw new Error(`Connexion à « ${ssid} » impossible : hors de portée, ou mot de passe changé (saisis-le à nouveau)`);
    return done(up);
  }
  const secs = wifiSecurities(net, password);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-wifi-'));
  const file = path.join(dir, 'profil.xml');
  let result, clean;
  try {
    let backup = '';
    if (known) { // clé chiffrée par Windows ; sert à remettre l'ancien profil si le nouveau mot de passe est faux
      await run('netsh', ['wlan', 'export', 'profile', `name=${name}`, `folder=${dir}`]);
      backup = fs.readdirSync(dir).find(f => /\.xml$/i.test(f)) || '';
    }
    let a;
    try {
      add: for (const s of secs) {
        fs.writeFileSync(file, wifiProfile(name, ssid, password, { ...s, hidden: scanned && !net }), { mode: 0o600 });
        for (const user of ['user=current', 'user=all']) { a = await run('netsh', ['wlan', 'add', 'profile', `filename=${file}`, ...on, user]); if (a.ok) break add; }
      }
    } finally { try { fs.writeFileSync(file, ''); fs.unlinkSync(file); } catch { } } // wipe() réessaie plus bas
    if (!a.ok) throw new Error('Profil Wi-Fi refusé par Windows : ' + wlanError(a.out || a.err, 'raison inconnue'));
    let up;
    try {
      up = await connect();
      if (up === false) throw new Error(`Connexion à « ${ssid} » impossible : ${password ? 'mot de passe incorrect, ou signal trop faible' : 'le réseau ne répond pas'}`);
    } catch (e) {
      await run('netsh', ['wlan', 'delete', 'profile', `name=${name}`, ...on]);
      if (backup) await run('netsh', ['wlan', 'add', 'profile', `filename=${path.join(dir, backup)}`, ...on]);
      throw e;
    }
    result = done(up);
  } finally { clean = await wipe(dir); if (!clean) console.error('novad : fichier Wi-Fi temporaire non supprimé : ' + dir); }
  if (!clean) result.message += ` (attention : supprime à la main ${dir}, il peut contenir le mot de passe)`;
  return result;
}

async function winDisconnect(iface) {
  const [r] = await netshRead([SHOW_IF]).catch(() => []);
  const cards = r && !r.code ? parseWlanIfaces(r.out || '') : [];
  if (iface && !cards.some(c => c.name === iface)) throw fail('Carte Wi-Fi inconnue', 400);
  const targets = iface ? [iface] : cards.length > 1 ? cards.filter(c => c.connected).map(c => c.name) : [''];
  if (!targets.length) return { message: 'Aucun Wi-Fi connecté' };
  for (const t of targets) {
    const d = await run('netsh', ['wlan', 'disconnect', ...(t ? [`interface=${t}`] : [])]);
    if (!d.ok) throw new Error('Déconnexion impossible : ' + wlanError(d.out || d.err, 'refusée par Windows'));
  }
  return { message: 'Wi-Fi déconnecté' };
}

// Changer l'IP demande les droits administrateur : UNE seule fenêtre UAC pour toutes les étapes.
// La commande élevée ne contient que des nombres et des IPv4 validées : la carte est visée par son
// numéro, jamais par son nom (PowerShell prend aussi l'apostrophe ’ pour une fin de chaîne).
const UAC_REFUSED = 90, UAC_ERROR = 91;
function elevatedScript(index, b, wasDhcp) {
  const n = `name=${index}`;
  const steps = b.mode === 'static'
    ? [`set address ${n} source=static address=${b.ip} mask=${prefixToMask(b.prefix)}${b.gw ? ` gateway=${b.gw}` : ''}`,
      `set dnsservers ${n} source=static address=${b.dns[0] || 'none'} register=primary validate=no`,
      ...b.dns.slice(1).map((d, i) => `add dnsservers ${n} address=${d} index=${i + 2} validate=no`)]
    // « DHCP déjà activé » est une erreur pour netsh : on saute l'étape
    : [...(wasDhcp ? [] : [`set address ${n} source=dhcp`]), `set dnsservers ${n} source=dhcp`];
  const inner = steps.map(s => `& $env:SystemRoot\\System32\\netsh.exe interface ipv4 ${s}; if ($LASTEXITCODE) { exit ${/ address name/.test(s) ? 11 : 12} }`).join('; ') + '; exit 0';
  return `$s=New-Object Diagnostics.ProcessStartInfo; $s.FileName=$env:SystemRoot+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'; $s.Arguments='-NoProfile -NonInteractive -Command "${inner}"'; $s.Verb='runas'; $s.UseShellExecute=$true; $s.WindowStyle='Hidden'; `
    + `try { $p=[Diagnostics.Process]::Start($s) } catch { if ($_.Exception.GetBaseException().NativeErrorCode -eq 1223) { exit ${UAC_REFUSED} }; exit ${UAC_ERROR} }; $p.WaitForExit(); exit $p.ExitCode`;
}
async function winSetIp(b) {
  const it = (await winIfaces()).find(i => i.name === b.iface);
  if (!it) throw fail('Interface inconnue', 400);
  if (!Number.isInteger(it.index)) throw new Error('Windows ne donne pas le numéro de cette carte');
  const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', elevatedScript(it.index, b, it.method === 'dhcp')], 180000);
  if (r.timedOut || r.missing) throw new Error(r.err);
  if (r.code === UAC_REFUSED) throw fail("Autorisation administrateur refusée : l'adresse IP n'a pas été changée", 403);
  if (r.code === UAC_ERROR) throw new Error("Windows n'a pas pu demander l'autorisation administrateur : rien n'a été changé");
  if (r.code === 11) throw new Error(b.mode === 'static' ? "Windows a refusé cette adresse IP (déjà utilisée, ou carte désactivée ?)" : 'Windows a refusé le passage en DHCP (carte désactivée ?)');
  if (r.code === 12) throw new Error("L'adresse est réglée, mais Windows a refusé les serveurs DNS");
  if (!r.ok) throw new Error('Le changement d\'adresse IP a échoué (code ' + r.code + ')');
  return { message: b.mode === 'static' ? `${it.name} : ${b.ip}/${b.prefix}` : `${it.name} : DHCP` };
}

/* ---------- routeur ---------- */
const PATHS = ['/api/net/ifaces', '/api/net/wifi/scan', '/api/net/wifi/connect', '/api/net/wifi/disconnect', '/api/net/ip'];

async function handle(p, req, res, { send, readBody, DEMO }) {
  if (!PATHS.includes(p)) return false;
  try {
    if (p === '/api/net/ifaces') return send(res, 200, { platform: process.platform, demo: DEMO, ifaces: DEMO ? demo.ifaces : WIN ? await winIfaces() : await linuxIfaces() }), true;
    if (p === '/api/net/wifi/scan') return send(res, 200, { networks: DEMO ? demo.wifi : WIN ? await winScan() : await linuxScan() }), true;
    if (req.method !== 'POST') return send(res, 405, { error: 'POST attendu' }), true;
    const body = await readBody(req), b = body && typeof body === 'object' ? body : {};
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
      return send(res, 200, { ok: true, ...(WIN ? await winDisconnect(iface) : await linuxDisconnect(iface)) }), true;
    }
    if (p === '/api/net/ip') {
      const iface = String(b.iface || ''); const mode = b.mode === 'static' ? 'static' : b.mode === 'dhcp' ? 'dhcp' : null;
      if (!IFACE.test(iface) || !mode) return send(res, 400, { error: 'Interface ou mode invalide' }), true;
      const cfg = { iface, mode, ip: '', prefix: 0, gw: '', dns: [] };
      if (mode === 'static') {
        cfg.ip = String(b.ip || '').trim(); cfg.prefix = Number(b.prefix); cfg.gw = String(b.gw || '').trim();
        const dns = Array.isArray(b.dns) ? b.dns : String(b.dns || '').split(/[\s,;]+/);
        cfg.dns = [...new Set(dns.map(s => String(s).trim()).filter(Boolean))]; // un doublon ferait échouer netsh
        const bad = checkIp(cfg); if (bad) return send(res, 400, { error: bad }), true;
      }
      if (DEMO) {
        const it = demo.ifaces.find(i => i.name === iface); if (!it) return send(res, 400, { error: 'Interface inconnue' }), true;
        Object.assign(it, mode === 'static' ? { method: 'static', ipv4: [`${cfg.ip}/${cfg.prefix}`], gateway: cfg.gw, dns: cfg.dns } : { method: 'dhcp' });
        return send(res, 200, { ok: true, message: 'Réglage appliqué (démo)' }), true;
      }
      return send(res, 200, { ok: true, ...(WIN ? await winSetIp(cfg) : await linuxSetIp(cfg)) }), true;
    }
  } catch (e) {
    return send(res, e.status || 500, { error: e.message || String(e) }), true;
  }
  return false;
}

module.exports = { handle, _test: { run, splitT, prefixToMask, IPV4, validSsid, validPass, checkIp, decode, parseWlanIfaces, parseWlanNetworks, profileName, wifiProfile, elevatedScript, T } };
