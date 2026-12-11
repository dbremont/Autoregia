/* ════════════════════════════════════════════════════════════
   WOS Views — shared view helpers (mirrors LOOP.view).
   Also the single source of truth for source colours and for
   human-readable timestamps: every surface that shows a source or
   an arrival time must come through here, so the same source keeps
   the same colour and the same age reads the same way everywhere.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.view = {
  // No eyebrow above the H1: the section name already lives in the
  // sidebar; repeating it in appContent is noise (design decision).
  header(title, actionsHtml = '', sub = '') {
    return `<div class="content-header"><div><h1>${title}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div><div class="actions">${actionsHtml}</div></div>`;
  },
  chartCard(id, eyebrow, title, sub='') {
    return `<div class="chart-card animate-in">
      <div class="chart-head"><div><span class="eyebrow">${eyebrow}</span><h3>${title}</h3></div></div>
      ${sub?`<div class="chart-sub">${sub}</div>`:''}
      <div class="chart-box" id="${id}"></div>
    </div>`;
  },
  statCard(value, label, color='') {
    return `<div class="stat-card animate-in"><div class="stat-value" ${color?`style="color:${color}"`:''}>${value}</div><div class="stat-label">${label}</div></div>`;
  },
  pill(text, kind='') { return `<span class="pill ${kind}">${text}</span>`; },
  windowSeg() {
    const btns = WOS.Store.WINDOWS().map(w=>`<button class="seg-btn" data-h="${w.h}">${w.label}</button>`).join('');
    return `<div class="seg" id="windowSeg">${btns}</div>`;
  },
  windowLabel(h = WOS.Store.getWindow()) {
    if (!h) return 'all time';
    if (h < 48) return h + ' hours';
    return Math.round(h / 24) + ' days';
  },
};

// ── source colours ───────────────────────────────────────────
// Fixed per adapter type, so a dot, a pill, a donut slice and a
// flow series all agree about what "nitter" looks like. Unknown
// types fall back to the house palette by a stable hash.
const WOS_SOURCE_COLORS = {
  nitter:   '#7A1A2A',
  rss:      '#3F6E50',
  arxiv:    '#A8854A',
  crossref: '#5C4E78',
  biorxiv:  '#3F6092',
  openalex: '#B4742A',
  hackernews: '#A33434',
  reddit:   '#B4742A',
  mastodon: '#5C4E78',
  gdelt:    '#3F6E50',
};
const WOS_SOURCE_FALLBACK = ['#7A1A2A', '#3F6092', '#A8854A', '#3F6E50', '#5C4E78', '#B4742A', '#A33434'];
WOS.view.sourceColor = function (name) {
  const key = String(name || '').toLowerCase();
  if (WOS_SOURCE_COLORS[key]) return WOS_SOURCE_COLORS[key];
  const n = [...key].reduce((h, c) => h + c.charCodeAt(0), 0);
  return WOS_SOURCE_FALLBACK[n % WOS_SOURCE_FALLBACK.length];
};

// ── timestamps ───────────────────────────────────────────────
const WOS_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
WOS.view.clock = (ms) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
WOS.view.date = (ms) => {
  const d = new Date(ms), now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.getDate() + ' ' + WOS_MONTHS[d.getMonth()] + (sameYear ? '' : ' ' + d.getFullYear());
};
// Age-aware: minutes for the last hour, clock time for today,
// weekday / date beyond that. Never an ISO string.
WOS.view.fmtRel = function (ms) {
  if (!ms) return '';
  const now = Date.now(), s = Math.max(0, (now - ms) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return Math.floor(s / 60) + 'm';
  if (s < 86400 && new Date(ms).toDateString() === new Date(now).toDateString()) return WOS.view.clock(ms);
  if (s < 6 * 86400) return ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][new Date(ms).getDay()];
  return WOS.view.date(ms);
};
// For scheduled things: "due now" / "in 12 min".
WOS.view.fmtIn = function (ms) {
  const s = Math.round((ms - Date.now()) / 1000);
  if (s <= 30) return 'due now';
  if (s < 3600) return 'in ' + Math.round(s / 60) + ' min';
  if (s < 86400) return 'in ' + Math.round(s / 3600) + ' h';
  return 'in ' + Math.round(s / 86400) + ' d';
};
