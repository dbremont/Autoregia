/* ════════════════════════════════════════════════════════════
   MAD Summary — one period of the archive, on its own page.
   A period instrument (‹ label › + period + date), a ruled
   statline with the change against the previous period, ranked
   composition, and the period's newest records. No card wrapper:
   the page is the digest.
   ════════════════════════════════════════════════════════════ */
MAD.Summary = {
  period: 'monthly',
  anchor: null,
  _charts: null,

  esc(s) { if (!s) return ''; const d = document.createElement('div'); d.textContent = s; return d.innerHTML; },

  /* The archive opens on its last capture, not on an empty today. */
  defaultAnchor() {
    const dates = MAD.Store.getAll().map(r => r.created_at).filter(Boolean).sort();
    return dates.length ? dates[dates.length - 1].slice(0, 10) : new Date().toISOString().slice(0, 10);
  },

  anchorISO() {
    if (!this.anchor) this.anchor = this.defaultAnchor();
    return this.anchor;
  },

  /* Local-midnight date from YYYY-MM-DD (new Date('YYYY-MM-DD') is UTC). */
  _date(iso) {
    const [y, m, d] = String(iso || '').split('-').map(Number);
    return (y && m && d) ? new Date(y, m - 1, d) : new Date();
  },
  _iso(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  },

  render() {
    const total = MAD.Store.getAll().length;
    const seg = [['daily', 'Daily'], ['weekly', 'Weekly'], ['monthly', 'Monthly'], ['annual', 'Annual']]
      .map(([k, label]) => `<button type="button" data-period="${k}" aria-pressed="${k === this.period}" onclick="MAD.Summary.setPeriod('${k}')">${label}</button>`)
      .join('');
    return `
    <div class="content-header"><div><span class="eyebrow">Representation</span><h1>Record Summary</h1></div>
      <div class="actions"><span class="text-sm text-muted">${total} records in the archive</span></div>
    </div>
    <div class="summary-nav animate-in">
      <div class="summary-stepper">
        <button type="button" class="summary-step" onclick="MAD.Summary.step(-1)" aria-label="Previous period"><mad-icon name="chevron-left" size="15"></mad-icon></button>
        <div class="summary-period">
          <span class="summary-period-label" id="summaryLabel">${this.label()}</span>
          <span class="summary-period-kind" id="summaryKind">${this.kind()}</span>
        </div>
        <button type="button" class="summary-step" onclick="MAD.Summary.step(1)" aria-label="Next period"><mad-icon name="chevron-right" size="15"></mad-icon></button>
      </div>
      <div class="summary-nav-right">
        <div class="summary-seg" role="group" aria-label="Period">${seg}</div>
        <label class="summary-jump">
          <input type="date" id="summaryAnchor" value="${this.anchorISO()}" aria-label="Jump to date" onchange="MAD.Summary.setAnchor(this.value)">
        </label>
      </div>
    </div>
    <div id="summaryBody" class="animate-in"></div>`;
  },

  setPeriod(p) {
    this.period = p;
    this.syncNav();
    this.renderBody();
  },

  step(dir) {
    this.anchor = this._shift(this.anchorISO(), this.period, dir);
    this.syncNav();
    this.renderBody();
  },

  setAnchor(value) {
    if (!value) return;
    this.anchor = value;
    this.syncNav();
    this.renderBody();
  },

  syncNav() {
    const label = document.getElementById('summaryLabel');
    if (label) label.textContent = this.label();
    const kind = document.getElementById('summaryKind');
    if (kind) kind.textContent = this.kind();
    document.querySelectorAll('.summary-seg button').forEach(b => {
      b.setAttribute('aria-pressed', String(b.dataset.period === this.period));
    });
    const input = document.getElementById('summaryAnchor');
    if (input) input.value = this.anchorISO();
  },

  kind() {
    return { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly', annual: 'Annual' }[this.period] || 'Monthly';
  },

  /* ── period label and range ─────────────────────────── */
  label() {
    const [s, e] = this._range(this.anchorISO(), this.period);
    const short = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (this.period === 'daily') return s.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    if (this.period === 'weekly') {
      const right = s.getMonth() === e.getMonth() ? e.getDate() : short(e);
      return `${short(s)} – ${right}, ${e.getFullYear()}`;
    }
    if (this.period === 'monthly') return s.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return String(s.getFullYear());
  },

  _range(anchor, period) {
    const a = this._date(anchor);
    const y = a.getFullYear(), m = a.getMonth(), d = a.getDate();
    let s = new Date(y, m, d);
    let e = new Date(y, m, d);
    if (period === 'weekly') {
      const dow = s.getDay() || 7;             // Monday = 1 … Sunday = 7
      s.setDate(s.getDate() - dow + 1);
      e = new Date(s.getFullYear(), s.getMonth(), s.getDate() + 6);
    } else if (period === 'monthly') {
      s = new Date(y, m, 1);
      e = new Date(y, m + 1, 0);
    } else if (period === 'annual') {
      s = new Date(y, 0, 1);
      e = new Date(y, 11, 31);
    }
    s.setHours(0, 0, 0, 0);
    e.setHours(23, 59, 59, 999);
    return [s, e];
  },

  _shift(anchor, period, dir) {
    const d = this._date(anchor);
    if (period === 'daily') d.setDate(d.getDate() + dir);
    else if (period === 'weekly') d.setDate(d.getDate() + 7 * dir);
    else if (period === 'monthly') { d.setDate(1); d.setMonth(d.getMonth() + dir); }
    else d.setFullYear(d.getFullYear() + dir);
    return this._iso(d);
  },

  _inRange(records, start, end) {
    return records.filter(r => {
      const t = new Date(r.created_at).getTime();
      return t >= start.getTime() && t <= end.getTime();
    });
  },

  _topBy(records, field, n = 5, fallback = '—') {
    const counts = {};
    records.forEach(r => { const v = r[field] || fallback; counts[v] = (counts[v] || 0) + 1; });
    return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);
  },

  _counts(rows) {
    return {
      records: rows.length,
      types: new Set(rows.map(r => r.record_type).filter(Boolean)).size,
      domains: new Set(rows.map(r => r.domain || 'General')).size,
      links: rows.reduce((n, r) => n + (r.links || []).length, 0),
    };
  },

  /* ── body ───────────────────────────────────────────── */
  renderBody() {
    const el = document.getElementById('summaryBody');
    if (!el) return;
    this.syncNav();
    const anchor = this.anchorISO();
    const [s, e] = this._range(anchor, this.period);
    const rows = this._inRange(MAD.Store.getAll(), s, e);
    this._charts = null;
    if (!rows.length) { el.innerHTML = this.emptyHTML(s, e); return; }

    const prevAnchor = this._shift(anchor, this.period, -1);
    const [ps, pe] = this._range(prevAnchor, this.period);
    const prev = this._inRange(MAD.Store.getAll(), ps, pe);
    el.innerHTML = this.digestHTML(rows, prev, ps, pe);
    this.drawCharts();
  },

  digestHTML(rows, prev, ps, pe) {
    const cur = this._counts(rows);
    const was = this._counts(prev);
    const prevLabel = this._prevLabel(ps);

    const typeData = this._topBy(rows, 'record_type');
    const domainData = this._topBy(rows, 'domain', 5, 'General');
    const tagCounts = {};
    rows.forEach(r => (r.tags || []).forEach(t => { tagCounts[t] = (tagCounts[t] || 0) + 1; }));
    const tagData = Object.entries(tagCounts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const tagTop = tagData.slice(0, 5);
    this._charts = {
      type: Object.fromEntries(typeData),
      domain: Object.fromEntries(domainData),
      tag: Object.fromEntries(tagTop)
    };

    const cards = [
      typeData.length ? this.chartCard('sumChartType', 'By type', this._note(typeData, cur.types, 'kind', 'kinds')) : '',
      domainData.length ? this.chartCard('sumChartDomain', 'By domain', this._note(domainData, cur.domains, 'area', 'areas')) : '',
      tagData.length ? this.chartCard('sumChartTag', 'By tag', this._note(tagTop, tagData.length, 'tag', 'tags')) : ''
    ].filter(Boolean).join('');

    const highlights = [...rows]
      .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
      .slice(0, 5)
      .map(r => `
        <a class="summary-hl" href="#record=${encodeURIComponent(r.id)}">
          <span class="summary-hl-type">${this.esc(r.record_type || 'Record')}</span>
          <span class="summary-hl-title">${this.esc(r.content || '')}</span>
          <span class="summary-hl-date">${this._shortDate(r.created_at)}</span>
        </a>`).join('');

    return `
    <div class="summary-statline animate-in">
      ${this.statCell(cur.records, 'Records', cur.records - was.records, prevLabel)}
      ${this.statCell(cur.types, 'Types', cur.types - was.types, prevLabel)}
      ${this.statCell(cur.domains, 'Domains', cur.domains - was.domains, prevLabel)}
      ${this.statCell(cur.links, 'Links', cur.links - was.links, prevLabel)}
    </div>
    ${cards ? `<div class="summary-composition">${cards}</div>` : ''}
    <div class="card summary-card animate-in">
      <div class="card-header">
        <h3>Highlights</h3>
        <span class="dash-chart-note">newest first · ${rows.length} in period</span>
      </div>
      <div class="card-body summary-hl-body">
        ${highlights}
        <button type="button" class="summary-more" onclick="MAD.Summary.openRecords()">
          View all ${rows.length} records <mad-icon name="arrow-right" size="12"></mad-icon>
        </button>
      </div>
    </div>`;
  },

  statCell(n, label, delta, prevLabel) {
    const sign = delta === 0 ? '±0' : (delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`);
    return `<div class="sum-stat">
      <span class="sum-num">${n}</span>
      <span class="sum-lbl">${label}</span>
      <span class="sum-delta">${sign} <span class="sum-vs">${prevLabel}</span></span>
    </div>`;
  },

  _note(entries, all, one, many) {
    const shown = entries.length;
    const noun = (n) => `${n} ${n === 1 ? one : many}`;
    return all > shown ? `top ${shown} of ${noun(all)}` : noun(all);
  },

  chartCard(id, title, note) {
    return `<div class="card summary-card animate-in">
      <div class="card-header"><h3>${title}</h3><span class="dash-chart-note">${note}</span></div>
      <div class="card-body"><div class="mini-chart" id="${id}"></div></div>
    </div>`;
  },

  drawCharts() {
    if (!this._charts) return;
    if (document.getElementById('sumChartType')) MAD.Charts.bar('sumChartType', this._charts.type, { top: 5 });
    if (document.getElementById('sumChartDomain')) MAD.Charts.bar('sumChartDomain', this._charts.domain, { top: 5 });
    if (document.getElementById('sumChartTag')) MAD.Charts.bar('sumChartTag', this._charts.tag, { top: 5 });
  },

  _prevLabel(ps) {
    const short = d => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    if (this.period === 'daily') return `vs ${short(ps)}`;
    if (this.period === 'weekly') return `vs ${short(ps)}`;
    if (this.period === 'monthly') return `vs ${ps.toLocaleDateString('en-US', { month: 'short' })}`;
    return `vs ${ps.getFullYear()}`;
  },

  _shortDate(iso) {
    const d = new Date(iso);
    return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  },

  /* ── exits ──────────────────────────────────────────── */
  openRecords() {
    const [s, e] = this._range(this.anchorISO(), this.period);
    MAD.record.filterByRange(this.label(), this._iso(s), this._iso(e));
  },

  /* The month to offer when a period is empty: the anchor's own month
     when it has records, otherwise the archive's latest capture. */
  nearestAnchor() {
    const a = this._date(this.anchorISO());
    const has = MAD.Store.getAll().some(r => {
      const t = new Date(r.created_at);
      return t.getFullYear() === a.getFullYear() && t.getMonth() === a.getMonth();
    });
    return has ? this._iso(new Date(a.getFullYear(), a.getMonth(), 1)) : this.defaultAnchor();
  },

  openNearest() {
    this.period = 'monthly';
    this.anchor = this.nearestAnchor();
    this.syncNav();
    this.renderBody();
  },

  emptyHTML(s, e) {
    if (!MAD.Store.getAll().length) {
      return `<div class="card summary-empty animate-in">
        <span class="eyebrow">Nothing recorded</span>
        <p>The archive is empty. The first capture will define its scale.</p>
        <button type="button" class="btn btn-secondary btn-sm" onclick="MAD.record.openEditor()">New record</button>
      </div>`;
    }
    const fmt = d => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
    const same = s.toDateString() === e.toDateString();
    const range = same
      ? `on ${fmt(s)}`
      : `between ${s.toLocaleDateString('en-US', { month: 'long', day: 'numeric' })} and ${fmt(e)}`;
    const nearest = this._date(this.nearestAnchor());
    const nearestLabel = nearest.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    return `<div class="card summary-empty animate-in">
      <span class="eyebrow">Nothing recorded</span>
      <p>No records were captured ${range}.</p>
      <button type="button" class="btn btn-secondary btn-sm" onclick="MAD.Summary.openNearest()">Open ${nearestLabel}</button>
    </div>`;
  }
};
