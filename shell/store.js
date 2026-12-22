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
  { name: 'FileZilla', deb: 'filezilla', cat: 'Serveurs', desc: 'Client FTP / SFTP.', win: null, flat: 'org.filezillaproject.Filezilla', color: ['#dc2626', '#7f1d1d'], glyph: 'servers' },
  { name: 'WinSCP', cat: 'Serveurs', desc: 'Client SFTP, SCP et FTP pour Windows.', win: 'WinSCP.WinSCP', flat: null, color: ['#0ea5e9', '#1e3a8a'], glyph: 'servers' },
  { name: 'Remmina', deb: 'remmina', cat: 'Serveurs', desc: 'Bureau à distance RDP / VNC.', win: null, flat: 'org.remmina.Remmina', color: ['#0284c7', '#1e3a8a'], glyph: 'ssh' },
  { name: 'VLC', deb: 'vlc', cat: 'Multimédia', desc: 'Lecteur vidéo universel.', win: 'VideoLAN.VLC', flat: 'org.videolan.VLC', color: ['#f97316', '#c2410c'], glyph: 'monitor' },
  { name: 'LibreOffice', deb: 'libreoffice', cat: 'Bureautique', desc: 'Suite bureautique libre.', win: 'TheDocumentFoundation.LibreOffice', flat: 'org.libreoffice.LibreOffice', color: ['#16a34a', '#0f766e'], glyph: 'notes' },
  { name: 'Discord', cat: 'Communication', desc: 'Discussion vocale et textuelle.', win: 'Discord.Discord', flat: 'com.discordapp.Discord', x64only: true, color: ['#6366f1', '#4338ca'], glyph: 'nova' }
];
/* Installations en cours et derniers échecs : gardés hors de la fenêtre, qui peut être redessinée, fermée ou rouverte pendant une installation */
const STORE_JOBS = { busy: new Set(), errors: new Map(), simulated: new Set(), redraw: null };
const storeNorm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function storeError(err, backend) {
  if (err instanceof TypeError) return 'novad ne répond plus. L\'installation continue peut-être en arrière-plan : patiente quelques minutes avant de réessayer.';
  // Node recopie la ligne de commande quand l'outil n'a rien écrit : inutile à afficher
  const msg = err.message.replace(/^Command failed:.*(\n|$)/, '').trim();
  return msg || `${backend} a échoué sans donner de raison (application déjà installée, connexion coupée ou autorisation refusée ?)`;
}
registerApp('store', {
  name: 'Boutique', w: 960, h: 620,
  async render(win) {
    const sim = NOVA.demo || !NOVA.online; // maquette : rien n'est réellement installé
    let info = { backend: null, platform: 'web', arch: 'x64' }, infoErr = '', cat = 'Tout', q = '';
    if (NOVA.online) try { info = await api('/api/store/info'); } catch (e) { infoErr = e.message; }
    const isWin = info.platform === 'win32' || !!window.novaNative;
    const idOf = a => isWin ? a.win : info.backend === 'apt' ? a.deb : a.flat;
    const avail = a => !!idOf(a) && !(a.x64only && info.arch === 'ia32');
    const cats = ['Tout', ...new Set(STORE_APPS.map(a => a.cat))];
    const isDone = a => sim ? STORE_JOBS.simulated.has(a.name) : store.get('storeInstalled', []).includes(a.name);
    const banner = sim ? 'Maquette : l\'installation est simulée.'
      : infoErr ? `La Boutique ne peut pas lire l'état du système : ${infoErr}. Ferme puis rouvre la Boutique pour réessayer.`
      : !info.backend ? (isWin ? 'winget est introuvable : installe « App Installer » depuis le Microsoft Store.' : 'Flatpak est introuvable sur ce système : aucune installation possible.')
      : `Installation via ${{ winget: 'winget (gestionnaire officiel de Windows)', apt: 'APT (paquets Debian)' }[info.backend] || 'Flathub (Flatpak)'}.`;
    win.body.innerHTML = `<div class="app"><div class="side"><h6>Catégories</h6>${cats.map(c => `<div class="s ${c === cat ? 'on' : ''}" data-c="${c}">${GLYPH.launcher}<span>${c}</span></div>`).join('')}
      ${isWin ? `<h6>Windows</h6><div class="s" data-ms>${GLYPH.browser}<span>Microsoft Store</span></div>` : ''}</div>
      <div class="main"><div class="toolbar"><h2>Boutique</h2><input class="inp" id="st-q" placeholder="Rechercher une application" style="max-width:260px"></div>
      <div class="banner">${esc(banner)}</div>
      <div id="st-hero" class="cards" style="margin-bottom:16px"></div><div id="st-list" class="cards"></div></div></div>`;
    const action = a => {
      if (!avail(a)) return '<span class="pill">non disponible ici</span>';
      if (STORE_JOBS.busy.has(a.name)) return '<button class="btn sm pri" disabled style="opacity:.6">Installation…</button>';
      if (isDone(a)) return `<span class="pill ok">installée</span>${!sim && !isWin && info.backend === 'flatpak' ? ` <button class="btn sm" data-run="${esc(a.name)}">Ouvrir</button>` : ''}`;
      if (!sim && !info.backend) return '<button class="btn sm pri" disabled style="opacity:.6">Installer</button>';
      const err = STORE_JOBS.errors.get(a.name);
      return `${err ? `<div role="alert" style="color:var(--bad);font-size:12px;margin-bottom:8px;overflow-wrap:anywhere">Échec : ${esc(err)}</div>` : ''}<button class="btn sm pri" data-i="${esc(a.name)}">${err ? 'Réessayer' : 'Installer'}</button>`;
    };
    const card = (a, big) => `<div class="card" style="display:flex;gap:12px;align-items:flex-start;${big ? 'background:linear-gradient(135deg,' + a.color[0] + '33,' + a.color[1] + '22)' : ''}">
        <div class="ic" style="width:46px;height:46px;flex:none;background:linear-gradient(145deg,${a.color[0]},${a.color[1]})">${GLYPH[a.glyph]}</div>
        <div style="flex:1;min-width:0"><b>${esc(a.name)}</b><div class="muted" style="font-size:12px">${esc(a.cat)}</div><div style="font-size:12.5px;margin:4px 0 8px">${esc(a.desc)}</div>
        ${action(a)}</div></div>`;
    const draw = () => {
      const words = storeNorm(q).split(/\s+/).filter(Boolean);
      const list = STORE_APPS.filter(a => { const text = storeNorm(`${a.name} ${a.cat} ${a.desc}`); return (cat === 'Tout' || a.cat === cat) && words.every(w => text.includes(w)); });
      $('#st-hero', win.body).innerHTML = cat === 'Tout' && !words.length ? STORE_APPS.filter(a => a.star).map(a => card(a, true)).join('') : '';
      $('#st-list', win.body).innerHTML = list.filter(a => !(cat === 'Tout' && !words.length && a.star)).map(a => card(a)).join('') || '<div class="empty">Aucune application</div>';
    };
    const install = async a => {
      if (STORE_JOBS.busy.has(a.name)) return;
      STORE_JOBS.busy.add(a.name); STORE_JOBS.errors.delete(a.name); draw();
      try {
        if (sim) { await sleep(1500); STORE_JOBS.simulated.add(a.name); }
        else { await api('/api/store/install', { method: 'POST', body: { id: idOf(a) } }); store.set('storeInstalled', [...new Set([...store.get('storeInstalled', []), a.name])]); }
        toast('Boutique', sim ? `${a.name} : installation simulée` : `${a.name} est installé`, 'launcher');
      } catch (err) {
        const msg = storeError(err, info.backend);
        STORE_JOBS.errors.set(a.name, msg); toast('Boutique', `${a.name} : ${msg}`, 'launcher');
      }
      STORE_JOBS.busy.delete(a.name); STORE_JOBS.redraw?.();
    };
    win.body.addEventListener('click', e => {
      const c = e.target.closest('[data-c]'); if (c) { cat = c.dataset.c; $$('[data-c]', win.body).forEach(x => x.classList.toggle('on', x === c)); draw(); }
      if (e.target.closest('[data-ms]')) { window.novaNative?.openExternal ? novaNative.openExternal('ms-windows-store://home') : null; }
      const r = e.target.closest('[data-run]'); if (r) { const a = STORE_APPS.find(x => x.name === r.dataset.run); api('/api/store/launch', { method: 'POST', body: { id: a.flat } }).catch(err => toast('Boutique', err.message, 'launcher')); }
      const b = e.target.closest('[data-i]'); if (b) install(STORE_APPS.find(x => x.name === b.dataset.i));
    });
    $('#st-q', win.body).oninput = e => { q = e.target.value; draw(); };
    STORE_JOBS.redraw = draw;
    draw();
  }
});
