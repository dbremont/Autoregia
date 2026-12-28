/* ════════════════════════════════════════════════════════════
   WOS Views — shared view helpers (mirrors LOOP.view).
   Also the single source of truth for source colours and for
   human-readable timestamps: every surface that shows a source or
   an arrival time must come through here, so the same source keeps
   the same colour and the same age reads the same way everywhere.

   Page grammar: one masthead, one card (panel), one stat grammar.
   A top-level view opens with `masthead()`; every card body uses
   `panel()`; every figure strip uses `statRow()`. Sub-tabs inherit
   the parent masthead, so they return content only.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};

const WOS_VIEW = (() => {
  const icon = (name, size = 16) => (WOS.icon ? WOS.icon(name, size) : '');

  // ── masthead ────────────────────────────────────────────────
  // The eyebrow names the group + the reading; the H1 names the page;
  // the sub is the one-sentence purpose. `side` is for live state.
  function masthead({ eyebrow = '', title = '', sub = '', side = '', compact = false, className = '' } = {}) {
    const cls = ['ov-masthead', compact ? 'is-compact' : '', className].filter(Boolean).join(' ');
    return `<header class="${cls}">
      <div class="ov-mast-main">
        ${eyebrow ? `<span class="ov-eyebrow">${eyebrow}</span>` : ''}
        <h1>${title}</h1>
        ${sub ? `<p class="ov-sub">${sub}</p>` : ''}
      </div>
      ${side ? `<div class="ov-mast-side">${side}</div>` : ''}
    </header>`;
  }

  // ── stat grammar ────────────────────────────────────────────
  function stat(iconName, tint, value, label, sub = '', opts = {}) {
    const isNum = typeof value === 'number';
    const shown = isNum
      ? `<span class="ov-stat-v" data-count="${value}">${value.toLocaleString()}</span>`
      : `<span class="ov-stat-v${opts.text === false ? '' : ' is-text'}">${value}</span>`;
    const delta = opts.delta
      ? `<span class="ov-delta ${opts.delta.dir}">${opts.delta.text}</span>` : '';
    const bar = opts.bar
      ? `<div class="ov-stat-bar"><i style="width:${opts.bar.pct}%;background:${opts.bar.color || 'var(--oxford)'}"></i></div>` : '';
    const tone = opts.tone
      ? `<div class="ov-stat-tone" title="${opts.tone.title || ''}">
          <i class="neg" style="width:${opts.tone.neg}%"></i>
          <i class="neu" style="width:${opts.tone.neu}%"></i>
          <i class="pos" style="width:${opts.tone.pos}%"></i>
        </div>` : '';
    return `<div class="ov-stat"><span class="ov-stat-ic t-${tint}">${icon(iconName, 16)}</span>
      <div class="ov-stat-body"><div class="ov-stat-top">${shown}${delta}</div>
        <div class="ov-stat-l">${label}</div>${sub ? `<div class="ov-stat-s">${sub}</div>` : ''}${tone}${bar}</div></div>`;
  }

  // items: array of [icon, tint, value, label, sub, opts] or the same object.
  function statRow(items = [], { id = '', className = '', compact = false, skeleton = 0 } = {}) {
    const cls = ['ov-stats', compact ? 'is-compact' : '', className].filter(Boolean).join(' ');
    const cells = items.map(it => Array.isArray(it) ? stat(...it) : stat(
      it.icon, it.tint, it.value, it.label, it.sub, it.opts || {}));
    if (skeleton) {
      for (let i = 0; i < skeleton; i++) cells.push('<div class="ov-stat ov-skel-stat" aria-hidden="true"></div>');
    }
    return `<div class="${cls}"${id ? ` id="${id}"` : ''}>${cells.join('')}</div>`;
  }

  // ── card primitive ──────────────────────────────────────────
  // `actions` sits opposite the title; `cap` is the single line under it.
  // `foot` is the card's closing rule, for a link or a count.
  function panel({
    title = '', cap = '', actions = '', body = '', foot = '',
    id = '', className = '', headClass = '', bodyClass = '', titleTag = 'span',
  } = {}) {
    const head = title || cap || actions
      ? `<div class="ov-phead ${headClass}">
          <div class="ov-phead-top">
            ${title ? `<${titleTag} class="ov-ptitle">${title}</${titleTag}>` : '<span></span>'}
            ${actions ? `<div class="ov-pactions">${actions}</div>` : ''}
          </div>
          ${cap ? `<span class="ov-pcap">${cap}</span>` : ''}
        </div>`
      : '';
    return `<section class="panel ov-panel ${className}"${id ? ` id="${id}"` : ''}>
      ${head}
      <div class="ov-pbody ${bodyClass}"${bodyClass.includes('is-scroll') ? ` tabindex="0" role="region" aria-label="${title || 'Scrollable panel'}"` : ''}>${body}</div>
      ${foot ? `<div class="ov-pfoot">${foot}</div>` : ''}
    </section>`;
  }

  // ── chapter reading ─────────────────────────────────────────
  // One focal sentence per Representation tab. The tab question opens the
  // chapter; this is the answer, before the instruments that support it.
  function reading({ id = 'repReading', eyebrow = 'Reading', lead = '', sub = '' } = {}) {
    return `<div class="rep-reading" id="${id}" hidden>
      <span class="rep-reading-eye">${eyebrow}</span>
      <p class="rep-reading-lead">${lead}</p>
      ${sub ? `<p class="rep-reading-sub">${sub}</p>` : ''}
    </div>`;
  }

  // ── small sentence-level helpers ────────────────────────────
  function quote(html, className = '') {
    return `<blockquote class="rep-quote animate-in ${className}">${html}</blockquote>`;
  }

  function toolbar(html, className = '') {
    return `<div class="ov-toolbar ${className}">${html}</div>`;
  }

  // ── legacy helpers (kept for dead/aliased modules) ─────────
  function header(eyebrow, title, actionsHtml = '', sub = '') {
    return `<div class="content-header"><div>${eyebrow ? `<span class="eyebrow">${eyebrow}</span>` : ''}<h1>${title}</h1>${sub ? `<p class="page-sub">${sub}</p>` : ''}</div><div class="actions">${actionsHtml}</div></div>`;
  }

  function chartCard(id, eyebrow, title, sub = '') {
    return `<div class="chart-card animate-in">
      <div class="chart-head"><div><span class="eyebrow">${eyebrow}</span><h3>${title}</h3></div></div>
      ${sub ? `<div class="chart-sub">${sub}</div>` : ''}
      <div class="chart-box" id="${id}"></div>
    </div>`;
  }

  function statCard(value, label, color = '') {
    return `<div class="stat-card animate-in"><div class="stat-value" ${color ? `style="color:${color}"` : ''}>${value}</div><div class="stat-label">${label}</div></div>`;
  }

  function pill(text, kind = '') { return `<span class="pill ${kind}">${text}</span>`; }

  function windowSeg() {
    const btns = WOS.Store.WINDOWS().map(w => `<button class="seg-btn" data-h="${w.h}">${w.label}</button>`).join('');
    return `<div class="seg" id="windowSeg">${btns}</div>`;
  }

  function windowLabel(h = WOS.Store.getWindow()) {
    if (!h) return 'all time';
    if (h < 48) return h + ' hours';
    return Math.round(h / 24) + ' days';
  }

  // Absolute stamp, for archive entries: 2026-12-13 · 14:02.
  function date(ms) {
    if (!ms) return '—';
    return new Date(ms).toISOString().slice(0, 10);
  }
  function clock(ms) {
    if (!ms) return '—';
    return new Date(ms).toISOString().slice(11, 16);
  }

  // Observation URLs are data: a body or feed may carry file://, javascript:
  // or any other scheme, and an anchor would hand it straight to the browser
  // (the reported "may not load or link to file:///" error). Only http(s) is
  // ever a link; everything else renders as plain text.
  function webUrl(url) {
    try {
      const u = new URL(String(url || ''), window.location.href);
      return (u.protocol === 'http:' || u.protocol === 'https:') ? u.href : null;
    } catch { return null; }
  }

  return {
    masthead, stat, statRow, panel, reading, quote, toolbar,
    header, chartCard, statCard, pill, windowSeg, windowLabel,
    date, clock, webUrl,
  };
})();

WOS.view = WOS_VIEW;
WOS.webUrl = WOS_VIEW.webUrl;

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
  redlib:   '#A33434',
  mastodon: '#5C4E78',
  gdelt:    '#3F6E50',
};
const WOS_SOURCE_FALLBACK = ['#7A1A2A', '#3F6092', '#A8854A', '#3F6E50', '#5C4E78', '#B4742A', '#A33434'];
// Reader-facing time: publication, capped at the poll time. A future-dated
// feed item is read at its poll time; a normal backfilled item keeps its
// publication date so the historical series does not collapse.
WOS.view.when = function (o) {
  const pub = o.observed_at_ms || 0, cap = o.captured_at_ms || 0;
  return (pub && cap) ? Math.min(pub, cap) : (cap || pub || 0);
};

WOS.view.sourceColor = function (name) {
  const key = String(name || '').toLowerCase();
  if (WOS_SOURCE_COLORS[key]) return WOS_SOURCE_COLORS[key];
  const n = [...key].reduce((h, c) => h + c.charCodeAt(0), 0);
  return WOS_SOURCE_FALLBACK[n % WOS_SOURCE_FALLBACK.length];
};

// ── cluster colours ──────────────────────────────────────────
// A stable colour per cluster id, so the Topic Flow, the Semantic
// Space and the cluster cards agree about the same region. Stable
// across reloads and across surfaces; unknown ids still resolve.
const WOS_CLUSTER_COLORS = ['#7A1A2A', '#3F6092', '#A8854A', '#3F6E50',
  '#5C4E78', '#B4742A', '#A33434', '#2D6A4F'];
WOS.view.clusterColor = function (key) {
  const k = String(key || '');
  let h = 0;
  for (const c of k) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return WOS_CLUSTER_COLORS[h % WOS_CLUSTER_COLORS.length];
};

// ── timestamps ───────────────────────────────────────────────
WOS.view.clock = (ms) => {
  const d = new Date(ms);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
WOS.view.date = (ms) => {
  const d = new Date(ms), now = new Date();
  const sameYear = d.getFullYear() === now.getFullYear();
  try {
    return d.toLocaleDateString(undefined, sameYear
      ? { day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' });
  } catch (e) { return d.toDateString(); }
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
