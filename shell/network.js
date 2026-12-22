/* NovaOS — Réseau : Wi-Fi, câble Ethernet, adresse IP */
'use strict';
const netBars = s => { const n = s >= 75 ? 4 : s >= 50 ? 3 : s >= 25 ? 2 : 1; return `<span class="net-bars">${[1, 2, 3, 4].map(i => `<i class="${i <= n ? 'on' : ''}" style="height:${i * 3 + 2}px"></i>`).join('')}</span>`; };

let netWifiJob = false; // une seule connexion Wi-Fi à la fois, même avec deux fenêtres (Réseau et Réglages)
async function renderNetwork(M) {
  if (!NOVA.online) { M.innerHTML = `<div class="toolbar"><h2>Réseau</h2></div><div class="banner">novad n'est pas lancé : la configuration réseau est indisponible dans la maquette hors ligne.</div>`; return; }
  M.innerHTML = `<div class="net">
    <div class="toolbar"><h2>Réseau</h2><div class="sp"></div><button class="btn" id="net-refresh">Actualiser</button></div>
    <h3>Cartes réseau</h3><div id="net-ifaces" class="net-list"><div class="muted">Chargement…</div></div>
    <h3>Wi-Fi</h3><div class="net-wifi-bar"><button class="btn" id="net-scan">Rechercher les réseaux</button><button class="btn" id="net-disc">Déconnecter le Wi-Fi</button></div>
    <div id="net-wifi" class="net-list"><div class="muted">Clique sur « Rechercher les réseaux ».</div></div>
    <h3>Adresse IP</h3><div id="net-ip" class="card"></div>
  </div>`;
  // Tout passe par N : si l'onglet change pendant une attente, on écrit dans une page détachée au lieu de planter
  const N = $('.net', M);
  let ifaces = [], scanSeq = 0, ipEdited = false, ipJob = false;
  // Message affichable ; « secret » (mot de passe envoyé) n'y figure jamais, même si le système le recopie
  const why = (e, secret) => {
    if (e instanceof TypeError) return 'novad ne répond plus. Vérifie que le service tourne, puis clique sur « Actualiser ».';
    const m = e.message.replace(/^Command failed:.*(\n|$)/, '').trim() || 'Le système a refusé sans donner de raison.';
    return secret ? m.split(secret).join('••••') : m;
  };
  const err = e => toast('Réseau', why(e), 'wifi', 7000);
  const alertBox = m => `<div role="alert" style="color:var(--bad);font-size:12.5px;overflow-wrap:anywhere">${esc(m)}</div>`;

  async function loadIfaces() {
    const box = $('#net-ifaces', N);
    try {
      const r = await api('/api/net/ifaces'); ifaces = r.ifaces || [];
      box.innerHTML = ifaces.length ? ifaces.map(i => `<div class="card net-if">
          <div class="net-ic">${GLYPH[i.type === 'wifi' ? 'wifi' : 'ethernet']}</div>
          <div class="sp"><b>${esc(i.type === 'wifi' ? 'Wi-Fi' : 'Câble Ethernet')} · ${esc(i.name)}</b>
            <div class="muted">${esc(i.state)}${i.connection ? ' · ' + esc(i.connection) : ''}</div>
            <div class="net-kv"><span>IP</span>${esc(i.ipv4.join(', ') || '—')} <span>Passerelle</span>${esc(i.gateway || '—')} <span>DNS</span>${esc(i.dns.join(', ') || '—')} <span>MAC</span>${esc(i.mac || '—')} <span>Mode</span>${i.method === 'static' ? 'IP fixe' : i.method === 'dhcp' ? 'Automatique (DHCP)' : '—'}</div></div>
        </div>`).join('') : '<div class="muted">Aucune carte Wi-Fi ou Ethernet trouvée.</div>';
      renderIpForm();
    } catch (e) { box.innerHTML = `<div class="banner">${esc(why(e))}</div>`; if (!ifaces.length) renderIpForm(); }
  }

  async function scan() {
    const seq = ++scanSeq, box = $('#net-wifi', N); box.innerHTML = '<div class="muted">Recherche…</div>';
    try {
      const { networks } = await api('/api/net/wifi/scan');
      if (seq !== scanSeq) return; // une recherche plus récente est partie
      box.innerHTML = networks.length ? networks.map((n, k) => `<div class="card net-w" data-k="${k}">
          ${netBars(n.signal)}<div class="sp"><b>${esc(n.ssid)}</b><div class="muted">${n.security ? '🔒 ' + esc(n.security) : 'Ouvert'} · ${n.signal} %${n.inUse ? ' · <b>connecté</b>' : ''}</div></div>
          ${n.inUse ? '' : `${n.security ? `<input class="inp net-pw" type="password" placeholder="Mot de passe" autocomplete="new-password">` : ''}<button class="btn pri net-go">Se connecter</button>`}
        </div>`).join('') : '<div class="muted">Aucun réseau Wi-Fi visible.</div>';
      $$('.net-w', box).forEach(row => {
        const go = $('.net-go', row); if (!go) return;
        const n = networks[Number(row.dataset.k)];
        const connect = async () => {
          if (netWifiJob) return toast('Wi-Fi', 'Une connexion est déjà en cours.', 'wifi');
          const pw = $('.net-pw', row), secret = pw ? pw.value : '';
          if (pw) pw.value = ''; // le mot de passe ne reste pas à l'écran
          const lockUi = on => $$('.net-go, .net-pw, #net-scan, #net-disc', N).forEach(x => { x.disabled = on; });
          netWifiJob = true; lockUi(true); go.textContent = 'Connexion…'; $('[role=alert]', row)?.remove();
          let failed = null;
          try { const r = await api('/api/net/wifi/connect', { method: 'POST', body: { ssid: n.ssid, password: secret } }); toast('Wi-Fi', r.message, 'wifi'); }
          catch (e) { failed = why(e, secret); }
          netWifiJob = false; lockUi(false); go.textContent = 'Se connecter';
          if (failed) { toast('Wi-Fi', failed, 'wifi', 7000); $('.sp', row).insertAdjacentHTML('beforeend', alertBox(failed)); return loadIfaces(); }
          await loadIfaces(); await scan();
        };
        go.onclick = connect;
        const pw = $('.net-pw', row); if (pw) pw.onkeydown = e => { if (e.key === 'Enter') connect(); };
      });
    } catch (e) { if (seq === scanSeq) box.innerHTML = `<div class="banner">${esc(why(e))}</div>`; }
  }

  function renderIpForm() {
    const box = $('#net-ip', N), chosen = $('#ip-if', box)?.value;
    if (chosen && (ipJob || (ipEdited && ifaces.some(i => i.name === chosen)))) return; // ne pas effacer une saisie en cours
    ipEdited = false;
    if (!ifaces.length) { box.innerHTML = '<div class="muted">Aucune carte à régler.</div>'; return; }
    box.innerHTML = `<div class="net-form">
      <div class="field"><label>Carte</label><select class="inp" id="ip-if">${ifaces.map(i => `<option value="${esc(i.name)}">${esc(i.name)} (${i.type === 'wifi' ? 'Wi-Fi' : 'Ethernet'})</option>`).join('')}</select></div>
      <div class="field"><label>Mode</label><select class="inp" id="ip-mode"><option value="dhcp">Automatique (DHCP)</option><option value="static">IP fixe</option></select></div>
      <div class="net-static">
        <div class="field"><label>Adresse IP</label><input class="inp" id="ip-ip" placeholder="192.168.1.50"></div>
        <div class="field"><label>Préfixe</label><input class="inp" id="ip-px" type="number" min="1" max="32" value="24"></div>
        <div class="field"><label>Passerelle</label><input class="inp" id="ip-gw" placeholder="192.168.1.1"></div>
        <div class="field"><label>DNS (séparés par des espaces)</label><input class="inp" id="ip-dns" placeholder="1.1.1.1 8.8.8.8"></div>
      </div>
      <div id="ip-msg"></div><div class="net-wifi-bar"><button class="btn pri" id="ip-apply">Appliquer</button>${window.novaNative ? '<span class="muted">Windows demandera une autorisation administrateur.</span>' : ''}</div></div>`;
    const sel = $('#ip-if', box), mode = $('#ip-mode', box), st = $('.net-static', box);
    if (ifaces.some(i => i.name === chosen)) sel.value = chosen; // rester sur la carte choisie
    const fill = () => {
      const i = ifaces.find(x => x.name === sel.value) || ifaces[0];
      mode.value = i.method === 'static' ? 'static' : 'dhcp';
      const [ip, px] = (i.ipv4[0] || '').split('/');
      $('#ip-ip', box).value = ip || ''; $('#ip-px', box).value = px || 24; $('#ip-gw', box).value = i.gateway || ''; $('#ip-dns', box).value = i.dns.join(' ');
      st.style.display = mode.value === 'static' ? '' : 'none';
    };
    box.oninput = e => { if (e.target !== sel) ipEdited = true; };
    sel.onchange = () => { ipEdited = false; $('#ip-msg', box).innerHTML = ''; fill(); }; mode.onchange = () => { st.style.display = mode.value === 'static' ? '' : 'none'; }; fill();
    $('#ip-apply', box).onclick = async e => {
      const b = { iface: sel.value, mode: mode.value };
      if (b.mode === 'static') Object.assign(b, { ip: $('#ip-ip', box).value.trim(), prefix: Number($('#ip-px', box).value), gw: $('#ip-gw', box).value.trim(), dns: $('#ip-dns', box).value.trim().split(/[\s,;]+/).filter(Boolean) });
      const btn = e.target, msg = $('#ip-msg', box);
      // Interface ouverte depuis une autre machine : changer l'IP peut couper cette page
      const away = !/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
      const moved = away && b.mode === 'static' ? ` Si la page ne répond plus, ouvre ${location.protocol}//${b.ip}${location.port ? ':' + location.port : ''}/` : '';
      ipJob = true; btn.disabled = true; btn.textContent = 'Application…'; msg.innerHTML = moved && `<div class="muted">${esc(moved)}</div>`;
      try {
        const r = await api('/api/net/ip', { method: 'POST', body: b });
        ipJob = ipEdited = false; toast('Adresse IP', r.message, 'wifi'); await loadIfaces();
      } catch (x) {
        const lost = x instanceof TypeError, m = lost ? 'Connexion perdue pendant le changement : il a peut-être été appliqué.' + (moved || ' Clique sur « Actualiser » pour vérifier.') : why(x);
        msg.innerHTML = alertBox(m); toast('Adresse IP', m, 'wifi', 7000);
      } finally { ipJob = false; btn.disabled = false; btn.textContent = 'Appliquer'; }
    };
  }

  $('#net-refresh', N).onclick = () => { loadIfaces(); };
  $('#net-scan', N).onclick = scan;
  $('#net-disc', N).onclick = async e => {
    const btn = e.currentTarget; btn.disabled = true;
    try { const r = await api('/api/net/wifi/disconnect', { method: 'POST', body: {} }); toast('Wi-Fi', r.message, 'wifi'); await loadIfaces(); await scan(); } catch (x) { err(x); }
    btn.disabled = false;
  };
  await loadIfaces();
  if (N.isConnected && ifaces.some(i => i.type === 'wifi')) scan();
}

registerApp('network', {
  name: 'Réseau', w: 760, h: 600,
  render(win) { win.body.innerHTML = '<div class="net-wrap"></div>'; renderNetwork($('.net-wrap', win.body)); }
});
