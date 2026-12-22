/* NovaOS — Mode Jeux / Travail */
'use strict';
function applyPerfUI(mode) { document.documentElement.classList.toggle('perf-jeux', mode === 'jeux'); try { localStorage.setItem('nova-perf', mode); } catch { } }
try { applyPerfUI(localStorage.getItem('nova-perf') || 'travail'); } catch { }
const perfSaved = () => { try { return localStorage.getItem('nova-perf') === 'jeux' ? 'jeux' : 'travail'; } catch { return 'travail'; } };
let perfJob = null; // changement en cours, même si la fenêtre est refermée
registerApp('perf', {
  name: 'Mode Jeux / Travail', w: 560, h: 360,
  async render(win) {
    if (perfJob) { win.body.innerHTML = '<div class="empty">Changement de mode en cours…</div>'; await perfJob; }
    let mode = perfSaved();
    if (NOVA.online) try { mode = (await api('/api/perf')).mode; } catch { } // novad muet : garder le mode actuel
    const card = (id, t, d) => `<button class="perf-card" data-m="${id}"><b>${t}</b><span>${d}</span></button>`;
    win.body.innerHTML = `<div class="perf">
      <h2>Mode de performances</h2>
      <div class="perf-row">
        ${card('jeux', '🎮 Jeux', 'Alimentation performances maximales, Mode Jeu Windows, animations et flous de NovaOS coupés pour libérer le processeur et la carte graphique.')}
        ${card('travail', '💼 Travail', 'Réglages équilibrés : moins de chauffe et de bruit, effets visuels NovaOS complets.')}
      </div><div class="muted" id="perf-st"></div></div>`;
    const label = m => m === 'jeux' ? 'Jeux' : 'Travail';
    const show = (m, note = '') => { mode = m; win.body.querySelectorAll('.perf-card').forEach(b => b.classList.toggle('on', b.dataset.m === m)); win.body.querySelector('#perf-st').textContent = `Mode actuel : ${label(m)}${note && ' — ' + note}`; };
    show(mode); applyPerfUI(mode);
    const change = async m => {
      const before = mode; applyPerfUI(m); show(m);
      if (NOVA.online) {
        let failed;
        try { failed = (await api('/api/perf', { method: 'POST', body: { mode: m } })).failed || []; }
        catch (e) {
          const why = e instanceof TypeError ? 'novad ne répond pas' : e.message;
          applyPerfUI(before); show(before, `passage en mode ${label(m)} impossible : ${why}`);
          return toast('Mode ' + label(m), `Changement impossible : ${why}.`, 'perf');
        }
        if (failed.length) { show(m, `refusé par cette machine : ${failed.join(', ')}`); return toast('Mode ' + label(m), `Effets NovaOS réglés, mais cette machine a refusé : ${failed.join(', ')}.`, 'perf'); }
      }
      toast('Mode ' + label(m), m === 'jeux' ? 'Réglages de performances activés.' : 'Réglages équilibrés activés.', 'perf');
    };
    // Un seul changement à la fois : deux demandes croisées laisseraient la machine et l'écran en désaccord
    win.body.querySelectorAll('.perf-card').forEach(b => b.onclick = () => { if (!perfJob) perfJob = change(b.dataset.m).finally(() => { perfJob = null; }); });
  }
});
