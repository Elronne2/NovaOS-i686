/* NovaOS — outils d'administration : Proxmox, serveurs dédiés/VPS, SSH, réseau, moniteur */
'use strict';

/* ---------- données de démonstration (maquette sans novad) ---------- */
const DEMO_PVE = {
  nodes: [{ node: 'pve-01', status: 'online', cpu: .23, maxcpu: 16, mem: 41e9, maxmem: 128e9, uptime: 1.9e6 }],
  guests: [
    { vmid: 100, name: 'web-01', type: 'qemu', node: 'pve-01', status: 'running', cpu: .12, maxcpu: 4, mem: 6.1e9, maxmem: 8e9, uptime: 8.2e5 },
    { vmid: 101, name: 'db-01', type: 'qemu', node: 'pve-01', status: 'running', cpu: .05, maxcpu: 2, mem: 2.4e9, maxmem: 4e9, uptime: 8.2e5 },
    { vmid: 110, name: 'game-lobby', type: 'lxc', node: 'pve-01', status: 'running', cpu: .31, maxcpu: 4, mem: 5.2e9, maxmem: 8e9, uptime: 3.1e5 },
    { vmid: 111, name: 'game-survie', type: 'lxc', node: 'pve-01', status: 'stopped', cpu: 0, maxcpu: 4, mem: 0, maxmem: 8e9 },
    { vmid: 120, name: 'backup', type: 'lxc', node: 'pve-01', status: 'running', cpu: .01, maxcpu: 1, mem: 1.8e8, maxmem: 1e9, uptime: 4e4 }
  ],
  storage: [{ storage: 'local-lvm', node: 'pve-01', disk: 6.2e11, maxdisk: 1.8e12, status: 'available' }, { storage: 'backup', node: 'pve-01', disk: 1.1e12, maxdisk: 4e12, status: 'available' }]
};
const DEMO_SERVERS = [
  { id: 'd1', name: 'Serveur dédié (exemple)', kind: 'dedie', host: '198.51.100.10', port: 22, user: 'root', provider: 'Exemple', notes: 'Données de démonstration' },
  { id: 'd2', name: 'VPS (exemple)', kind: 'vps', host: '203.0.113.20', port: 22, user: 'debian', provider: 'Exemple', notes: 'Données de démonstration' }
];
const live = () => NOVA.online && !NOVA.demo;
const KIND = { dedie: 'Dédié', vps: 'VPS', proxmox: 'Proxmox', autre: 'Autre' };
// Traduit les erreurs techniques de novad (Node, ssh2, Proxmox) en message utile ; sinon renvoie le texte d'origine.
const ERR_FR = [
  [/Failed to fetch|NetworkError|Load failed/i, 'novad ne répond pas (service local arrêté ?)'],
  [/HTTP 401|authentication failure|(invalid|no such) token/i, 'jeton API refusé (401) : vérifie l\'identifiant et le secret dans Réglages › Proxmox'],
  [/HTTP 403|Permission check failed/i, 'droits insuffisants pour ce jeton API (403) : donne-lui un rôle dans Proxmox, par exemple PVEVMAdmin'],
  [/reading 'filter'|Réponse Proxmox inattendue/, 'la réponse ne vient pas d\'une API Proxmox : vérifie l\'adresse et le port (8006 en général)'],
  [/Expected "https?:"|Invalid URL/, 'adresse invalide : elle doit commencer par https://'],
  [/self-signed|self signed|certificate/i, 'certificat non reconnu : coche « Accepter le certificat auto-signé » dans Réglages › Proxmox'],
  [/All configured authentication methods failed/, 'identifiants refusés par le serveur (utilisateur, mot de passe ou clé)'],
  [/ECONNREFUSED/, 'connexion refusée : aucun service n\'écoute sur ce port'],
  [/ENOTFOUND|EAI_AGAIN/, 'nom d\'hôte introuvable'],
  [/EHOSTUNREACH|ENETUNREACH/, 'machine injoignable sur le réseau'],
  [/ETIMEDOUT|Délai dépassé|Timed out/i, 'délai dépassé : la machine ne répond pas'],
  [/ECONNRESET|socket hang up/, 'connexion interrompue par le serveur']
];
const errFr = m => (ERR_FR.find(([re]) => re.test(m)) || [])[1] || String(m || 'erreur inconnue');

/* ===== Proxmox ===== */
registerApp('proxmox', {
  name: 'Proxmox', w: 980, h: 600,
  render(win) {
    let clusters = [], cur = null, isDemo = false, data = null, error = '', busy = null, filter = '', closed = false, timer, later;
    const list = () => (NOVA.config?.proxmox || []).filter(p => p.configured);
    const gname = g => g.name || `${g.type === 'qemu' ? 'VM' : 'CT'} ${g.vmid}`;
    function build() {
      clusters = list(); isDemo = !live() || !clusters.length; data = null; error = '';
      cur = isDemo ? 'demo' : (clusters.find(c => c.id === cur) || clusters[0]).id;
      const on = f => f === filter ? 'on' : '';
      win.body.innerHTML = `<div class="app"><div class="side">
      <h6>Datacenters</h6><div id="px-cl"></div>
      <h6>Affichage</h6><div class="s ${on('')}" data-f="">${GLYPH.proxmox}<span>Tout</span></div><div class="s ${on('qemu')}" data-f="qemu">${GLYPH.servers}<span>Machines virtuelles</span></div><div class="s ${on('lxc')}" data-f="lxc">${GLYPH.files}<span>Conteneurs</span></div>
      <h6>Raccourcis</h6><div class="s" data-cfg>${GLYPH.settings}<span>Configurer…</span></div></div>
      <div class="main"><div class="toolbar"><h2 id="px-t">Proxmox</h2><button class="btn" data-a="web">Interface web</button><button class="btn" data-a="refresh">Actualiser</button></div>
      ${isDemo ? `<div class="banner">${live() ? 'Aucun Proxmox configuré : ' : ''}Données de démonstration. ${live() ? 'Ajoute un jeton API dans Réglages › Proxmox.' : 'Lance novad pour te connecter à tes serveurs.'}</div>` : ''}
      <div class="cards" id="px-nodes" style="margin-bottom:14px"></div>
      <table class="t"><thead><tr><th>ID</th><th>Nom</th><th>Type</th><th>Nœud</th><th>État</th><th>CPU</th><th>RAM</th><th>Uptime</th><th></th></tr></thead><tbody id="px-g"></tbody></table>
      <h3 style="margin:18px 0 8px;font-size:14px">Stockage</h3><div class="cards" id="px-st"></div></div></div>`;
      $('#px-cl', win.body).innerHTML = (isDemo ? [{ id: 'demo', name: 'pve-01 (démo)' }] : clusters).map(c => `<div class="s ${c.id === cur ? 'on' : ''}" data-c="${esc(c.id)}">${GLYPH.servers}<span>${esc(c.name)}</span></div>`).join('');
      draw();
    }
    // La configuration peut changer dans Réglages pendant que NovaOS est ouvert : on la relit à chaque actualisation.
    async function sync() {
      if (live()) { try { NOVA.config = await api('/api/config'); } catch { } }
      if (!closed && (!cur || JSON.stringify(list()) !== JSON.stringify(clusters))) build();
    }
    async function load() {
      await sync();
      const id = cur; if (closed || busy === id) return;
      busy = id; let d = null, err = '';
      try { d = isDemo ? DEMO_PVE : await api(`/api/pve/${id}/overview`); } catch (e) { err = errFr(e.message); }
      if (busy === id) busy = null;
      if (closed || id !== cur) return; // réponse tardive d'un autre datacenter : on l'ignore
      data = d; error = err; draw();
    }
    function draw() {
      const c = isDemo ? { name: 'pve-01' } : clusters.find(x => x.id === cur);
      $('#px-t', win.body).textContent = `Proxmox — ${c?.name || ''}`;
      if (!data) {
        $('#px-nodes', win.body).innerHTML = $('#px-st', win.body).innerHTML = '';
        $('#px-g', win.body).innerHTML = `<tr><td colspan="9" class="empty">${error ? `Connexion impossible à ${esc(c?.url || '')} : ${esc(error)}` : 'Chargement…'}</td></tr>`;
        return;
      }
      $('#px-nodes', win.body).innerHTML = data.nodes.map(n => `<div class="card kpi"><span>Nœud</span><b>${esc(n.node)} <span class="pill ${n.status === 'online' ? 'ok' : 'bad'}">${n.status === 'online' ? 'en ligne' : esc(n.status)}</span></b>
        <div class="muted" style="margin-top:6px">CPU ${Math.round((n.cpu || 0) * 100)} % · ${n.maxcpu || '?'} cœurs</div><div class="meter"><i style="width:${Math.round((n.cpu || 0) * 100)}%"></i></div>
        <div class="muted" style="margin-top:6px">RAM ${fmtBytes(n.mem)} / ${fmtBytes(n.maxmem)}</div><div class="meter"><i style="width:${n.maxmem ? Math.round(n.mem / n.maxmem * 100) : 0}%"></i></div></div>`).join('')
        + `<div class="card kpi"><span>Invités</span><b>${data.guests.filter(g => g.status === 'running').length} / ${data.guests.length}</b><div class="muted">en marche</div></div>`;
      const rows = data.guests.filter(g => !filter || g.type === filter);
      $('#px-g', win.body).innerHTML = rows.map(g => `<tr>
        <td class="mono">${g.vmid}</td><td><b>${esc(g.name || '—')}</b></td><td>${g.type === 'qemu' ? 'VM' : 'CT'}</td><td>${esc(g.node)}</td>
        <td><span class="pill ${g.status === 'running' ? 'ok' : g.status === 'stopped' ? 'bad' : 'warn'}">${g.status === 'running' ? 'en marche' : g.status === 'stopped' ? 'arrêtée' : esc(g.status)}</span></td>
        <td>${g.status === 'running' ? Math.round((g.cpu || 0) * 100) + ' %' : '—'}</td><td>${g.status === 'running' ? fmtBytes(g.mem) + ' / ' + fmtBytes(g.maxmem) : fmtBytes(g.maxmem)}</td>
        <td>${g.uptime ? fmtDur(g.uptime) : '—'}</td>
        <td style="white-space:nowrap">${g.status === 'running'
          ? `<button class="btn sm" data-p="reboot" data-id="${g.vmid}">Redémarrer</button> <button class="btn sm dan" data-p="shutdown" data-id="${g.vmid}">Arrêter</button>`
          : `<button class="btn sm pri" data-p="start" data-id="${g.vmid}">Démarrer</button>`}</td></tr>`).join('') || '<tr><td colspan="9" class="empty">Aucun invité</td></tr>';
      $('#px-st', win.body).innerHTML = data.storage.map(s => `<div class="card kpi"><span>${esc(s.node)}</span><b style="font-size:15px">${esc(s.storage)}</b><div class="muted">${fmtBytes(s.disk)} / ${fmtBytes(s.maxdisk)}</div><div class="meter"><i style="width:${s.maxdisk ? Math.round(s.disk / s.maxdisk * 100) : 0}%"></i></div></div>`).join('');
    }
    win.body.addEventListener('click', async e => {
      const t = e.target.closest('[data-c],[data-f],[data-a],[data-p],[data-cfg]'); if (!t) return;
      if (t.dataset.c) { cur = t.dataset.c; data = null; error = ''; $$('[data-c]', win.body).forEach(x => x.classList.toggle('on', x === t)); draw(); load(); }
      if (t.dataset.f !== undefined && t.hasAttribute('data-f')) { filter = t.dataset.f; $$('[data-f]', win.body).forEach(x => x.classList.toggle('on', x === t)); draw(); }
      if (t.hasAttribute('data-cfg')) openApp('settings', { tab: 'proxmox' });
      if (t.dataset.a === 'refresh') load();
      if (t.dataset.a === 'web') { const c = clusters.find(x => x.id === cur); c ? openApp('browser', { url: c.url }) : toast('Proxmox', 'Ajoute d\'abord un serveur dans Réglages › Proxmox', 'proxmox'); }
      if (t.dataset.p) {
        const g = data?.guests.find(x => x.vmid === +t.dataset.id); if (!g) return;
        const label = { start: 'Démarrer', shutdown: 'Arrêter proprement', reboot: 'Redémarrer' }[t.dataset.p];
        if (t.dataset.p !== 'start' && !confirm(`${label} ${gname(g)} (${g.vmid}) ?`)) return;
        if (isDemo) { g.status = t.dataset.p === 'shutdown' ? 'stopped' : 'running'; if (g.status === 'running') { g.cpu = .05; g.mem = g.maxmem * .3; g.uptime = 5; } else { g.cpu = 0; g.mem = 0; g.uptime = 0; } draw(); return toast('Proxmox (démo)', `${label} : ${gname(g)}`, 'proxmox'); }
        try { await api(`/api/pve/${cur}/power`, { method: 'POST', body: { node: g.node, type: g.type, vmid: g.vmid, action: t.dataset.p } }); toast('Proxmox', `${label} : ${gname(g)} — tâche envoyée`, 'proxmox'); if (!closed) { clearTimeout(later); later = setTimeout(load, 2500); } }
        catch (err) { toast('Proxmox', errFr(err.message), 'proxmox'); }
      }
    });
    load(); timer = setInterval(load, 10000); win.onClose(() => { closed = true; clearInterval(timer); clearTimeout(later); });
    win.refresh = load;
  }
});

/* ===== Serveurs (dédiés, VPS) ===== */
window.SERVERS_CACHE = [];
let SRV_ERROR = '';
async function loadServers() {
  SRV_ERROR = '';
  if (!live()) window.SERVERS_CACHE = store.get('demoServers', DEMO_SERVERS);
  else { try { window.SERVERS_CACHE = await api('/api/servers'); } catch (e) { SRV_ERROR = errFr(e.message); } }
  return window.SERVERS_CACHE;
}
const SRV_STATE = {}, SRV_WARNED = {};
async function probeServer(s) {
  if (!NOVA.online) { SRV_STATE[s.id] = { open: s.kind !== 'vps', ms: 4 + Math.random() * 30, demo: true }; return SRV_STATE[s.id]; }
  const r = await api(`/api/net/ping?host=${encodeURIComponent(s.host)}&port=${s.port || 22}`).catch(e => ({ open: false, error: e.message }));
  SRV_STATE[s.id] = r; return r;
}
const srvDown = () => window.SERVERS_CACHE.filter(s => SRV_STATE[s.id] && !SRV_STATE[s.id].open);
function drawServerBadge() {
  const n = SRV_ERROR ? 0 : window.SERVERS_CACHE.length, down = n ? srvDown().length : 0;
  $('#mb-srv-n').textContent = n ? `${n - down}/${n}` : '';
  $('#mb-srv').style.color = down ? 'var(--bad)' : '';
}
window.startServerWatch = async function () {
  const run = async () => {
    const list = await loadServers(); if (!SRV_ERROR) await Promise.all(list.map(probeServer));
    drawServerBadge(); WM.wins.find(w => w.app === 'servers')?.redraw?.();
    if (SRV_ERROR) return;
    list.forEach(s => { if (SRV_STATE[s.id]?.open) delete SRV_WARNED[s.id]; });
    srvDown().forEach(s => { if (!SRV_WARNED[s.id]) { SRV_WARNED[s.id] = true; toast('Serveur injoignable', `${s.name} (${s.host}) ne répond pas sur le port ${s.port || 22}`, 'servers', 7000); } });
  };
  run(); setInterval(run, 60000);
};
registerApp('servers', {
  name: 'Serveurs', w: 960, h: 580,
  render(win, args) {
    let kind = '', sel = args.select || null;
    win.body.innerHTML = `<div class="app"><div class="side">
      <h6>Inventaire</h6><div class="s on" data-k="">${GLYPH.servers}<span>Tous</span></div>${[['dedie','Dédiés'],['vps','VPS'],['proxmox','Proxmox'],['autre','Autres']].map(([k, n]) => `<div class="s" data-k="${k}">${GLYPH.servers}<span>${n}</span></div>`).join('')}
      </div><div class="main"><div class="toolbar"><h2>Serveurs dédiés & VPS</h2><button class="btn" data-a="probe">Tester tout</button><button class="btn pri" data-a="add">＋ Ajouter</button></div>
      ${!live() ? '<div class="banner">Mode maquette : l\'inventaire est enregistré dans ce navigateur et les tests sont simulés.</div>' : ''}
      <table class="t"><thead><tr><th>Nom</th><th>Type</th><th>Hôte</th><th>Fournisseur</th><th>État</th><th></th></tr></thead><tbody></tbody></table></div></div>`;
    const tb = $('tbody', win.body);
    async function draw() {
      const list = (await loadServers()).filter(s => !kind || s.kind === kind);
      drawServerBadge();
      if (SRV_ERROR) { tb.innerHTML = `<tr><td colspan="6" class="empty">Inventaire indisponible : ${esc(SRV_ERROR)}</td></tr>`; return; }
      tb.innerHTML = list.map(s => { const st = SRV_STATE[s.id]; return `<tr data-id="${s.id}" style="${s.id === sel ? 'background:var(--accent-soft)' : ''}">
        <td><b>${esc(s.name)}</b>${s.notes ? `<div class="muted" style="font-size:11.5px">${esc(s.notes)}</div>` : ''}</td><td>${KIND[s.kind] || esc(s.kind)}</td>
        <td class="mono">${esc(s.user)}@${esc(s.host)}:${s.port || 22}</td><td>${esc(s.provider || '—')}</td>
        <td>${st ? `<span class="pill ${st.open ? 'ok' : 'bad'}">${st.open ? Math.round(st.ms) + ' ms' : 'injoignable'}</span>` : '<span class="pill">—</span>'}</td>
        <td style="white-space:nowrap"><button class="btn sm pri" data-ssh="${s.id}">SSH</button> <button class="btn sm" data-edit="${s.id}">Modifier</button> <button class="btn sm dan" data-del="${s.id}">✕</button></td></tr>`; }).join('') || `<tr><td colspan="6" class="empty">${kind ? 'Aucun serveur de ce type.' : 'Aucun serveur.'} Clique sur « Ajouter ».</td></tr>`;
    }
    function form(s = { kind: 'vps', port: 22, user: 'root' }) {
      const m = el(`<div class="modal"><div class="card"><h3 style="margin-top:0">${s.id ? 'Modifier' : 'Ajouter'} un serveur</h3>
        <div class="field"><label>Nom</label><input class="inp" name="name" value="${esc(s.name || '')}" placeholder="Mon VPS"></div>
        <div class="row"><div class="field sp"><label>Type</label><select class="inp" name="kind">${Object.entries(KIND).map(([k, n]) => `<option value="${k}" ${s.kind === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div><div class="field sp"><label>Fournisseur</label><input class="inp" name="provider" value="${esc(s.provider || '')}" placeholder="Hébergeur"></div></div>
        <div class="row"><div class="field sp"><label>Hôte / IP</label><input class="inp" name="host" value="${esc(s.host || '')}"></div><div class="field" style="width:90px"><label>Port SSH</label><input class="inp" name="port" value="${s.port || 22}"></div></div>
        <div class="row"><div class="field sp"><label>Utilisateur</label><input class="inp" name="user" value="${esc(s.user || 'root')}"></div><div class="field sp"><label>Mot de passe (optionnel)</label><input class="inp" type="password" name="password" placeholder="${s.hasPassword ? 'enregistré' : ''}"></div></div>
        <div class="field"><label>Notes</label><textarea class="inp" name="notes" rows="2">${esc(s.notes || '')}</textarea></div>
        <div class="row"><div class="sp"></div><button class="btn" data-x>Annuler</button><button class="btn pri" data-ok>Enregistrer</button></div></div></div>`);
      win.body.appendChild(m);
      $('[data-x]', m).onclick = () => m.remove();
      $('[data-ok]', m).onclick = async e => {
        const ok = e.currentTarget, v = Object.fromEntries($$('[name]', m).map(i => [i.name, i.name === 'password' ? i.value : i.value.trim()])); v.id = s.id; v.port = Number(v.port || 22);
        if (!v.host) return toast('Serveurs', 'L\'hôte est obligatoire', 'servers');
        if (!Number.isInteger(v.port) || v.port < 1 || v.port > 65535) return toast('Serveurs', 'Le port doit être un nombre entre 1 et 65535', 'servers');
        ok.disabled = true; // un double clic créait deux fiches
        if (live()) { try { v.id = (await api('/api/servers', { method: 'POST', body: v })).id; } catch (e) { ok.disabled = false; return toast('Erreur', errFr(e.message), 'servers'); } }
        else { const l = store.get('demoServers', DEMO_SERVERS); delete v.password; if (v.id) l[l.findIndex(x => x.id === v.id)] = v; else l.push({ ...v, id: Math.random().toString(36).slice(2, 8) }); store.set('demoServers', l); }
        m.remove(); delete SRV_STATE[v.id]; delete SRV_WARNED[v.id]; await draw(); // l'ancien état ne vaut plus pour la nouvelle adresse
        const saved = window.SERVERS_CACHE.find(x => x.id === v.id); if (saved) { await probeServer(saved); draw(); }
      };
    }
    win.body.addEventListener('click', async e => {
      const t = e.target;
      const k = t.closest('[data-k]'); if (k) { kind = k.dataset.k; $$('[data-k]', win.body).forEach(x => x.classList.toggle('on', x === k)); draw(); }
      const a = t.closest('[data-a]')?.dataset.a;
      if (a === 'add') form();
      if (a === 'probe') { tb.style.opacity = .6; await Promise.all(window.SERVERS_CACHE.map(probeServer)); tb.style.opacity = 1; draw(); }
      const id = t.dataset.ssh || t.dataset.edit || t.dataset.del; if (!id) return;
      const s = window.SERVERS_CACHE.find(x => x.id === id);
      if (t.dataset.ssh) openApp('ssh', { serverId: s.id, host: s.host, port: s.port, user: s.user, name: s.name });
      if (t.dataset.edit) form(s);
      if (t.dataset.del && confirm(`Retirer ${s.name} de l'inventaire ?`)) {
        if (live()) await api(`/api/servers/${id}`, { method: 'DELETE' }).catch(err => toast('Erreur', errFr(err.message), 'servers'));
        else store.set('demoServers', store.get('demoServers', DEMO_SERVERS).filter(x => x.id !== id));
        draw();
      }
    });
    draw(); win.redraw = draw; win.select = id => { sel = id; draw(); };
  },
  onArgs(win, a) { if (a.select) win.select(a.select); }
});

/* ===== Console SSH ===== */
let xtermLoaded = null;
function loadXterm() {
  if (xtermLoaded) return xtermLoaded;
  xtermLoaded = new Promise((res, rej) => {
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/vendor/xterm.css'; document.head.appendChild(css);
    const s1 = document.createElement('script'); s1.src = '/vendor/xterm.js';
    s1.onload = () => { const s2 = document.createElement('script'); s2.src = '/vendor/addon-fit.js'; s2.onload = res; s2.onerror = rej; document.head.appendChild(s2); };
    s1.onerror = rej; document.head.appendChild(s1);
  });
  return xtermLoaded;
}
registerApp('ssh', {
  name: 'Console SSH', w: 860, h: 520, single: false,
  render(win, args) {
    let closed = false; win.onClose(() => { closed = true; });
    const connectForm = () => {
      win.body.innerHTML = `<div class="main" style="max-width:520px;margin:0 auto;padding:30px">
        <div class="toolbar"><h2>Nouvelle connexion SSH</h2></div>
        ${!live() ? '<div class="banner">La console SSH nécessite novad (ISO NovaOS, NovaOS pour Windows ou serveur). Dans cette maquette, la connexion est simulée.</div>' : ''}
        <div class="field"><label>Serveur enregistré</label><select class="inp" id="ss-srv"><option value="">— saisie manuelle —</option>${window.SERVERS_CACHE.map(s => `<option value="${s.id}">${esc(s.name)} (${esc(s.host)})</option>`).join('')}</select></div>
        <div class="row"><div class="field sp"><label>Hôte</label><input class="inp" id="ss-h" value="${esc(args.host || '')}"></div><div class="field" style="width:90px"><label>Port</label><input class="inp" id="ss-p" value="${args.port || 22}"></div></div>
        <div class="row"><div class="field sp"><label>Utilisateur</label><input class="inp" id="ss-u" value="${esc(args.user || 'root')}"></div><div class="field sp"><label>Mot de passe</label><input class="inp" type="password" id="ss-pw"></div></div>
        <div class="field"><label>Clé privée (optionnel, format OpenSSH)</label><textarea class="inp mono" id="ss-k" rows="3" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"></textarea></div>
        <button class="btn pri" id="ss-go">Se connecter</button></div>`;
      $('#ss-srv', win.body).onchange = e => { const s = window.SERVERS_CACHE.find(x => x.id === e.target.value); if (s) { $('#ss-h', win.body).value = s.host; $('#ss-p', win.body).value = s.port; $('#ss-u', win.body).value = s.user; } };
      // Hôte ou port modifié à la main : ce n'est plus le serveur enregistré (sinon novad se connecterait à l'ancien, avec son mot de passe).
      $('#ss-h', win.body).oninput = $('#ss-p', win.body).oninput = () => { $('#ss-srv', win.body).value = ''; };
      if (args.serverId) { $('#ss-srv', win.body).value = args.serverId; setTimeout(() => $('#ss-pw', win.body)?.focus(), 50); }
      $('#ss-go', win.body).onclick = () => connect({ serverId: $('#ss-srv', win.body).value || undefined, host: $('#ss-h', win.body).value.trim(), port: +$('#ss-p', win.body).value || 22, user: $('#ss-u', win.body).value.trim(), password: $('#ss-pw', win.body).value, privateKey: $('#ss-k', win.body).value.trim() || undefined });
      $('#ss-pw', win.body).onkeydown = e => e.key === 'Enter' && $('#ss-go', win.body).click();
    };
    async function connect(o) {
      if (!o.host) return toast('SSH', 'L\'hôte est obligatoire', 'ssh');
      if (!Number.isInteger(o.port) || o.port < 1 || o.port > 65535) return toast('SSH', 'Le port doit être un nombre entre 1 et 65535', 'ssh');
      win.setTitle(`${o.user}@${o.host}`);
      if (!live()) return demoShell(o);
      try { await loadXterm(); } catch { return toast('SSH', 'Impossible de charger xterm.js', 'ssh'); }
      if (closed) return; // fenêtre fermée pendant le chargement : ne pas ouvrir de connexion orpheline
      win.body.innerHTML = '<div class="xwrap"><div style="height:100%"></div></div>'; // FitAddon ignore la marge de .xwrap : sans ce bloc, la dernière ligne peut être coupée
      const term = new Terminal({ fontFamily: 'JetBrains Mono, Cascadia Code, Consolas, monospace', fontSize: 13, cursorBlink: true, theme: { background: '#0a0912', foreground: '#d8d6ea', cursor: '#a78bfa', selectionBackground: '#7c5cff55' } });
      const fit = new FitAddon.FitAddon(); term.loadAddon(fit); term.open($('.xwrap > div', win.body)); fit.fit();
      term.writeln(`\x1b[35m✦ NovaOS\x1b[0m — connexion à ${o.user}@${o.host}:${o.port}…`);
      const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/ssh`);
      let opened = false, ended = false, sized = false;
      ws.onopen = () => { opened = true; ws.send(JSON.stringify({ t: 'open', ...o, cols: term.cols, rows: term.rows })); };
      ws.onmessage = ev => {
        const m = JSON.parse(ev.data);
        if (m.t === 'o') { if (!sized) { sized = true; rs(); } term.write(Uint8Array.from(atob(m.d), c => c.charCodeAt(0))); } // novad ignore les tailles reçues avant l'ouverture du shell
        if (m.t === 'err') { ended = true; term.writeln(`\r\n\x1b[31mErreur : ${errFr(m.d)}\x1b[0m`); }
        if (m.t === 'close') { ended = true; term.writeln('\r\n\x1b[90m[session terminée]\x1b[0m'); }
      };
      ws.onclose = () => { if (closed || ended) return; term.writeln(opened ? '\r\n\x1b[90m[déconnecté]\x1b[0m' : '\r\n\x1b[31mErreur : console SSH inaccessible (novad arrêté ou session NovaOS expirée : Ctrl+L pour te reconnecter)\x1b[0m'); };
      term.onData(d => ws.readyState === 1 && ws.send(JSON.stringify({ t: 'i', d })));
      const rs = () => { try { fit.fit(); ws.readyState === 1 && ws.send(JSON.stringify({ t: 'resize', cols: term.cols, rows: term.rows })); } catch { } };
      win.node.addEventListener('nova-resize', rs); addEventListener('resize', rs);
      win.onClose(() => { ws.close(); term.dispose(); removeEventListener('resize', rs); });
      term.focus();
    }
    function demoShell(o) {
      win.body.innerHTML = '<div class="term"></div>';
      const T = $('.term', win.body);
      const w = (h, c = '') => { const l = el(`<div class="l ${c}"></div>`); l.innerHTML = h; T.appendChild(l); T.scrollTop = T.scrollHeight; };
      w(`<span class="p">✦ NovaOS</span> — connexion simulée à ${esc(o.user)}@${esc(o.host)}:${o.port}`);
      w(`Linux ${esc(o.host)} 6.8.12-pve #1 SMP x86_64\n\nDernière connexion : ${new Date().toLocaleString('fr-FR')}`, 'g');
      const prompt = () => `<span class="g">${esc(o.user)}@${esc(o.host.split('.')[0])}</span>:<span class="h">~</span># `;
      const line = el(`<div class="l"><span>${prompt()}</span><input spellcheck="false"></div>`); T.appendChild(line);
      const inp = $('input', line); inp.focus(); T.onclick = () => inp.focus();
      const fake = { uptime: ' 10:42:01 up 21 days,  3:12,  1 user,  load average: 0.21, 0.30, 0.28', 'df -h': 'Filesystem      Size  Used Avail Use% Mounted on\n/dev/sda1        98G   41G   53G  44% /', 'free -h': '               total        used        free\nMem:            31Gi       12Gi       19Gi', qm: 'Utilisation : qm list | qm start <vmid> | qm shutdown <vmid>', 'qm list': '      VMID NAME                 STATUS\n       100 web-01        running\n       101 db-01              running', 'pct list': 'VMID       Status     Name\n110        running    game-lobby\n111        stopped    game-survie', whoami: o.user, hostname: o.host.split('.')[0] };
      inp.onkeydown = e => { if (e.key !== 'Enter') return; const v = inp.value.trim(); inp.value = ''; const l = el(`<div class="l">${prompt()}${esc(v)}</div>`); T.insertBefore(l, line); if (v === 'exit') return closeWin(win); if (v) { const r = el(`<div class="l">${esc(fake[v] ?? `${v.split(' ')[0]}: commande simulée (maquette)`)}</div>`); T.insertBefore(r, line); } T.scrollTop = T.scrollHeight; };
    }
    const saved = window.SERVERS_CACHE.find(x => x.id === args.serverId);
    // Sans mot de passe enregistré, la connexion directe échoue toujours : on demande le mot de passe ou la clé.
    if (args.host && (args.password || (args.serverId && (!live() || saved?.hasPassword)))) connect({ ...args, port: +args.port || 22 }); else connectForm();
  }
});

/* ===== Outils réseau ===== */
registerApp('nettools', {
  name: 'Outils réseau', w: 820, h: 560,
  render(win) {
    win.body.innerHTML = `<div class="main"><div class="tabs"><span class="on" data-t="ping">Ping / ports</span><span data-t="dns">DNS</span><span data-t="subnet">Sous-réseau</span><span data-t="scan">Scan de ports</span></div><div id="nt"></div></div>`;
    const V = $('#nt', win.body);
    let job = 0; win.onClose(() => job++); // tout test en cours s'arrête si on relance, change d'onglet ou ferme
    const noHost = h => !h && !toast('Outils réseau', 'Indique un hôte', 'nettools');
    const needLive = () => !NOVA.online ? '<div class="banner">Ces tests passent par novad. Lance l\'ISO, NovaOS pour Windows ou le serveur pour les activer.</div>' : '';
    const views = {
      ping() {
        V.innerHTML = `${needLive()}<div class="row"><input class="inp" id="h" placeholder="exemple.com ou 192.0.2.10"><input class="inp" id="p" value="443" style="width:90px"><button class="btn pri" id="go">Tester</button></div><div class="card mono" id="o" style="margin-top:12px;min-height:160px;white-space:pre-wrap"></div>`;
        $('#go', V).onclick = async () => {
          const h = $('#h', V).value.trim(), p = $('#p', V).value.trim(), o = $('#o', V); if (noHost(h)) return;
          const my = ++job; o.textContent = '';
          for (let i = 0; i < 5 && my === job; i++) { const r = NOVA.online ? await api(`/api/net/ping?host=${encodeURIComponent(h)}&port=${encodeURIComponent(p)}`).catch(e => ({ error: e.message })) : { open: true, ms: 10 + Math.random() * 20 }; if (my !== job) return; o.textContent += r.open ? `✔ ${h}:${p}  ${r.ms.toFixed(1)} ms\n` : `✘ ${h}:${p}  ${errFr(r.error)}\n`; await sleep(400); }
        };
      },
      dns() {
        V.innerHTML = `${needLive()}<div class="row"><input class="inp" id="n" placeholder="exemple.com"><select class="inp" id="t" style="width:110px">${['A', 'AAAA', 'MX', 'TXT', 'NS', 'CNAME', 'SOA', 'PTR'].map(x => `<option>${x}</option>`).join('')}</select><button class="btn pri" id="go">Résoudre</button></div><div class="card mono" id="o" style="margin-top:12px;min-height:160px;white-space:pre-wrap"></div>`;
        $('#go', V).onclick = async () => {
          const n = $('#n', V).value.trim(), t = $('#t', V).value, o = $('#o', V);
          if (!NOVA.online) { o.textContent = 'novad requis'; return; }
          const my = ++job;
          const r = await api(`/api/net/dns?name=${encodeURIComponent(n)}&type=${t}`).catch(e => ({ error: e.message, records: [] }));
          if (my !== job) return;
          const recs = [].concat(r.records || []); // SOA : un seul objet, pas une liste
          o.textContent = recs.length ? recs.map(x => typeof x === 'object' ? JSON.stringify(x) : x).join('\n') : `Aucun enregistrement ${t} (${errFr(r.error || 'réponse vide')})`;
        };
      },
      subnet() {
        V.innerHTML = `<div class="row"><input class="inp" id="c" value="192.168.1.0/24"><button class="btn pri" id="go">Calculer</button></div><table class="t" style="margin-top:12px"><tbody id="o"></tbody></table>`;
        const calc = () => {
          const m = $('#c', V).value.trim().match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/); const o = $('#o', V);
          if (!m || m.slice(1, 5).some(x => x > 255) || m[5] > 32) { o.innerHTML = '<tr><td class="empty">Format attendu : 192.168.1.0/24</td></tr>'; return; }
          const ip = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0, bits = +m[5];
          const mask = bits ? (0xffffffff << (32 - bits)) >>> 0 : 0, net = (ip & mask) >>> 0, bc = (net | ~mask) >>> 0;
          const s = n => [24, 16, 8, 0].map(k => (n >>> k) & 255).join('.');
          const hosts = bits >= 31 ? (bits === 32 ? 1 : 2) : bc - net - 1;
          o.innerHTML = [['Réseau', s(net) + '/' + bits], ['Masque', s(mask)], ['Wildcard', s(~mask >>> 0)], ['Première adresse', s(bits >= 31 ? net : net + 1)], ['Dernière adresse', s(bits >= 31 ? bc : bc - 1)], ['Diffusion', bits >= 31 ? 'aucune' : s(bc)], ['Hôtes utilisables', hosts.toLocaleString('fr-FR')]].map(([k, v]) => `<tr><td class="muted">${k}</td><td class="mono">${v}</td></tr>`).join('');
        };
        $('#go', V).onclick = calc; calc();
      },
      scan() {
        V.innerHTML = `${needLive()}<div class="row"><input class="inp" id="h" placeholder="192.0.2.10"><button class="btn pri" id="go">Scanner les ports courants</button></div><div class="cards" id="o" style="margin-top:12px"></div>`;
        const PORTS = [[22, 'SSH'], [80, 'HTTP'], [443, 'HTTPS'], [8006, 'Proxmox'], [3306, 'MySQL'], [5432, 'PostgreSQL'], [25565, 'Minecraft'], [3389, 'RDP'], [21, 'FTP'], [25, 'SMTP'], [53, 'DNS'], [8080, 'HTTP alt']];
        $('#go', V).onclick = async () => {
          const h = $('#h', V).value.trim(), o = $('#o', V); if (noHost(h)) return;
          const my = ++job;
          o.innerHTML = PORTS.map(([p, n]) => `<div class="card" id="sc${p}"><b>${p}</b> <span class="muted">${n}</span><div><span class="pill">test…</span></div></div>`).join('');
          await Promise.all(PORTS.map(async ([p]) => {
            const r = NOVA.online ? await api(`/api/net/port?host=${encodeURIComponent(h)}&port=${p}`).catch(e => ({ error: e.message })) : { open: [22, 80, 443, 8006].includes(p), ms: 3 };
            if (my !== job) return;
            const why = /ENOTFOUND|EAI_AGAIN/.test(r.error) ? 'hôte introuvable' : /invalide/.test(r.error) ? 'hôte invalide' : /fetch/i.test(r.error) ? 'novad ne répond pas' : /dépassé|UNREACH|TIMEDOUT/.test(r.error) ? 'sans réponse' : 'fermé';
            $(`#sc${p} div`, o).innerHTML = r.open ? `<span class="pill ok">ouvert · ${Math.round(r.ms)} ms</span>` : `<span class="pill ${why === 'fermé' ? 'bad' : 'warn'}">${why}</span>`;
          }));
        };
      }
    };
    $('.tabs', win.body).onclick = e => { const t = e.target.closest('[data-t]'); if (!t) return; $$('.tabs span', win.body).forEach(x => x.classList.toggle('on', x === t)); job++; views[t.dataset.t](); };
    views.ping();
  }
});

/* ===== Moniteur d'activité ===== */
registerApp('monitor', {
  name: 'Moniteur', w: 760, h: 480,
  render(win) {
    win.body.innerHTML = `<div class="main"><div class="toolbar"><h2>Moniteur d'activité</h2><span class="muted" id="mo-h"></span></div>
      <div class="cards" id="mo-k"></div><div class="card" style="margin-top:12px"><b>Processeur — 60 s</b><svg id="mo-g" viewBox="0 0 600 140" preserveAspectRatio="none" style="width:100%;height:140px;margin-top:8px"></svg></div></div>`;
    const hist = []; let timer;
    async function tickM() {
      let s = NOVA.online ? await api('/api/sys').catch(() => null) : null;
      if (!s && NOVA.online) { // ne jamais afficher de valeurs inventées à la place de la vraie machine
        $('#mo-h', win.body).textContent = 'novad ne répond pas';
        $('#mo-k', win.body).innerHTML = '<div class="empty" style="grid-column:1/-1">Mesures indisponibles : novad ne répond pas (service local arrêté ?). Nouvel essai chaque seconde.</div>';
        return;
      }
      if (!s) { const last = hist.at(-1) ?? 20; s = { hostname: 'maquette', kernel: 'navigateur', cpu: Math.max(2, Math.min(95, last + (Math.random() - .5) * 18)), cores: navigator.hardwareConcurrency || 4, memTotal: 16e9, memFree: 9e9, uptime: performance.now() / 1000, nets: [] }; }
      hist.push(s.cpu); if (hist.length > 60) hist.shift();
      $('#mo-h', win.body).textContent = `${s.hostname} · ${s.kernel}`;
      const memPct = Math.round((1 - s.memFree / s.memTotal) * 100);
      $('#mo-k', win.body).innerHTML = `<div class="card kpi"><span>CPU (${s.cores} cœurs)</span><b>${Math.round(s.cpu)} %</b><div class="meter"><i style="width:${s.cpu}%"></i></div></div>
        <div class="card kpi"><span>Mémoire</span><b>${memPct} %</b><div class="muted">${fmtBytes(s.memTotal - s.memFree)} / ${fmtBytes(s.memTotal)}</div><div class="meter"><i style="width:${memPct}%"></i></div></div>
        <div class="card kpi"><span>Allumé depuis</span><b>${fmtDur(s.uptime)}</b></div>
        <div class="card kpi"><span>Réseau</span><b style="font-size:14px" class="mono">${esc(s.nets.map(n => n.ip).join(' · ') || '—')}</b></div>`;
      const pts = hist.map((v, i) => `${(i / 59) * 600},${140 - v * 1.3}`).join(' ');
      $('#mo-g', win.body).innerHTML = `<defs><linearGradient id="mg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${prefs.accent}" stop-opacity=".5"/><stop offset="1" stop-color="${prefs.accent}" stop-opacity="0"/></linearGradient></defs>
        <polygon points="0,140 ${pts} ${((hist.length - 1) / 59) * 600},140" fill="url(#mg)"/><polyline points="${pts}" fill="none" stroke="${prefs.accent}" stroke-width="2" vector-effect="non-scaling-stroke"/>`;
    }
    tickM(); timer = setInterval(tickM, 1000); win.onClose(() => clearInterval(timer));
  }
});
