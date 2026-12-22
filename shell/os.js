/* NovaOS — noyau de l'interface : démarrage, session, fenêtres, Dock, menus, recherche */
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmtBytes = b => { if (!b && b !== 0) return '—'; const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0; while (b >= 1024 && i < u.length - 1) { b /= 1024; i++; } return `${b.toFixed(b < 10 && i ? 1 : 0)} ${u[i]}`; };
const fmtDur = s => { s = Math.floor(s); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60); return d ? `${d} j ${h} h` : h ? `${h} h ${m} min` : `${m} min`; };

/* ---------- stockage local (protégé) ---------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem('nova.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('nova.' + k, JSON.stringify(v)); } catch { } }
};

/* ---------- API novad ---------- */
const NOVA = { online: false, demo: true, config: null };
async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: { 'X-Nova': '1' } };
  if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const r = await fetch(path, o);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
async function detectBackend() {
  try {
    NOVA.config = await api('/api/config');
    NOVA.online = true; NOVA.demo = !!NOVA.config.demo;
  } catch { NOVA.online = false; NOVA.demo = true; }
}

/* ---------- préférences ---------- */
const prefs = Object.assign({ wallpaper: 'wp-nebula', accent: '#7c5cff', light: false, autohideDock: false, user: 'Utilisateur' }, store.get('prefs', {}));
function applyPrefs() {
  $('#wallpaper').className = prefs.wallpaper;
  document.documentElement.style.setProperty('--accent', prefs.accent);
  document.documentElement.style.setProperty('--accent-soft', prefs.accent + '2e');
  document.body.classList.toggle('light', prefs.light);
  $('[data-tg=dark]').classList.toggle('on', prefs.light);
  $('[data-tg=dock]').classList.toggle('on', prefs.autohideDock);
  $('#lg-name').textContent = prefs.user; $('#lg-av').textContent = (prefs.user[0] || 'N').toUpperCase();
}
function savePrefs() { store.set('prefs', prefs); applyPrefs(); }

/* ---------- registre des apps ---------- */
const APPS = {};            // id -> { name, w, h, render(win, args), menu }
function registerApp(id, def) { APPS[id] = def; }
const DOCK_APPS = ['files', 'terminal', 'browser', 'store', 'notes', 'proxmox', 'servers', 'ssh', 'nettools', 'monitor', 'settings'];

/* ---------- gestionnaire de fenêtres ---------- */
const WM = { wins: [], z: 100, active: null, seq: 0 };
function openApp(id, args = {}) {
  const def = APPS[id]; if (!def) return;
  if (def.single !== false) {
    const ex = WM.wins.find(w => w.app === id);
    if (ex) { if (ex.min) restoreWin(ex); focusWin(ex); if (def.onArgs) def.onArgs(ex, args); return ex; }
  }
  const dk = $(`.dk[data-app="${id}"]`); if (dk) { dk.classList.add('bounce'); setTimeout(() => dk.classList.remove('bounce'), 1100); }
  const W = Math.min(def.w || 760, innerWidth - 40), H = Math.min(def.h || 500, innerHeight - 140);
  const n = WM.wins.length;
  const x = Math.max(10, (innerWidth - W) / 2 + (n % 6) * 26 - 60), y = Math.max(8, (innerHeight - H) / 2 - 60 + (n % 6) * 24);
  const node = el(`<div class="win opening" style="left:${x}px;top:${y}px;width:${W}px;height:${H}px">
    <div class="tb"><div class="ctrls">
      <b class="c" title="Fermer"><svg viewBox="0 0 10 10"><path d="M2 2l6 6M8 2 2 8" stroke="currentColor" stroke-width="1.6"/></svg></b>
      <b class="m" title="Réduire"><svg viewBox="0 0 10 10"><path d="M2 5h6" stroke="currentColor" stroke-width="1.6"/></svg></b>
      <b class="x" title="Agrandir"><svg viewBox="0 0 10 10"><path d="M2.5 6.5V2.5h4M7.5 3.5v4h-4" stroke="currentColor" stroke-width="1.4" fill="none"/></svg></b>
    </div><div class="title">${esc(def.name)}</div></div>
    <div class="body"></div><div class="rz"></div></div>`);
  $('#desktop').appendChild(node);
  const win = { id: ++WM.seq, app: id, node, body: $('.body', node), min: false, max: false, cleanup: [] };
  win.setTitle = t => { $('.title', node).textContent = t; };
  win.onClose = fn => win.cleanup.push(fn);
  WM.wins.push(win);
  $('.c', node).onclick = e => { e.stopPropagation(); closeWin(win); };
  $('.m', node).onclick = e => { e.stopPropagation(); minimizeWin(win); };
  $('.x', node).onclick = e => { e.stopPropagation(); toggleMax(win); };
  $('.tb', node).ondblclick = () => toggleMax(win);
  node.addEventListener('mousedown', () => focusWin(win), true);
  drag(win); resize(win);
  focusWin(win);
  requestAnimationFrame(() => node.classList.remove('opening'));
  try { def.render(win, args); } catch (e) { win.body.innerHTML = `<div class="empty">Erreur : ${esc(e.message)}</div>`; console.error(e); }
  updateDock();
  return win;
}
function focusWin(win) {
  WM.wins.forEach(w => w.node.classList.toggle('inactive', w !== win));
  win.node.style.zIndex = ++WM.z; WM.active = win;
  $('#mb-app').textContent = APPS[win.app].name;
}
function closeWin(win) {
  win.cleanup.forEach(f => { try { f(); } catch { } });
  win.node.classList.add('closing');
  setTimeout(() => win.node.remove(), 180);
  WM.wins = WM.wins.filter(w => w !== win);
  const top = WM.wins.filter(w => !w.min).sort((a, b) => b.node.style.zIndex - a.node.style.zIndex)[0];
  if (top) focusWin(top); else { WM.active = null; $('#mb-app').textContent = 'Bureau'; }
  updateDock();
}
function minimizeWin(win) {
  win.min = true; win.node.classList.add('minimizing');
  setTimeout(() => { if (win.min) win.node.classList.add('hidden'); }, 200);
  const top = WM.wins.filter(w => !w.min).sort((a, b) => b.node.style.zIndex - a.node.style.zIndex)[0];
  if (top) focusWin(top); else { WM.active = null; $('#mb-app').textContent = 'Bureau'; }
}
function restoreWin(win) {
  win.min = false; win.node.classList.remove('hidden');
  requestAnimationFrame(() => win.node.classList.remove('minimizing'));
}
function toggleMax(win) {
  const n = win.node;
  if (!win.max) { win.prev = n.style.cssText; Object.assign(n.style, { left: '0px', top: '0px', width: innerWidth + 'px', height: (innerHeight - 30 - (prefs.autohideDock ? 0 : 76)) + 'px' }); n.classList.add('max'); }
  else { n.style.cssText = win.prev; n.style.zIndex = ++WM.z; n.classList.remove('max'); }
  win.max = !win.max;
  win.node.dispatchEvent(new Event('nova-resize'));
}
function drag(win) {
  const tb = $('.tb', win.node);
  tb.addEventListener('mousedown', e => {
    if (e.target.closest('.ctrls') || win.max) return;
    const sx = e.clientX, sy = e.clientY, ox = win.node.offsetLeft, oy = win.node.offsetTop;
    const mv = ev => { win.node.style.left = ox + ev.clientX - sx + 'px'; win.node.style.top = Math.max(0, oy + ev.clientY - sy) + 'px'; };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
}
function resize(win) {
  $('.rz', win.node).addEventListener('mousedown', e => {
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, w = win.node.offsetWidth, h = win.node.offsetHeight;
    const mv = ev => { win.node.style.width = Math.max(320, w + ev.clientX - sx) + 'px'; win.node.style.height = Math.max(200, h + ev.clientY - sy) + 'px'; win.node.dispatchEvent(new Event('nova-resize')); };
    const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); };
    addEventListener('mousemove', mv); addEventListener('mouseup', up);
  });
}

/* ---------- Dock ---------- */
function buildDock() {
  const d = $('#dock'); d.innerHTML = '';
  const add = (id, name, fn) => {
    const it = el(`<div class="dk" data-app="${id}">${appIcon(id)}<span class="dot"></span><span class="tip">${esc(name)}</span></div>`);
    it.onclick = fn; d.appendChild(it);
  };
  add('launcher', 'Lanceur', toggleLauncher);
  add('nova', 'Nova', () => toggleNova());
  DOCK_APPS.forEach(id => add(id, APPS[id].name, () => {
    const w = WM.wins.find(x => x.app === id);
    if (w && WM.active === w && !w.min) minimizeWin(w); else openApp(id);
  }));
  d.appendChild(el('<div class="sep"></div>'));
  add('trash', 'Corbeille', () => openApp('files', { path: '/Corbeille' }));
  // grossissement au survol
  d.addEventListener('mousemove', e => {
    $$('.dk', d).forEach(it => {
      const r = it.getBoundingClientRect(); const dist = Math.abs(e.clientX - (r.left + r.width / 2));
      const s = Math.max(0, 1 - dist / 160); const size = 50 + 22 * s;
      it.style.width = it.style.height = size + 'px';
    });
  });
  d.addEventListener('mouseleave', () => $$('.dk', d).forEach(it => it.style.width = it.style.height = '50px'));
  updateDock();
}
function updateDock() { $$('.dk').forEach(it => it.classList.toggle('run', WM.wins.some(w => w.app === it.dataset.app))); }
let dockTimer;
addEventListener('mousemove', e => {
  if (!prefs.autohideDock) return $('#dock-wrap').classList.remove('hide');
  if (e.clientY > innerHeight - 12) { clearTimeout(dockTimer); $('#dock-wrap').classList.remove('hide'); }
  else if (e.clientY < innerHeight - 100) { clearTimeout(dockTimer); dockTimer = setTimeout(() => $('#dock-wrap').classList.add('hide'), 400); }
});

/* ---------- menus ---------- */
const MENUS = {
  nova: () => [['À propos de NovaOS', () => openApp('about')], '-', ['Réglages système…', () => openApp('settings')], ['Lanceur', toggleLauncher], '-', ['Forcer à quitter…', () => WM.active && closeWin(WM.active), 'Alt+F4'], '-', ['Verrouiller l\'écran', lock, 'Ctrl+L'],
    ...(window.novaNative ? [['Explorateur Windows', () => novaNative.launch('explorer')], ['Gestionnaire des tâches', () => novaNative.launch('taskmgr')], ['PowerShell', () => novaNative.launch('powershell')], ['Invite de commandes', () => novaNative.launch('cmd')], ['Afficher les fenêtres (Ctrl+Alt+N pour revenir)', () => novaNative.showWindows && novaNative.showWindows()], '-', ['Redémarrer…', () => novaNative.power('restart')], ['Éteindre…', () => novaNative.power('shutdown')], ['Fermer la session', () => novaNative.power('logoff')]]
      : [['Redémarrer…', () => location.reload()], ['Fermer la session', lock]])],
  app: () => [[`À propos de ${WM.active ? APPS[WM.active.app].name : 'Bureau'}`, () => openApp('about')], '-', [`Masquer`, () => WM.active && minimizeWin(WM.active)], [`Quitter`, () => WM.active && closeWin(WM.active), 'Ctrl+Q']],
  file: () => [['Nouvelle fenêtre Fichiers', () => openApp('files')], ['Nouveau terminal', () => openApp('terminal', { fresh: true })], ['Nouvelle note', () => openApp('notes', { new: true })], '-', ['Fermer la fenêtre', () => WM.active && closeWin(WM.active), 'Ctrl+W']],
  edit: () => [['Annuler', () => document.execCommand('undo'), 'Ctrl+Z'], '-', ['Couper', () => document.execCommand('cut'), 'Ctrl+X'], ['Copier', () => document.execCommand('copy'), 'Ctrl+C'], ['Coller', null, 'Ctrl+V'], ['Tout sélectionner', () => document.execCommand('selectAll'), 'Ctrl+A']],
  view: () => [[prefs.light ? 'Mode sombre' : 'Mode clair', () => { prefs.light = !prefs.light; savePrefs(); }], [prefs.autohideDock ? 'Toujours afficher le Dock' : 'Masquer le Dock automatiquement', () => { prefs.autohideDock = !prefs.autohideDock; savePrefs(); }], '-', ['Plein écran', () => document.documentElement.requestFullscreen?.()]],
  window: () => [['Réduire', () => WM.active && minimizeWin(WM.active), 'Ctrl+M'], ['Agrandir', () => WM.active && toggleMax(WM.active)], '-', ...WM.wins.map(w => [APPS[w.app].name + (w.min ? ' (réduite)' : ''), () => { if (w.min) restoreWin(w); focusWin(w); }])],
  help: () => [['Demander à Nova', () => toggleNova(true)], ['Raccourcis clavier', () => toast('Raccourcis', 'Ctrl+Espace : Nova · Alt+Espace : recherche · F4 : lanceur · Ctrl+L : verrouiller', 'about')]]
};
let openMenu = null;
function closeMenus() { $$('.menu').forEach(m => m.remove()); $$('#menubar .mi.open').forEach(m => m.classList.remove('open')); openMenu = null; }
function showMenu(anchor, items) {
  closeMenus();
  const m = el('<div class="menu"></div>');
  items.forEach(it => {
    if (it === '-') return m.appendChild(el('<div class="sep"></div>'));
    const [label, fn, kbd] = it;
    const row = el(`<div class="it ${fn ? '' : 'dis'}"><span>${esc(label)}</span>${kbd ? `<kbd>${esc(kbd)}</kbd>` : ''}</div>`);
    row.onclick = () => { closeMenus(); fn && fn(); };
    m.appendChild(row);
  });
  const r = anchor.getBoundingClientRect();
  m.style.left = r.left + 'px'; m.style.top = (r.bottom + 4) + 'px';
  document.body.appendChild(m); anchor.classList.add('open'); openMenu = anchor;
}
function contextMenu(x, y, items) { closeMenus(); const a = { getBoundingClientRect: () => ({ left: x, bottom: y - 4 }), classList: { add() { } } }; showMenu(a, items); }

/* ---------- lanceur ---------- */
function toggleLauncher(force) {
  const L = $('#launcher'); const show = typeof force === 'boolean' ? force : L.classList.contains('out');
  if (show) {
    L.classList.remove('hidden'); requestAnimationFrame(() => L.classList.remove('out'));
    $('#la-q').value = ''; renderLauncher(''); setTimeout(() => $('#la-q').focus(), 50);
  } else { L.classList.add('out'); setTimeout(() => L.classList.add('hidden'), 250); }
}
function renderLauncher(q) {
  const g = $('#la-grid'); g.innerHTML = '';
  Object.entries(APPS).filter(([, a]) => a.name.toLowerCase().includes(q.toLowerCase())).forEach(([id, a]) => {
    const it = el(`<div class="la">${appIcon(id)}<span>${esc(a.name)}</span></div>`);
    it.onclick = e => { e.stopPropagation(); toggleLauncher(false); openApp(id); };
    g.appendChild(it);
  });
}

/* ---------- recherche rapide ---------- */
let spSel = 0, spItems = [];
function toggleSpot(force) {
  const s = $('#spot'); const show = typeof force === 'boolean' ? force : s.classList.contains('hidden');
  s.classList.toggle('hidden', !show);
  if (show) { $('#sp-q').value = ''; renderSpot(''); $('#sp-q').focus(); }
}
function renderSpot(q) {
  const res = $('#sp-res'); spItems = []; q = q.trim();
  if (q) {
    if (/^[\d\s+\-*/().,%^]+$/.test(q) && /\d/.test(q)) {
      try { const v = Function(`"use strict";return (${q.replace(/,/g, '.').replace(/\^/g, '**')})`)(); if (isFinite(v)) spItems.push({ icon: 'calc', label: `= ${+v.toFixed(10)}`, sub: 'Calcul', run: () => navigator.clipboard?.writeText(String(v)) }); } catch { }
    }
    Object.entries(APPS).forEach(([id, a]) => { if (a.name.toLowerCase().includes(q.toLowerCase())) spItems.push({ icon: id, label: a.name, sub: 'Application', run: () => openApp(id) }); });
    VFS.search(q).slice(0, 6).forEach(f => spItems.push({ icon: 'files', label: f.name, sub: f.path, run: () => openApp('files', { path: f.dir }) }));
    (window.SERVERS_CACHE || []).filter(s => (s.name + s.host).toLowerCase().includes(q.toLowerCase())).forEach(s => spItems.push({ icon: 'servers', label: s.name, sub: s.host, run: () => openApp('servers', { select: s.id }) }));
    spItems.push({ icon: 'nova', label: `Demander à Nova : « ${q} »`, sub: 'Assistant', run: () => { toggleNova(true); novaAsk(q); } });
  }
  spSel = 0; drawSpot();
}
function drawSpot() {
  const res = $('#sp-res'); res.classList.toggle('hidden', !spItems.length); res.innerHTML = '';
  spItems.forEach((it, i) => {
    const r = el(`<div class="r ${i === spSel ? 'sel' : ''}">${appIcon(it.icon)}<span>${esc(it.label)}</span><small>${esc(it.sub)}</small></div>`);
    r.onclick = () => { toggleSpot(false); it.run(); }; res.appendChild(r);
  });
}

/* ---------- notifications ---------- */
function toast(title, text, icon = 'nova', ms = 4500) {
  if ($('[data-tg=dnd]').classList.contains('on')) return;
  const t = el(`<div class="toast">${appIcon(icon)}<div><b>${esc(title)}</b><span>${esc(text)}</span></div></div>`);
  $('#toasts').appendChild(t); setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = 0; setTimeout(() => t.remove(), 300); }, ms);
}

/* ---------- système de fichiers virtuel (persistant) ---------- */
const VFS = {
  tree: store.get('vfs', null) || {
    'Bureau': { 'Bienvenue.txt': 'Bienvenue sur NovaOS !\n\nNovaOS est un bureau pensé pour administrer des serveurs :\n- Proxmox : gère tes VM et conteneurs\n- Serveurs : inventaire de tes dédiés et VPS\n- Console SSH : connecte-toi à n\'importe quel serveur\n- Outils réseau : ping, ports, DNS, calcul de sous-réseau\n- Nova : ton assistant (Gemini) — Ctrl+Espace\n' },
    'Documents': { 'Projets': {}, 'Checklist serveur.txt': '1. Mises à jour\n2. Pare-feu\n3. Sauvegardes\n4. Supervision' },
    'Téléchargements': {},
    'Images': { 'fond-nebuleuse.png': '[image]', 'capture.png': '[image]' },
    'Scripts': { 'backup.sh': '#!/bin/bash\nvzdump --all --mode snapshot --storage local --compress zstd\n', 'update.sh': '#!/bin/bash\napt update && apt -y full-upgrade\n' },
    'Corbeille': {}
  },
  save() { store.set('vfs', this.tree); },
  node(path) { let n = this.tree; for (const p of path.split('/').filter(Boolean)) { if (n == null || typeof n !== 'object') return null; n = n[p]; } return n; },
  parent(path) { const parts = path.split('/').filter(Boolean); const name = parts.pop(); return [this.node('/' + parts.join('/')), name]; },
  write(path, content) { const [p, n] = this.parent(path); if (p && typeof p === 'object') { p[n] = content; this.save(); return true; } return false; },
  remove(path) { const [p, n] = this.parent(path); if (p) { delete p[n]; this.save(); } },
  search(q, base = '', n = this.tree, out = []) {
    for (const [k, v] of Object.entries(n)) { const p = base + '/' + k; if (k.toLowerCase().includes(q.toLowerCase())) out.push({ name: k, path: p, dir: base || '/' }); if (v && typeof v === 'object') this.search(q, p, v, out); }
    return out;
  }
};

/* ---------- horloges ---------- */
function tick() {
  const d = new Date();
  $('#mb-clock').textContent = d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) + '  ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('#lg-time').textContent = d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('#lg-date').textContent = d.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}

/* ---------- démarrage / session ---------- */
async function boot() {
  applyPrefs(); tick(); setInterval(tick, 1000);
  const bar = $('#boot .bar i');
  const steps = ['Chargement du noyau', 'Démarrage des services', 'Connexion à novad', 'Préparation du bureau'];
  for (let i = 0; i < steps.length; i++) {
    $('#boot-sub').textContent = steps[i];
    if (i === 2) await detectBackend();
    bar.style.width = ((i + 1) / steps.length * 100) + '%';
    await sleep(380);
  }
  await refreshAuth();
  $('#boot').style.opacity = 0; setTimeout(() => $('#boot').remove(), 600);
  lock();
}
function lock() {
  closeMenus(); toggleNova(false); $('#control').classList.add('hidden');
  const L = $('#login'); L.classList.remove('hidden', 'out'); $('#lg-pw').value = '';
  setTimeout(() => $('#lg-pw').focus(), 100);
}
let AUTH = { real: false, setup: false };
async function refreshAuth() {
  if (!NOVA.online || NOVA.demo) { AUTH = { real: false, setup: false }; return; }
  try {
    const st = await api('/api/auth/status');
    AUTH = { real: true, setup: !st.hasPassword };
    if (st.user) { prefs.user = prefs.user === 'Utilisateur' ? st.user : prefs.user; applyPrefs(); }
  } catch { AUTH = { real: false, setup: false }; }
  $('#lg-hint').textContent = !AUTH.real ? "Maquette : n'importe quel mot de passe fonctionne"
    : AUTH.setup ? 'Première connexion : choisis le mot de passe de NovaOS' : 'Entre ton mot de passe NovaOS';
  $('#lg-pw').placeholder = AUTH.setup ? 'Nouveau mot de passe' : 'Mot de passe';
}
function unlock() {
  $('#login').classList.add('out'); setTimeout(() => $('#login').classList.add('hidden'), 500);
  if ($('#menubar').classList.contains('hidden')) startSession();
}
function shake() { const L = $('#login'); L.classList.add('shake'); setTimeout(() => L.classList.remove('shake'), 400); }
$('#lg-form').addEventListener('submit', async e => {
  e.preventDefault();
  const pw = $('#lg-pw').value;
  if (!pw) return shake();
  if (!AUTH.real) return unlock();
  try {
    if (AUTH.setup) {
      await api('/api/auth/setup', { method: 'POST', body: { password: pw, user: prefs.user } });
      AUTH.setup = false; toast('NovaOS', 'Mot de passe enregistré', 'settings'); return unlock();
    }
    const r = await api('/api/auth/login', { method: 'POST', body: { password: pw } });
    if (r.ok) unlock(); else { $('#lg-pw').value = ''; shake(); }
  } catch (err) { $('#lg-hint').textContent = err.message; shake(); }
});
function startSession() {
  ['#menubar', '#desktop', '#dock-wrap'].forEach(s => $(s).classList.remove('hidden'));
  buildDock();
  const di = $('#desk-icons');
  [['Disque NovaOS', 'disk', () => openApp('files', { path: '/' })], ['Bienvenue.txt', 'doc', () => openApp('notes', { file: '/Bureau/Bienvenue.txt' })], ['Scripts', 'folder', () => openApp('files', { path: '/Scripts' })], ['Mode Jeux / Travail', 'perf', () => openApp('perf')]].forEach(([n, ic, fn]) => {
    const d = el(`<div class="dicon"><div class="ic" style="background:none;box-shadow:none">${GLYPH[ic]}</div><span>${esc(n)}</span></div>`);
    d.onclick = e => { e.stopPropagation(); $$('.dicon').forEach(x => x.classList.remove('sel')); d.classList.add('sel'); };
    d.ondblclick = fn; di.appendChild(d);
  });
  if (NOVA.online) api('/api/install/status').then(st => { if (!st.live) return; const d = el(`<div class="dicon"><div class="ic" style="width:52px;height:52px">${LOGO}</div><span>Installer NovaOS</span></div>`); d.ondblclick = () => openApp('installer'); di.prepend(d); }).catch(() => { });
  setTimeout(() => toast('Bienvenue sur NovaOS', NOVA.online ? (NOVA.demo ? 'Mode démo : les outils serveur affichent des données fictives.' : 'novad est connecté : les outils serveur sont actifs.') : 'Maquette hors ligne : lance novad pour activer Proxmox, SSH et Nova.', 'nova'), 700);
  if (window.startServerWatch) startServerWatch();
}

/* ---------- événements globaux ---------- */
$('#menubar').addEventListener('click', e => {
  const mi = e.target.closest('.mi[data-menu]'); if (!mi) return;
  e.stopPropagation();
  if (openMenu === mi) return closeMenus();
  showMenu(mi, MENUS[mi.dataset.menu]());
});
$('#menubar').addEventListener('mouseover', e => { const mi = e.target.closest('.mi[data-menu]'); if (openMenu && mi && mi !== openMenu) showMenu(mi, MENUS[mi.dataset.menu]()); });
document.addEventListener('click', e => {
  if (!e.target.closest('.menu')) closeMenus();
  if (!e.target.closest('#control') && !e.target.closest('#mb-cc')) $('#control').classList.add('hidden');
  if (!e.target.closest('#spot') && !e.target.closest('#mb-search')) $('#spot').classList.add('hidden');
  if (!e.target.closest('.dicon')) $$('.dicon').forEach(x => x.classList.remove('sel'));
});
$('#desktop').addEventListener('contextmenu', e => {
  if (e.target !== $('#desktop') && e.target !== $('#desk-icons')) return;
  e.preventDefault();
  contextMenu(e.clientX, e.clientY, [['Nouveau dossier', () => { VFS.write('/Bureau/Nouveau dossier', {}); toast('Fichiers', 'Dossier créé dans Bureau', 'files'); }], ['Ouvrir un terminal ici', () => openApp('terminal')], '-', ['Changer le fond d\'écran…', () => openApp('settings', { tab: 'appearance' })], ['Demander à Nova', () => toggleNova(true)]]);
});
$('#launcher').addEventListener('click', e => { if (e.target.id === 'launcher' || e.target.id === 'la-grid') toggleLauncher(false); });
$('#la-q').addEventListener('input', e => renderLauncher(e.target.value));
$('#mb-search').onclick = e => { e.stopPropagation(); toggleSpot(); };
$('#mb-cc').onclick = e => { e.stopPropagation(); $('#control').classList.toggle('hidden'); };
$('#mb-nova').onclick = e => { e.stopPropagation(); toggleNova(); };
$('#mb-net').onclick = () => openApp('network');
$('#mb-srv').onclick = () => openApp('servers');
$('#sp-q').addEventListener('input', e => renderSpot(e.target.value));
$('#sp-q').addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { spSel = Math.min(spItems.length - 1, spSel + 1); drawSpot(); e.preventDefault(); }
  if (e.key === 'ArrowUp') { spSel = Math.max(0, spSel - 1); drawSpot(); e.preventDefault(); }
  if (e.key === 'Enter' && spItems[spSel]) { toggleSpot(false); spItems[spSel].run(); }
  if (e.key === 'Escape') toggleSpot(false);
});
$$('#control .tg').forEach(t => t.onclick = () => {
  const k = t.dataset.tg;
  if (k === 'dark') { prefs.light = !prefs.light; savePrefs(); }
  else if (k === 'dock') { prefs.autohideDock = !prefs.autohideDock; savePrefs(); }
  else { t.classList.toggle('on'); if (k === 'dnd') $('small', t).textContent = t.classList.contains('on') ? 'Activée' : 'Désactivée'; }
});
$('#cc-bright').oninput = e => document.body.style.filter = `brightness(${e.target.value / 100})`;
addEventListener('keydown', e => {
  if ($('#menubar').classList.contains('hidden') || !$('#login').classList.contains('hidden')) return;
  if (e.ctrlKey && e.code === 'Space') { e.preventDefault(); toggleNova(); }
  else if (e.altKey && e.code === 'Space') { e.preventDefault(); toggleSpot(); }
  else if (e.key === 'F4' && !e.altKey) { e.preventDefault(); toggleLauncher(); }
  else if (e.altKey && e.key === 'F4') { e.preventDefault(); WM.active && closeWin(WM.active); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'l') { e.preventDefault(); lock(); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'q' && WM.active) { e.preventDefault(); closeWin(WM.active); }
  else if (e.ctrlKey && e.key.toLowerCase() === 'm' && WM.active) { e.preventDefault(); minimizeWin(WM.active); }
  else if (e.key === 'Escape') { toggleLauncher(false); toggleSpot(false); closeMenus(); }
});
addEventListener('load', boot);
