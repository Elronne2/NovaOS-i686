/* NovaOS — Réseau : Wi-Fi, câble Ethernet, adresse IP */
'use strict';
const netBars = s => { const n = s >= 75 ? 4 : s >= 50 ? 3 : s >= 25 ? 2 : 1; return `<span class="net-bars">${[1, 2, 3, 4].map(i => `<i class="${i <= n ? 'on' : ''}" style="height:${i * 3 + 2}px"></i>`).join('')}</span>`; };

async function renderNetwork(M) {
  if (!NOVA.online) { M.innerHTML = `<div class="toolbar"><h2>Réseau</h2></div><div class="banner">novad n'est pas lancé : la configuration réseau est indisponible dans la maquette hors ligne.</div>`; return; }
  M.innerHTML = `<div class="net">
    <div class="toolbar"><h2>Réseau</h2><div class="sp"></div><button class="btn" id="net-refresh">Actualiser</button></div>
    <h3>Cartes réseau</h3><div id="net-ifaces" class="net-list"><div class="muted">Chargement…</div></div>
    <h3>Wi-Fi</h3><div class="net-wifi-bar"><button class="btn" id="net-scan">Rechercher les réseaux</button><button class="btn" id="net-disc">Déconnecter le Wi-Fi</button></div>
    <div id="net-wifi" class="net-list"><div class="muted">Clique sur « Rechercher les réseaux ».</div></div>
    <h3>Adresse IP</h3><div id="net-ip" class="card"></div>
  </div>`;
  let ifaces = [];
  const err = e => toast('Réseau', e.message, 'wifi', 7000);

  async function loadIfaces() {
    const box = $('#net-ifaces', M);
    try {
      const r = await api('/api/net/ifaces'); ifaces = r.ifaces || [];
      box.innerHTML = ifaces.length ? ifaces.map(i => `<div class="card net-if">
          <div class="net-ic">${GLYPH[i.type === 'wifi' ? 'wifi' : 'ethernet']}</div>
          <div class="sp"><b>${esc(i.type === 'wifi' ? 'Wi-Fi' : 'Câble Ethernet')} · ${esc(i.name)}</b>
            <div class="muted">${esc(i.state)}${i.connection ? ' · ' + esc(i.connection) : ''}</div>
            <div class="net-kv"><span>IP</span>${esc(i.ipv4.join(', ') || '—')} <span>Passerelle</span>${esc(i.gateway || '—')} <span>DNS</span>${esc(i.dns.join(', ') || '—')} <span>MAC</span>${esc(i.mac || '—')} <span>Mode</span>${i.method === 'static' ? 'IP fixe' : 'Automatique (DHCP)'}</div></div>
        </div>`).join('') : '<div class="muted">Aucune carte Wi-Fi ou Ethernet trouvée.</div>';
      renderIpForm();
    } catch (e) { box.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }
  }

  async function scan() {
    const box = $('#net-wifi', M); box.innerHTML = '<div class="muted">Recherche…</div>';
    try {
      const { networks } = await api('/api/net/wifi/scan');
      box.innerHTML = networks.length ? networks.map((n, k) => `<div class="card net-w" data-k="${k}">
          ${netBars(n.signal)}<div class="sp"><b>${esc(n.ssid)}</b><div class="muted">${n.security ? '🔒 ' + esc(n.security) : 'Ouvert'} · ${n.signal} %${n.inUse ? ' · <b>connecté</b>' : ''}</div></div>
          ${n.inUse ? '' : `${n.security ? `<input class="inp net-pw" type="password" placeholder="Mot de passe" autocomplete="off">` : ''}<button class="btn pri net-go">Se connecter</button>`}
        </div>`).join('') : '<div class="muted">Aucun réseau Wi-Fi visible.</div>';
      $$('.net-w', box).forEach(row => {
        const go = $('.net-go', row); if (!go) return;
        const n = networks[Number(row.dataset.k)];
        const connect = async () => {
          const pw = $('.net-pw', row); go.disabled = true; go.textContent = 'Connexion…';
          try { const r = await api('/api/net/wifi/connect', { method: 'POST', body: { ssid: n.ssid, password: pw ? pw.value : '' } }); toast('Wi-Fi', r.message, 'wifi'); await loadIfaces(); await scan(); }
          catch (e) { err(e); go.disabled = false; go.textContent = 'Se connecter'; }
        };
        go.onclick = connect;
        const pw = $('.net-pw', row); if (pw) pw.onkeydown = e => { if (e.key === 'Enter') connect(); };
      });
    } catch (e) { box.innerHTML = `<div class="banner">${esc(e.message)}</div>`; }
  }

  function renderIpForm() {
    const box = $('#net-ip', M);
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
      <div class="net-wifi-bar"><button class="btn pri" id="ip-apply">Appliquer</button>${window.novaNative ? '<span class="muted">Windows demandera une autorisation administrateur.</span>' : ''}</div></div>`;
    const sel = $('#ip-if', box), mode = $('#ip-mode', box), st = $('.net-static', box);
    const fill = () => {
      const i = ifaces.find(x => x.name === sel.value) || ifaces[0];
      mode.value = i.method === 'static' ? 'static' : 'dhcp';
      const [ip, px] = (i.ipv4[0] || '').split('/');
      $('#ip-ip', box).value = ip || ''; $('#ip-px', box).value = px || 24; $('#ip-gw', box).value = i.gateway || ''; $('#ip-dns', box).value = i.dns.join(' ');
      st.style.display = mode.value === 'static' ? '' : 'none';
    };
    sel.onchange = fill; mode.onchange = () => { st.style.display = mode.value === 'static' ? '' : 'none'; }; fill();
    $('#ip-apply', box).onclick = async e => {
      const b = { iface: sel.value, mode: mode.value };
      if (b.mode === 'static') Object.assign(b, { ip: $('#ip-ip', box).value.trim(), prefix: Number($('#ip-px', box).value), gw: $('#ip-gw', box).value.trim(), dns: $('#ip-dns', box).value.trim().split(/[\s,;]+/).filter(Boolean) });
      e.target.disabled = true;
      try { const r = await api('/api/net/ip', { method: 'POST', body: b }); toast('Adresse IP', r.message, 'wifi'); await loadIfaces(); }
      catch (x) { err(x); } finally { e.target.disabled = false; }
    };
  }

  $('#net-refresh', M).onclick = () => { loadIfaces(); };
  $('#net-scan', M).onclick = scan;
  $('#net-disc', M).onclick = async () => { try { const r = await api('/api/net/wifi/disconnect', { method: 'POST', body: {} }); toast('Wi-Fi', r.message, 'wifi'); await loadIfaces(); await scan(); } catch (e) { err(e); } };
  await loadIfaces();
  if (ifaces.some(i => i.type === 'wifi')) scan();
}

registerApp('network', {
  name: 'Réseau', w: 760, h: 600,
  render(win) { win.body.innerHTML = '<div class="net-wrap"></div>'; renderNetwork($('.net-wrap', win.body)); }
});
