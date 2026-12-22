/* NovaOS — applications de base */
'use strict';

/* ---------- aides communes ---------- */
// Lecture stricte du disque virtuel : ignore les propriétés héritées (« constructor », « __proto__ »…)
const vfsGet = path => { let n = VFS.tree; for (const p of path.split('/').filter(Boolean)) { if (!n || typeof n !== 'object' || !Object.hasOwn(n, p)) return undefined; n = n[p]; } return n; };
const vfsDir = path => { const n = vfsGet(path); return n && typeof n === 'object' ? n : null; };
const vfsNameError = n => !n.trim() ? 'Donne un nom.' : n.includes('/') || ['.', '..', '__proto__'].includes(n) ? 'Ce nom n\'est pas autorisé (pas de « / »).' : '';
// Enregistre et prévient si le stockage du navigateur refuse (plein, désactivé)
let persistWarned = 0;
function persist(key, value) {
  try { localStorage.setItem('nova.' + key, JSON.stringify(value)); return true; }
  catch { if (Date.now() - persistWarned > 10000) { persistWarned = Date.now(); toast('Enregistrement impossible', 'Le stockage est plein ou désactivé : la dernière modification sera perdue au rechargement.', 'notes'); } return false; }
}
function vfsSave() { persist('vfs', VFS.tree); WM.wins.forEach(w => w.app === 'files' && w.redraw?.()); }
VFS.save = vfsSave; // toute écriture (menu du bureau compris) met à jour les fenêtres Fichiers ouvertes et signale un stockage plein
// Boîte de saisie interne : prompt() n'existe pas dans NovaOS pour Windows (Electron)
function askName(win, title, value, check) {
  return new Promise(resolve => {
    $('.modal', win.body)?.remove();
    const m = el(`<div class="modal"><form class="card"><h3 style="margin-top:0">${esc(title)}</h3><input class="inp" spellcheck="false" autocomplete="off"><div class="e" style="color:var(--bad);min-height:20px;margin:6px 0"></div>
      <div class="row" style="justify-content:flex-end"><button type="button" class="btn">Annuler</button><button class="btn pri">Valider</button></div></form></div>`);
    const inp = $('input', m), done = v => { m.remove(); resolve(v); };
    inp.value = value;
    $('form', m).onsubmit = e => { e.preventDefault(); const n = inp.value.trim(); const err = check(n); if (err) { $('.e', m).textContent = err; inp.focus(); } else done(n); };
    $('[type=button]', m).onclick = () => done(null);
    m.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    win.body.appendChild(m); inp.focus(); const dot = value.lastIndexOf('.'); inp.setSelectionRange(0, dot > 0 ? dot : value.length);
  });
}

/* ===== Fichiers ===== */
registerApp('files', {
  name: 'Fichiers', w: 820, h: 500,
  render(win, args) {
    let cwd = args.path || '/Bureau', sel = null;
    const places = [['Bureau', '/Bureau'], ['Documents', '/Documents'], ['Téléchargements', '/Téléchargements'], ['Images', '/Images'], ['Scripts', '/Scripts']];
    win.body.innerHTML = `<div class="app"><div class="side">
      <h6>Favoris</h6>${places.map(([n, p]) => `<div class="s" data-p="${p}">${GLYPH.files}<span>${n}</span></div>`).join('')}
      <h6>Emplacements</h6><div class="s" data-p="/">${GLYPH.servers}<span>Disque NovaOS</span></div><div class="s" data-p="/Corbeille">${GLYPH.trash}<span>Corbeille</span></div>
      </div><div class="main"><div class="toolbar"><div class="crumbs"></div><div class="sp"></div>
      <button class="btn sm" data-a="mkdir">Nouveau dossier</button><button class="btn sm" data-a="mkfile">Nouveau fichier</button><button class="btn sm dan" data-a="del">Supprimer</button></div>
      <div class="fgrid"></div></div></div>`;
    const grid = $('.fgrid', win.body), crumbs = $('.crumbs', win.body);
    const child = name => (cwd === '/' ? '' : cwd) + '/' + name;
    const inTrash = () => cwd === '/Corbeille' || cwd.startsWith('/Corbeille/');
    const isTrash = name => cwd === '/' && name === 'Corbeille';
    const nameCheck = (dir, old) => n => n === old ? '' : vfsNameError(n) || (Object.hasOwn(vfsDir(dir) || {}, n) ? `« ${n} » existe déjà ici.` : '');
    function draw() {
      win.setTitle(cwd === '/' ? 'Disque NovaOS' : cwd.split('/').pop());
      $$('.side .s', win.body).forEach(s => s.classList.toggle('on', s.dataset.p === cwd));
      const parts = cwd.split('/').filter(Boolean);
      crumbs.innerHTML = `<span data-p="/">Disque</span>` + parts.map((p, i) => ` › <span data-p="${esc('/' + parts.slice(0, i + 1).join('/'))}">${esc(p)}</span>`).join('');
      const n = vfsDir(cwd);
      const entries = Object.entries(n || {}).sort(([a, va], [b, vb]) => (typeof vb === 'object') - (typeof va === 'object') || a.localeCompare(b));
      if (sel !== null && !Object.hasOwn(n || {}, sel)) sel = null;
      grid.innerHTML = entries.length ? '' : `<div class="empty" style="grid-column:1/-1">${n ? 'Dossier vide' : 'Ce dossier n\'existe plus'}</div>`;
      entries.forEach(([name, v]) => {
        const isDir = v && typeof v === 'object';
        const ic = isDir ? GLYPH.folder : /\.(png|jpe?g|gif|webp)$/i.test(name) ? GLYPH.img : GLYPH.doc;
        const it = el(`<div class="fitem ${sel === name ? 'sel' : ''}">${ic}<span>${esc(name)}</span></div>`);
        it.onclick = () => { sel = name; $$('.fitem', grid).forEach(x => x.classList.remove('sel')); it.classList.add('sel'); };
        it.ondblclick = () => { const p = child(name); if (isDir) { cwd = p; sel = null; draw(); } else openApp('notes', { file: p }); };
        it.oncontextmenu = e => { e.preventDefault(); it.onclick(); contextMenu(e.clientX, e.clientY, [['Ouvrir', () => it.ondblclick()], ['Renommer…', () => rename(name)], [inTrash() ? 'Supprimer définitivement' : 'Placer dans la corbeille', () => del(name)]]); };
        grid.appendChild(it);
      });
    }
    async function create(title, value, content) {
      const dir = cwd; if (!vfsDir(dir)) return toast('Fichiers', 'Ce dossier n\'existe plus.', 'files');
      const n = await askName(win, title, value, nameCheck(dir)); const d = vfsDir(dir);
      if (n && d) { d[n] = content; vfsSave(); }
    }
    async function rename(name) {
      if (isTrash(name)) return toast('Fichiers', 'La corbeille ne peut pas être renommée.', 'files');
      const dir = cwd; const nn = await askName(win, 'Nouveau nom', name, nameCheck(dir, name)); const d = vfsDir(dir);
      if (!nn || nn === name || !d || !Object.hasOwn(d, name)) return;
      d[nn] = d[name]; delete d[name]; if (sel === name) sel = nn; vfsSave();
    }
    function del(name) {
      if (isTrash(name)) return toast('Fichiers', 'La corbeille ne peut pas être supprimée.', 'files');
      const d = vfsDir(cwd); if (!d || !Object.hasOwn(d, name)) return draw();
      if (!inTrash()) {
        const bin = vfsDir('/Corbeille') || (VFS.tree.Corbeille = {});
        const dot = name.lastIndexOf('.'), base = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
        let free = name; for (let i = 2; Object.hasOwn(bin, free); i++) free = `${base} (${i})${ext}`;
        bin[free] = d[name];
      }
      delete d[name]; sel = null; vfsSave();
    }
    win.body.addEventListener('click', e => {
      const s = e.target.closest('[data-p]'); if (s) { cwd = s.dataset.p; sel = null; draw(); }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'mkdir') create('Nom du dossier', 'Nouveau dossier', {});
      if (a === 'mkfile') create('Nom du fichier', 'sans titre.txt', '');
      if (a === 'del' && sel !== null) del(sel);
    });
    win.goto = p => { cwd = p; sel = null; draw(); };
    win.redraw = draw;
    draw();
  },
  onArgs(win, args) { if (args.path) win.goto(args.path); }
});

/* ===== Terminal local ===== */
registerApp('terminal', {
  name: 'Terminal', w: 720, h: 440, single: false,
  render(win) {
    win.body.innerHTML = `<div class="term"></div>`;
    const T = $('.term', win.body); let cwd = '/Bureau'; const hist = []; let hi = 0;
    const out = (html, cls = '') => { const l = el(`<div class="l ${cls}"></div>`); l.innerHTML = html; T.insertBefore(l, line); T.scrollTop = T.scrollHeight; };
    const err = t => out(esc(t), 'e');
    const promptStr = () => `<span class="p">${esc(prefs.user.toLowerCase())}@nova</span>:<span class="h">${esc(cwd)}</span>$ `;
    const line = el(`<div class="l"><span class="pp"></span><input spellcheck="false" autocomplete="off"></div>`); T.appendChild(line);
    const inp = $('input', line); const setP = () => $('.pp', line).innerHTML = promptStr();
    const resolve = p => { if (!p) return cwd; if (p === '~') return '/Bureau'; let parts = (p.startsWith('/') ? p : cwd + '/' + p).split('/'); const st = []; parts.forEach(x => { if (!x || x === '.') return; if (x === '..') st.pop(); else st.push(x); }); return '/' + st.join('/'); };
    // Découpe la ligne ; "nom avec espaces", 'idem' et nom\ avec\ espaces ne font qu'un argument
    const split = s => [...s.matchAll(/(?<=^|\s)"([^"]*)"(?=\s|$)|(?<=^|\s)'([^']*)'(?=\s|$)|(?:\\ |\S)+/g)].map(m => m[1] ?? m[2] ?? m[0].replace(/\\ /g, ' '));
    const files = a => a.filter(x => !/^-\w+$/.test(x)); // sans les options (-l, -rf…)
    const create = (cmd, arg, content) => {
      const p = resolve(arg), i = p.lastIndexOf('/'), dir = vfsDir(p.slice(0, i)), name = p.slice(i + 1);
      if (vfsGet(p) !== undefined) return cmd === 'touch' ? undefined : err(`${cmd}: ${arg}: existe déjà`);
      if (!dir) return err(`${cmd}: ${arg}: dossier parent introuvable`);
      if (vfsNameError(name)) return err(`${cmd}: ${arg}: nom non autorisé`);
      dir[name] = content; vfsSave();
    };
    const sys = async () => { if (!NOVA.online) return null; try { return await api('/api/sys'); } catch (e) { throw new Error(`novad ne répond pas : ${e.message}`); } };
    const cmds = {
      help: () => out(`Commandes : <span class="g">ls cd pwd cat echo touch mkdir rm clear date whoami uname neofetch open ssh ping dns port nova history exit</span>\nNom avec des espaces : "Checklist serveur.txt"`),
      ls: a => { const [f] = files(a), n = vfsGet(resolve(f)); if (n === undefined) return err(`ls: ${f || cwd}: introuvable`); if (typeof n !== 'object') return out(esc(f)); out(Object.entries(n).map(([k, v]) => typeof v === 'object' ? `<span class="h">${esc(k)}/</span>` : esc(k)).join('   ') || ''); },
      cd: a => { const p = resolve(a[0] || '~'); if (vfsDir(p)) cwd = p; else err(`cd: ${a[0] || '~'}: ${vfsGet(p) === undefined ? 'dossier introuvable' : 'n\'est pas un dossier'}`); },
      pwd: () => out(esc(cwd)),
      cat: a => { if (!a.length) return err('usage : cat fichier'); a.forEach(f => { const n = vfsGet(resolve(f)); if (n === undefined) err(`cat: ${f}: introuvable`); else if (typeof n === 'object') err(`cat: ${f}: est un dossier`); else out(esc(n)); }); },
      echo: a => out(esc(a.join(' '))),
      touch: a => a.length ? a.forEach(f => create('touch', f, '')) : err('usage : touch fichier'),
      mkdir: a => files(a).length ? files(a).forEach(f => create('mkdir', f, {})) : err('usage : mkdir dossier'),
      rm: a => {
        if (!files(a).length) return err('usage : rm fichier');
        files(a).forEach(f => {
          const p = resolve(f); if (vfsGet(p) === undefined) return err(`rm: ${f}: introuvable`);
          if (p === '/' || p === '/Corbeille') return err(`rm: ${f}: dossier système, suppression refusée`);
          if ((cwd + '/').startsWith(p + '/')) return err(`rm: ${f}: contient le dossier courant`);
          const i = p.lastIndexOf('/'); delete vfsDir(p.slice(0, i))[p.slice(i + 1)]; vfsSave();
        });
      },
      clear: () => $$('.l', T).forEach(l => l !== line && l.remove()),
      date: () => out(new Date().toLocaleString('fr-FR')),
      whoami: () => out(esc(prefs.user.toLowerCase())),
      uname: async () => { const s = await sys(); out(s ? `NovaOS ${esc(s.version)} — ${esc(s.kernel)} ${esc(s.arch)}` : 'NovaOS (maquette web)'); },
      neofetch: async () => {
        const s = await sys();
        out(`<span class="p">      ✦      </span>  <b>${esc(prefs.user.toLowerCase())}@${esc(s?.hostname || 'nova')}</b>
<span class="p">     ✦✦✦     </span>  ─────────────────
<span class="p">  ✦✦✦✦✦✦✦✦✦  </span>  <span class="h">OS</span>      NovaOS
<span class="p">     ✦✦✦     </span>  <span class="h">Noyau</span>   ${esc(s?.kernel || 'navigateur')}
<span class="p">      ✦      </span>  <span class="h">CPU</span>     ${esc(s ? `${s.cpuModel} (${s.cores})` : '—')}
               <span class="h">RAM</span>     ${s ? fmtBytes(s.memTotal - s.memFree) + ' / ' + fmtBytes(s.memTotal) : '—'}
               <span class="h">Uptime</span>  ${s ? fmtDur(s.uptime) : '—'}
               <span class="h">Shell</span>   novash 1.0`);
      },
      open: a => { const q = a.join(' ').toLowerCase(); if (!q) return err('usage : open application'); const id = Object.keys(APPS).find(k => k === q || APPS[k].name.toLowerCase() === q); id ? openApp(id) : err(`open: ${a.join(' ')}: application inconnue`); },
      ssh: a => { const m = (a[0] || '').match(/^(?:([^@]+)@)?([^:]+)(?::(\d+))?$/); if (!m) return err('usage : ssh utilisateur@hôte[:port]'); openApp('ssh', { user: m[1] || 'root', host: m[2], port: m[3] || 22 }); },
      ping: async a => {
        if (!NOVA.online) return err('ping: novad requis');
        const m = (a[0] || '').match(/^([^:]+)(?::(\d+))?$|^[0-9a-f:]+$/i); if (!m) return err('usage : ping hôte[:port]');
        const h = m[1] || m[0], p = m[2] || 22;
        for (let i = 0; i < 4; i++) {
          const r = await api(`/api/net/ping?host=${encodeURIComponent(h)}&port=${p}`).catch(e => ({ error: e.message, stop: true }));
          if (r.stop) return err(`ping: ${h}:${p} — ${r.error}`);
          out(r.open ? `réponse de ${esc(h)}:${p} — ${r.ms.toFixed(1)} ms` : `${esc(h)}:${p} — ${esc(r.error || 'pas de réponse')}`, r.open ? 'g' : 'e'); await sleep(500);
        }
      },
      port: async a => {
        if (!NOVA.online) return err('port: novad requis'); if (!a[0]) return err('usage : port hôte [port]');
        const [h, p = 80] = a; const r = await api(`/api/net/port?host=${encodeURIComponent(h)}&port=${encodeURIComponent(p)}`).catch(e => ({ error: e.message, stop: true }));
        if (r.stop) return err(`port: ${h}:${p} — ${r.error}`);
        out(r.open ? `${esc(h)}:${esc(p)} ouvert (${r.ms.toFixed(1)} ms)` : `${esc(h)}:${esc(p)} fermé — ${esc(r.error)}`, r.open ? 'g' : 'e');
      },
      dns: async a => {
        if (!NOVA.online) return err('dns: novad requis'); if (!a[0]) return err('usage : dns nom [type]');
        const r = await api(`/api/net/dns?name=${encodeURIComponent(a[0])}&type=${encodeURIComponent(a[1] || 'A')}`).catch(e => ({ error: e.message, stop: true }));
        if (r.stop) return err(`dns: ${a[0]} — ${r.error}`);
        out(r.records?.length ? r.records.map(x => esc(typeof x === 'object' ? JSON.stringify(x) : x)).join('\n') : `aucun enregistrement${r.error ? ` (${esc(r.error)})` : ''}`);
      },
      nova: (a, rest) => { toggleNova(true); if (rest) novaAsk(rest); },
      history: () => out(hist.map((h, i) => `${i + 1}  ${esc(h)}`).join('\n')),
      exit: () => closeWin(win)
    };
    inp.addEventListener('keydown', async e => {
      if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); inp.value = hist[hi] || ''; e.preventDefault(); }
      if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); inp.value = hist[hi] || ''; e.preventDefault(); }
      if (e.key === 'Tab') {
        e.preventDefault(); const last = inp.value.match(/(?:"[^"]*|(?:\\ |\S)*)$/)[0], start = last.replace(/^"/, '').replace(/\\ /g, ' ');
        const m = Object.keys(vfsDir(cwd) || {}).find(k => k.startsWith(start));
        if (m) inp.value = inp.value.slice(0, inp.value.length - last.length) + (!/\s/.test(m) ? m : m.includes('"') ? m.replace(/ /g, '\\ ') : `"${m}"`);
      }
      if (e.key !== 'Enter') return;
      const v = inp.value.trim(); inp.value = '';
      out(promptStr() + esc(v));
      if (!v) return;
      hist.push(v); hi = hist.length;
      const [c, ...a] = split(v);
      if (Object.hasOwn(cmds, c)) { inp.disabled = true; try { await cmds[c](a, v.slice(c.length).trim()); } catch (x) { err(`${c}: ${x.message}`); } inp.disabled = false; inp.focus(); }
      else out(`novash: commande introuvable : ${esc(c)} — tape <span class="g">help</span>`, 'e');
      setP(); T.scrollTop = T.scrollHeight;
    });
    out(`NovaOS — novash. Tape <span class="g">help</span> pour la liste des commandes.`);
    setP(); T.onclick = () => { if (getSelection().isCollapsed) inp.focus(); }; // garde le texte sélectionné pour le copier
    setTimeout(() => inp.focus(), 50);
  }
});

/* ===== Notes / éditeur texte ===== */
registerApp('notes', {
  name: 'Notes', w: 760, h: 480,
  render(win, args) {
    let notes = store.get('notes', [{ id: 1, title: 'Idées NovaOS', body: 'Idées NovaOS\n\n- Widget de supervision sur le bureau\n- Sauvegardes Proxmox planifiées\n- Thème personnalisé', t: Date.now() }]);
    notes.sort((a, b) => b.t - a.t); let cur = notes[0]?.id, file = null, warned = false;
    win.body.innerHTML = `<div class="app notes"><div class="side list" style="width:220px;padding:6px"><div class="row" style="padding:4px 4px 8px"><b class="sp">Notes</b><button class="btn sm" data-a="new">＋</button></div><div class="items"></div></div><div class="main" style="padding:0"><textarea spellcheck="false"></textarea></div></div>`;
    const ta = $('textarea', win.body), list = $('.items', win.body);
    const saveAll = () => persist('notes', notes);
    function draw() {
      list.innerHTML = '';
      notes.sort((a, b) => b.t - a.t).forEach(n => {
        const it = el(`<div class="n ${n.id === cur && !file ? 'on' : ''}"><b>${esc(n.body.split('\n')[0] || 'Nouvelle note')}</b><small>${new Date(n.t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small></div>`);
        it.onclick = () => { file = null; cur = n.id; load(); }; list.appendChild(it);
      });
    }
    function load() {
      warned = false;
      if (file && vfsDir(file)) { toast('Notes', `« ${file.split('/').pop()} » est un dossier.`, 'notes'); file = null; }
      if (file) { ta.value = vfsGet(file) ?? ''; win.setTitle(file.split('/').pop()); }
      else { const n = notes.find(x => x.id === cur); ta.value = n ? n.body : ''; win.setTitle('Notes'); }
      draw();
    }
    ta.addEventListener('input', () => {
      if (file) {
        const i = file.lastIndexOf('/'), dir = vfsDir(file.slice(0, i)), name = file.slice(i + 1);
        if (dir && !vfsDir(file)) { const isNew = !Object.hasOwn(dir, name); dir[name] = ta.value; return isNew ? vfsSave() : persist('vfs', VFS.tree); }
        if (!warned) { warned = true; toast('Notes', `« ${name} » ne peut pas être enregistré : son dossier n'existe plus.`, 'notes'); }
        return;
      }
      const n = notes.find(x => x.id === cur); if (!n) return; n.body = ta.value; n.t = Date.now(); saveAll(); draw();
    });
    win.body.addEventListener('click', e => { if (e.target.closest('[data-a=new]')) newNote(); });
    function newNote() { const n = { id: Date.now(), body: '', t: Date.now() }; notes.push(n); cur = n.id; file = null; saveAll(); load(); ta.focus(); }
    win.openFile = p => { file = p; load(); }; win.newNote = newNote;
    if (args.file) file = args.file; if (args.new) newNote(); else load();
  },
  onArgs(win, args) { if (args.file) win.openFile(args.file); else if (args.new) win.newNote(); }
});

/* ===== Calculatrice ===== */
registerApp('calc', {
  name: 'Calculatrice', w: 300, h: 450,
  render(win) {
    win.body.innerHTML = `<div class="calc"><div class="disp">0</div><div class="keys">
      ${[['C', 'fn'], ['±', 'fn'], ['%', 'fn'], ['÷', 'op'], ['7'], ['8'], ['9'], ['×', 'op'], ['4'], ['5'], ['6'], ['−', 'op'], ['1'], ['2'], ['3'], ['+', 'op'], ['0', 'z'], [','], ['=', 'op']].map(([k, c = '']) => `<button class="${c}">${k}</button>`).join('')}
    </div></div>`;
    const D = $('.disp', win.body);
    // typed : nombre en cours de frappe (texte) ; val : résultat affiché ; toks : [nombre, opérateur, …] en attente
    let typed = '0', val = null, toks = [], fresh = true, ready = true, error = false;
    const num = () => val ?? parseFloat(typed);
    // Arrondi décimal exact : 0,1 + 0,2 = 0,3
    const dec = x => { const [m, e] = String(Math.abs(x)).split('e'); return Math.max(0, (m.split('.')[1] || '').length - (+e || 0)); };
    const round = (r, d) => Number.isFinite(r) && Math.abs(r) < 1e21 && d <= 100 ? +r.toFixed(d) : r;
    const div = (a, b) => { const r = a / b, p = +r.toPrecision(15); return String(p).length < 15 ? p : r; };
    const calc = (a, o, b) => o === '+' ? round(a + b, Math.max(dec(a), dec(b))) : o === '−' ? round(a - b, Math.max(dec(a), dec(b))) : o === '×' ? round(a * b, dec(a) + dec(b)) : div(a, b);
    const high = o => o === '×' || o === '÷';
    const evaluate = list => { // × et ÷ d'abord, puis + et −
      const t = [list[0]];
      for (let i = 1; i < list.length; i += 2) high(list[i]) ? t.push(calc(t.pop(), list[i], list[i + 1])) : t.push(list[i], list[i + 1]);
      let r = t[0]; for (let i = 1; i < t.length; i += 2) r = calc(r, t[i], t[i + 1]); return r;
    };
    const fmt = n => Math.abs(n) > Number.MAX_SAFE_INTEGER ? n.toExponential(8).replace(/\.?0+e/, 'e') : Number.isInteger(n) ? String(n) : String(+n.toPrecision(15));
    const reset = () => { typed = '0'; val = null; toks = []; fresh = ready = true; };
    const result = n => { if (Number.isFinite(n)) val = n; else { reset(); error = true; } };
    const show = () => {
      D.textContent = error ? 'Erreur' : (val === null ? typed : fmt(val)).replace('.', ','); D.style.fontSize = '';
      if (D.scrollWidth > D.clientWidth) D.style.fontSize = Math.floor(44 * (D.clientWidth - 36) / (D.scrollWidth - 36)) + 'px'; // réduit au lieu de couper des chiffres
    };
    function press(k) {
      error = false;
      if (/^[\d,]$/.test(k)) {
        if (fresh) { typed = '0'; val = null; fresh = false; } ready = true;
        if (k === ',') { if (!typed.includes('.')) typed += '.'; }
        else if (/^-?0$/.test(typed)) typed = typed.replace('0', k);
        else if (typed.replace(/\D/g, '').length < 15) typed += k;
      }
      else if (k === 'C') reset();
      else if (k === '⌫') { if (val === null && !fresh) { typed = typed.slice(0, -1); if (typed === '' || typed === '-') typed = '0'; } }
      else if (k === '±') {
        if (!ready) { typed = '-0'; val = null; fresh = false; ready = true; }
        else if (val !== null) val = -val;
        else { typed = typed.startsWith('-') ? typed.slice(1) : '-' + typed; fresh = false; }
      }
      else if (k === '%') { result(div(num(), 100)); fresh = ready = true; }
      else if (k === '=') { const r = evaluate([...toks, num()]); toks = []; result(r); fresh = ready = true; }
      else {
        if (ready) toks.push(num(), k); else toks[toks.length - 1] = k;
        const known = toks.slice(0, -1); // affiche le sous-total déjà certain
        result(evaluate(high(k) ? known.slice(known.findLastIndex(x => x === '+' || x === '−') + 1) : known));
        fresh = true; ready = error;
      }
      show();
    }
    win.body.addEventListener('click', e => { const k = e.target.closest('button')?.textContent; if (k) press(k); });
    const KEYS = { '.': ',', '*': '×', x: '×', '/': '÷', '-': '−', Enter: '=', Escape: 'C', Delete: 'C', c: 'C', Backspace: '⌫' };
    const onKey = e => {
      if (WM.active !== win || e.ctrlKey || e.altKey || e.metaKey || !$('#login').classList.contains('hidden') || e.target.closest?.('input,textarea,select')) return;
      const k = KEYS[e.key] || e.key; if (!/^[\d,+−×÷=%C⌫]$/.test(k)) return;
      e.preventDefault(); press(k);
    };
    document.addEventListener('keydown', onKey); win.onClose(() => document.removeEventListener('keydown', onKey));
    win.node.addEventListener('nova-resize', show);
    win.body.tabIndex = -1; win.body.style.outline = '0'; setTimeout(() => win.body.focus(), 50);
  }
});

/* ===== Navigateur (Chromium) ===== */
async function openRealBrowser(url) {
  if (/^https?:\/\//i.test(url || '')) url = url.replace(/^https?/i, x => x.toLowerCase()); // novad n'accepte que les minuscules
  else if (/^localhost(?=[:/]|$)/i.test(url || '')) url = 'http://' + url;
  else if (url) url = url.includes('.') && !url.includes(' ') ? 'https://' + url : 'https://duckduckgo.com/?q=' + encodeURIComponent(url);
  if (window.novaNative?.openBrowser) return novaNative.openBrowser(url || '');
  if (NOVA.online && !NOVA.demo) { try { await api('/api/browser/open', { method: 'POST', body: { url: url || '' } }); return; } catch (e) { toast('Navigateur', e.message, 'browser'); return; } }
  window.open(url || 'https://duckduckgo.com', '_blank', 'noopener');
}
registerApp('browser', {
  name: 'Navigateur', w: 760, h: 420,
  render(win, args) {
    win.body.innerHTML = `<div style="height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:18px;padding:30px;background:linear-gradient(160deg,#120d2e,#06121c);color:#ecebf5">
      <div style="font-size:30px;font-weight:700">✦ Navigateur</div>
      <div class="muted">Les pages s'ouvrent dans Chromium, un vrai navigateur.</div>
      <form class="row" style="width:min(520px,100%)"><input class="inp" placeholder="Rechercher ou saisir une adresse" autofocus><button class="btn pri">Ouvrir</button></form>
      <div class="row"><button class="btn" data-u="https://privahost.fr">PrivaHost</button></div></div>`;
    $('form', win.body).onsubmit = e => { e.preventDefault(); openRealBrowser($('input', win.body).value.trim()); };
    win.body.addEventListener('click', e => { const u = e.target.closest('[data-u]')?.dataset.u; if (u) openRealBrowser(u); });
    if (args.url) openRealBrowser(args.url);
    setTimeout(() => $('input', win.body).focus(), 50);
  },
  onArgs(win, args) { if (args.url) openRealBrowser(args.url); }
});

/* ===== Installer NovaOS (installation graphique) ===== */
registerApp('installer', {
  name: 'Installer NovaOS', w: 620, h: 420,
  async render(win) {
    const st = NOVA.online ? await api('/api/install/status').catch(e => ({ error: e.message })) : {};
    const ready = st.available && st.live; // novad refuse hors session live, même si l'installeur est présent
    win.body.innerHTML = `<div class="about" style="align-items:flex-start"><div class="big">${LOGO}</div><div>
      <h1>Installer NovaOS</h1><div class="muted">Installation graphique sur le disque de cet ordinateur</div>
      <ol style="padding-left:18px;line-height:1.9;margin:14px 0">
        <li>Choisis la langue et le clavier</li><li>Choisis le disque (attention : il peut être effacé)</li>
        <li>Crée ton compte utilisateur</li><li>Laisse l'installation se terminer, puis redémarre sans la clé USB</li></ol>
      ${ready ? '' : st.error ? `<div class="banner">État de l'installeur illisible : ${esc(st.error)}</div>` : '<div class="banner">L\'installeur n\'est disponible que lorsque NovaOS a démarré depuis l\'ISO (session live).</div>'}
      <button class="btn pri" id="in-go" ${ready ? '' : 'disabled'}>Lancer l'installation</button></div></div>`;
    $('#in-go', win.body).onclick = async () => {
      try { await api('/api/install/start', { method: 'POST', body: {} }); toast('Installation', 'L\'installeur graphique s\'ouvre…', 'about'); }
      catch (e) { toast('Installation', e.message, 'about'); }
    };
  }
});

/* ===== À propos ===== */
registerApp('about', {
  name: 'À propos de NovaOS', w: 560, h: 330,
  async render(win) {
    win.body.innerHTML = `<div class="about"><div class="big">${LOGO}</div><div><h1>NovaOS</h1><div class="muted"><span id="ab-v">Version</span> « Orion »</div><dl id="ab"></dl></div></div>`;
    let error = ''; const s = NOVA.online ? await api('/api/sys').catch(e => { error = e.message; return null; }) : null;
    $('#ab-v', win.body).textContent = s && s.version ? 'Version ' + s.version + (s.arch === 'ia32' ? ' · i686 (32 bits)' : '') : error ? 'Version inconnue' : 'Maquette';
    const rows = s ? [['Machine', s.hostname], ['Noyau', s.kernel], ['Processeur', `${s.cpuModel} · ${s.cores} cœurs`], ['Mémoire', fmtBytes(s.memTotal)], ['Adresse IP', s.nets.map(n => n.ip).join(', ') || '—'], ['Service', `novad · Node ${s.node}`]]
      : error ? [['Erreur', `novad ne répond pas : ${error}`]] : [['Mode', 'Maquette web (sans novad)'], ['Navigateur', navigator.userAgent.split(') ').pop()], ['Écran', `${screen.width} × ${screen.height}`], ['Assistant', 'Nova · Gemini']];
    $('#ab', win.body).innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd style="margin:0">${esc(v)}</dd>`).join('');
  }
});

/* ===== Réglages ===== */
registerApp('settings', {
  name: 'Réglages', w: 820, h: 540,
  render(win, args) {
    const tabs = [['general', 'Général'], ['network', 'Réseau'], ['appearance', 'Apparence'], ['assistant', 'Assistant Nova'], ['proxmox', 'Proxmox'], ['about', 'À propos']];
    win.body.innerHTML = `<div class="app"><div class="side">${tabs.map(([k, n]) => `<div class="s" data-t="${k}">${GLYPH[k === 'network' ? 'wifi' : k === 'assistant' ? 'nova' : k === 'proxmox' ? 'proxmox' : k === 'appearance' ? 'monitor' : k === 'about' ? 'about' : 'settings']}<span>${n}</span></div>`).join('')}</div><div class="main"></div></div>`;
    // Lecture ratée : on le dit et on bloque l'enregistrement, qui effacerait la configuration existante
    // Sans session, /api/config répond quand même, avec une liste Proxmox vide : /api/sys, lui, refuse
    const readConfig = async () => { if (!NOVA.demo) await api('/api/sys'); return api('/api/config'); };
    const cfgError = m => `<div class="banner">Configuration illisible : ${esc(m)}. Rouvre cet onglet pour réessayer.</div>`;
    const views = {
      network(M) { renderNetwork(M); },
      general(M) {
        M.innerHTML = `<div class="toolbar"><h2>Général</h2></div>
          <div class="field"><label>Nom d'utilisateur affiché</label><input class="inp" id="st-user" value="${esc(prefs.user)}"></div>
          <div class="card row"><div class="sp">Masquer le Dock automatiquement</div><div class="sw ${prefs.autohideDock ? 'on' : ''}" id="st-dock"></div></div>`;
        $('#st-user', M).onchange = e => { prefs.user = e.target.value = e.target.value.trim() || 'Utilisateur'; savePrefs(); };
        $('#st-dock', M).onclick = e => { prefs.autohideDock = !prefs.autohideDock; e.target.classList.toggle('on', prefs.autohideDock); savePrefs(); };
      },
      appearance(M) {
        const wps = ['wp-nebula', 'wp-aurora', 'wp-dune', 'wp-glacier', 'wp-mono'];
        const acc = ['#7c5cff', '#22d3ee', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#64748b'];
        M.innerHTML = `<div class="toolbar"><h2>Apparence</h2></div>
          <div class="card row" style="margin-bottom:14px"><div class="sp">Mode clair</div><div class="sw ${prefs.light ? 'on' : ''}" id="st-light"></div></div>
          <div class="field"><label>Couleur d'accentuation</label><div class="swatch">${acc.map(c => `<span data-c="${c}" class="${prefs.accent === c ? 'on' : ''}" style="background:${c}"></span>`).join('')}</div></div>
          <div class="field"><label>Fond d'écran</label><div class="wps">${wps.map(w => `<div class="${w} ${prefs.wallpaper === w ? 'on' : ''}" data-w="${w}"></div>`).join('')}</div></div>`;
        $('#st-light', M).onclick = e => { prefs.light = !prefs.light; e.target.classList.toggle('on', prefs.light); savePrefs(); };
        M.onclick = e => {
          const c = e.target.dataset.c, w = e.target.dataset.w;
          if (c) { prefs.accent = c; savePrefs(); views.appearance(M); }
          if (w) { prefs.wallpaper = w; savePrefs(); views.appearance(M); }
        };
      },
      async assistant(M) {
        let error = ''; const cfg = NOVA.online ? await readConfig().catch(e => { error = e.message; return null; }) : null;
        M.innerHTML = `<div class="toolbar"><h2>Assistant Nova</h2></div>
          <div class="banner">Nova utilise l'API Gemini de Google. Crée une clé gratuite sur <b>aistudio.google.com</b> › « Get API key », puis colle-la ici. La clé reste sur cette machine (fichier ~/.novaos/config.json).</div>
          ${error ? cfgError(error) : ''}${!NOVA.online ? '<div class="banner">novad n\'est pas lancé : la configuration est indisponible dans la maquette hors ligne.</div>' : ''}
          <div class="field"><label>Clé API Gemini ${error ? '<span class="pill warn">état inconnu</span>' : cfg?.gemini.configured ? '<span class="pill ok">configurée</span>' : '<span class="pill warn">absente</span>'}</label><input class="inp" type="password" id="st-key" placeholder="${cfg?.gemini.configured ? '•••••••• (laisser vide pour conserver)' : 'AIza…'}"></div>
          <div class="field"><label>Modèle</label><input class="inp" id="st-model" value="${esc(cfg?.gemini.model || 'gemini-3.8-flash')}"></div>
          <div class="card row" style="margin-bottom:12px"><div class="sp">Réponses lues à voix haute</div><div class="sw ${store.get('novaVoice', true) ? 'on' : ''}" id="st-voice"></div></div>
          <button class="btn pri" id="st-save" ${cfg && !NOVA.demo ? '' : 'disabled'}>Enregistrer</button>`;
        $('#st-voice', M).onclick = e => { const v = !store.get('novaVoice', true); store.set('novaVoice', v); e.target.classList.toggle('on', v); };
        $('#st-save', M).onclick = async () => {
          try { NOVA.config = await api('/api/config', { method: 'POST', body: { gemini: { apiKey: $('#st-key', M).value, model: $('#st-model', M).value } } }); toast('Nova', 'Configuration enregistrée', 'nova'); if (M.isConnected) show('assistant'); }
          catch (e) { toast('Erreur', e.message, 'settings'); }
        };
      },
      async proxmox(M) {
        let error = ''; const cfg = NOVA.online ? await readConfig().catch(e => { error = e.message; return null; }) : null;
        let list = (cfg?.proxmox || []).map(p => ({ ...p, secret: '' }));
        const draw = () => {
          M.innerHTML = `<div class="toolbar"><h2>Serveurs Proxmox</h2><button class="btn" id="px-add">＋ Ajouter</button></div>
            <div class="banner">Dans Proxmox : Datacenter › Permissions › API Tokens › Add. Exemple d'identifiant : <span class="mono">root@pam!nova</span>. Décoche « Privilege Separation » ou donne au jeton le rôle PVEVMAdmin.</div>
            ${error ? cfgError(error) : ''}${list.map((p, i) => `<div class="card" style="margin-bottom:10px" data-i="${i}">
              <div class="row"><input class="inp" data-k="name" value="${esc(p.name)}" placeholder="Nom (ex. pve-01)" style="max-width:200px"><input class="inp" data-k="url" value="${esc(p.url)}" placeholder="https://adresse-du-proxmox:8006"><button class="btn sm dan" data-del="${i}">Retirer</button></div>
              <div class="row" style="margin-top:8px"><input class="inp" data-k="tokenId" value="${esc(p.tokenId)}" placeholder="root@pam!nova"><input class="inp" type="password" data-k="secret" placeholder="${p.configured ? 'secret enregistré (laisser vide)' : 'secret du jeton'}"></div>
              <label class="row" style="margin-top:8px"><input type="checkbox" data-k="insecure" ${p.insecure !== false ? 'checked' : ''}> Accepter le certificat auto-signé</label></div>`).join('') || (error ? '' : '<div class="empty">Aucun Proxmox configuré</div>')}
            <button class="btn pri" id="px-save" ${cfg && !NOVA.demo ? '' : 'disabled'}>Enregistrer</button>`;
          $('#px-add', M).onclick = () => { list.push({ name: '', url: '', tokenId: '', secret: '', insecure: true }); draw(); };
          $$('[data-del]', M).forEach(b => b.onclick = () => { list.splice(+b.dataset.del, 1); draw(); });
          $$('.card[data-i] [data-k]', M).forEach(inp => inp.oninput = inp.onchange = () => { const p = list[+inp.closest('.card').dataset.i]; p[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value; });
          $('#px-save', M).onclick = async () => { try { NOVA.config = await api('/api/config', { method: 'POST', body: { proxmox: list } }); toast('Proxmox', 'Serveurs enregistrés', 'proxmox'); if (M.isConnected) show('proxmox'); } catch (e) { toast('Erreur', e.message, 'settings'); } };
        };
        draw();
      },
      about() { openApp('about'); }
    };
    // Un panneau neuf par onglet : une réponse lente de l'onglet précédent n'écrase plus l'affichage
    const show = t => { if (!Object.hasOwn(views, t)) t = 'general'; const M = el('<div class="main"></div>'); $('.main', win.body).replaceWith(M); $$('.side .s', win.body).forEach(s => s.classList.toggle('on', s.dataset.t === t)); views[t](M); };
    $('.side', win.body).onclick = e => { const s = e.target.closest('[data-t]'); if (s) show(s.dataset.t); };
    win.show = show; show(args.tab || 'general');
  },
  onArgs(win, args) { if (args.tab) win.show(args.tab); }
});
