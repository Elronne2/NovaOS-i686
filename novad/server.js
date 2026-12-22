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

let WebSocketServer = null, SSHClient = null;
try { WebSocketServer = require('ws').WebSocketServer; } catch { }
try { SSHClient = require('ssh2').Client; } catch { }

const PORT = parseInt(process.env.NOVAD_PORT || '7070', 10);
const HOST = process.env.NOVAD_HOST || '127.0.0.1';
const SHELL_DIR = path.resolve(process.env.NOVA_SHELL_DIR || path.join(__dirname, '..', 'shell'));
const DATA_DIR = process.env.NOVA_DATA_DIR || path.join(os.homedir(), '.novaos');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SERVERS_FILE = path.join(DATA_DIR, 'servers.json');
const DEMO = process.env.NOVA_DEMO === '1';
const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim(); } catch { return '1.4.0'; } })();
const netcfg = require('./netcfg');

fs.mkdirSync(DATA_DIR, { recursive: true });

const sleep = ms => new Promise(r => setTimeout(r, ms));
// ---------- stockage ----------
function readJSON(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
}
const DEFAULT_CONFIG = {
  gemini: { apiKey: process.env.GEMINI_API_KEY || '', model: process.env.GEMINI_MODEL || 'gemini-3.8-flash' },
  proxmox: [] // [{ id, name, url:'https://pve.exemple:8006', tokenId:'root@pam!nova', secret:'…', insecure:true }]
};
function getConfig() {
  const c = readJSON(CONFIG_FILE, {});
  return { ...DEFAULT_CONFIG, ...c, gemini: { ...DEFAULT_CONFIG.gemini, ...(c.gemini || {}) }, proxmox: c.proxmox || [] };
}
function publicConfig() {
  const c = getConfig();
  return {
    demo: DEMO,
    gemini: { model: c.gemini.model, configured: !!c.gemini.apiKey },
    proxmox: c.proxmox.map(p => ({ id: p.id, name: p.name, url: p.url, tokenId: p.tokenId, insecure: !!p.insecure, configured: !!p.secret }))
  };
}

// ---------- utilitaires http ----------
function send(res, code, body, type = 'application/json; charset=utf-8') {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(data);
}
function readBody(req, limit = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('Requête trop volumineuse')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('JSON invalide')); }
    });
    req.on('error', reject);
  });
}
function request(urlStr, { method = 'GET', headers = {}, body = null, insecure = false, timeout = 20000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const r = lib.request(u, { method, headers, timeout, rejectUnauthorized: !insecure }, resp => {
      const chunks = [];
      resp.on('data', c => chunks.push(c));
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
    user: os.userInfo().username,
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
function validHost(h) { return typeof h === 'string' && /^[a-zA-Z0-9.\-:\[\]]{1,253}$/.test(h); }
function validPort(p) { p = Number(p); return Number.isInteger(p) && p > 0 && p < 65536; }

// ---------- Proxmox ----------
async function pveCall(clusterId, apiPath, method = 'GET', params = null) {
  const c = getConfig().proxmox.find(p => p.id === clusterId);
  if (!c) throw Object.assign(new Error('Serveur Proxmox inconnu'), { code: 404 });
  if (!/^\/[a-zA-Z0-9_\-\/.]*$/.test(apiPath)) throw Object.assign(new Error('Chemin API invalide'), { code: 400 });
  const base = c.url.replace(/\/+$/, '');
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
  return json.data;
}
async function pveOverview(clusterId) {
  const resources = await pveCall(clusterId, '/cluster/resources');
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
    { name: 'proxmox_power', description: "Démarre, arrête proprement ou redémarre une VM/un conteneur Proxmox. Demande toujours confirmation à l'utilisateur avant 'shutdown' ou 'reboot' si ce n'est pas explicite.", parameters: { type: 'object', properties: { cluster: { type: 'string' }, vmid: { type: 'integer' }, action: { type: 'string', enum: ['start', 'shutdown', 'reboot'] } }, required: ['vmid', 'action'] } }
  ]
}];

async function runAssistantTool(name, args, uiActions) {
  const cfg = getConfig();
  const clusterOf = id => (id && cfg.proxmox.find(p => p.id === id || p.name === id)) || cfg.proxmox[0];
  switch (name) {
    case 'open_app': uiActions.push({ type: 'open', app: args.app }); return { ok: true };
    case 'get_system_info': { const s = sysInfo(); return { ...s, memUsedPct: Math.round((1 - s.memFree / s.memTotal) * 100) }; }
    case 'list_servers': return readJSON(SERVERS_FILE, []).map(({ password, ...s }) => s);
    case 'check_port': if (!validHost(args.host) || !validPort(args.port)) return { error: 'paramètres invalides' }; return tcpProbe(args.host, Number(args.port));
    case 'dns_lookup': try { return await dns.resolve(args.name, args.type || 'A'); } catch (e) { return { error: e.code }; }
    case 'proxmox_list_guests': {
      const c = clusterOf(args.cluster); if (!c) return { error: 'Aucun Proxmox configuré' };
      const o = await pveOverview(c.id);
      return o.guests.map(g => ({ vmid: g.vmid, name: g.name, type: g.type, node: g.node, status: g.status, cpu: g.cpu, mem: g.mem, maxmem: g.maxmem }));
    }
    case 'proxmox_power': {
      const c = clusterOf(args.cluster); if (!c) return { error: 'Aucun Proxmox configuré' };
      const o = await pveOverview(c.id);
      const g = o.guests.find(x => x.vmid === Number(args.vmid)); if (!g) return { error: 'VMID introuvable' };
      const upid = await pveCall(c.id, `/nodes/${g.node}/${g.type}/${g.vmid}/status/${args.action}`, 'POST', {});
      uiActions.push({ type: 'refresh', app: 'proxmox' });
      return { ok: true, task: upid };
    }
  }
  return { error: 'fonction inconnue' };
}

async function assistant(history) {
  const cfg = getConfig();
  if (!cfg.gemini.apiKey) return { reply: "Je ne suis pas encore connecté à Gemini. Ajoute ta clé API dans Réglages › Assistant Nova.", actions: [{ type: 'open', app: 'settings', tab: 'assistant' }] };
  const contents = history.slice(-20).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.text || '').slice(0, 8000) }] }));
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
    const responses = [];
    for (const p of calls) {
      let out; try { out = await runAssistantTool(p.functionCall.name, p.functionCall.args || {}, uiActions); } catch (e) { out = { error: e.message }; }
      responses.push({ functionResponse: { name: p.functionCall.name, response: { result: out } } });
    }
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
  let p = path.normalize(path.join(SHELL_DIR, decodeURIComponent(pathname)));
  if (!p.startsWith(SHELL_DIR)) return send(res, 403, 'interdit', 'text/plain');
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) p = path.join(p, 'index.html');
  if (!fs.existsSync(p)) return send(res, 404, 'introuvable', 'text/plain');
  send(res, 200, fs.readFileSync(p), MIME[path.extname(p)] || 'application/octet-stream');
}

// En écoute locale, seul localhost est accepté : un site web ne peut pas piloter NovaOS
// en faisant pointer son propre nom de domaine vers 127.0.0.1 (DNS rebinding).
const LOCAL = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
function localHostOk(req) { return !LOCAL || /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(req.headers.host || ''); }

// ---------- routeur ----------
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;
  if (!localHostOk(req)) return send(res, 403, { error: 'hôte refusé' });
  try {
    if (!p.startsWith('/api/')) return serveStatic(req, res, p);
    // Protection CSRF simple : les requêtes d'écriture doivent venir de l'interface elle-même
    if (req.method !== 'GET' && req.headers['x-nova'] !== '1') return send(res, 403, { error: 'en-tête X-Nova manquant' });

    if (p === '/api/auth/status') { const c = getConfig(); return send(res, 200, { hasPassword: !!(c.auth && c.auth.hash), user: (c.auth && c.auth.user) || os.userInfo().username }); }
    if (p === '/api/auth/setup' && req.method === 'POST') {
      const c = getConfig(); if (c.auth && c.auth.hash) return send(res, 403, { error: 'Mot de passe déjà défini' });
      const b = await readBody(req); const pw = String(b.password || '');
      if (pw.length < 4) return send(res, 400, { error: 'Au moins 4 caractères' });
      const salt = crypto.randomBytes(16).toString('hex');
      c.auth = { user: String(b.user || os.userInfo().username).slice(0, 40), salt, hash: crypto.scryptSync(pw, salt, 64).toString('hex') };
      writeJSON(CONFIG_FILE, c); return send(res, 200, { ok: true });
    }
    if (p === '/api/auth/login' && req.method === 'POST') {
      const c = getConfig(); const b = await readBody(req);
      if (!c.auth || !c.auth.hash) return send(res, 200, { ok: true, setup: true });
      await sleep(400);
      const h = crypto.scryptSync(String(b.password || ''), c.auth.salt, 64);
      return send(res, 200, { ok: crypto.timingSafeEqual(h, Buffer.from(c.auth.hash, 'hex')) });
    }
    if (p === '/api/sys') return send(res, 200, sysInfo());
    if (p === '/api/config' && req.method === 'GET') return send(res, 200, publicConfig());
    if (p === '/api/config' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const c = getConfig();
      if (b.gemini) { if (typeof b.gemini.apiKey === 'string' && b.gemini.apiKey) c.gemini.apiKey = b.gemini.apiKey.trim(); if (b.gemini.model) c.gemini.model = String(b.gemini.model).trim(); }
      if (Array.isArray(b.proxmox)) {
        c.proxmox = b.proxmox.map(n => {
          const old = c.proxmox.find(o => o.id === n.id) || {};
          return { id: n.id || Math.random().toString(36).slice(2, 10), name: String(n.name || 'Proxmox'), url: String(n.url || ''), tokenId: String(n.tokenId || ''), secret: n.secret ? String(n.secret) : old.secret || '', insecure: !!n.insecure };
        });
      }
      writeJSON(CONFIG_FILE, c);
      return send(res, 200, publicConfig());
    }

    if (p.startsWith('/api/net/') && await netcfg.handle(p, req, res, { send, readBody, DEMO })) return;
    if (p === '/api/net/ping' || p === '/api/net/port') {
      const host = u.searchParams.get('host'); const port = u.searchParams.get('port') || '22';
      if (!validHost(host) || !validPort(port)) return send(res, 400, { error: 'hôte ou port invalide' });
      return send(res, 200, await tcpProbe(host, Number(port)));
    }
    if (p === '/api/net/dns') {
      const name = u.searchParams.get('name'); const type = (u.searchParams.get('type') || 'A').toUpperCase();
      if (!validHost(name) || !['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR'].includes(type)) return send(res, 400, { error: 'requête invalide' });
      try {
        const out = type === 'PTR' ? await dns.reverse(name) : await dns.resolve(name, type);
        return send(res, 200, { name, type, records: out });
      } catch (e) { return send(res, 200, { name, type, records: [], error: e.code }); }
    }

    if (p === '/api/servers' && req.method === 'GET') return send(res, 200, readJSON(SERVERS_FILE, []).map(({ password, ...s }) => ({ ...s, hasPassword: !!password })));
    if (p === '/api/servers' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const list = readJSON(SERVERS_FILE, []);
      const item = { id: b.id || Math.random().toString(36).slice(2, 10), name: String(b.name || 'Serveur'), kind: ['dedie', 'vps', 'proxmox', 'autre'].includes(b.kind) ? b.kind : 'vps', host: String(b.host || ''), port: Number(b.port) || 22, user: String(b.user || 'root'), provider: String(b.provider || ''), notes: String(b.notes || '').slice(0, 4000) };
      if (!validHost(item.host)) return send(res, 400, { error: 'hôte invalide' });
      const i = list.findIndex(s => s.id === item.id);
      if (i >= 0) { item.password = b.password ? String(b.password) : list[i].password; list[i] = item; } else { if (b.password) item.password = String(b.password); list.push(item); }
      writeJSON(SERVERS_FILE, list);
      return send(res, 200, { ok: true, id: item.id });
    }
    if (p.startsWith('/api/servers/') && req.method === 'DELETE') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const id = p.split('/').pop();
      writeJSON(SERVERS_FILE, readJSON(SERVERS_FILE, []).filter(s => s.id !== id));
      return send(res, 200, { ok: true });
    }

    let m;
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/overview$/))) return send(res, 200, await pveOverview(m[1]));
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/power$/)) && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req);
      if (!['start', 'shutdown', 'stop', 'reboot', 'suspend', 'resume'].includes(b.action) || !['qemu', 'lxc'].includes(b.type) || !/^[a-zA-Z0-9\-]+$/.test(b.node) || !Number.isInteger(b.vmid)) return send(res, 400, { error: 'paramètres invalides' });
      return send(res, 200, { task: await pveCall(m[1], `/nodes/${b.node}/${b.type}/${b.vmid}/status/${b.action}`, 'POST', {}) });
    }
    if ((m = p.match(/^\/api\/pve\/([a-z0-9]+)\/tasks$/))) {
      const node = u.searchParams.get('node'); if (!/^[a-zA-Z0-9\-]+$/.test(node || '')) return send(res, 400, { error: 'nœud invalide' });
      return send(res, 200, await pveCall(m[1], `/nodes/${node}/tasks`));
    }

    if (p === '/api/install/status') return send(res, 200, { live: fs.existsSync('/run/live/medium') && !DEMO, available: fs.existsSync('/usr/bin/calamares') && !DEMO });
    if (p === '/api/install/start' && req.method === 'POST') {
      if (DEMO || !fs.existsSync('/run/live/medium') || !fs.existsSync('/usr/bin/calamares')) return send(res, 400, { error: "L'installeur n'est disponible que depuis l'ISO NovaOS en session live." });
      const { spawn } = require('child_process');
      spawn('sudo', ['-E', '/usr/bin/calamares'], { detached: true, stdio: 'ignore', env: { ...process.env, QT_QPA_PLATFORM: 'wayland;xcb' } }).unref();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/browser/open' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); let url = String(b.url || 'https://duckduckgo.com');
      if (!/^https?:\/\//.test(url)) return send(res, 400, { error: 'adresse invalide' });
      const { spawn } = require('child_process');
      const cands = process.platform === 'win32' ? [] : ['chromium', 'chromium-browser', 'google-chrome', 'firefox-esr', 'firefox'];
      const bin = cands.find(c => { try { require('child_process').execFileSync('which', [c], { stdio: 'ignore' }); return true; } catch { return false; } });
      if (!bin) return send(res, 500, { error: 'Aucun navigateur installé' });
      const args = bin.includes('firefox') ? ['--new-window', url] : ['--new-window', '--no-first-run', '--ozone-platform-hint=auto', url];
      spawn(bin, args, { detached: true, stdio: 'ignore', env: process.env }).unref();
      return send(res, 200, { ok: true });
    }
    // Mode Jeux / Travail : réglages d'alimentation et de performances
    if (p === '/api/perf' && req.method === 'GET') return send(res, 200, { mode: getConfig().perfMode || 'travail' });
    if (p === '/api/perf' && req.method === 'POST') {
      const b = await readBody(req); const mode = b.mode === 'jeux' ? 'jeux' : 'travail';
      const { execFile } = require('child_process'); const failed = [];
      const run = (what, cmd, args) => new Promise(r => execFile(cmd, args, { windowsHide: true, timeout: 15000 }, e => { if (e) failed.push(what); r(); }));
      if (!DEMO) {
        if (process.platform === 'win32') {
          // jeux : alimentation « Performances élevées » + Mode Jeu ; travail : « Utilisation normale »
          await run('mode d\'alimentation', 'powercfg', ['/setactive', mode === 'jeux' ? 'SCHEME_MIN' : 'SCHEME_BALANCED']);
          await run('Mode Jeu Windows', 'reg', ['add', 'HKCU\\Software\\Microsoft\\GameBar', '/v', 'AutoGameModeEnabled', '/t', 'REG_DWORD', '/d', mode === 'jeux' ? '1' : '0', '/f']);
        } else {
          await run('réglage du processeur', 'sudo', ['-n', '/usr/local/bin/novaos-perf', mode]);
        }
      }
      const c = readJSON(CONFIG_FILE, {}); c.perfMode = mode; writeJSON(CONFIG_FILE, c);
      return send(res, 200, { ok: true, mode, failed });
    }
    if (p === '/api/store/info') {
      const { execFileSync } = require('child_process');
      const has = c => { try { execFileSync(process.platform === 'win32' ? 'where' : 'which', [c], { stdio: 'ignore' }); return true; } catch { return false; } };
      return send(res, 200, { platform: process.platform, backend: process.platform === 'win32' ? (has('winget') ? 'winget' : null) : (process.arch !== 'x64' && has('apt-get')) ? 'apt' : (has('flatpak') ? 'flatpak' : null), arch: process.arch, demo: DEMO });
    }
    if (p === '/api/store/install' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const id = String(b.id || '');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/.test(id)) return send(res, 400, { error: 'identifiant invalide' });
      const { execFile } = require('child_process');
      const [cmd, args] = process.platform === 'win32'
        ? ['winget', ['install', '--id', id, '-e', '--silent', '--accept-package-agreements', '--accept-source-agreements']]
        : (process.arch !== 'x64') ? ['sudo', ['-n', '/usr/local/bin/novaos-installer-paquet', id]]
        : ['flatpak', ['install', '--user', '-y', '--noninteractive', 'flathub', id]];
      return execFile(cmd, args, { timeout: 30 * 60 * 1000, maxBuffer: 1e7 }, (err, out, errOut) =>
        send(res, err ? 500 : 200, err ? { error: (errOut || err.message).toString().slice(-400) } : { ok: true }));
    }
    if (p === '/api/store/launch' && req.method === 'POST') {
      if (DEMO) return send(res, 403, { error: 'Désactivé en mode démo' });
      const b = await readBody(req); const id = String(b.id || '');
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{1,120}$/.test(id) || process.platform === 'win32') return send(res, 400, { error: 'lancement indisponible' });
      require('child_process').spawn('flatpak', ['run', id], { detached: true, stdio: 'ignore' }).unref();
      return send(res, 200, { ok: true });
    }
    if (p === '/api/assistant' && req.method === 'POST') {
      const b = await readBody(req);
      return send(res, 200, await assistant(Array.isArray(b.history) ? b.history : [{ role: 'user', text: String(b.text || '') }]));
    }

    send(res, 404, { error: 'route inconnue' });
  } catch (e) {
    send(res, e.code && Number.isInteger(e.code) && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message });
  }
});

// ---------- console SSH par WebSocket ----------
if (WebSocketServer && SSHClient) {
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const u = new URL(req.url, 'http://localhost');
    const origin = req.headers.origin || '';
    const okOrigin = !origin || origin === `http://${req.headers.host}`;
    if (u.pathname !== '/ws/ssh' || !okOrigin || !localHostOk(req) || DEMO) { socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => {
      let conn = null, stream = null;
      ws.on('message', raw => {
        let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
        if (msg.t === 'open' && !conn) {
          let { host, port, user, password, privateKey, serverId } = msg;
          if (serverId) {
            const s = readJSON(SERVERS_FILE, []).find(x => x.id === serverId);
            if (s) { host = s.host; port = s.port; user = user || s.user; password = password || s.password; }
          }
          if (!validHost(host) || !validPort(port || 22)) { ws.send(JSON.stringify({ t: 'err', d: 'Hôte invalide' })); return ws.close(); }
          conn = new SSHClient();
          conn.on('ready', () => {
            ws.send(JSON.stringify({ t: 'ready' }));
            conn.shell({ term: 'xterm-256color', cols: msg.cols || 100, rows: msg.rows || 30 }, (err, st) => {
              if (err) { ws.send(JSON.stringify({ t: 'err', d: err.message })); return ws.close(); }
              stream = st;
              st.on('data', d => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'o', d: d.toString('base64') })));
              st.stderr.on('data', d => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'o', d: d.toString('base64') })));
              st.on('close', () => { ws.send(JSON.stringify({ t: 'close' })); ws.close(); });
            });
          });
          conn.on('error', e => { try { ws.send(JSON.stringify({ t: 'err', d: e.message })); ws.close(); } catch { } });
          conn.connect({ host, port: Number(port) || 22, username: user || 'root', password: password || undefined, privateKey: privateKey || undefined, readyTimeout: 15000, tryKeyboard: true });
          conn.on('keyboard-interactive', (n, i, l, prompts, finish) => finish(prompts.map(() => password || '')));
        } else if (msg.t === 'i' && stream) stream.write(msg.d);
        else if (msg.t === 'resize' && stream) stream.setWindow(msg.rows, msg.cols, 0, 0);
      });
      ws.on('close', () => { try { conn && conn.end(); } catch { } });
    });
  });
}

server.listen(PORT, HOST, () => {
  console.log(`NovaOS · novad à l'écoute sur http://${HOST}:${PORT}  (interface : ${SHELL_DIR})${DEMO ? '  [mode démo]' : ''}`);
});
