/* NovaOS — jeu d'icônes original (SVG dessinés pour NovaOS) */
const S = (p, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${p}</svg>`;
const GLYPH = {
  files: S('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M3 10h18"/>'),
  terminal: S('<path d="m5 8 4 4-4 4M12 17h7"/>'),
  notes: S('<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h7M9 16h5"/>'),
  settings: S('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>'),
  calc: S('<rect x="5" y="3" width="14" height="18" rx="2.5"/><path d="M8 7h8M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01"/>'),
  browser: S('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.2 3 14.8 0 18M12 3c-3 3.2-3 14.8 0 18"/>'),
  proxmox: S('<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="8" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/><path d="M17 14v6M14 17h6"/>'),
  servers: S('<rect x="3" y="3.5" width="18" height="7" rx="2"/><rect x="3" y="13.5" width="18" height="7" rx="2"/><path d="M7 7h.01M7 17h.01M11 7h6M11 17h6"/>'),
  ssh: S('<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="m7 10 3 2-3 2M12 15h4"/><circle cx="18" cy="7" r="0" />'),
  nettools: S('<circle cx="12" cy="5" r="2.2"/><circle cx="5" cy="19" r="2.2"/><circle cx="19" cy="19" r="2.2"/><path d="M12 7.2v4.3M12 11.5 6.5 17M12 11.5l5.5 5.5"/>'),
  monitor: S('<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>'),
  wifi: S('<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r=".8" fill="currentColor"/>'),
  network: S('<path d="M2 9a15 15 0 0 1 20 0M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r=".8" fill="currentColor"/>'),
  ethernet: S('<rect x="5" y="6" width="14" height="11" rx="2"/><path d="M9 17v3h6v-3M9 10v2M12 10v2M15 10v2"/>'),
  perf: S('<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>'),
  about: S('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5h.01"/>'),
  launcher: S('<rect x="4" y="4" width="4" height="4" rx="1"/><rect x="10" y="4" width="4" height="4" rx="1"/><rect x="16" y="4" width="4" height="4" rx="1"/><rect x="4" y="10" width="4" height="4" rx="1"/><rect x="10" y="10" width="4" height="4" rx="1"/><rect x="16" y="10" width="4" height="4" rx="1"/><rect x="4" y="16" width="4" height="4" rx="1"/><rect x="10" y="16" width="4" height="4" rx="1"/><rect x="16" y="16" width="4" height="4" rx="1"/>'),
  store: S('<path d="M4 8h16l-1.2 11.2a2 2 0 0 1-2 1.8H7.2a2 2 0 0 1-2-1.8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
  trash: S('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  nova: S('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>'),
  folder: '<svg viewBox="0 0 48 48"><path fill="#7c5cff" d="M4 12a4 4 0 0 1 4-4h10l4 4h18a4 4 0 0 1 4 4v20a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path fill="#a78bfa" d="M4 18a4 4 0 0 1 4-4h32a4 4 0 0 1 4 4v18a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/></svg>',
  doc: '<svg viewBox="0 0 48 48"><path fill="#e9e7f5" d="M12 4h18l10 10v28a2 2 0 0 1-2 2H12a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/><path fill="#c4c0dc" d="M30 4v10h10z"/><path stroke="#9a97b3" stroke-width="2" d="M16 22h16M16 28h16M16 34h10"/></svg>',
  img: '<svg viewBox="0 0 48 48"><rect x="6" y="8" width="36" height="32" rx="4" fill="#22d3ee"/><circle cx="17" cy="19" r="4" fill="#fff"/><path fill="#0e7490" d="M6 34l11-10 8 7 6-5 11 9v1a4 4 0 0 1-4 4H10a4 4 0 0 1-4-4z"/></svg>',
  disk: '<svg viewBox="0 0 48 48"><rect x="6" y="10" width="36" height="28" rx="5" fill="#9ca3af"/><rect x="6" y="28" width="36" height="10" rx="4" fill="#6b7280"/><circle cx="35" cy="33" r="2" fill="#34d399"/></svg>'
};
const APP_COLORS = {
  files: ['#7c5cff', '#4f46e5'], terminal: ['#27243a', '#0b0a14'], notes: ['#fbbf24', '#f59e0b'], settings: ['#64748b', '#334155'],
  calc: ['#f97316', '#ea580c'], browser: ['#22d3ee', '#0284c7'], proxmox: ['#f97316', '#b91c1c'], servers: ['#10b981', '#047857'],
  ssh: ['#334155', '#0f172a'], nettools: ['#06b6d4', '#7c3aed'], monitor: ['#ec4899', '#7c3aed'], about: ['#a78bfa', '#6366f1'],
  launcher: ['#475569', '#1e293b'], store: ['#ec4899', '#8b5cf6'], trash: ['#9ca3af', '#4b5563'], nova: ['#7c5cff', '#22d3ee'], network: ['#0ea5e9', '#2563eb'], wifi: ['#0ea5e9', '#2563eb'], perf: ['#f59e0b', '#ef4444']
};
function appIcon(id) {
  const [a, b] = APP_COLORS[id] || ['#7c5cff', '#22d3ee'];
  return `<div class="ic" style="background:linear-gradient(145deg,${a},${b})">${GLYPH[id] || GLYPH.about}</div>`;
}
const LOGO = '<svg viewBox="0 0 64 64"><defs><linearGradient id="lg-logo" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a78bfa"/><stop offset="1" stop-color="#22d3ee"/></linearGradient></defs><path fill="url(#lg-logo)" d="M32 2l7 23 23 7-23 7-7 23-7-23-23-7 23-7z"/></svg>';
