/* NovaOS — Nova, l'assistant vocal (Gemini via novad) */
'use strict';
const novaHistory = [];
function toggleNova(force) {
  const N = $('#nova'); const show = typeof force === 'boolean' ? force : N.classList.contains('out');
  if (show) {
    N.classList.remove('hidden'); requestAnimationFrame(() => N.classList.remove('out'));
    if (!$('#nova-log').children.length) novaSay(`Bonjour ${prefs.user} ! Je suis Nova. Je peux gérer tes VM Proxmox, tester tes serveurs, ouvrir des apps ou répondre à tes questions.`, false);
    setTimeout(() => $('#nova-q').focus(), 60);
  } else { N.classList.add('out'); setTimeout(() => { if (N.classList.contains('out')) N.classList.add('hidden'); }, 250); stopListening(); try { speechSynthesis.cancel(); } catch { } }
}
function novaBubble(role, text) {
  const b = el(`<div class="m ${role === 'user' ? 'u' : 'a'}"></div>`); b.textContent = text;
  $('#nova-log').appendChild(b); $('#nova-log').scrollTop = 1e9; return b;
}
// speak = false : message local (accueil, erreur), ni lu à voix haute ni envoyé à Gemini comme une réponse
function novaSay(text, speak = true) {
  if (speak) novaHistory.push({ role: 'assistant', text }); novaBubble('assistant', text);
  if (speak && store.get('novaVoice', true) && 'speechSynthesis' in window) {
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text.replace(/[*_`#]/g, '')); u.lang = 'fr-FR'; u.rate = 1.05;
      const v = speechSynthesis.getVoices().find(v => v.lang.startsWith('fr')); if (v) u.voice = v;
      speechSynthesis.speak(u);
    } catch { }
  }
}
function demoAnswer(q) {
  const s = q.toLowerCase(); const actions = [];
  const apps = { terminal: 'terminal', fichier: 'files', note: 'notes', réglage: 'settings', calcul: 'calc', proxmox: 'proxmox', serveur: 'servers', ssh: 'ssh', réseau: 'nettools', moniteur: 'monitor', navigateur: 'browser' };
  for (const [k, id] of Object.entries(apps)) if (/\bouvr(e[sz]?|ir)\b/.test(s) && s.includes(k)) { actions.push({ type: 'open', app: id }); return { reply: `J'ouvre ${APPS[id].name}.`, actions }; }
  if (/\bvms?\b/.test(s) || s.includes('proxmox')) { const r = DEMO_PVE.guests.filter(g => g.status === 'running'); return { reply: `Sur pve-01 (démo), ${r.length} invités sur ${DEMO_PVE.guests.length} tournent : ${r.map(g => g.name).join(', ')}. ${DEMO_PVE.guests.filter(g => g.status !== 'running').map(g => g.name).join(', ')} est arrêté.`, actions: [{ type: 'open', app: 'proxmox' }] }; }
  if (/\bram\b/.test(s) || s.includes('mémoire') || s.includes('cpu')) return { reply: 'Dans la maquette je n\'ai pas accès à la machine. Une fois novad lancé, je lis le CPU et la RAM en direct.', actions: [{ type: 'open', app: 'monitor' }] };
  return { reply: 'Je fonctionne en mode démo. Pour des réponses réelles, lance NovaOS avec novad puis ajoute ta clé Gemini dans Réglages › Assistant Nova.', actions: [] };
}
async function novaAsk(q) {
  q = q.trim(); if (!q) return;
  $('#nova-chips').classList.add('hidden');
  novaHistory.push({ role: 'user', text: q }); novaBubble('user', q);
  const N = $('#nova'); N.classList.add('think'); $('#nova-sub').textContent = 'Réflexion…';
  const wait = novaBubble('assistant', '…');
  try {
    const r = NOVA.online ? await api('/api/assistant', { method: 'POST', body: { history: novaHistory.slice(-20).map(m => ({ role: m.role, text: m.text.slice(0, 8000) })) } }) : demoAnswer(q);
    wait.remove(); novaSay(r.reply);
    (r.actions || []).forEach(a => {
      if (a.type === 'open') openApp(a.app, a.tab ? { tab: a.tab } : {});
      if (a.type === 'refresh') { const w = WM.wins.find(x => x.app === a.app); w?.refresh?.(); }
    });
  } catch (e) { wait.remove(); novaSay(`Désolée, une erreur est survenue : ${e.message}`, false); }
  N.classList.remove('think'); $('#nova-sub').textContent = 'Assistant propulsé par Gemini';
}
$('#nova-form').addEventListener('submit', e => { e.preventDefault(); const q = $('#nova-q').value; $('#nova-q').value = ''; novaAsk(q); });
$('#nova-chips').addEventListener('click', e => { if (e.target.tagName === 'SPAN') novaAsk(e.target.textContent); });

/* reconnaissance vocale */
let rec = null;
function micIdle() { const N = $('#nova'); if (N.classList.contains('listen')) $('#nova-sub').textContent = 'Assistant propulsé par Gemini'; N.classList.remove('listen'); }
function stopListening() { try { rec && rec.stop(); } catch { } rec = null; micIdle(); }
$('#nova-mic').onclick = () => {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return novaSay('La dictée vocale n\'est pas disponible dans ce navigateur. Tu peux écrire ta demande.', false);
  if (rec) return stopListening();
  rec = new SR(); rec.lang = 'fr-FR'; rec.interimResults = true;
  $('#nova').classList.add('listen'); $('#nova-sub').textContent = 'J\'écoute…';
  rec.onresult = e => { const t = [...e.results].map(r => r[0].transcript).join(''); $('#nova-q').value = t; if (e.results[e.results.length - 1].isFinal) { stopListening(); $('#nova-q').value = ''; novaAsk(t); } };
  rec.onerror = e => { stopListening(); if (['network', 'service-not-allowed', 'not-allowed', 'audio-capture'].includes(e.error)) novaSay(e.error === 'audio-capture' ? 'Je ne trouve pas de micro.' : 'La dictée vocale n\'est pas disponible ici. Écris-moi ta demande, je réponds pareil.', false); };
  const mine = rec; rec.onend = () => { if (rec && rec !== mine) return; rec = null; micIdle(); }; // ignore la fin tardive d'une dictée déjà remplacée
  rec.start();
};
