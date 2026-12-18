/* NovaOS — Boutique : applications en un clic (winget sur Windows, Flathub sur Linux) */
'use strict';
const STORE_APPS = [
  { name: 'Visual Studio Code', cat: 'Développement', desc: 'Éditeur de code de Microsoft, extensions pour tous les langages.', win: 'Microsoft.VisualStudioCode', flat: 'com.visualstudio.code', x64only: true, star: true, color: ['#0ea5e9', '#2563eb'], glyph: 'terminal' },
  { name: 'Kdenlive', deb: 'kdenlive', cat: 'Vidéo', desc: 'Montage vidéo libre : multipiste, effets, transitions, export 4K.', win: 'KDE.Kdenlive', flat: 'org.kde.kdenlive', star: true, color: ['#f97316', '#db2777'], glyph: 'monitor' },
  { name: 'Shotcut', deb: 'shotcut', cat: 'Vidéo', desc: 'Éditeur vidéo libre et léger.', win: 'Meltytech.Shotcut', flat: 'org.shotcut.Shotcut', color: ['#22c55e', '#0d9488'], glyph: 'monitor' },
  { name: 'OBS Studio', deb: 'obs-studio', cat: 'Vidéo', desc: 'Enregistrement d\'écran et streaming.', win: 'OBSProject.OBSStudio', flat: 'com.obsproject.Studio', color: ['#334155', '#0f172a'], glyph: 'monitor' },
  { name: 'GIMP', deb: 'gimp', cat: 'Graphisme', desc: 'Retouche photo libre.', win: 'GIMP.GIMP', flat: 'org.gimp.GIMP', color: ['#a16207', '#57534e'], glyph: 'files' },
  { name: 'Blender', deb: 'blender', cat: 'Graphisme', desc: 'Modélisation et animation 3D.', win: 'BlenderFoundation.Blender', flat: 'org.blender.Blender', x64only: true, color: ['#f59e0b', '#1d4ed8'], glyph: 'about' },
  { name: 'Git', deb: 'git', cat: 'Développement', desc: 'Gestion de versions.', win: 'Git.Git', flat: null, color: ['#ef4444', '#991b1b'], glyph: 'terminal' },
  { name: 'Node.js', deb: 'nodejs', cat: 'Développement', desc: 'Environnement JavaScript.', win: 'OpenJS.NodeJS.LTS', flat: null, color: ['#16a34a', '#14532d'], glyph: 'terminal' },
  { name: 'FileZilla', deb: 'filezilla', cat: 'Serveurs', desc: 'Client FTP / SFTP.', win: 'TimKosse.FileZilla.Client', flat: 'org.filezillaproject.Filezilla', color: ['#dc2626', '#7f1d1d'], glyph: 'servers' },
  { name: 'Remmina', deb: 'remmina', cat: 'Serveurs', desc: 'Bureau à distance RDP / VNC.', win: null, flat: 'org.remmina.Remmina', color: ['#0284c7', '#1e3a8a'], glyph: 'ssh' },
  { name: 'VLC', deb: 'vlc', cat: 'Multimédia', desc: 'Lecteur vidéo universel.', win: 'VideoLAN.VLC', flat: 'org.videolan.VLC', color: ['#f97316', '#c2410c'], glyph: 'monitor' },
  { name: 'LibreOffice', deb: 'libreoffice', cat: 'Bureautique', desc: 'Suite bureautique libre.', win: 'TheDocumentFoundation.LibreOffice', flat: 'org.libreoffice.LibreOffice', color: ['#16a34a', '#0f766e'], glyph: 'notes' },
  { name: 'Discord', cat: 'Communication', desc: 'Discussion vocale et textuelle.', win: 'Discord.Discord', flat: 'com.discordapp.Discord', x64only: true, color: ['#6366f1', '#4338ca'], glyph: 'nova' }
];
registerApp('store', {
  name: 'Boutique', w: 960, h: 620,
  async render(win) {
    let info = { backend: null, platform: 'web', arch: 'x64' }, cat = 'Tout', q = '';
    if (NOVA.online) info = await api('/api/store/info').catch(() => info);
    const isWin = info.platform === 'win32' || !!window.novaNative;
    const idOf = a => isWin ? a.win : info.backend === 'apt' ? a.deb : a.flat;
    const avail = a => !!idOf(a) && !(a.x64only && info.arch === 'ia32');
    const cats = ['Tout', ...new Set(STORE_APPS.map(a => a.cat))];
    const installed = new Set(store.get('storeInstalled', []));
    win.body.innerHTML = `<div class="app"><div class="side"><h6>Catégories</h6>${cats.map(c => `<div class="s ${c === cat ? 'on' : ''}" data-c="${c}">${GLYPH.launcher}<span>${c}</span></div>`).join('')}
      ${isWin ? `<h6>Windows</h6><div class="s" data-ms>${GLYPH.browser}<span>Microsoft Store</span></div>` : ''}</div>
      <div class="main"><div class="toolbar"><h2>Boutique</h2><input class="inp" id="st-q" placeholder="Rechercher une application" style="max-width:260px"></div>
      ${!info.backend ? `<div class="banner">${NOVA.demo || !NOVA.online ? 'Maquette : l\'installation est simulée.' : isWin ? 'winget est introuvable : installe « App Installer » depuis le Microsoft Store.' : 'Flatpak est introuvable sur ce système.'}</div>` : `<div class="banner">Installation via ${info.backend === 'winget' ? 'winget (gestionnaire officiel de Windows)' : 'Flathub (Flatpak)'}.</div>`}
      <div id="st-hero" class="cards" style="margin-bottom:16px"></div><div id="st-list" class="cards"></div></div></div>`;
    const card = (a, big) => {
      const ok = avail(a), done = installed.has(a.name);
      return `<div class="card" style="display:flex;gap:12px;align-items:flex-start;${big ? 'background:linear-gradient(135deg,' + a.color[0] + '33,' + a.color[1] + '22)' : ''}">
        <div class="ic" style="width:46px;height:46px;flex:none;background:linear-gradient(145deg,${a.color[0]},${a.color[1]})">${GLYPH[a.glyph]}</div>
        <div style="flex:1;min-width:0"><b>${esc(a.name)}</b><div class="muted" style="font-size:12px">${esc(a.cat)}</div><div style="font-size:12.5px;margin:4px 0 8px">${esc(a.desc)}</div>
        ${!ok ? '<span class="pill">non disponible ici</span>' : done ? `<span class="pill ok">installée</span>${!isWin && info.backend === 'flatpak' ? ` <button class="btn sm" data-run="${esc(a.name)}">Ouvrir</button>` : ''}` : `<button class="btn sm pri" data-i="${esc(a.name)}">Installer</button>`}</div></div>`;
    };
    const draw = () => {
      const list = STORE_APPS.filter(a => (cat === 'Tout' || a.cat === cat) && (!q || (a.name + a.desc).toLowerCase().includes(q)));
      $('#st-hero', win.body).innerHTML = cat === 'Tout' && !q ? STORE_APPS.filter(a => a.star).map(a => card(a, true)).join('') : '';
      $('#st-list', win.body).innerHTML = list.filter(a => !(cat === 'Tout' && !q && a.star)).map(a => card(a)).join('') || '<div class="empty">Aucune application</div>';
    };
    win.body.addEventListener('click', async e => {
      const c = e.target.closest('[data-c]'); if (c) { cat = c.dataset.c; $$('[data-c]', win.body).forEach(x => x.classList.toggle('on', x === c)); draw(); }
      if (e.target.closest('[data-ms]')) { window.novaNative?.openExternal ? novaNative.openExternal('ms-windows-store://home') : null; }
      const r = e.target.closest('[data-run]'); if (r) { const a = STORE_APPS.find(x => x.name === r.dataset.run); api('/api/store/launch', { method: 'POST', body: { id: a.flat } }).catch(err => toast('Boutique', err.message, 'launcher')); }
      const b = e.target.closest('[data-i]'); if (!b) return;
      const a = STORE_APPS.find(x => x.name === b.dataset.i);
      b.disabled = true; b.textContent = 'Installation…';
      try {
        if (info.backend && NOVA.online && !NOVA.demo) await api('/api/store/install', { method: 'POST', body: { id: idOf(a) } });
        else await sleep(1500);
        installed.add(a.name); store.set('storeInstalled', [...installed]);
        toast('Boutique', `${a.name} est installé`, 'launcher'); draw();
      } catch (err) { toast('Boutique', `${a.name} : ${err.message}`, 'launcher'); b.disabled = false; b.textContent = 'Installer'; }
    });
    $('#st-q', win.body).oninput = e => { q = e.target.value.toLowerCase().trim(); draw(); };
    draw();
  }
});
