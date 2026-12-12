/* ════════════════════════════════════════════════════════════
   CTES Views — shared card helpers (mirrors WOS.view).
   ════════════════════════════════════════════════════════════ */
window.CTES = window.CTES || {};
CTES.view = {
  header(title, actionsHtml = '') {
    return `<div class="content-header"><div><h1>${title}</h1></div><div class="actions">${actionsHtml}</div></div>`;
  },
  masthead({ eyebrow = '', title = '', sub = '', side = '', compact = false, className = '' } = {}) {
    const cls = ['ov-masthead', compact ? 'is-compact' : '', className].filter(Boolean).join(' ');
    return `<header class="${cls}">
      <div class="ov-mast-main">
        ${eyebrow ? `<span class="ov-eyebrow">${eyebrow}</span>` : ''}
        <h1>${title}</h1>
        ${sub ? `<p class="ov-sub">${sub}</p>` : ''}
      </div>
      ${side ? `<div class="ov-mast-side">${side}</div>` : ''}
    </header>`;
  },
  stat(iconName, tint, value, label, sub = '', opts = {}) {
    const isNum = typeof value === 'number';
    const shown = isNum
      ? `<span class="ov-stat-v" data-count="${value}">${value.toLocaleString()}</span>`
      : `<span class="ov-stat-v${opts.text === false ? '' : ' is-text'}">${value}</span>`;
    const bar = opts.bar
      ? `<div class="ov-stat-bar"><i style="width:${opts.bar.pct}%;background:${opts.bar.color || 'var(--oxford)'}"></i></div>` : '';
    return `<div class="ov-stat"><span class="ov-stat-ic t-${tint}">${CTES.icon(iconName, 16)}</span>
      <div class="ov-stat-body"><div class="ov-stat-top">${shown}</div>
        <div class="ov-stat-l">${label}</div>${sub ? `<div class="ov-stat-s">${sub}</div>` : ''}${bar}</div></div>`;
  },
  statRow(items = [], { id = '', className = '', compact = false, skeleton = 0 } = {}) {
    const cls = ['ov-stats', compact ? 'is-compact' : '', className].filter(Boolean).join(' ');
    const cells = items.map(it => Array.isArray(it) ? this.stat(...it) : this.stat(
      it.icon, it.tint, it.value, it.label, it.sub, it.opts || {}));
    if (skeleton) for (let i = 0; i < skeleton; i++) cells.push('<div class="ov-stat ov-skel-stat" aria-hidden="true"></div>');
    return `<div class="${cls}"${id ? ` id="${id}"` : ''}>${cells.join('')}</div>`;
  },
  panel({ title = '', cap = '', actions = '', body = '', foot = '', id = '', className = '', headClass = '', bodyClass = '', style = '' } = {}) {
    const head = title || cap || actions
      ? `<div class="ov-phead ${headClass}">
          <div class="ov-phead-top">
            ${title ? `<span class="ov-ptitle">${title}</span>` : '<span></span>'}
            ${actions ? `<div class="ov-pactions">${actions}</div>` : ''}
          </div>
          ${cap ? `<span class="ov-pcap">${cap}</span>` : ''}
        </div>`
      : '';
    return `<section class="panel ov-panel ${className}"${id ? ` id="${id}"` : ''}${style ? ` style="${style}"` : ''}>
      ${head}
      <div class="ov-pbody ${bodyClass}">${body}</div>
      ${foot ? `<div class="ov-pfoot">${foot}</div>` : ''}
    </section>`;
  },
  chartCard(id, eyebrow, title, sub = '') {
    return `<div class="chart-card animate-in">
      <div class="chart-head"><div><span class="eyebrow">${eyebrow}</span><h3>${title}</h3></div></div>
      ${sub ? `<div class="chart-sub">${sub}</div>` : ''}
      <div class="chart-box" id="${id}"></div>
    </div>`;
  },
  statCard(value, label, color = '') {
    return `<div class="stat-card animate-in"><div class="stat-value" ${color ? `style="color:${color}"` : ''}>${value}</div><div class="stat-label">${label}</div></div>`;
  },
  pill(text, kind = '') { return `<span class="pill ${kind}">${text}</span>`; },
  windowSeg() {
    const btns = CTES.Store.WINDOWS().map(w => `<button class="seg-btn" data-h="${w.h}">${w.label}</button>`).join('');
    return `<div class="seg" id="windowSeg">${btns}</div>`;
  },
};
