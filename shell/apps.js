/* NovaOS — applications de base */
'use strict';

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
    function draw() {
      win.setTitle(cwd === '/' ? 'Disque NovaOS' : cwd.split('/').pop());
      $$('.side .s', win.body).forEach(s => s.classList.toggle('on', s.dataset.p === cwd));
      const parts = cwd.split('/').filter(Boolean);
      crumbs.innerHTML = `<span data-p="/">Disque</span>` + parts.map((p, i) => ` › <span data-p="/${parts.slice(0, i + 1).join('/')}">${esc(p)}</span>`).join('');
      const n = VFS.node(cwd) || {};
      const entries = Object.entries(n).sort(([a, va], [b, vb]) => (typeof vb === 'object') - (typeof va === 'object') || a.localeCompare(b));
      grid.innerHTML = entries.length ? '' : '<div class="empty" style="grid-column:1/-1">Dossier vide</div>';
      entries.forEach(([name, v]) => {
        const isDir = v && typeof v === 'object';
        const ic = isDir ? GLYPH.folder : /\.(png|jpe?g|gif|webp)$/i.test(name) ? GLYPH.img : GLYPH.doc;
        const it = el(`<div class="fitem ${sel === name ? 'sel' : ''}">${ic}<span>${esc(name)}</span></div>`);
        it.onclick = () => { sel = name; $$('.fitem', grid).forEach(x => x.classList.remove('sel')); it.classList.add('sel'); };
        it.ondblclick = () => { const p = (cwd === '/' ? '' : cwd) + '/' + name; if (isDir) { cwd = p; sel = null; draw(); } else openApp('notes', { file: p }); };
        it.oncontextmenu = e => { e.preventDefault(); sel = name; contextMenu(e.clientX, e.clientY, [['Ouvrir', () => it.ondblclick()], ['Renommer…', () => rename(name)], ['Placer dans la corbeille', () => del(name)]]); };
        grid.appendChild(it);
      });
    }
    function rename(name) { const nn = prompt('Nouveau nom', name); if (!nn || nn === name) return; const n = VFS.node(cwd); n[nn] = n[name]; delete n[name]; VFS.save(); draw(); }
    function del(name) {
      const p = (cwd === '/' ? '' : cwd) + '/' + name;
      if (cwd === '/Corbeille') VFS.remove(p); else { VFS.node('/Corbeille')[name] = VFS.node(p); VFS.remove(p); }
      VFS.save(); sel = null; draw();
    }
    win.body.addEventListener('click', e => {
      const s = e.target.closest('[data-p]'); if (s) { cwd = s.dataset.p; sel = null; draw(); }
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a === 'mkdir') { const n = prompt('Nom du dossier', 'Nouveau dossier'); if (n) { VFS.node(cwd)[n] = {}; VFS.save(); draw(); } }
      if (a === 'mkfile') { const n = prompt('Nom du fichier', 'sans titre.txt'); if (n) { VFS.node(cwd)[n] = ''; VFS.save(); draw(); } }
      if (a === 'del' && sel) del(sel);
    });
    win.goto = p => { cwd = p; draw(); };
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
    const promptStr = () => `<span class="p">${esc(prefs.user.toLowerCase())}@nova</span>:<span class="h">${esc(cwd)}</span>$ `;
    const line = el(`<div class="l"><span class="pp"></span><input spellcheck="false" autocomplete="off"></div>`); T.appendChild(line);
    const inp = $('input', line); const setP = () => $('.pp', line).innerHTML = promptStr();
    const resolve = p => { if (!p) return cwd; if (p === '~') return '/Bureau'; let parts = (p.startsWith('/') ? p : cwd + '/' + p).split('/'); const st = []; parts.forEach(x => { if (!x || x === '.') return; if (x === '..') st.pop(); else st.push(x); }); return '/' + st.join('/'); };
    const cmds = {
      help: () => out(`Commandes : <span class="g">ls cd pwd cat echo touch mkdir rm clear date whoami uname neofetch open ssh ping dns port nova history exit</span>`),
      ls: a => { const n = VFS.node(resolve(a[0])); if (!n || typeof n !== 'object') return out(`ls: ${esc(a[0])}: introuvable`, 'e'); out(Object.entries(n).map(([k, v]) => typeof v === 'object' ? `<span class="h">${esc(k)}/</span>` : esc(k)).join('   ') || ''); },
      cd: a => { const p = resolve(a[0] || '~'); const n = VFS.node(p); if (n && typeof n === 'object') cwd = p; else out(`cd: ${esc(a[0])}: dossier introuvable`, 'e'); },
      pwd: () => out(esc(cwd)),
      cat: a => { const n = VFS.node(resolve(a[0])); if (typeof n === 'string') out(esc(n)); else out(`cat: ${esc(a[0] || '')}: introuvable`, 'e'); },
      echo: a => out(esc(a.join(' '))),
      touch: a => a[0] && VFS.write(resolve(a[0]), ''),
      mkdir: a => a[0] && VFS.write(resolve(a[0]), {}),
      rm: a => a[0] && VFS.remove(resolve(a[a.length - 1])),
      clear: () => $$('.l', T).forEach(l => l !== line && l.remove()),
      date: () => out(new Date().toLocaleString('fr-FR')),
      whoami: () => out(esc(prefs.user.toLowerCase())),
      uname: async () => { const s = NOVA.online ? await api('/api/sys').catch(() => null) : null; out(s ? `NovaOS 1.0 — ${esc(s.kernel)} ${esc(s.arch)}` : 'NovaOS 1.0 (maquette web)'); },
      neofetch: async () => {
        const s = NOVA.online ? await api('/api/sys').catch(() => null) : null;
        out(`<span class="p">      ✦      </span>  <b>${esc(prefs.user.toLowerCase())}@${esc(s?.hostname || 'nova')}</b>
<span class="p">     ✦✦✦     </span>  ─────────────────
<span class="p">  ✦✦✦✦✦✦✦✦✦  </span>  <span class="h">OS</span>      NovaOS 1.0
<span class="p">     ✦✦✦     </span>  <span class="h">Noyau</span>   ${esc(s?.kernel || 'navigateur')}
<span class="p">      ✦      </span>  <span class="h">CPU</span>     ${esc(s ? `${s.cpuModel} (${s.cores})` : '—')}
               <span class="h">RAM</span>     ${s ? fmtBytes(s.memTotal - s.memFree) + ' / ' + fmtBytes(s.memTotal) : '—'}
               <span class="h">Uptime</span>  ${s ? fmtDur(s.uptime) : '—'}
               <span class="h">Shell</span>   novash 1.0`);
      },
      open: a => { const id = Object.keys(APPS).find(k => k === a[0] || APPS[k].name.toLowerCase() === (a[0] || '').toLowerCase()); id ? openApp(id) : out('open: application inconnue', 'e'); },
      ssh: a => { const m = (a[0] || '').match(/^(?:([^@]+)@)?([^:]+)(?::(\d+))?$/); if (!m) return out('usage : ssh utilisateur@hôte[:port]', 'e'); openApp('ssh', { user: m[1] || 'root', host: m[2], port: m[3] || 22 }); },
      ping: async a => { if (!NOVA.online) return out('ping: novad requis', 'e'); const [h, p = 22] = (a[0] || '').split(':'); for (let i = 0; i < 4; i++) { const r = await api(`/api/net/ping?host=${encodeURIComponent(h)}&port=${p}`).catch(e => ({ error: e.message })); out(r.open ? `réponse de ${esc(h)}:${p} — ${r.ms.toFixed(1)} ms` : `${esc(h)}:${p} — ${esc(r.error || 'pas de réponse')}`, r.open ? 'g' : 'e'); await sleep(500); } },
      port: async a => { if (!NOVA.online) return out('port: novad requis', 'e'); const r = await api(`/api/net/port?host=${encodeURIComponent(a[0] || '')}&port=${a[1] || 80}`).catch(e => ({ error: e.message })); out(r.open ? `${esc(a[0])}:${a[1]} ouvert (${r.ms.toFixed(1)} ms)` : `${esc(a[0])}:${a[1]} fermé — ${esc(r.error)}`, r.open ? 'g' : 'e'); },
      dns: async a => { if (!NOVA.online) return out('dns: novad requis', 'e'); const r = await api(`/api/net/dns?name=${encodeURIComponent(a[0] || '')}&type=${a[1] || 'A'}`).catch(e => ({ error: e.message })); out(r.records?.length ? r.records.map(x => esc(typeof x === 'object' ? JSON.stringify(x) : x)).join('\n') : `aucun enregistrement (${esc(r.error || '')})`); },
      nova: a => { toggleNova(true); if (a.length) novaAsk(a.join(' ')); },
      history: () => out(hist.map((h, i) => `${i + 1}  ${esc(h)}`).join('\n')),
      exit: () => closeWin(win)
    };
    inp.addEventListener('keydown', async e => {
      if (e.key === 'ArrowUp') { hi = Math.max(0, hi - 1); inp.value = hist[hi] || ''; e.preventDefault(); }
      if (e.key === 'ArrowDown') { hi = Math.min(hist.length, hi + 1); inp.value = hist[hi] || ''; e.preventDefault(); }
      if (e.key === 'Tab') { e.preventDefault(); const w = inp.value.split(' '); const last = w.pop(); const n = VFS.node(cwd) || {}; const m = Object.keys(n).find(k => k.startsWith(last)); if (m) { w.push(m); inp.value = w.join(' '); } }
      if (e.key !== 'Enter') return;
      const v = inp.value.trim(); inp.value = '';
      out(promptStr() + esc(v));
      if (!v) return;
      hist.push(v); hi = hist.length;
      const [c, ...a] = v.split(/\s+/);
      if (cmds[c]) { inp.disabled = true; try { await cmds[c](a); } catch (err) { out(esc(err.message), 'e'); } inp.disabled = false; inp.focus(); }
      else out(`novash: commande introuvable : ${esc(c)} — tape <span class="g">help</span>`, 'e');
      setP(); T.scrollTop = T.scrollHeight;
    });
    out(`NovaOS 1.0 — novash. Tape <span class="g">help</span> pour la liste des commandes.`);
    setP(); T.onclick = () => inp.focus(); setTimeout(() => inp.focus(), 50);
  }
});

/* ===== Notes / éditeur texte ===== */
registerApp('notes', {
  name: 'Notes', w: 760, h: 480,
  render(win, args) {
    let notes = store.get('notes', [{ id: 1, title: 'Idées NovaOS', body: 'Idées NovaOS\n\n- Widget de supervision sur le bureau\n- Sauvegardes Proxmox planifiées\n- Thème PrivaHost', t: Date.now() }]);
    let cur = notes[0]?.id, file = null;
    win.body.innerHTML = `<div class="app notes"><div class="side list" style="width:220px;padding:6px"><div class="row" style="padding:4px 4px 8px"><b class="sp">Notes</b><button class="btn sm" data-a="new">＋</button></div><div class="items"></div></div><div class="main" style="padding:0"><textarea spellcheck="false"></textarea></div></div>`;
    const ta = $('textarea', win.body), list = $('.items', win.body);
    const saveAll = () => store.set('notes', notes);
    function draw() {
      list.innerHTML = '';
      notes.sort((a, b) => b.t - a.t).forEach(n => {
        const it = el(`<div class="n ${n.id === cur && !file ? 'on' : ''}"><b>${esc(n.body.split('\n')[0] || 'Nouvelle note')}</b><small>${new Date(n.t).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</small></div>`);
        it.onclick = () => { file = null; cur = n.id; load(); }; list.appendChild(it);
      });
    }
    function load() {
      if (file) { ta.value = VFS.node(file) ?? ''; win.setTitle(file.split('/').pop()); }
      else { const n = notes.find(x => x.id === cur); ta.value = n ? n.body : ''; win.setTitle('Notes'); }
      draw();
    }
    ta.addEventListener('input', () => {
      if (file) return VFS.write(file, ta.value);
      const n = notes.find(x => x.id === cur); if (!n) return; n.body = ta.value; n.t = Date.now(); saveAll(); draw();
    });
    win.body.addEventListener('click', e => { if (e.target.closest('[data-a=new]')) newNote(); });
    function newNote() { const n = { id: Date.now(), body: '', t: Date.now() }; notes.push(n); cur = n.id; file = null; saveAll(); load(); ta.focus(); }
    win.openFile = p => { file = p; load(); };
    if (args.file) file = args.file; if (args.new) newNote(); else load();
  },
  onArgs(win, args) { if (args.file) win.openFile(args.file); }
});

/* ===== Calculatrice ===== */
registerApp('calc', {
  name: 'Calculatrice', w: 300, h: 450,
  render(win) {
    win.body.innerHTML = `<div class="calc"><div class="disp">0</div><div class="keys">
      ${[['C', 'fn'], ['±', 'fn'], ['%', 'fn'], ['÷', 'op'], ['7'], ['8'], ['9'], ['×', 'op'], ['4'], ['5'], ['6'], ['−', 'op'], ['1'], ['2'], ['3'], ['+', 'op'], ['0', 'z'], [','], ['=', 'op']].map(([k, c = '']) => `<button class="${c}">${k}</button>`).join('')}
    </div></div>`;
    const D = $('.disp', win.body); let cur = '0', acc = null, op = null, fresh = true;
    const show = () => D.textContent = cur.replace('.', ',');
    const calc = (a, b, o) => o === '+' ? a + b : o === '−' ? a - b : o === '×' ? a * b : o === '÷' ? a / b : b;
    win.body.addEventListener('click', e => {
      const k = e.target.closest('button')?.textContent; if (!k) return;
      if (/\d/.test(k)) { cur = fresh || cur === '0' ? k : cur + k; fresh = false; }
      else if (k === ',') { if (fresh) cur = '0'; if (!cur.includes('.')) cur += '.'; fresh = false; }
      else if (k === 'C') { cur = '0'; acc = null; op = null; fresh = true; }
      else if (k === '±') cur = String(-parseFloat(cur));
      else if (k === '%') cur = String(parseFloat(cur) / 100);
      else if (k === '=') { if (op) { cur = String(+calc(acc, parseFloat(cur), op).toPrecision(12)); op = null; acc = null; fresh = true; } }
      else { if (op && !fresh) cur = String(+calc(acc, parseFloat(cur), op).toPrecision(12)); acc = parseFloat(cur); op = k; fresh = true; }
      show();
    });
  }
});

/* ===== Navigateur ===== */
registerApp('browser', {
  name: 'Navigateur', w: 980, h: 620,
  render(win, args) {
    win.body.innerHTML = `<div class="browser"><form class="bar"><button type="button" class="btn sm" data-a="back">‹</button><button type="button" class="btn sm" data-a="home">⌂</button><input class="inp" value=""><button class="btn sm pri">Aller</button></form><iframe sandbox="allow-scripts allow-forms allow-same-origin allow-popups"></iframe></div>`;
    const f = $('iframe', win.body), u = $('input', win.body);
    const home = `<html><body style="margin:0;font-family:system-ui;background:linear-gradient(160deg,#120d2e,#06121c);color:#ecebf5;display:flex;flex-direction:column;align-items:center;justify-content:center;height:100vh">
      <h1 style="font-weight:700;letter-spacing:-.02em">✦ Nova</h1><p style="opacity:.7">Page de démarrage</p>
      <div style="display:flex;gap:12px;margin-top:18px">${[['PrivaHost', 'https://privahost.fr'], ['Proxmox lune', 'https://192.168.1.5:8006'], ['Proxmox jupiter', 'https://192.168.1.24:8006'], ['GitHub', 'https://github.com/Elronne2']].map(([n, l]) => `<a href="${l}" target="_top" style="padding:14px 18px;border-radius:12px;background:rgba(255,255,255,.08);color:#fff;text-decoration:none">${n}</a>`).join('')}</div></body></html>`;
    const go = url => {
      if (!url) { f.srcdoc = home; u.value = ''; return; }
      if (!/^https?:\/\//.test(url)) url = url.includes('.') && !url.includes(' ') ? 'https://' + url : 'https://duckduckgo.com/?q=' + encodeURIComponent(url);
      f.removeAttribute('srcdoc'); f.src = url; u.value = url; win.setTitle(url.replace(/^https?:\/\//, ''));
    };
    $('form', win.body).onsubmit = e => { e.preventDefault(); go(u.value.trim()); };
    win.body.addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'home') go(''); if (a === 'back') history.length && f.contentWindow?.history.back(); });
    f.addEventListener('load', () => { try { const h = f.contentDocument?.querySelectorAll('a[target=_top]'); h?.forEach(a => a.onclick = e => { e.preventDefault(); go(a.href); }); } catch { } });
    go(args.url || '');
    const note = el('<div class="banner" style="margin:6px 10px 0">Certains sites refusent l\'affichage intégré : dans l\'ISO et sur Windows, NovaOS ouvre alors une vraie fenêtre de navigateur.</div>');
    win.body.firstChild.insertBefore(note, f);
  }
});

/* ===== Installer NovaOS (installation graphique) ===== */
registerApp('installer', {
  name: 'Installer NovaOS', w: 620, h: 420,
  async render(win) {
    const st = NOVA.online ? await api('/api/install/status').catch(() => ({})) : {};
    win.body.innerHTML = `<div class="about" style="align-items:flex-start"><div class="big">${LOGO}</div><div>
      <h1>Installer NovaOS</h1><div class="muted">Installation graphique sur le disque de cet ordinateur</div>
      <ol style="padding-left:18px;line-height:1.9;margin:14px 0">
        <li>Choisis la langue et le clavier</li><li>Choisis le disque (attention : il peut être effacé)</li>
        <li>Crée ton compte utilisateur</li><li>Laisse l'installation se terminer, puis redémarre sans la clé USB</li></ol>
      ${st.available ? '' : '<div class="banner">L\'installeur n\'est disponible que lorsque NovaOS a démarré depuis l\'ISO (session live).</div>'}
      <button class="btn pri" id="in-go" ${st.available ? '' : 'disabled'}>Lancer l'installation</button></div></div>`;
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
    win.body.innerHTML = `<div class="about"><div class="big">${LOGO}</div><div><h1>NovaOS</h1><div class="muted">Version 1.0 « Orion » · i686 (32 bits)</div><dl id="ab"></dl></div></div>`;
    const s = NOVA.online ? await api('/api/sys').catch(() => null) : null;
    const rows = s ? [['Machine', s.hostname], ['Noyau', s.kernel], ['Processeur', `${s.cpuModel} · ${s.cores} cœurs`], ['Mémoire', fmtBytes(s.memTotal)], ['Adresse IP', s.nets.map(n => n.ip).join(', ') || '—'], ['Service', `novad · Node ${s.node}`]]
      : [['Mode', 'Maquette web (sans novad)'], ['Navigateur', navigator.userAgent.split(') ').pop()], ['Écran', `${screen.width} × ${screen.height}`], ['Assistant', 'Nova · Gemini']];
    $('#ab', win.body).innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd style="margin:0">${esc(v)}</dd>`).join('');
  }
});

/* ===== Réglages ===== */
registerApp('settings', {
  name: 'Réglages', w: 820, h: 540,
  render(win, args) {
    const tabs = [['general', 'Général'], ['appearance', 'Apparence'], ['assistant', 'Assistant Nova'], ['proxmox', 'Proxmox'], ['about', 'À propos']];
    win.body.innerHTML = `<div class="app"><div class="side">${tabs.map(([k, n]) => `<div class="s" data-t="${k}">${GLYPH[k === 'assistant' ? 'nova' : k === 'proxmox' ? 'proxmox' : k === 'appearance' ? 'monitor' : k === 'about' ? 'about' : 'settings']}<span>${n}</span></div>`).join('')}</div><div class="main"></div></div>`;
    const M = $('.main', win.body);
    const views = {
      general() {
        M.innerHTML = `<div class="toolbar"><h2>Général</h2></div>
          <div class="field"><label>Nom d'utilisateur affiché</label><input class="inp" id="st-user" value="${esc(prefs.user)}"></div>
          <div class="card row"><div class="sp">Masquer le Dock automatiquement</div><div class="sw ${prefs.autohideDock ? 'on' : ''}" id="st-dock"></div></div>`;
        $('#st-user', M).onchange = e => { prefs.user = e.target.value || 'Utilisateur'; savePrefs(); };
        $('#st-dock', M).onclick = e => { prefs.autohideDock = !prefs.autohideDock; e.target.classList.toggle('on'); savePrefs(); };
      },
      appearance() {
        const wps = ['wp-nebula', 'wp-aurora', 'wp-dune', 'wp-glacier', 'wp-mono'];
        const acc = ['#7c5cff', '#22d3ee', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#64748b'];
        M.innerHTML = `<div class="toolbar"><h2>Apparence</h2></div>
          <div class="card row" style="margin-bottom:14px"><div class="sp">Mode clair</div><div class="sw ${prefs.light ? 'on' : ''}" id="st-light"></div></div>
          <div class="field"><label>Couleur d'accentuation</label><div class="swatch">${acc.map(c => `<span data-c="${c}" class="${prefs.accent === c ? 'on' : ''}" style="background:${c}"></span>`).join('')}</div></div>
          <div class="field"><label>Fond d'écran</label><div class="wps">${wps.map(w => `<div class="${w} ${prefs.wallpaper === w ? 'on' : ''}" data-w="${w}"></div>`).join('')}</div></div>`;
        $('#st-light', M).onclick = e => { prefs.light = !prefs.light; e.target.classList.toggle('on'); savePrefs(); };
        M.onclick = e => {
          const c = e.target.dataset.c, w = e.target.dataset.w;
          if (c) { prefs.accent = c; savePrefs(); views.appearance(); }
          if (w) { prefs.wallpaper = w; savePrefs(); views.appearance(); }
        };
      },
      async assistant() {
        const cfg = NOVA.online ? await api('/api/config').catch(() => null) : null;
        M.innerHTML = `<div class="toolbar"><h2>Assistant Nova</h2></div>
          <div class="banner">Nova utilise l'API Gemini de Google. Crée une clé gratuite sur <b>aistudio.google.com</b> › « Get API key », puis colle-la ici. La clé reste sur cette machine (fichier ~/.novaos/config.json).</div>
          ${!NOVA.online ? '<div class="banner">novad n\'est pas lancé : la configuration est indisponible dans la maquette hors ligne.</div>' : ''}
          <div class="field"><label>Clé API Gemini ${cfg?.gemini.configured ? '<span class="pill ok">configurée</span>' : '<span class="pill warn">absente</span>'}</label><input class="inp" type="password" id="st-key" placeholder="${cfg?.gemini.configured ? '•••••••• (laisser vide pour conserver)' : 'AIza…'}"></div>
          <div class="field"><label>Modèle</label><input class="inp" id="st-model" value="${esc(cfg?.gemini.model || 'gemini-3.8-flash')}"></div>
          <div class="card row" style="margin-bottom:12px"><div class="sp">Réponses lues à voix haute</div><div class="sw ${store.get('novaVoice', true) ? 'on' : ''}" id="st-voice"></div></div>
          <button class="btn pri" id="st-save" ${NOVA.online && !NOVA.demo ? '' : 'disabled'}>Enregistrer</button>`;
        $('#st-voice', M).onclick = e => { const v = !store.get('novaVoice', true); store.set('novaVoice', v); e.target.classList.toggle('on', v); };
        $('#st-save', M).onclick = async () => {
          try { await api('/api/config', { method: 'POST', body: { gemini: { apiKey: $('#st-key', M).value, model: $('#st-model', M).value } } }); toast('Nova', 'Configuration enregistrée', 'nova'); views.assistant(); }
          catch (e) { toast('Erreur', e.message, 'settings'); }
        };
      },
      async proxmox() {
        const cfg = NOVA.online ? await api('/api/config').catch(() => null) : null;
        let list = (cfg?.proxmox || []).map(p => ({ ...p, secret: '' }));
        const draw = () => {
          M.innerHTML = `<div class="toolbar"><h2>Serveurs Proxmox</h2><button class="btn" id="px-add">＋ Ajouter</button></div>
            <div class="banner">Dans Proxmox : Datacenter › Permissions › API Tokens › Add. Exemple d'identifiant : <span class="mono">root@pam!nova</span>. Décoche « Privilege Separation » ou donne au jeton le rôle PVEVMAdmin.</div>
            ${list.map((p, i) => `<div class="card" style="margin-bottom:10px" data-i="${i}">
              <div class="row"><input class="inp" data-k="name" value="${esc(p.name)}" placeholder="Nom (ex. lune)" style="max-width:200px"><input class="inp" data-k="url" value="${esc(p.url)}" placeholder="https://192.168.1.5:8006"><button class="btn sm dan" data-del="${i}">Retirer</button></div>
              <div class="row" style="margin-top:8px"><input class="inp" data-k="tokenId" value="${esc(p.tokenId)}" placeholder="root@pam!nova"><input class="inp" type="password" data-k="secret" placeholder="${p.configured ? 'secret enregistré (laisser vide)' : 'secret du jeton'}"></div>
              <label class="row" style="margin-top:8px"><input type="checkbox" data-k="insecure" ${p.insecure !== false ? 'checked' : ''}> Accepter le certificat auto-signé</label></div>`).join('') || '<div class="empty">Aucun Proxmox configuré</div>'}
            <button class="btn pri" id="px-save" ${NOVA.online && !NOVA.demo ? '' : 'disabled'}>Enregistrer</button>`;
          $('#px-add', M).onclick = () => { list.push({ name: list.length ? 'jupiter' : 'lune', url: list.length ? 'https://192.168.1.24:8006' : 'https://192.168.1.5:8006', tokenId: 'root@pam!nova', secret: '', insecure: true }); draw(); };
          $$('[data-del]', M).forEach(b => b.onclick = () => { list.splice(+b.dataset.del, 1); draw(); });
          $$('.card[data-i] [data-k]', M).forEach(inp => inp.oninput = inp.onchange = () => { const p = list[+inp.closest('.card').dataset.i]; p[inp.dataset.k] = inp.type === 'checkbox' ? inp.checked : inp.value; });
          $('#px-save', M).onclick = async () => { try { await api('/api/config', { method: 'POST', body: { proxmox: list } }); toast('Proxmox', 'Serveurs enregistrés', 'proxmox'); views.proxmox(); } catch (e) { toast('Erreur', e.message, 'settings'); } };
        };
        draw();
      },
      about() { M.innerHTML = ''; openApp('about'); }
    };
    const show = t => { $$('.side .s', win.body).forEach(s => s.classList.toggle('on', s.dataset.t === t)); views[t](); };
    $('.side', win.body).onclick = e => { const s = e.target.closest('[data-t]'); if (s) show(s.dataset.t); };
    win.show = show; show(args.tab || 'general');
  },
  onArgs(win, args) { if (args.tab) win.show(args.tab); }
});
