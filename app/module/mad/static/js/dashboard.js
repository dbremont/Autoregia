/* ════════════════════════════════════════════════════════════
   MAD Dashboard — what the archive is made of.
   Records are memory, not work: the page reports what was
   recorded (kind, domain, time, connection) and never turns a
   metadata field into an obligation. Every fact drills into the
   records table; charts render from tokens (MAD.Charts) and are
   redrawn from the single afterRender hook owned by the router.
   ════════════════════════════════════════════════════════════ */
MAD.Dashboard = {
  FACETS: {
    records:   { label: 'All records' },
    linked:    { label: 'With relationships' },
    annotated: { label: 'With annotations' }
  },

  render() {
    const records = MAD.Store.getAll();
    const head = `
      <div class="content-header">
        <div><span class="eyebrow">At a Glance</span><h1>Dashboard</h1></div>
      </div>`;
    if (!records.length) return head + this.emptyHTML();

    const s = MAD.Store.getStats();
    const classCount = Object.keys(s.byStateClass).length;
    const typeCount = Object.keys(s.byType).length;
    const domainCount = Object.keys(s.byDomain).length;
    return head + `
    ${this.ledgerHTML(s)}
    <div class="dashboard-grid">
      <div class="dash-col-main">
        ${this.recentHTML(records)}
        ${this.captureHTML()}
      </div>
      <div class="dash-col-side">
        ${this.chartCard('chartByClass', 'By state class', this.plural(classCount, 'class', 'classes'), 'delay-2')}
        ${this.chartCard('chartByType', 'By type', s.total > 7 ? `top 7 of ${typeCount}` : this.plural(typeCount, 'type', 'types'), 'delay-3')}
        ${this.chartCard('chartByDomain', 'By domain', s.total > 7 ? `top 7 of ${domainCount}` : this.plural(domainCount, 'domain', 'domains'), 'delay-4')}
      </div>
    </div>`;
  },

  plural(n, one, many) {
    return `${n} ${n === 1 ? one : many}`;
  },

  /* Charts are drawn here and nowhere else: app.js calls this once
     after the view is in the DOM. */
  afterRender() {
    const s = MAD.Store.getStats();
    if (document.getElementById('chartByClass')) MAD.Charts.bar('chartByClass', s.byStateClass);
    if (document.getElementById('chartByType')) MAD.Charts.bar('chartByType', s.byType, { top: 7 });
    if (document.getElementById('chartByDomain')) MAD.Charts.bar('chartByDomain', s.byDomain, { top: 7 });
    if (document.getElementById('chartCapture')) MAD.Charts.cumulative('chartCapture', this.yearMonths());
    this.bindLive();
  },

  /* ── Descriptive ledger ──────────────────────────────── */
  ledgerHTML(s) {
    const first = this.firstCapture();
    const note = first ? `since ${first}` : 'no captures yet';
    return `
    <div class="dashboard-stats animate-in">
      ${this.kpi('records', s.total, 'Records', note)}
      ${this.kpi('types', Object.keys(s.byType).length, 'Types', 'kinds of memory', 'record_type')}
      ${this.kpi('domains', Object.keys(s.byDomain).length, 'Domains', 'areas of work and life', 'domain')}
      ${this.kpi('linked', s.withLinks, 'Linked', this.plural(s.links, 'relationship', 'relationships'))}
    </div>`;
  },

  kpi(kind, value, label, note, sortKey) {
    const action = sortKey
      ? `MAD.record.browse('${sortKey}')`
      : `MAD.Dashboard.drill('${kind}')`;
    return `<button type="button" class="stat-card dash-kpi" onclick="${action}">
      <span class="stat-value">${value}</span>
      <span class="stat-label">${label}</span>
      <span class="dash-kpi-note">${note}</span>
      <span class="dash-kpi-go" aria-hidden="true">View <mad-icon name="arrow-right" size="11"></mad-icon></span>
    </button>`;
  },

  drill(kind) {
    if (!this.FACETS[kind]) return;
    MAD.record.filterByFacet(kind === 'records' ? '' : kind, this.FACETS[kind].label);
  },

  firstCapture() {
    const dates = MAD.Store.getAll()
      .map(r => r.created_at)
      .filter(Boolean)
      .sort();
    if (!dates.length) return '';
    const d = new Date(dates[0]);
    return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  },

  /* ── Recent records (compact form of the record card) ── */
  recentHTML(records) {
    const recent = [...records]
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, 8);
    return `
    <div class="card dash-card animate-in delay-1">
      <div class="card-header">
        <h3>Recent records</h3>
        <a class="dash-more" href="#records">All records</a>
      </div>
      <div class="card-body dash-card-body">
        <ul class="dash-recent">
          ${recent.map(r => `
            <li>
              <a class="dash-recent-row" href="#record=${encodeURIComponent(r.id)}">
                <span class="rec-type">${this.esc(r.record_type)}</span>
                <span class="dash-recent-title">${this.esc(r.content)}</span>
                <span class="dash-recent-meta">
                  <span class="dash-when">${this.date(r.created_at)}</span>
                </span>
              </a>
            </li>`).join('')}
        </ul>
      </div>
    </div>`;
  },

  /* The current calendar year, Jan–Dec, derived from the store so it
     keeps working when the API is unreachable; dormancy reads as a
     flat line rather than as a missing month. */
  yearMonths() {
    const counts = {};
    MAD.Store.getAll().forEach(r => {
      const k = (r.created_at || '').slice(0, 7);
      if (k) counts[k] = (counts[k] || 0) + 1;
    });
    const year = new Date().getFullYear();
    return Array.from({ length: 12 }, (_, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      return {
        key,
        label: new Date(year, i, 1).toLocaleDateString('en-US', { month: 'short' }),
        count: counts[key] || 0
      };
    });
  },

  captureHTML() {
    const months = this.yearMonths();
    const total = months.reduce((n, m) => n + m.count, 0);
    const year = months[0].key.slice(0, 4);
    const active = months.filter(m => m.count > 0);
    const last = active[active.length - 1];
    const note = last ? `${total} in ${year} · last capture ${last.label} ${year}` : `no captures in ${year}`;
    return `
    <div class="card dash-card dash-capture-card animate-in delay-2">
      <div class="card-header"><h3>Captured per month · cumulative</h3><span class="dash-chart-note">${note}</span></div>
      <div class="card-body dash-capture-body"><div class="dash-plot" id="chartCapture"></div></div>
    </div>`;
  },

  /* ── Chart card shell ────────────────────────────────── */
  chartCard(id, title, note, delay) {
    return `
    <div class="card dash-card animate-in ${delay}">
      <div class="card-header"><h3>${title}</h3><span class="dash-chart-note">${note}</span></div>
      <div class="card-body dash-card-body dash-chart-body"><div class="mini-chart" id="${id}"></div></div>
    </div>`;
  },

  /* Re-read CouchDB when the tab becomes visible again, so the
     numbers do not quietly go stale. */
  bindLive() {
    if (this._liveBound) return;
    this._liveBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden || MAD.currentView !== 'dashboard') return;
      if (location.hash && location.hash !== '#dashboard') return;
      MAD.Store.load().then(() => {
        if (MAD.currentView === 'dashboard') MAD.navigate('dashboard');
      });
    });
  },

  /* ── Empty state ─────────────────────────────────────── */
  emptyHTML() {
    return `
    <div class="empty-state dash-empty">
      <div class="empty-icon"><mad-icon name="brain" size="46"></mad-icon></div>
      <h3>No records yet</h3>
      <p>The archive starts empty. Capture a thought or create a record; the ledger and the charts will explain themselves once there is something to count.</p>
      <div class="dash-empty-actions">
        <button class="btn btn-primary btn-sm" onclick="MAD.record.openEditor()"><mad-icon name="plus" size="15"></mad-icon> New record</button>
        <button class="btn btn-secondary btn-sm" onclick="MAD.scratchpad.open()"><mad-icon name="pencil-line" size="15"></mad-icon> Quick capture</button>
      </div>
    </div>`;
  },

  /* ── small formatting helpers ────────────────────────── */
  date(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return isNaN(d) ? '' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  },
  esc(s) {
    if (s == null) return '';
    const d = document.createElement('div');
    d.textContent = String(s);
    return d.innerHTML;
  }
};
