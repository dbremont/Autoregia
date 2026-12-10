/* ════════════════════════════════════════════════════════════
   MAD Charts — SVG ranked bars + monthly sparkline
   Chart grammar (spec/ui.spec §7): one accent hue plus ink
   steps, direct labels in a fixed gutter, no category rainbow.
   Colour lives in css via data-* hooks so every value resolves
   from the token layer — no hex in this file.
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
      else if (c.type === 'cumulative') this.cumulative(c.id, c.data, c.opts);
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

  /* ── Year, cumulative ────────────────────────────────
     months: [{ key: '2026-01', label: 'Jan', count: 4 }, …]
     The running total as a step-after line — captures arrive in
     monthly batches, so a smooth curve would invent accumulation
     between them. Solid and filled until the last capture, then a
     dashed tail to the current month: dormancy reads as a fact,
     and nothing is drawn into the future. */
  cumulative(containerId, months, opts = {}) {
    const el = document.getElementById(containerId);
    if (!el || !months.length) return;
    this._init();
    this._register(containerId, 'cumulative', months, opts);

    const w = Math.max(280, el.clientWidth || 520);
    const h = Math.max(120, opts.height || el.clientHeight || 160);
    const padL = 7, padR = 12, padT = 16, padB = 20;
    const base = h - padB;

    let acc = 0;
    const cum = months.map(m => (acc += m.count));
    const total = acc;
    const top = Math.max(1, total);

    const now = new Date();
    const year = Number(months[0].key.slice(0, 4));
    const nowIdx = year === now.getFullYear() ? now.getMonth() : months.length - 1;
    let last = -1;
    months.forEach((m, i) => { if (m.count > 0) last = i; });
    const end = Math.min(nowIdx, months.length - 1);

    const x = i => padL + (i * (w - padL - padR)) / (months.length - 1);
    const y = c => padT + (1 - c / top) * (h - padT - padB);

    let svg = `<svg class="chart-cum" role="img" aria-label="Cumulative captures in ` +
      `${year} — ${this._esc(months.map((m, i) => `${m.label} ${cum[i]}`).join(', '))}" ` +
      `width="100%" height="${h}" viewBox="0 0 ${w} ${h}">`;
    svg += `<line class="cum-base" x1="${padL}" y1="${base.toFixed(1)}" x2="${w - padR}" y2="${base.toFixed(1)}"></line>`;

    if (last >= 0) {
      /* Step-after, starting at the baseline so January's batch reads as a rise. */
      let active = `M${x(0).toFixed(1)},${base.toFixed(1)} L${x(0).toFixed(1)},${y(cum[0]).toFixed(1)}`;
      for (let i = 1; i <= last; i++) {
        active += ` L${x(i).toFixed(1)},${y(cum[i - 1]).toFixed(1)} L${x(i).toFixed(1)},${y(cum[i]).toFixed(1)}`;
      }
      svg += `<path class="cum-area" d="${active} L${x(last).toFixed(1)},${base.toFixed(1)} Z"></path>`;
      svg += `<path class="cum-line" d="${active}"></path>`;

      months.forEach((m, i) => {
        if (!m.count || i > end) return;
        const isLast = i === last;
        svg += `<circle class="cum-dot${isLast ? ' is-last' : ''}" cx="${x(i).toFixed(1)}" cy="${y(cum[i]).toFixed(1)}" ` +
          `r="${isLast ? 4 : 2.5}"><title>${this._esc(m.label)} ${year}: +${m.count} · ${cum[i]} total</title></circle>`;
      });

      if (last < end) {
        svg += `<path class="cum-tail" d="M${x(last).toFixed(1)},${y(total).toFixed(1)} L${x(end).toFixed(1)},${y(total).toFixed(1)}"></path>`;
      }
      const lx = x(last), ly = y(total);
      svg += `<text class="cum-value" x="${lx.toFixed(1)}" y="${Math.max(10, ly - 9).toFixed(1)}" ` +
        `text-anchor="${lx < padL + 16 ? 'start' : 'middle'}">${total}</text>`;
    }

    const every = w < 420 ? 3 : (w < 620 ? 2 : 1);
    months.forEach((m, i) => {
      if (i % every !== 0 && i !== months.length - 1) return;
      const anchor = i === 0 ? 'start' : (i === months.length - 1 ? 'end' : 'middle');
      svg += `<text class="cum-label${i > end ? ' is-future' : ''}" x="${x(i).toFixed(1)}" y="${h - 5}" ` +
        `text-anchor="${anchor}">${this._esc(m.label)}</text>`;
    });
    svg += '</svg>';
    el.innerHTML = svg;
  }
};
