/* NovaOS — Mode Jeux / Travail */
'use strict';
function applyPerfUI(mode) { document.documentElement.classList.toggle('perf-jeux', mode === 'jeux'); try { localStorage.setItem('nova-perf', mode); } catch { } }
try { applyPerfUI(localStorage.getItem('nova-perf') || 'travail'); } catch { }
registerApp('perf', {
  name: 'Mode Jeux / Travail', w: 560, h: 360,
  async render(win) {
    let mode = 'travail';
    try { mode = NOVA.online ? (await api('/api/perf')).mode : (localStorage.getItem('nova-perf') || 'travail'); } catch { }
    const card = (id, t, d) => `<button class="perf-card" data-m="${id}"><b>${t}</b><span>${d}</span></button>`;
    win.body.innerHTML = `<div class="perf">
      <h2>Mode de performances</h2>
      <div class="perf-row">
        ${card('jeux', '🎮 Jeux', 'Alimentation performances maximales, Mode Jeu Windows, animations et flous de NovaOS coupés pour libérer le processeur et la carte graphique.')}
        ${card('travail', '💼 Travail', 'Réglages équilibrés : moins de chauffe et de bruit, effets visuels NovaOS complets.')}
      </div><div class="muted" id="perf-st"></div></div>`;
    const show = m => { mode = m; win.body.querySelectorAll('.perf-card').forEach(b => b.classList.toggle('on', b.dataset.m === m)); win.body.querySelector('#perf-st').textContent = 'Mode actuel : ' + (m === 'jeux' ? 'Jeux' : 'Travail'); };
    show(mode); applyPerfUI(mode);
    win.body.querySelectorAll('.perf-card').forEach(b => b.onclick = async () => {
      const m = b.dataset.m; applyPerfUI(m); show(m);
      let failed = [];
      if (NOVA.online) { try { failed = (await api('/api/perf', { method: 'POST', body: { mode: m } })).failed || []; } catch (e) { toast('Mode', e.message, 'perf'); return; } }
      if (failed.length) return toast('Mode ' + (m === 'jeux' ? 'Jeux' : 'Travail'), `Effets NovaOS réglés, mais cette machine a refusé : ${failed.join(', ')}.`, 'perf');
      toast('Mode ' + (m === 'jeux' ? 'Jeux' : 'Travail'), m === 'jeux' ? 'Réglages de performances activés.' : 'Réglages équilibrés activés.', 'perf');
    });
  }
});
