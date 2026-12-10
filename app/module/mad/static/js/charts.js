/* ════════════════════════════════════════════════════════════
   MAD Charts — SVG ranked bars + status ring
   Chart grammar (spec/ui.spec §7): one accent hue plus ink
   steps, direct labels in a fixed gutter, no category rainbow;
   status hues stay semantic. Colour lives in css via data-*
   hooks so every value resolves from the token layer — no hex
   in this file.
   ════════════════════════════════════════════════════════════ */
MAD.Charts = {
  _live: [],
  _bound: false,

  /* ── helpers ─────────────────────────────────────────── */
  _init() {
    if (this._bound) return;
    this._bound = true;
    let t = null;
    window.addEventListener('resize', () => {
      clearTimeout(t);
      t = setTimeout(() => this.redraw(), 150);
    });
  },
  _register(id, type, data, opts) {
    this._live = this._live.filter(c => c.id !== id);
    this._live.push({ id, type, data, opts: opts || {} });
  },
  redraw() {
    this._live = this._live.filter(c => document.getElementById(c.id));
    this._live.forEach(c => {
      if (c.type === 'bar') this.bar(c.id, c.data, c.opts);
      else if (c.type === 'donut') this.donut(c.id, c.data);
      else if (c.type === 'spark') this.spark(c.id, c.data);
    });
  },
  _label(entries) {
    return entries.map(e => `${e[0]} ${e[1]}`).join(', ');
  },
  _esc(s) {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML.replace(/"/g, '&quot;');
  },
  // Exact label width in the chart's own type, so the gutter is never
  // guessed and short labels are never truncated for no reason.
  _measure(text) {
    if (!this._probe) {
      this._probe = document.createElement('span');
      this._probe.className = 'chart-label';
      this._probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;pointer-events:none;';
      document.body.appendChild(this._probe);
    }
    this._probe.textContent = text;
    return this._probe.getBoundingClientRect().width;
  },

  /* ── Ranked bars ─────────────────────────────────────
     data: { label: count }. Renders the top `top` rows; the
     remainder is reported as "n of m categories" by the card, not
     drawn as an "Other" bar — a folded bar can be longer than the
     leader and quietly contradict the ranking. */
  bar(containerId, data, opts = {}) {
    const el = document.getElementById(containerId);
    if (!el) return;
    this._init();
    this._register(containerId, 'bar', data, opts);

    const top = opts.top || 7;
    const all = Object.entries(data)
      .filter(e => e[1] > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

    const entries = all.slice(0, top);

    if (!entries.length) {
      el.innerHTML = '<p class="empty-inline">Nothing to chart yet.</p>';
      return;
    }

    const w = Math.max(240, el.clientWidth || 280);
    const barH = 12, gap = 12, pad = 6;
    const h = Math.max(barH, entries.length * (barH + gap) - gap) + pad * 2;
    const valueW = 34;
    const max = Math.max(...entries.map(e => e[1]), 1);

    // Gutter is measured against the longest label, capped at 38% of
    // the plot so a long category name can never eat the bars.
    const longest = entries.reduce((m, e) => (e[0].length > m.length ? e[0] : m), '');
    const longestW = this._measure(longest);
    const cap = Math.round(w * 0.38);
    const perChar = longestW / Math.max(1, longest.length);
    const gutter = Math.max(56, Math.min(cap, Math.ceil(longestW) + 14));
    const maxChars = Math.max(4, Math.floor((gutter - 10) / Math.max(1, perChar)));
    const track = Math.max(24, w - gutter - valueW - 8);

    let svg = `<svg role="img" aria-label="Records by category — ${this._esc(this._label(all))}" ` +
      `width="100%" height="${h}" viewBox="0 0 ${w} ${h}">`;

    entries.forEach((e, i) => {
      const [label, count] = e;
      const y = pad + i * (barH + gap);
      const bw = Math.max(barH, (count / max) * track);
      const shown = label.length > maxChars ? label.slice(0, maxChars - 1) + '\u2026' : label;
      const rank = i === 0 ? 'lead' : 'rest';
      svg += `<text class="chart-label" x="0" y="${y + barH - 2}" text-anchor="start">${this._esc(shown)}</text>`;
      svg += `<rect class="chart-bar" data-rank="${rank}" x="${gutter}" y="${y}" width="${bw}" height="${barH}" rx="1.5">` +
        `<title>${this._esc(label)}: ${count}</title></rect>`;
      svg += `<text class="chart-value" x="${w}" y="${y + barH - 2}" text-anchor="end">${count}</text>`;
    });

    svg += '</svg>';
    el.innerHTML = svg;
  },

  /* ── Status ring + legend ─────────────────────────────
     Radial labels were removed: at 320–1400px they clipped their
     own viewBox. The legend carries the label and the count, so
     the ring only has to encode proportion. */
  donut(containerId, data) {
    const el = document.getElementById(containerId);
    if (!el) return;
    this._init();
    this._register(containerId, 'donut', data);

    const entries = Object.entries(data)
      .filter(e => e[1] > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    if (!entries.length) {
      el.innerHTML = '<p class="empty-inline">No statuses to show.</p>';
      return;
    }

    const total = entries.reduce((s, e) => s + e[1], 0) || 1;
    const size = 132, cx = size / 2, cy = size / 2;
    const r = 54, ir = 36;
    const statusKey = name => name.toLowerCase().replace(/[^a-z]+/g, '-');

    let svg = `<svg class="chart-ring" role="img" aria-label="Records by status — ${this._esc(this._label(entries))}" ` +
      `width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`;

    if (entries.length === 1) {
      svg += `<circle class="chart-slice" data-status="${statusKey(entries[0][0])}" cx="${cx}" cy="${cy}" r="${(r + ir) / 2}" ` +
        `style="fill:none" stroke="currentColor" stroke-width="${r - ir}"><title>${this._esc(entries[0][0])}: ${entries[0][1]}</title></circle>`;
    } else {
      const padAngle = 0.02;
      let start = -Math.PI / 2;
      entries.forEach(([name, count]) => {
        const span = (count / total) * Math.PI * 2;
        const a0 = start + padAngle / 2;
        const a1 = start + span - padAngle / 2;
        const p = (radius, angle) => [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)];
        const [x1, y1] = p(r, a0), [x2, y2] = p(r, a1);
        const [ix2, iy2] = p(ir, a1), [ix1, iy1] = p(ir, a0);
        const large = span - padAngle > Math.PI ? 1 : 0;
        svg += `<path class="chart-slice" data-status="${statusKey(name)}" d="M${x1},${y1} A${r},${r} 0 ${large},1 ${x2},${y2} ` +
          `L${ix2},${iy2} A${ir},${ir} 0 ${large},0 ${ix1},${iy1} Z">` +
          `<title>${this._esc(name)}: ${count}</title></path>`;
        start += span;
      });
    }
    svg += '</svg>';

    const legend = `<ul class="chart-legend">${entries.map(([name, count]) => `
      <li class="chart-legend-item">
        <span class="chart-legend-swatch" data-status="${statusKey(name)}" aria-hidden="true"></span>
        <span class="chart-legend-label">${this._esc(name)}</span>
        <span class="chart-legend-val">${count}</span>
      </li>`).join('')}</ul>`;

    el.innerHTML = `<div class="chart-ring-wrap">${svg}${legend}</div>`;
  },

  /* ── Monthly sparkline ───────────────────────────────
     months: [{ key: '2026-06', label: 'Jun', count: 8 }, …]
     Chronological, no axis grid; the card's note carries the
     interpretation ("last capture Jun 2026"). A month with no
     captures still gets a 2px stub so absence reads as data. */
  spark(containerId, months) {
    const el = document.getElementById(containerId);
    if (!el || !months.length) return;
    this._init();
    this._register(containerId, 'spark', months);

    const w = Math.max(160, el.clientWidth || 260);
    const h = 44, gap = 3;
    const n = months.length;
    const bw = Math.max(3, (w - gap * (n - 1)) / n);
    const max = Math.max(1, ...months.map(m => m.count));
    const lastActive = months.reduce((k, m) => (m.count > 0 ? m.key : k), null);

    let svg = `<svg role="img" aria-label="Records created per month — ` +
      `${this._esc(months.map(m => `${m.label} ${m.count}`).join(', '))}" ` +
      `width="100%" height="${h}" viewBox="0 0 ${w} ${h}">`;
    months.forEach((m, i) => {
      const zero = m.count === 0;
      const bh = zero ? 2 : Math.max(4, Math.round((m.count / max) * (h - 3)));
      const x = i * (bw + gap);
      const rank = m.key === lastActive ? 'last' : 'past';
      svg += `<rect class="spark-bar" data-rank="${rank}"${zero ? ' data-zero="1"' : ''} ` +
        `x="${x.toFixed(1)}" y="${h - bh}" width="${Math.floor(bw)}" height="${bh}" rx="1">` +
        `<title>${this._esc(m.label)} ${m.key.slice(0, 4)}: ${m.count}</title></rect>`;
    });
    svg += '</svg>';
    el.innerHTML = svg;
  }
};
