#!/usr/bin/env node
/*
 * novad — service local de NovaOS
 * Sert l'interface (../shell) et expose les outils :
 *   /api/sys            infos système (CPU, RAM, uptime…)
 *   /api/net/ping       latence TCP vers host:port
 *   /api/net/port       test d'ouverture d'un port
 *   /api/net/dns        résolution DNS
 *   /api/servers        inventaire dédiés / VPS (persistant)
 *   /api/pve/*          proxy vers l'API Proxmox VE (token API)
 *   /api/assistant      assistant Nova propulsé par Gemini
 *   /api/config         configuration (clé Gemini, modèle, Proxmox…)
 *   ws://…/ws/ssh       console SSH (xterm.js <-> ssh2)
 */
'use strict';
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const dns = require('dns').promises;
const { URL } = require('url');
const crypto = require('crypto');

let WebSocketServer = null, ssh2 = null;
try { WebSocketServer = require('ws').WebSocketServer; } catch { }
try { ssh2 = require('ssh2'); } catch { }

const PORT = Number(process.env.NOVAD_PORT || '7070');
if (!Number.isInteger(PORT) || PORT < 0 || PORT > 65535) throw new Error(`NOVAD_PORT invalide : ${process.env.NOVAD_PORT}`);
const HOST = process.env.NOVAD_HOST || '127.0.0.1';
const SHELL_DIR = path.resolve(process.env.NOVA_SHELL_DIR || path.join(__dirname, '..', 'shell'));
const DATA_DIR = process.env.NOVA_DATA_DIR || path.join(os.homedir(), '.novaos');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SERVERS_FILE = path.join(DATA_DIR, 'servers.json');
const HOSTKEYS_FILE = path.join(DATA_DIR, 'hotes-ssh.json');   // { "hôte:port": "SHA256:…" }
// « true », « oui »… valent aussi 1 : une faute de frappe ne doit pas activer les outils réels sur le réseau
const DEMO = /^(1|true|yes|on|oui)$/i.test((process.env.NOVA_DEMO || '').trim());
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim(); } catch { return '1.5.0'; } })();
const netcfg = require('./netcfg');

// Les secrets (clé Gemini, jetons Proxmox, mots de passe SSH) ne sont lisibles que par leur propriétaire,
// y compris les fichiers créés par une ancienne version ou à la main.
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
if (path.basename(DATA_DIR) === '.novaos') { try { fs.chmodSync(DATA_DIR, 0o700); } catch { } }
for (const f of [CONFIG_FILE, SERVERS_FILE, HOSTKEYS_FILE]) { try { fs.chmodSync(f, 0o600); } catch { } }

const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpError = (code, message) => Object.assign(new Error(message), { code });
const newId = () => crypto.randomBytes(5).toString('hex');
const userName = () => { try { return os.userInfo().username; } catch { return 'nova'; } };
// ---------- stockage ----------
// Fichier absent : valeur par défaut. Fichier abîmé : erreur. Le prendre pour une configuration vide
// ferait oublier le mot de passe (n'importe qui pourrait en choisir un) et effacerait le reste à l'écriture suivante.
function readJSON(file, fallback) {
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch (e) {
    if (e.code === 'ENOENT') return fallback;
    throw httpError(500, `${path.basename(file)} illisible (${e.code})`);
  }
  let v; try { v = JSON.parse(raw.replace(/^\uFEFF/, '')); } catch { }
  if (!v || typeof v !== 'object' || Array.isArray(v) !== Array.isArray(fallback)) throw httpError(500, `${path.basename(file)} est abîmé : répare-le ou supprime-le dans le dossier de données de NovaOS`);
  return v;
}
// Écriture atomique : fichier temporaire complet puis renommage. Une coupure laisse l'ancien fichier intact.
function writeJSON(file, data) {
  let target = file; try { target = fs.realpathSync(file); } catch { }
  const tmp = `${target}.${process.pid}-${newId()}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx', 0o600);
    try { fs.writeFileSync(fd, JSON.stringify(data, null, 2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    for (let i = 0; ; i++) {
      // Windows : un antivirus peut tenir le fichier ouvert un court instant
      try { fs.renameSync(tmp, target); break; } catch (e) { if (i >= 5 || !['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e; const t = Date.now() + 20; while (Date.now() < t); }
    }
  } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { } throw e; }
}
const readServers = () => readJSON(SERVERS_FILE, []).filter(x => x && typeof x === 'object');
const DEFAULT_CONFIG = {
  gemini: { apiKey: process.env.GEMINI_API_KEY || '', model: process.env.GEMINI_MODEL || 'gemini-3.8-flash' },
  proxmox: [] // [{ id, name, url:'https://pve.exemple:8006', tokenId:'root@pam!nova', secret:'…', insecure:true }]
};
function getConfig() {
  const c = readJSON(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...c, gemini: { ...DEFAULT_CONFIG.gemini, ...(c.gemini || {}) }, proxmox: (Array.isArray(c.proxmox) ? c.proxmox : []).filter(p => p && typeof p === 'object') };
}
// L'interface lit /api/config dès le démarrage, avant la connexion : on ne dit alors rien des Proxmox
// (elle relit la configuration en ouvrant l'application Proxmox ou Réglages). Les secrets ne sortent jamais.
function publicConfig(authed) {
  if (DEMO) return { demo: true, gemini: { model: DEFAULT_CONFIG.gemini.model, configured: false }, proxmox: [] };
  let c; try { c = getConfig(); } catch (e) { if (authed) throw e; c = DEFAULT_CONFIG; }
  if (!authed) return { demo: false, authenticated: false, gemini: { model: c.gemini.model, configured: !!c.gemini.apiKey }, proxmox: [] };
  return {
    demo: DEMO,
    authenticated: true,
    gemini: { model: c.gemini.model, configured: !!c.gemini.apiKey },
    proxmox: c.proxmox.map(p => ({ id: p.id, name: p.name, url: p.url, tokenId: p.tokenId, insecure: !!p.insecure, configured: !!p.secret }))
  };
}

// ---------- utilitaires http ----------
function send(res, code, body, type = 'application/json; charset=utf-8') {
  if (res.headersSent || res.destroyed) return;
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'no-referrer' });
  res.end(data);
}
function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0, chunks = [];
    // Au-delà de la limite, on cesse de garder les données (la réponse 413 ferme ensuite la connexion)
    req.on('data', c => { size += c.length; if (size > limit) { chunks = []; reject(httpError(413, 'Requête trop volumineuse')); } else chunks.push(c); });
    req.on('end', () => {
      if (size > limit) return;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      let v; try { v = JSON.parse(raw); } catch { return reject(httpError(400, 'JSON invalide')); }
      if (!v || typeof v !== 'object' || Array.isArray(v)) return reject(httpError(400, 'Objet JSON attendu'));
      resolve(v);
    });
    req.on('error', reject);
    req.on('close', () => { if (!req.complete) reject(httpError(400, 'Requête interrompue')); });
  });
}
function request(urlStr, { method = 'GET', headers = {}, body = null, insecure = false, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const r = lib.request(u, { method, headers, timeout, rejectUnauthorized: !insecure }, resp => {
      const chunks = []; let size = 0;
      resp.on('data', c => { size += c.length; if (size > 32e6) r.destroy(new Error('Réponse trop volumineuse')); else chunks.push(c); });
      // Réponse coupée en route : sans ceci la promesse n'aboutirait jamais
      resp.on('error', reject);
      resp.on('close', () => { if (!resp.complete) reject(new Error('Réponse interrompue')); });
      resp.on('end', () => resolve({ status: resp.statusCode, headers: resp.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('timeout', () => r.destroy(new Error('Délai dépassé')));
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
}

// ---------- système ----------
let lastCpu = os.cpus().map(c => c.times);
function cpuUsage() {
  const now = os.cpus().map(c => c.times);
  let idle = 0, total = 0;
  now.forEach((t, i) => {
    const p = lastCpu[i] || t;
    const d = k => t[k] - p[k];
    const tot = d('user') + d('nice') + d('sys') + d('idle') + d('irq');
    idle += d('idle'); total += tot;
  });
  lastCpu = now;
  return total > 0 ? Math.round((1 - idle / total) * 100) : 0;
}
function sysInfo() {
  // La démo est faite pour être exposée : elle ne décrit pas la vraie machine (nom, utilisateur, adresses)
  if (DEMO) return {
    version: VERSION, hostname: 'novaos-demo', platform: 'linux', release: '6.1.0', kernel: 'Linux 6.1.0 (démo)', arch: 'x64', cpuModel: 'Processeur de démonstration', cores: 4,
    cpu: 12 + Math.round(Math.random() * 20), memTotal: 16e9, memFree: 9e9 + Math.round(Math.random() * 5e8), uptime: process.uptime() + 86400, load: [0.3, 0.25, 0.2], user: 'demo', node: 'démo', nets: [{ iface: 'eth0', ip: '192.0.2.10' }]
  };
  return {
    version: VERSION,
    hostname: os.hostname(),
    platform: os.platform(),
    release: os.release(),
    kernel: os.platform() === 'win32' ? `Windows NT ${os.release()}` : `${os.type()} ${os.release()}`,
    arch: os.arch(),
    cpuModel: (os.cpus()[0] || {}).model || 'inconnu',
    cores: os.cpus().length,
    cpu: cpuUsage(),
    memTotal: os.totalmem(),
    memFree: os.freemem(),
    uptime: os.uptime(),
    load: os.loadavg(),
    user: userName(),
    node: process.version,
    nets: Object.entries(os.networkInterfaces()).flatMap(([n, a]) => (a || []).filter(x => !x.internal && x.family === 'IPv4').map(x => ({ iface: n, ip: x.address })))
  };
}

// ---------- réseau ----------
function tcpProbe(host, port, timeout = 3000) {
  return new Promise(resolve => {
    const start = process.hrtime.bigint();
    const s = net.connect({ host, port, timeout });
    const done = (ok, err) => {
      s.destroy();
      resolve({ host, port, open: ok, ms: ok ? Number(process.hrtime.bigint() - start) / 1e6 : null, error: err || null });
    };
    s.once('connect', () => done(true));
    s.once('timeout', () => done(false, 'délai dépassé'));
    s.once('error', e => done(false, e.code || e.message));
  });
}
const DNS_TYPES = ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR'];
function validHost(h) { return typeof h === 'string' && /^[a-zA-Z0-9.\-:\[\]]{1,253}$/.test(h); }
// Noms DNS : « _ » en plus (_dmarc, sélecteurs DKIM, SRV)
function validDnsName(h) { return typeof h === 'string' && validHost(h.replace(/_/g, '-')); }
function validPort(p) { p = Number(p); return Number.isInteger(p) && p > 0 && p < 65536; }

// ---------- Proxmox ----------
async function pveCall(clusterId, apiPath, method = 'GET', params = null) {
  const c = getConfig().proxmox.find(p => p.id === clusterId);
  if (!c) throw Object.assign(new Error('Serveur Proxmox inconnu'), { code: 404 });
  if (!/^\/[a-zA-Z0-9_\-\/.]*$/.test(apiPath) || apiPath.split('/').includes('..')) throw Object.assign(new Error('Chemin API invalide'), { code: 400 });
  const base = String(c.url || '').replace(/\/+$/, '');
  const headers = { Authorization: `PVEAPIToken=${c.tokenId}=${c.secret}` };
  let body = null;
  if (params && method !== 'GET') {
    body = new URLSearchParams(params).toString();
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  const r = await request(`${base}/api2/json${apiPath}`, { method, headers, body, insecure: !!c.insecure });
  let json; try { json = JSON.parse(r.body); } catch { json = { raw: r.body }; }
  if (r.status >= 400) throw Object.assign(new Error((json && json.message) || `Proxmox HTTP ${r.status}`), { code: r.status });
  return json && json.data;
}
async function pveOverview(clusterId) {
  const resources = await pveCall(clusterId, '/cluster/resources');
  if (!Array.isArray(resources)) throw httpError(502, 'Réponse Proxmox inattendue');
  return {
    nodes: resources.filter(r => r.type === 'node'),
    guests: resources.filter(r => r.type === 'qemu' || r.type === 'lxc').sort((a, b) => a.vmid - b.vmid),
    storage: resources.filter(r => r.type === 'storage')
  };
}

// ---------- Assistant (Gemini) ----------
const ASSISTANT_SYSTEM = `Tu es Nova, l'assistant vocal et textuel intégré à NovaOS, un système de bureau pour administrateurs de serveurs.
Réponds en français, brièvement (2 à 4 phrases sauf si on te demande plus), de façon chaleureuse et précise.
Tu peux piloter le système : quand l'utilisateur veut une action, appelle la fonction adaptée.
Tu connais Proxmox VE, Linux, Windows Server, les VPS, les serveurs dédiés, le réseau, DNS, SSH et l'hébergement.
N'invente jamais l'état d'un serveur : utilise les fonctions pour le lire.`;

const ASSISTANT_TOOLS = [{
  functionDeclarations: [
    { name: 'open_app', description: "Ouvre une application de NovaOS", parameters: { type: 'object', properties: { app: { type: 'string', enum: ['files', 'terminal', 'notes', 'settings', 'calc', 'proxmox', 'servers', 'ssh', 'nettools', 'monitor', 'browser', 'about'] } }, required: ['app'] } },
    { name: 'get_system_info', description: "Lit l'état de la machine locale (CPU, RAM, uptime)", parameters: { type: 'object', properties: {} } },
    { name: 'list_servers', description: "Liste les serveurs dédiés et VPS de l'inventaire", parameters: { type: 'object', properties: {} } },
    { name: 'check_port', description: "Teste si un port TCP est ouvert sur un hôte", parameters: { type: 'object', properties: { host: { type: 'string' }, port: { type: 'integer' } }, required: ['host', 'port'] } },
    { name: 'dns_lookup', description: "Résout un nom de domaine", parameters: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string', enum: ['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME'] } }, required: ['name'] } },
    { name: 'proxmox_list_guests', description: "Liste les VM et conteneurs d'un Proxmox configuré (le premier si non précisé)", parameters: { type: 'object', properties: { cluster: { type: 'string' } } } },
    { name: 'proxmox_power', description: "Démarre, arrête proprement ou redémarre une VM/un conteneur Proxmox. Appelle la fonction directement : NovaOS demande lui-même la confirmation avant 'shutdown' ou 'reboot'.", parameters: { type: 'object', properties: { cluster: { type: 'string' }, vmid: { type: 'integer' }, action: { type: 'string', enum: ['start', 'shutdown', 'reboot'] } }, required: ['vmid', 'action'] } }
  ]
}];

// Arrêt et redémarrage : le modèle ne fait que proposer (il peut se tromper, ou suivre un texte piégé).
// novad pose lui-même la question, avec le nom exact des machines, et n'exécute que ce qu'elle décrit,
// si le message suivant de l'utilisateur est un accord sans réserve. Une question sert une fois, 5 minutes.
const CONFIRM_MS = 5 * 60e3;
const pendingPower = new Map();   // question posée -> { until, list }
const POWER_WORDS = { shutdown: 'arrêter proprement', reboot: 'redémarrer' };
function isYes(text) {
  const w = String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return /^(?:(?:oui|ouais|yes|ok|okay|d accord|je confirme|confirme|confirmer|vas y|bien sur|nova|merci|stp|svp|s il te plait) ?)+$/.test(w) && !/^(?:(?:nova|merci|stp|svp|s il te plait) ?)+$/.test(w);
}
function askPower(list) {
  const now = Date.now(); for (const [q, p] of pendingPower) if (p.until < now) pendingPower.delete(q);
  const what = list.map(x => `${POWER_WORDS[x.action]} ${x.name} (${x.type === 'qemu' ? 'VM' : 'conteneur'} ${x.vmid}, nœud ${x.node}, ${x.clusterName})`).join(' ; ');
  const q = `Confirmes-tu : ${what} ? Réponds « oui » pour lancer, ou autre chose pour annuler.`;
  pendingPower.set(q, { until: now + CONFIRM_MS, list }); return q;
}
// Renvoie la réponse à donner si le dernier message confirme la dernière question posée, sinon null
async function confirmedPower(history) {
  const [asked, answer] = history.slice(-2);
  if (!asked || !answer || asked.role !== 'assistant' || answer.role !== 'user') return null;
  const q = String(asked.text || ''), p = pendingPower.get(q); if (!p) return null;
  pendingPower.delete(q);
  if (!isYes(answer.text)) return null;
  if (p.until < Date.now()) return { reply: 'Cette demande de confirmation a expiré, rien n\'a été fait. Redemande-moi l\'action.', actions: [] };
  const done = [];
  for (const x of p.list) {
    try {
      const g = (await pveOverview(x.cluster)).guests.find(g => g.vmid === x.vmid && g.type === x.type);
      if (!g || (g.name || '') !== x.rawName) throw new Error('la machine a changé depuis la question');
      await pveCall(x.cluster, `/nodes/${g.node}/${g.type}/${g.vmid}/status/${x.action}`, 'POST', {});
      done.push(`${x.name} (${x.vmid}) : ${x.action === 'reboot' ? 'redémarrage demandé' : 'arrêt demandé'} à Proxmox.`);
    } catch (e) { done.push(`${x.name} (${x.vmid}) : échec, ${e.message}.`); }
  }
  return { reply: done.join('\n'), actions: [{ type: 'refresh', app: 'proxmox' }] };
}

async function runAssistantTool(name, args, uiActions, toConfirm) {
  if (!args || typeof args !== 'object') args = {};
  const cfg = getConfig();
  const clusterOf = id => (id && cfg.proxmox.find(p => p.id === id || p.name === id)) || cfg.proxmox[0];
  switch (name) {
    case 'open_app': uiActions.push({ type: 'open', app: args.app }); return { ok: true };
    case 'get_system_info': { const s = sysInfo(); return { ...s, memUsedPct: Math.round((1 - s.memFree / s.memTotal) * 100) }; }
    case 'list_servers': return readServers().map(({ password, ...s }) => s);
    case 'check_port': if (!validHost(args.host) || !validPort(args.port)) return { error: 'paramètres invalides' }; return tcpProbe(args.host, Number(args.port));
    case 'dns_lookup': if (!validDnsName(args.name) || !DNS_TYPES.includes(args.type || 'A')) return { error: 'paramètres invalides' }; try { return await dns.resolve(args.name, args.type || 'A'); } catch (e) { return { error: e.code }; }
    case 'proxmox_list_guests': {
      const c = clusterOf(args.cluster); if (!c) return { error: 'Aucun Proxmox configuré' };
      const o = await pveOverview(c.id);
      return o.guests.map(g => ({ vmid: g.vmid, name: g.name, type: g.type, node: g.node, status: g.status, cpu: g.cpu, mem: g.mem, maxmem: g.maxmem }));
    }
    case 'proxmox_power': {
      if (!['start', 'shutdown', 'reboot'].includes(args.action)) return { error: 'action refusée' };
      const c = clusterOf(args.cluster); if (!c) return { error: 'Aucun Proxmox configuré' };
      if (args.cluster && c.id !== args.cluster && c.name !== args.cluster) return { error: 'Proxmox inconnu' };
      const o = await pveOverview(c.id);
      const g = o.guests.find(x => x.vmid === Number(args.vmid)); if (!g) return { error: 'VMID introuvable' };
      if (args.action !== 'start') {
        toConfirm.push({ cluster: c.id, clusterName: c.name, vmid: g.vmid, type: g.type, node: g.node, name: g.name || 'sans nom', rawName: g.name || '', action: args.action });
        return { ok: false, confirmation: 'demandée à l\'utilisateur' };
      }
      const upid = await pveCall(c.id, `/nodes/${g.node}/${g.type}/${g.vmid}/status/${args.action}`, 'POST', {});
      uiActions.push({ type: 'refresh', app: 'proxmox' });
      return { ok: true, task: upid };
    }
  }
  return { error: 'fonction inconnue' };
}

// En démo, Nova n'appelle ni Gemini (la clé serait consommée par n'importe quel visiteur) ni les outils réels
function demoAssistant(history) {
  const last = [...history].reverse().find(m => m && m.role !== 'assistant'); const q = String((last && last.text) || '').toLowerCase();
  const apps = { terminal: 'terminal', fichier: 'files', note: 'notes', 'réglage': 'settings', calcul: 'calc', proxmox: 'proxmox', serveur: 'servers', ssh: 'ssh', 'réseau': 'nettools', moniteur: 'monitor', navigateur: 'browser' };
  const k = q.includes('ouvr') && Object.keys(apps).find(w => q.includes(w));
  if (k) return { reply: "J'ouvre l'application.", actions: [{ type: 'open', app: apps[k] }] };
  return { reply: 'Je fonctionne en mode démo : les outils serveur affichent des données fictives et aucune action réelle n\'est possible.', actions: [] };
}

async function assistant(history) {
  if (DEMO) return demoAssistant(history);
  const confirmed = await confirmedPower(history); if (confirmed) return confirmed;
  const cfg = getConfig();
  if (!cfg.gemini.apiKey) return { reply: "Je ne suis pas encore connecté à Gemini. Ajoute ta clé API dans Réglages › Assistant Nova.", actions: [{ type: 'open', app: 'settings', tab: 'assistant' }] };
  const contents = history.slice(-20).filter(m => m && typeof m === 'object').map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.text || '').slice(0, 8000) }] }));
  const uiActions = [];
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cfg.gemini.model)}:generateContent`;
  for (let step = 0; step < 5; step++) {
    const payload = JSON.stringify({ systemInstruction: { parts: [{ text: ASSISTANT_SYSTEM }] }, contents, tools: ASSISTANT_TOOLS });
    const r = await request(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': cfg.gemini.apiKey, 'Content-Length': Buffer.byteLength(payload) }, body: payload, timeout: 60000 });
    let j; try { j = JSON.parse(r.body); } catch { throw new Error(`Réponse Gemini illisible (HTTP ${r.status})`); }
    if (r.status >= 400) throw new Error((j.error && j.error.message) || `Gemini HTTP ${r.status}`);
    const cand = (j.candidates || [])[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const calls = parts.filter(p => p.functionCall);
    if (!calls.length) {
      const text = parts.map(p => p.text || '').join('').trim() || "Je n'ai pas de réponse pour ça.";
      return { reply: text, actions: uiActions };
    }
    contents.push({ role: 'model', parts });
    const responses = [], toConfirm = [];
    for (const p of calls) {
      let out; try { out = await runAssistantTool(p.functionCall.name, p.functionCall.args || {}, uiActions, toConfirm); } catch (e) { out = { error: e.message }; }
      responses.push({ functionResponse: { name: p.functionCall.name, response: { result: out } } });
    }
    if (toConfirm.length) return { reply: askPower(toConfirm), actions: uiActions };
    contents.push({ role: 'user', parts: responses });
  }
  return { reply: "J'ai effectué plusieurs actions, mais je n'ai pas pu conclure.", actions: uiActions };
}

// ---------- fichiers statiques ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const VENDOR = {
  '/vendor/xterm.js': ['@xterm/xterm', 'lib/xterm.js'],
  '/vendor/xterm.css': ['@xterm/xterm', 'css/xterm.css'],
  '/vendor/addon-fit.js': ['@xterm/addon-fit', 'lib/addon-fit.js']
};
function serveStatic(req, res, pathname) {
  if (VENDOR[pathname]) {
    try {
      const [pkg, file] = VENDOR[pathname];
      const p = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), file);
      return send(res, 200, fs.readFileSync(p), MIME[path.extname(p)]);
    } catch { return send(res, 404, 'introuvable', 'text/plain'); }
  }
  let name; try { name = decodeURIComponent(pathname); } catch { return send(res, 400, 'adresse invalide', 'text/plain'); }
  let p = path.join(SHELL_DIR, name);
  if (name.includes('\0') || !inside(SHELL_DIR, p)) return send(res, 403, 'interdit', 'text/plain');
  try {
    if (fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
    // Chemin réel : un lien symbolique posé dans l'interface ne doit pas mener ailleurs
    p = fs.realpathSync(p);
    if (!inside(fs.realpathSync(SHELL_DIR), p)) return send(res, 403, 'interdit', 'text/plain');
    if (!fs.statSync(p).isFile()) return send(res, 404, 'introuvable', 'text/plain');
    send(res, 200, fs.readFileSync(p), MIME[path.extname(p)] || 'application/octet-stream');
  } catch { send(res, 404, 'introuvable', 'text/plain'); }
}
// « /shell-prive » commence par « /shell » sans être dedans : on compare des chemins, pas des textes
function inside(dir, p) { const rel = path.relative(dir, p); return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel); }

// En écoute locale, seul localhost est accepté : un site web ne peut pas piloter NovaOS
// en faisant pointer son propre nom de domaine vers 127.0.0.1 (DNS rebinding).
const LOCAL = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
function localHostOk(req) { return !LOCAL || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host || ''); }

// Requête lancée par un autre site ? Sec-Fetch-Site fait foi ; sinon (http hors localhost, vieux navigateur)
// on compare Origin à Host, sans le protocole : derrière un reverse proxy, le navigateur est en https et novad en http.
function foreignOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  if (site) return site !== 'same-origin' && site !== 'none';
  const o = req.headers.origin; if (!o) return false;
  try { return new URL(o).host !== new URL('http://' + req.headers.host).host; } catch { return true; }
}

// ---------- mot de passe et session ----------
// La connexion donne un cookie signé (HttpOnly, SameSite=Strict). Il survit à un redémarrage de novad
// et devient invalide si le mot de passe change, car la clé de signature en dépend.
const COOKIE = `novad_${PORT}`;
const SESSION_MS = 7 * 24 * 3600e3;
const scrypt = (pw, salt) => new Promise((ok, ko) => crypto.scrypt(pw, salt, 64, (e, h) => e ? ko(e) : ok(h)));
function sameHex(a, b) { a = Buffer.from(String(a), 'hex'); b = Buffer.from(String(b), 'hex'); return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b); }
const signSession = (auth, exp) => crypto.createHmac('sha256', auth.hash).update(`session:${exp}`).digest('hex');
function openSession(req, res, auth) {
  const exp = Date.now() + SESSION_MS;
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `${COOKIE}=${exp}.${signSession(auth, exp)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`);
}
// Renvoie true si la requête porte une session valide ; la prolonge quand elle est à moitié écoulée
function hasSession(req, res) {
  const { auth } = getConfig(); if (!auth || !auth.hash) return false;
  for (const part of String(req.headers.cookie || '').split(';')) {
    const m = part.trim().match(/^([^=]+)=(\d{1,16})\.([0-9a-f]{64})$/);
    if (!m || m[1] !== COOKIE || Number(m[2]) < Date.now() || !sameHex(m[3], signSession(auth, m[2]))) continue;
    if (res && Number(m[2]) - Date.now() < SESSION_MS / 2) openSession(req, res, auth);
    return true;
  }
  return false;
}
// Essais de mot de passe : 5 libres, puis une attente qui double (15 s à 5 min), par adresse (par /64 en IPv6)
const attempts = new Map();
function clientKey(req) {
  const a = String(req.socket.remoteAddress || '').replace(/^::ffff:/i, '');
  if (!a.includes(':')) return a;
  const [head, tail] = a.split('::').map(x => x ? x.split(':') : []);
  return [...head, ...(tail ? Array(Math.max(0, 8 - head.length - tail.length)).fill('0') : []), ...(tail || [])].slice(0, 4).join(':');
}
// L'essai est compté AVANT le calcul : des requêtes simultanées ne passent pas à travers
function takeAttempt(key) {
  const now = Date.now();
  if (attempts.size > 5000) { for (const [k, t] of attempts) if (t.seen + 3600e3 < now) attempts.delete(k); if (attempts.size > 5000) attempts.delete(attempts.keys().next().value); }
  let t = attempts.get(key);
  if (!t || t.seen + 3600e3 < now) attempts.set(key, t = { n: 0, until: 0, seen: now });
  if (t.until > now) return Math.ceil((t.until - now) / 1000);
  t.n++; t.seen = now;
  if (t.n >= 5) t.until = now + Math.min(300e3, 15e3 * 2 ** Math.min(t.n - 5, 10));
  return 0;
}

// Lance un programme détaché ; sans l'écoute de 'error', un programme absent ferait tomber novad
function launch(cmd, args, env = process.env) {
  return new Promise((ok, ko) => {
    const c = require('child_process').spawn(cmd, args, { detached: true, stdio: 'ignore', env });
    c.on('error', e => ko(httpError(500, e.code === 'ENOENT' ? `${cmd} n'est pas installé` : e.message)));
    c.once('spawn', () => { c.unref(); ok(); });
  });
}

// ---------- boutique et mode de performances ----------
// Un seul endroit décide de l'outil : ce que /api/store/info annonce est ce que /api/store/install lance
function storeBackend() {
  const win = process.platform === 'win32';
  const has = c => { try { require('child_process').execFileSync(win ? 'where' : 'which', [c], { stdio: 'ignore', windowsHide: true }); return true; } catch { return false; } };
  if (win) return has('winget') ? 'winget' : null;
  return process.arch !== 'x64' && has('apt-get') ? 'apt' : has('flatpak') ? 'flatpak' : null;
}
const APT_TOOL = '/usr/local/bin/novaos-installer-paquet';
const installing = new Set();
// Dernières lignes utiles d'un outil : sans couleurs, ni barres de progression (winget réécrit la même ligne avec \r)
function lastWords(text) {
  const lines = String(text || '').replace(/\x1b\[[0-?]*[ -\/]*[@-~]/g, '').split('\n')
    .map(l => l.replace(/\r+$/, '').split('\r').pop().replace(/[\x00-\x1f\x7f]/g, ' ').trim())
    .filter(l => /[\p{L}\p{N}]/u.test(l) && !/[\u2580-\u259f]/.test(l));
  const t = lines.slice(-4).join('\n'); return t.length > 400 ? '…' + t.slice(-399) : t;
}
async function storeInstall(id) {
  const backend = storeBackend();
  if (!backend) throw httpError(500, process.platform === 'win32' ? 'winget est introuvable : installe « App Installer » depuis le Microsoft Store' : 'Flatpak est introuvable sur ce système');
  if (backend === 'apt' && !fs.existsSync(APT_TOOL)) throw httpError(500, `L'outil d'installation de paquets de NovaOS est absent de ce système (${APT_TOOL})`);
  const key = id.toLowerCase();
  if (installing.has(key)) throw httpError(409, `${id} est déjà en cours d'installation : attends la fin avant de réessayer`);
  const [cmd, args] = {
    winget: ['winget', ['install', '--id', id, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']],
    apt: ['sudo', ['-n', APT_TOOL, id]],
    flatpak: ['flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', id]]
  }[backend];
  installing.add(key);
  try {
    // err.message n'est jamais repris : Node y recopie toute la ligne de commande
    await new Promise((ok, ko) => require('child_process').execFile(cmd, args, { timeout: 30 * 60 * 1000, maxBuffer: 1e7, windowsHide: true }, (err, out, errOut) => {
      if (!err) return ok();
      ko(httpError(500, err.code === 'ENOENT' ? `${cmd} n'est pas installé` : lastWords(errOut) || lastWords(out)
        || (err.killed ? `${backend} a été interrompu (délai dépassé ou sortie trop longue)` : `${backend} a échoué sans donner de raison (code ${err.code ?? err.signal})`)));
    }));
  } finally { installing.delete(key); }
}

// ---------- mode démo ----------
// Exposé sur un réseau, la démo ne doit ni sonder ce réseau, ni lire l'inventaire, ni écrire sur le disque.
let demoPerf = 'travail';
async function demoRoute(p, u, req, res) {
  if (p === '/api/auth/status') return send(res, 200, { hasPassword: false, user: 'Utilisateur' }), true;
  if (p === '/api/net/ping' || p === '/api/net/port') {
    const host = u.searchParams.get('host'), port = u.searchParams.get('port') || '22';
    if (!validHost(host) || !validPort(port)) return send(res, 400, { error: 'hôte ou port invalide' }), true;
    const open = [22, 80, 443, 8006].includes(Number(port));
    return send(res, 200, { host, port: Number(port), open, ms: open ? 10 + Math.random() * 20 : null, error: open ? null : 'fermé (démo)' }), true;
  }
  if (p === '/api/net/dns') {
    const name = u.searchParams.get('name'), type = (u.searchParams.get('type') || 'A').toUpperCase();
    if (!validDnsName(name) || !DNS_TYPES.includes(type)) return send(res, 400, { error: 'requête invalide' }), true;
    const fake = { A: ['192.0.2.10'], AAAA: ['2001:db8::10'], MX: [{ exchange: 'mail.exemple.fr', priority: 10 }], TXT: [['v=spf1 -all']], NS: ['ns1.exemple.fr'], CNAME: ['exemple.fr'], PTR: ['exemple.fr'], SOA: { nsname: 'ns1.exemple.fr', hostmaster: 'admin.exemple.fr', serial: 1, refresh: 3600, retry: 600, expire: 86400, minttl: 300 } };
    return send(res, 200, { name, type, records: fake[type] }), true;
  }
  if (p === '/api/servers' && req.method === 'GET') return send(res, 200, []), true;
  if (p === '/api/perf') {
    if (req.method === 'POST') { demoPerf = (await readBody(req)).mode === 'jeux' ? 'jeux' : 'travail'; return send(res, 200, { ok: true, mode: demoPerf, failed: [] }), true; }
    return send(res, 200, { mode: demoPerf }), true;
  }
  if (p === '/api/auth/login') return send(res, 200, { ok: true, setup: true }), true;
  if (p === '/api/auth/setup' || p.startsWith('/api/pve/')) return send(res, 403, { error: 'Désactivé en mode démo' }), true;
  return false;
}

// ---------- routeur ----------
const server = http.createServer(async (req, res) => {
  try {
    let u; try { u = new URL(req.url, 'http://localhost'); } catch { return send(res, 400, { error: 'adresse invalide' }); }
    const p = u.pathname;
    if (!localHostOk(req)) return send(res, 403, { error: 'hôte refusé' });
    if (!p.startsWith('/api/')) return serveStatic(req, res, p);
    if (foreignOrigin(req)) return send(res, 403, { error: 'origine refusée' });
    // Protection CSRF simple : les requêtes d'écriture doivent venir de l'interface elle-même
    if (req.method !== 'GET' && req.headers['x-nova'] !== '1') return send(res, 403, { error: 'en-tête X-Nova manquant' });

    if (DEMO && await demoRoute(p, u, req, res)) return;

    if (p === '/api/auth/status') {
      // Configuration abîmée : on demande le mot de passe (la connexion expliquera le problème) au lieu d'en proposer un nouveau
      let auth; try { ({ auth } = getConfig()); } catch { return send(res, 200, { hasPassword: true, user: '' }); }
      return send(res, 200, { hasPassword: !!(auth && auth.hash), user: (auth && auth.user) || userName() });
    }
    if (p === '/api/auth/setup' && req.method === 'POST') {
      const b = await readBody(req, 1e4); const pw = String(b.password || '');
      const taken = () => { const { auth } = getConfig(); return !!(auth && auth.hash); };
      if (taken()) return send(res, 403, { error: 'Mot de passe déjà défini' });
      if (pw.length < 4) return send(res, 400, { error: 'Au moins 4 caractères' });
      const salt = crypto.randomBytes(16).toString('hex'); const hash = (await scrypt(pw, salt)).toString('hex');
      if (taken()) return send(res, 403, { error: 'Mot de passe déjà défini' });   // défini par une requête simultanée
      const c = getConfig(); c.auth = { user: String(b.user || userName()).slice(0, 40), salt, hash };
      writeJSON(CONFIG_FILE, c); openSession(req, res, c.auth);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const b = await readBody(req, 1e4); const { auth } = getConfig();
      if (!auth || !auth.hash) return send(res, 200, { ok: true, setup: true });
      const key = clientKey(req); const wait = takeAttempt(key);
      if (wait) { res.setHeader('Retry-After', String(wait)); return send(res, 429, { error: `Trop d'essais : réessaie dans ${wait} s` }); }
      await sleep(400);
      const ok = sameHex((await scrypt(String(b.password || ''), String(auth.salt))).toString('hex'), auth.hash);
      if (ok) { attempts.delete(key); openSession(req, res, auth); }
      return send(res, 200, { ok });
    }
    // Tout le reste demande d'être connecté : sans cela, le mot de passe ne serait qu'un écran que n'importe quel appel direct contourne
    const authed = DEMO || (() => { try { return hasSession(req, res); } catch { return false; } })();
    if (p === '/api/config' && req.method === 'GET') return send(res, 200, publicConfig(authed));
    if (!authed) return send(res, 401, { error: 'Connexion requise : verrouille NovaOS (Ctrl+L) puis entre ton mot de passe' });
    if (p === '/api/sys') return send(res, 200, sysInfo());
    if (p === '/api/config' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const c = getConfig();
      if (b.gemini) { if (typeof b.gemini.apiKey === 'string' && b.gemini.apiKey) c.gemini.apiKey = b.gemini.apiKey.trim(); if (b.gemini.model) c.gemini.model = String(b.gemini.model).trim(); }
      if (Array.isArray(b.proxmox)) {
        if (b.proxmox.some(n => !n || typeof n !== 'object')) return send(res, 400, { error: 'Liste Proxmox invalide' });
        c.proxmox = b.proxmox.map(n => {
          const id = typeof n.id === 'string' && /^[a-z0-9]{1,40}$/.test(n.id) ? n.id : newId();
          const old = c.proxmox.find(o => o.id === id) || {};
          return { id, name: String(n.name || 'Proxmox'), url: String(n.url || ''), tokenId: String(n.tokenId || ''), secret: n.secret ? String(n.secret) : old.secret || '', insecure: !!n.insecure };
        });
      }
      writeJSON(CONFIG_FILE, c);
      return send(res, 200, publicConfig(true));
    }

    if (p.startsWith('/api/net/') && await netcfg.handle(p, req, res, { send, readBody, DEMO })) return;
    if (p === '/api/net/ping' || p === '/api/net/port') {
      const host = u.searchParams.get('host'); const port = u.searchParams.get('port') || '22';
      if (!validHost(host) || !validPort(port)) return send(res, 400, { error: 'hôte ou port invalide' });
      return send(res, 200, await tcpProbe(host, Number(port)));
    }
    if (p === '/api/net/dns') {
      const name = u.searchParams.get('name'); const type = (u.searchParams.get('type') || 'A').toUpperCase();
      if (!validDnsName(name) || !DNS_TYPES.includes(type)) return send(res, 400, { error: 'requête invalide' });
      try {
        const out = type === 'PTR' ? await dns.reverse(name) : await dns.resolve(name, type);
        return send(res, 200, { name, type, records: out });
      } catch (e) { return send(res, 200, { name, type, records: [], error: e.code }); }
    }

    if (p === '/api/servers' && req.method === 'GET') return send(res, 200, readServers().map(({ password, ...s }) => ({ ...s, hasPassword: !!password })));
    if (p === '/api/servers' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const list = readServers();
      const item = { id: typeof b.id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(b.id) ? b.id : newId(), name: String(b.name || 'Serveur'), kind: ['dedie', 'vps', 'proxmox', 'autre'].includes(b.kind) ? b.kind : 'vps', host: String(b.host || ''), port: Number(b.port) || 22, user: String(b.user || 'root'), provider: String(b.provider || ''), notes: String(b.notes || '').slice(0, 4000) };
      if (!validHost(item.host)) return send(res, 400, { error: 'hôte invalide' });
      if (!validPort(item.port)) return send(res, 400, { error: 'port invalide' });
      const i = list.findIndex(s => s.id === item.id);
      if (i >= 0) { item.password = b.password ? String(b.password) : list[i].password; list[i] = item; } else { if (b.password) item.password = String(b.password); list.push(item); }
      writeJSON(SERVERS_FILE, list);
      return send(res, 200, { ok: true, id: item.id });
    }
    if (p.startsWith('/api/servers/') && req.method === 'DELETE') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const id = p.split('/').pop();
      const list = readServers(), gone = list.find(s => s.id === id), left = list.filter(s => s.id !== id);
      writeJSON(SERVERS_FILE, left);
      // Retirer un serveur oublie sa clé SSH : c'est la façon simple de l'accepter à nouveau après une réinstallation
      if (gone && !left.some(s => hostKeyName(s.host, s.port) === hostKeyName(gone.host, gone.port))) {
        const k = hostKeyName(gone.host, gone.port), keys = readJSON(HOSTKEYS_FILE, {});
        if (keys[k]) { delete keys[k]; writeJSON(HOSTKEYS_FILE, keys); }
      }
      return send(res, 200, { ok: true });
    }

    let m;
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/overview$/))) return send(res, 200, await pveOverview(m[1]));
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/power$/)) && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req);
      if (!['start', 'shutdown', 'stop', 'reboot', 'suspend', 'resume'].includes(b.action) || !['qemu', 'lxc'].includes(b.type) || !/^[a-zA-Z0-9\-]+$/.test(b.node || '') || !Number.isInteger(b.vmid)) return send(res, 400, { error: 'paramètres invalides' });
      return send(res, 200, { task: await pveCall(m[1], `/nodes/${b.node}/${b.type}/${b.vmid}/status/${b.action}`, 'POST', {}) });
    }
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/tasks$/))) {
      const node = u.searchParams.get('node'); if (!/^[a-zA-Z0-9\-]+$/.test(node || '')) return send(res, 400, { error: 'nœud invalide' });
      return send(res, 200, await pveCall(m[1], `/nodes/${node}/tasks`));
    }

    if (p === '/api/install/status') return send(res, 200, { live: fs.existsSync('/run/live/medium') && !DEMO, available: fs.existsSync('/usr/bin/calamares') && !DEMO });
    if (p === '/api/install/start' && req.method === 'POST') {
      if (DEMO || !fs.existsSync('/run/live/medium') || !fs.existsSync('/usr/bin/calamares')) return send(res, 400, { error: "L'installeur n'est disponible que depuis l'ISO NovaOS en session live." });
      await launch('sudo', ['-E', '/usr/bin/calamares'], { ...process.env, QT_QPA_PLATFORM: 'wayland;xcb' });
      return send(res, 200, { ok: true });
    }
    if (p === '/api/browser/open' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); let url = String(b.url || 'https://duckduckgo.com');
      if (!/^https?:\/\//.test(url)) return send(res, 400, { error: 'adresse invalide' });
      const cands = process.platform === 'win32' ? [] : ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'firefox-esr', 'firefox'];
      const bin = cands.find(c => { try { require('child_process').execFileSync('which', [c], { stdio: 'ignore' }); return true; } catch { return false; } });
      if (!bin) return send(res, 500, { error: 'Aucun navigateur installé' });
      const args = bin.includes('firefox') ? ['--new-window', url] : ['--new-window', '--no-first-run', '--ozone-platform-hint=auto', url];
      await launch(bin, args);
      return send(res, 200, { ok: true });
    }
    // Mode Jeux / Travail : réglages d'alimentation et de performances
    if (p === '/api/perf' && req.method === 'GET') return send(res, 200, { mode: getConfig().perfMode || 'travail' });
    if (p === '/api/perf' && req.method === 'POST') {
      const b = await readBody(req); const mode = b.mode === 'jeux' ? 'jeux' : 'travail';
      const { execFile } = require('child_process'); const failed = []; let applied = false;
      const run = (what, cmd, args) => new Promise(r => execFile(cmd, args, { windowsHide: true, timeout: 15000 }, e => { if (e) failed.push(what); else applied = true; r(); }));
      if (process.platform === 'win32') {
        // jeux : alimentation « Performances élevées » + Mode Jeu ; travail : « Utilisation normale »
        await run('mode d\'alimentation', 'powercfg', ['/setactive', mode === 'jeux' ? 'SCHEME_MIN' : 'SCHEME_BALANCED']);
        await run('Mode Jeu Windows', 'reg', ['add', 'HKCU\\Software\\Microsoft\\GameBar', '/v', 'AutoGameModeEnabled', '/t', 'REG_DWORD', '/d', mode === 'jeux' ? '1' : '0', '/f']);
      } else {
        await run('réglage du processeur', 'sudo', ['-n', '/usr/local/bin/novaos-perf', mode]);
      }
      // Tout a été refusé : la machine n'a pas changé de mode, on garde donc l'ancien
      const c = readJSON(CONFIG_FILE, {}); if (applied) { c.perfMode = mode; writeJSON(CONFIG_FILE, c); }
      return send(res, 200, { ok: applied, mode: c.perfMode || 'travail', failed });
    }
    if (p === '/api/store/info') return send(res, 200, { platform: process.platform, backend: storeBackend(), arch: process.arch, demo: DEMO });
    if (p === '/api/store/install' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const id = String(b.id || '');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/.test(id)) return send(res, 400, { error: 'identifiant invalide' });
      await storeInstall(id);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/store/launch' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const id = String(b.id || '');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/.test(id) || process.platform === 'win32') return send(res, 400, { error: 'lancement indisponible' });
      await launch('flatpak', ['run', id]);
      return send(res, 200, { ok: true });
    }
    if (p === '/api/assistant' && req.method === 'POST') {
      const b = await readBody(req);
      return send(res, 200, await assistant(Array.isArray(b.history) ? b.history : [{ role: 'user', text: String(b.text || '') }]));
    }

    send(res, 404, { error: 'route inconnue' });
  } catch (e) {
    if (!req.complete) res.setHeader('Connection', 'close');
    send(res, Number.isInteger(e.code) && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
  }
});

// ---------- console SSH par WebSocket ----------
const WS_PING_MS = Number(process.env.NOVAD_WS_PING_MS) || 30000;
const hostKeyName = (host, port) => `${String(host).toLowerCase()}:${Number(port) || 22}`;
const clamp = (v, def, max) => { v = Math.floor(Number(v)); return v > 0 ? Math.min(v, max) : def; };
function sshSession(ws) {
  let conn = null, sock = null, stream = null, alive = true;
  const say = o => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  const fail = m => { say({ t: 'err', d: String(m).slice(0, 500) }); ws.close(); };
  // Trame invalide ou trop grande : ws ferme la connexion, mais sans écouteur l'erreur arrêterait novad
  ws.on('error', () => { });
  // Navigateur disparu sans prévenir (veille, coupure) : sans réponse au ping, on ferme, et la session SSH avec
  ws.on('pong', () => { alive = true; });
  const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); }, WS_PING_MS);
  ws.on('close', () => {
    clearInterval(beat);
    if (conn) { try { conn.end(); } catch { } }
    // end() attend l'autre côté ; un serveur muet garderait la connexion ouverte
    if (sock) setTimeout(() => sock.destroy(), 1000).unref();
  });
  // Lecture lente côté navigateur : on met le serveur SSH en pause au lieu de tout garder en mémoire
  const output = d => {
    if (ws.readyState !== 1) return;
    ws.send(JSON.stringify({ t: 'o', d: d.toString('base64') }), () => { if (stream && ws.bufferedAmount < 1e6) { stream.resume(); stream.stderr.resume(); } });
    if (ws.bufferedAmount > 4e6) { stream.pause(); stream.stderr.pause(); }
  };
  function open(msg) {
    let { host, port, user, password, privateKey, serverId } = msg;
    if (serverId) {
      const s = readServers().find(x => x.id === serverId);
      if (s) { host = s.host; port = s.port; user = user || s.user; password = password || s.password; }
    }
    if (!validHost(host) || !validPort(port || 22)) return fail('Hôte invalide');
    if (privateKey) {
      const k = ssh2.utils.parseKey(String(privateKey));
      if (k instanceof Error) return fail(/passphrase/i.test(k.message) ? 'Clé privée protégée par une phrase secrète : ce format n\'est pas géré' : 'Clé privée illisible : colle la clé complète au format OpenSSH');
    }
    conn = new ssh2.Client();
    conn.on('ready', () => {
      say({ t: 'ready' });
      conn.shell({ term: 'xterm-256color', cols: clamp(msg.cols, 100, 1000), rows: clamp(msg.rows, 30, 1000) }, (err, st) => {
        if (err) return fail(err.message);
        stream = st;
        st.on('data', output); st.stderr.on('data', output);
        st.on('close', () => { say({ t: 'close' }); ws.close(); });
      });
    });
    // Clé d'hôte : mémorisée à la première connexion, puis exigée. Vérifiée avant tout envoi du mot de passe.
    const known = hostKeyName(host, port); let refused = '';
    const hostVerifier = key => {
      const got = 'SHA256:' + crypto.createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
      try {
        const keys = readJSON(HOSTKEYS_FILE, {});
        if (!keys[known]) { keys[known] = got; writeJSON(HOSTKEYS_FILE, keys); return true; }
        if (keys[known] === got) return true;
        refused = `la clé de ${known} a changé, connexion refusée (mot de passe non envoyé). Reçue : ${got}. Si tu as réinstallé ce serveur, retire-le puis rajoute-le dans Serveurs, ou efface sa ligne dans ${path.basename(HOSTKEYS_FILE)}. Sinon, ne te connecte pas : quelqu'un se fait peut-être passer pour lui.`;
      } catch (e) { refused = `clé du serveur impossible à vérifier : ${e.message}`; }
      return false;
    };
    conn.on('error', e => fail(refused || e.message));
    conn.on('close', () => ws.close());
    conn.on('keyboard-interactive', (n, i, l, prompts, finish) => finish(prompts.map(() => String(password || ''))));
    sock = net.connect({ host, port: Number(port) || 22 });
    conn.connect({ sock, hostVerifier, username: String(user || 'root'), password: password ? String(password) : undefined, privateKey: privateKey ? String(privateKey) : undefined, readyTimeout: 15000, keepaliveInterval: 30000, tryKeyboard: true });
  }
  ws.on('message', raw => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    try {
      if (msg.t === 'open' && !conn) open(msg);
      else if (msg.t === 'i' && stream && typeof msg.d === 'string') stream.write(msg.d);
      else if (msg.t === 'resize' && stream) stream.setWindow(clamp(msg.rows, 30, 1000), clamp(msg.cols, 100, 1000), 0, 0);
    } catch (e) { fail(e.message); }
  });
}
if (WebSocketServer && ssh2) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1 << 20 });
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => { });
    const refuse = code => socket.end(`HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    let pathname; try { pathname = new URL(req.url, 'http://localhost').pathname; } catch { return refuse(400); }
    if (pathname !== '/ws/ssh') return refuse(404);
    if (DEMO || foreignOrigin(req) || !localHostOk(req)) return refuse(403);
    let ok = false; try { ok = hasSession(req); } catch { }
    if (!ok) return refuse(401);
    wss.handleUpgrade(req, socket, head, sshSession);
  });
}

server.on('error', e => {
  if (server.listening) return console.error('novad :', e.message);
  const why = e.code === 'EADDRINUSE' ? `le port ${PORT} est déjà utilisé (NovaOS est peut-être déjà lancé). Ferme l'autre programme ou choisis un port avec NOVAD_PORT.`
    : e.code === 'EACCES' ? `le port ${PORT} est réservé : choisis un port au-dessus de 1024 avec NOVAD_PORT.`
    : `écoute impossible sur ${HOST}:${PORT} (${e.message})`;
  // Intégré à NovaOS pour Windows : on laisse Electron afficher l'erreur au lieu de tout quitter en silence
  if (require.main !== module) throw new Error('novad : ' + why);
  console.error('novad : ' + why); process.exit(1);
});
server.listen(PORT, HOST, () => {
  console.log(`NovaOS · novad à l'écoute sur http://${HOST}:${server.address().port}  (interface : ${SHELL_DIR})${DEMO ? '  [mode démo]' : ''}`);
  let auth = {}; try { auth = getConfig().auth || {}; } catch (e) { console.error('novad :', e.message); }
  if (!LOCAL && !DEMO && auth && !auth.hash) console.warn('Attention : aucun mot de passe défini. Ouvre NovaOS maintenant : le premier visiteur le choisira.');
});
