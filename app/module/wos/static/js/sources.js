/* ════════════════════════════════════════════════════════════
   WOS Sources — the Sources plate.
   Everything on this page is live: the stat strip, the type
   donut, the observation histogram, the table and the collection
   status come from GET /api/sources/status; "Just collected"
   reads the newest items from /api/search. Per-spec observation
   counts are not derivable (docs carry only the adapter name), so
   the table reports counts per type.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Sources = (() => {
  const v = WOS.view;
  const PAGE_SIZE = 10;

  const STYLE = {
    arxiv:    { tile: 'ar', pill: 'arxiv' },
    rss:      { tile: 'rss', pill: 'rss' },
    nitter:   { tile: 'X',  pill: 'nitter' },
    crossref: { tile: 'cr', pill: 'crossref' },
    biorxiv:  { tile: 'bx', pill: 'biorxiv' },
    openalex: { tile: 'oa', pill: 'openalex' },
  };
  const HEALTH = {
    healthy:  ['Healthy', 'ok'],
    degraded: ['Degraded', 'warn'],
    failing:  ['Failing', 'bad'],
    pending:  ['Pending', 'idle'],
  };

  // ── live table state ──
  let _status = null;
  const filter = { q: '', chip: 'all', type: 'all', last: 'any' };
  let page = 0;
  let actHours = 24;          // activity histogram window
  let _activityChart = null;

  const RANGE_LABEL = { 24: '24 hours', 168: '7 days', 720: '30 days' };

  // A chart created while its panel is still being laid out keeps the stale
  // canvas size forever, and a canvas narrower than its box draws the plot
  // squeezed against the left edge. Track the element, not just the window.
  function keepFitted(chart, el) {
    const fit = () => { try { chart.resize(); } catch (e) {} };
    if (window.ResizeObserver) new ResizeObserver(fit).observe(el);
    else window.addEventListener('resize', fit);
    requestAnimationFrame(fit);
  }

  function fmtRel(ms) { return WOS.view.fmtRel(ms) || '—'; }

  function typesPanel() {
    return v.panel({
      title:'Source types',
      body:`<div class="src-types-body">
        <div class="src-donut-wrap">
          <div class="chart-box src-donut-box" id="srcTypesChart"></div>
          <div class="src-donut-center"><div class="src-donut-n" id="srcDonutN">—</div><div class="src-donut-cap">total</div></div>
        </div>
        <ul class="src-legend" id="srcTypesLegend"></ul>
      </div>`,
    });
  }

  function quickActionsPanel() {
    // A label alone leaves the panel as an empty box beside a tall chart; the
    // second line says what the action does, which is what a reader needs.
    const act = (id, icon, label, hint) =>
      `<button class="src-action" id="${id}">
        <span class="src-action-ic">${WOS.icon(icon, 16)}</span>
        <span class="src-action-txt"><b>${label}</b><i>${hint}</i></span>
      </button>`;
    return v.panel({
      title:'Quick actions',
      body:`<div class="src-action-list">
        ${act('srcManage', 'settings', 'Manage sources', 'Add, pause, retime or remove a source.')}
        ${act('srcViewFailed', 'alert-triangle', 'View failing', 'Sources whose last read returned an error.')}
        ${act('srcAddSource', 'plus', 'Add source', 'Attach a feed, a search query or an account.')}
      </div>`,
    });
  }

  function activityPanel() {
    return v.panel({
      title:'Observation activity',
      actions:`<select class="src-select src-select-bare" id="srcActRange" aria-label="Activity window">
          <option value="24"${actHours === 24 ? ' selected' : ''}>Last 24 hours</option>
          <option value="168"${actHours === 168 ? ' selected' : ''}>Last 7 days</option>
          <option value="720"${actHours === 720 ? ' selected' : ''}>Last 30 days</option>
        </select>`,
      className:'src-panel-activity',
      body:`<div class="src-activity-body">
        <div class="chart-box src-activity-chart" id="srcActivityChart"></div>
        <div class="src-activity-sum">
          <div class="src-big" id="srcActTotal">—</div>
          <div class="src-cap">observations · last ${RANGE_LABEL[actHours]}</div>
          <div class="src-delta" id="srcActDelta">—</div>
          <div class="src-cap">vs previous ${RANGE_LABEL[actHours]}</div>
        </div>
      </div>`,
    });
  }

  function toolbar() {
    return `<div class="src-filterbar">
      <div class="src-filter-row src-filter-top">
        <div class="src-search search-field"><span class="src-search-ic search-icon">${WOS.icon('search', 16)}</span>
          <input type="search" id="srcSearchInput" placeholder="Search sources by name, id or query…" autocomplete="off"></div>
        <div class="src-filter-selects">
          <select class="src-select" id="srcTypeSel" aria-label="Filter by type"><option value="all">Type</option></select>
          <select class="src-select" id="srcLastSel" aria-label="Filter by last poll">
            <option value="any">Last poll</option><option value="15">Last 15 min</option>
            <option value="60">Last hour</option><option value="1440">Last 24 h</option></select>
        </div>
      </div>
      <div class="src-filter-row src-filter-bottom">
        <span class="src-filter-label">Status</span>
        <div class="src-chips" id="srcChips"></div>
        <div class="src-filter-meta">
          <span class="src-result-count" id="srcResultCount">—</span>
          <button type="button" class="src-clear" id="srcClearFilters" hidden>Clear filters</button>
        </div>
      </div>
    </div>`;
  }

  function rail() {
    return `<aside class="src-rail">
      ${v.panel({
        title:'Just collected',
        actions:'<a class="src-viewall" href="#observation">All observations →</a>',
        body:'<div class="src-feed" id="srcFeed"><div class="src-status-loading">Loading…</div></div>',
      })}
      ${v.panel({
        title:'Collection status',
        body:'<div id="srcStatusHost"><div class="src-status src-status-loading">…</div></div>',
      })}
      ${v.panel({
        title:'Next poll',
        actions:'<span class="src-next-in" id="srcNextIn">—</span>',
        body:`<div class="src-next-body">
          <div class="src-next-bar"><i id="srcNextBar"></i></div>
          <div class="src-next-meta" id="srcNextMeta">—</div>
        </div>`,
      })}
    </aside>`;
  }

  // Newest arrivals, live: the last few items the collector wrote.
  function drawFeed(items) {
    const host = document.getElementById('srcFeed');
    if (!host) return;
    if (!items || !items.length) {
      host.innerHTML = '<div class="empty-inline">nothing collected yet</div>';
      return;
    }
    host.innerHTML = items.map(o => {
      const title = (o.title || o.body || '').replace(/\s+/g, ' ').trim();
      const short = WOS.esc(title.length > 90 ? title.slice(0, 90) + '…' : title) || 'Untitled';
      return `<div class="src-feed-item">
        <span class="src-feed-dot" style="background:${WOS.view.sourceColor(o.source)}"></span>
        <span class="src-feed-t">${WOS.view.fmtRel(WOS.view.when(o))}</span>
        <span class="src-feed-x" title="${WOS.esc(title)}">${short}</span>
      </div>`;
    }).join('');
  }

  function loadFeed() {
    fetch('./api/search?limit=6')
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => drawFeed((j && j.items) || []))
      .catch(() => {
        const host = document.getElementById('srcFeed');
        if (host) host.innerHTML = '<div class="empty-inline">could not load the newest items</div>';
      });
  }

  // Soonest due source, straight from the cursors + effective intervals.
  const fmtEvery = (ms) => {
    if (!ms) return 'read when due';
    const s = Math.round(ms / 1000);
    if (s < 90) return 'every ' + s + 's';
    const m = Math.round(s / 60);
    if (m < 90) return 'every ' + m + 'm';
    return 'every ' + Math.round(m / 60) + 'h';
  };

  function drawNextPoll() {
    const label = document.getElementById('srcNextIn');
    const bar = document.getElementById('srcNextBar');
    const meta = document.getElementById('srcNextMeta');
    if (!label || !bar || !_status) return;
    const due = _status.sources
      .filter(s => s.enabled !== false && s.next_due_ms)
      .sort((a, b) => a.next_due_ms - b.next_due_ms)[0];
    if (!due) {
      label.textContent = 'nothing scheduled';
      bar.style.width = '0%';
      if (meta) meta.textContent = 'No enabled source is waiting to be read.';
      return;
    }
    const left = due.next_due_ms - Date.now();
    const windowMs = (due.interval_effective_s || 0) * 1000;
    const pct = Math.max(0, Math.min(100, Math.round((1 - left / (windowMs || 1)) * 100)));
    label.textContent = WOS.view.fmtIn(due.next_due_ms);
    bar.style.width = pct + '%';
    if (meta) meta.textContent = (due.query || due.id) + ' · ' + fmtEvery(windowMs);
  }

  function render(sub = '') {
    if (sub) return detailShell();
    return `<div class="ov-page src-page animate-in">
      ${v.masthead({
        eyebrow:'System · Collection',
        title:'Sources',
        sub:'Sources that feed the World Observation System with observations of the changing world.',
      })}
      ${v.statRow([
        { icon:'database', tint:'ink', value:'<span id="srcStatTotal">—</span>', label:'Total sources', opts:{ text:false } },
        { icon:'heart', tint:'ok', value:'<span id="srcStatHealthy">—</span>', label:'Healthy', opts:{ text:false } },
        { icon:'clock', tint:'warn', value:'<span id="srcStatDegraded">—</span>', label:'Degraded', opts:{ text:false } },
        { icon:'circle-x', tint:'bad', value:'<span id="srcStatFailing">—</span>', label:'Failing', opts:{ text:false } },
      ], { className:'is-ledger' })}
      <div class="src-panels">
        ${quickActionsPanel()}
        ${activityPanel()}
        ${typesPanel()}
      </div>
      <div class="src-body">
        <div class="src-main">
          ${v.panel({
            title:'All sources', cap:'health and cadence',
            body:`${toolbar()}<div class="src-table-wrap" id="srcTableHost"><div class="src-status-loading">Loading sources…</div></div>`,
          })}
        </div>
        ${rail()}
      </div>
    </div>`;
  }

  // ── live table ───────────────────────────────────────────────
  // Counts are contextual: a status chip counts the rows the current search,
  // type and last-poll filters would produce; the type menu counts the rows
  // the current search, status and last-poll filters would produce.
  function rowsFor(ignore = '') {
    let rows = (_status && _status.sources) || [];
    if (filter.q && ignore !== 'q') {
      const q = filter.q.toLowerCase();
      rows = rows.filter(s => s.id.toLowerCase().includes(q) ||
        (s.query || '').toLowerCase().includes(q));
    }
    if (ignore !== 'chip' && filter.chip !== 'all')
      rows = rows.filter(s => s.health === filter.chip);
    if (ignore !== 'type' && filter.type !== 'all')
      rows = rows.filter(s => s.source === filter.type);
    if (ignore !== 'last' && filter.last !== 'any') {
      const cut = Date.now() - Number(filter.last) * 60000;
      rows = rows.filter(s => s.last_fetched_ms && s.last_fetched_ms >= cut);
    }
    return rows;
  }

  function drawChips() {
    const host = document.getElementById('srcChips');
    if (!host || !_status) return;
    const statusBase = rowsFor('chip');
    const typeBase = rowsFor('type');
    const count = (key) => statusBase.filter(s => s.health === key).length;
    const chip = (key, label, n, dot) =>
      `<button class="src-chip${filter.chip === key ? ' on' : ''}" data-chip="${key}">${dot ? `<span class="src-dot ${dot}"></span>` : ''}${label} <b>${n}</b></button>`;
    host.innerHTML =
      chip('all', 'All', statusBase.length, '') +
      chip('healthy', 'Healthy', count('healthy'), 'ok') +
      chip('degraded', 'Degraded', count('degraded'), 'warn') +
      chip('failing', 'Failing', count('failing'), 'bad') +
      chip('pending', 'Pending', count('pending'), 'idle');
    host.querySelectorAll('.src-chip').forEach(ch => ch.addEventListener('click', () => {
      filter.chip = ch.dataset.chip; page = 0; drawChips(); drawTable();
    }));
    // type select: real adapter names, current selection preserved
    const sel = document.getElementById('srcTypeSel');
    if (sel) {
      const cur = filter.type;
      const counts = {};
      typeBase.forEach(s => { counts[s.source] = (counts[s.source] || 0) + 1; });
      const types = (_status.per_type || []).map(t => t.type)
        .filter(type => (counts[type] || 0) > 0 || type === cur);
      if (cur !== 'all' && !types.includes(cur)) types.push(cur);
      sel.innerHTML = '<option value="all">Type · all</option>' + types.map(type =>
        `<option value="${WOS.esc(type)}"${type === cur ? ' selected' : ''}>${WOS.esc(type.toUpperCase())} (${counts[type] || 0})</option>`).join('');
    }
  }

  function drawTable() {
    const host = document.getElementById('srcTableHost');
    if (!host || !_status) return;
    const rows = rowsFor();
    const result = document.getElementById('srcResultCount');
    if (result) result.textContent = `${rows.length.toLocaleString()} source${rows.length === 1 ? '' : 's'}`;
    const clear = document.getElementById('srcClearFilters');
    if (clear) clear.hidden = !(filter.q || filter.chip !== 'all' ||
      filter.type !== 'all' || filter.last !== 'any');

    const pc = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    if (page >= pc) page = pc - 1;
    const slice = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

    const tr = (s) => {
      const st = STYLE[s.source] || STYLE.openalex;
      const [label, dot] = HEALTH[s.health] || [s.health, 'idle'];
      const disabled = s.enabled === false;
      return `<tr${disabled ? ' class="is-disabled"' : ''}>
        <td><div class="src-src"><span class="src-tile t-${st.pill}">${st.tile}</span>
          <div class="src-src-names"><div class="src-name">${WOS.esc(s.query || s.id)}</div>
          <div class="src-id">${WOS.esc(s.id)} · ${s.interval_s ? s.interval_s + 's' : 'auto'}</div></div></div></td>
        <td><span class="src-pill p-${st.pill}">${WOS.esc((s.source || '').toUpperCase())}</span></td>
        <td><span class="src-enabled${disabled ? ' is-off' : ''}"><i></i>${disabled ? 'Disabled' : 'Enabled'}</span></td>
        <td class="src-ago">${fmtRel(s.last_fetched_ms)}</td>
        <td><span class="src-health"><span class="src-dot ${dot}"></span>${label}</span></td>
        <td class="src-actions-cell" data-row-menu="${WOS.esc(s.id)}"><button class="btn-icon" data-row-menu="${WOS.esc(s.id)}" aria-label="Row options">${WOS.icon('ellipsis', 16)}</button></td>
      </tr>`;
    };

    host.innerHTML = `
      <table class="src-table">
        <thead><tr><th>Source</th><th>Type</th><th>Enabled</th><th>Last poll</th><th>Health</th><th></th></tr></thead>
        <tbody>${slice.map(tr).join('')}</tbody>
      </table>
      ${rows.length ? `<div class="src-pager" id="srcPager">
        <span class="src-page-ind">${page * PAGE_SIZE + 1}–${Math.min(rows.length, (page + 1) * PAGE_SIZE)} of ${rows.length.toLocaleString()}</span>
        <button class="btn btn-secondary btn-sm" id="srcPrev" ${page > 0 ? '' : 'disabled'}>${WOS.icon('chevron-left', 12)} Previous</button>
        <button class="btn btn-secondary btn-sm" id="srcNext" ${page < pc - 1 ? '' : 'disabled'}>Next ${WOS.icon('chevron-right', 12)}</button>
      </div>` : `<div class="empty-state"><h3>No sources match</h3><p>Adjust the search or filters.</p></div>`}`;

    document.getElementById('srcPrev')?.addEventListener('click', () => { page--; drawTable(); });
    document.getElementById('srcNext')?.addEventListener('click', () => { page++; drawTable(); });
  }

  function drawStats() {
    const t = _status.totals;
    const set = (id, v) => {
      const el = document.getElementById(id);
      if (el) el.textContent = v;
    };
    set('srcStatTotal', t.specs);
    set('srcStatHealthy', t.healthy);
    set('srcStatDegraded', t.degraded);
    set('srcStatFailing', t.failing);
  }

  let _donutChart = null;

  function drawTypes() {
    // same data + palette as the dashboard's Source Composition donut
    const types = _status.per_type || [];
    const total = types.reduce((s, t) => s + t.specs, 0);
    const nEl = document.getElementById('srcDonutN');
    if (nEl) nEl.textContent = total || '—';
    const legend = document.getElementById('srcTypesLegend');
    if (legend) legend.innerHTML = types.map((t, i) =>
      `<li><span class="src-lg-dot" style="background:${WOS.view.sourceColor(t.type)}"></span><span class="src-lg-name">${WOS.esc(t.type.toUpperCase())}</span><b>${t.specs}</b><i>${total ? Math.round(t.specs / total * 100) : 0}%</i></li>`).join('');
    const el = document.getElementById('srcTypesChart');
    if (!el || !window.echarts) return;
    if (!_donutChart) {
      _donutChart = echarts.init(el, null, { renderer: 'canvas' });
      keepFitted(_donutChart, el);
    }
    _donutChart.setOption({
      textStyle: { fontFamily: 'Inter, sans-serif' },
      series: [{ type: 'pie', radius: ['58%', '82%'], center: ['50%', '50%'], padAngle: 1.5,
        label: { show: false }, labelLine: { show: false }, silent: true,
        itemStyle: { borderRadius: 3, borderColor: '#FFFFFF', borderWidth: 2 },
        data: types.map((t, i) => ({ name: t.type.toUpperCase(), value: t.specs,
          itemStyle: { color: WOS.view.sourceColor(t.type) } })) }],
    });
  }

  function drawStatus() {
    const host = document.getElementById('srcStatusHost');
    if (!host || !_status) return;
    const t = _status.totals;
    const row = (dot, label, n) =>
      `<div class="src-status-row"><span class="src-dot ${dot}"></span><span>${label}</span><b>${n}</b></div>`;
    host.innerHTML = `<div class="src-status">
      ${row('ok', 'Healthy', t.healthy)}
      ${row('warn', 'Degraded', t.degraded)}
      ${row('bad', 'Failing', t.failing)}
      ${row('idle', 'Pending', t.pending)}
      <div class="src-status-total">${t.observations.toLocaleString()} observations · +${t.observations_24h.toLocaleString()} today</div>
    </div>`;
  }

  // ── observation activity (live histogram by source type) ─────
  function drawActivity() {
    const el = document.getElementById('srcActivityChart');
    if (!el || !window.echarts || !_status || !_status.activity) return;
    const act = _status.activity;
    const series = act.series || [];
    const totalEl = document.getElementById('srcActTotal');
    const deltaEl = document.getElementById('srcActDelta');
    if (totalEl) totalEl.textContent = (act.total || 0).toLocaleString();
    if (deltaEl) {
      const prev = act.previous_total || 0;
      if (!act.total && !prev) { deltaEl.textContent = '—'; deltaEl.className = 'src-delta'; }
      else if (!prev) { deltaEl.textContent = 'no prior data'; deltaEl.className = 'src-delta'; }
      else {
        const d = Math.round((act.total - prev) / prev * 100);
        deltaEl.textContent = (d >= 0 ? '+' : '') + d + '%';
        deltaEl.className = 'src-delta ' + (d > 0 ? 'src-up' : (d < 0 ? 'src-down' : ''));
      }
    }
    if (!series.length) {
      el.innerHTML = '<div class="empty-inline">no observations in this window</div>';
      return;
    }
    el.innerHTML = '';
    if (!_activityChart) {
      _activityChart = echarts.init(el, null, { renderer: 'canvas' });
      keepFitted(_activityChart, el);
    }
    const labels = act.buckets.map(ms => act.hours <= 24 ? WOS.view.clock(ms) : WOS.view.date(ms));
    _activityChart.setOption({
      textStyle: { fontFamily: 'Inter, sans-serif', color: '#2C2A26' },
      color: series.map(s => WOS.view.sourceColor(s.type)),
      grid: { left: 34, right: 18, top: 12, bottom: 22 },   // the newest bucket sits on the last column; keep it off the edge
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'category', data: labels, boundaryGap: false,
        axisTick: { show: false }, axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { hideOverlap: true, fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' } },
      yAxis: { type: 'value', minInterval: 1,
        axisLabel: { fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' },
        splitLine: { lineStyle: { color: '#EEEAE0' } } },
      series: series.map(s => ({ name: s.type, type: 'line', smooth: true, symbol: 'none',
        lineStyle: { width: 1.4, color: WOS.view.sourceColor(s.type) },
        itemStyle: { color: WOS.view.sourceColor(s.type) }, data: s.data })),
    }, true);
  }

  function loadStatus() {
    fetch('./api/sources/status?hours=' + actHours)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => {
        // same ordering convention as GET /api/sources: type, then id
        j.sources.sort((a, b) => (a.source || '').localeCompare(b.source || '') ||
          (a.id || '').localeCompare(b.id || ''));
        _status = j;
        drawStats(); drawTypes(); drawActivity(); drawChips(); drawTable(); drawStatus(); drawNextPoll();
        loadFeed();
      })
      .catch(() => {
        const h = document.getElementById('srcTableHost');
        if (h) h.innerHTML = '<div class="empty-state"><h3>Sources unavailable</h3><p>The store could not be reached.</p></div>';
        const s = document.getElementById('srcStatusHost');
        if (s) s.innerHTML = '';
      });
  }

  // ── row options menu (… button) ──────────────────────────────
  let _menuBound = false;

  function closeRowMenu() { document.querySelectorAll('.src-menu').forEach(m => m.remove()); }

  function openRowMenu(btn) {
    closeRowMenu();
    const id = btn.dataset.rowMenu;
    const s = (_status.sources || []).find(x => x.id === id);
    if (!s) return;
    const menu = document.createElement('div');
    menu.className = 'src-menu';
    const item = (act, icon, label) => `<button data-act="${act}">${WOS.icon(icon, 12)} ${label}</button>`;
    menu.innerHTML = item('detail', 'history', 'View source history')
      + item('poll', 'refresh', 'Poll now')
      + item('view', 'eye', 'View observations')
      + item('copy', 'fingerprint', 'Copy ID');
    const r = btn.getBoundingClientRect();
    menu.style.top = Math.min(r.bottom + 4, window.innerHeight - 130) + 'px';
    menu.style.left = Math.min(r.left, window.innerWidth - 200) + 'px';
    document.body.appendChild(menu);
    menu.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]')?.dataset.act;
      if (!act) return;
      closeRowMenu();
      if (act === 'detail') WOS.navigate('sources/' + encodeURIComponent(id));
      else if (act === 'poll') pollNow(id);
      else if (act === 'view') WOS.applyFilter({ source: s.source, q: '' });
      else if (act === 'copy') copyId(id);
    });
  }

  async function pollNow(id) {
    WOS.toast('Queueing ' + id + ' in CTES…');
    try {
      const r = await fetch('./api/poll', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, force: true }),
      });
      const j = await r.json();
      if (!r.ok || j.error) throw new Error(j.error || 'HTTP ' + r.status);
      const task = j.task || j;
      WOS.toast('Queued in CTES — ' + task.id);
      const done = await WOS.Store.watchJob(task.id, t => {
        if (t.state === 'running') WOS.toast('Polling ' + id + ' in CTES…');
      });
      if (done.state !== 'completed') throw new Error(done.error || done.state);
      const res = done.result || {};
      WOS.toast(`${id}: ${res.fetched ?? 0} fetched, ${res.written ?? 0} new`);
      await loadStatus();
    } catch (e) {
      WOS.toast('Poll failed: ' + (e.message || e));
    }
  }

  function copyId(id) {
    const done = () => WOS.toast('ID copied');
    const fallback = () => {
      const t = document.createElement('textarea');
      t.value = id; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); done(); } catch { WOS.toast('Copy failed'); }
      t.remove();
    };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(id).then(done).catch(fallback);
    else fallback();
  }

  function bindRowMenu() {
    if (_menuBound) return; _menuBound = true;
    // Delegate from document, not from #srcTableHost: the table host is
    // replaced every time Sources renders again (back from a detail view, a
    // range change, a navigation), and a listener on the old node dies with
    // it. The row menu then opened only on the first mount — "sometimes".
    document.addEventListener('click', (e) => {
      const b = e.target.closest('[data-row-menu]');
      if (b) { e.stopPropagation(); openRowMenu(b); return; }
      if (!e.target.closest('.src-menu')) closeRowMenu();
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRowMenu(); });
  }

  // ── source detail view ───────────────────────────────────────
  // A page, not a modal. The row's ⋯ menu is the entry point; the back link
  // returns to the table. History is append-only in the state document.
  function fmtInterval(sec) {
    if (!sec) return 'auto';
    if (sec < 60) return sec + 's';
    if (sec < 3600) return Math.round(sec / 60) + ' min';
    return (Math.round(sec / 360) / 10) + ' h';
  }

  function detailShell() {
    return `<div class="ov-page src-detail-page animate-in" id="srcDetailRoot">
      <a class="src-back" href="#sources">← All sources</a>
      <div class="src-status-loading">Loading source…</div>
    </div>`;
  }

  function detailError(message) {
    const root = document.getElementById('srcDetailRoot');
    if (!root) return;
    root.innerHTML = `<a class="src-back" href="#sources">← All sources</a>
      <div class="empty-state"><h3>Source unavailable</h3><p>${WOS.esc(message)}</p></div>`;
  }

  function drawDetail(d) {
    const root = document.getElementById('srcDetailRoot');
    if (!root) return;
    const s = d.spec || {}, st = d.status || {}, state = d.state || {};
    const history = d.history || [], audit = d.audit || [];
    const stl = STYLE[s.source] || STYLE.openalex;
    const [health, dot] = HEALTH[st.health] || [st.health || 'unknown', 'idle'];
    const count = (n) => Number(n || 0).toLocaleString();
    const rows = history.map(e => {
      const when = e.at_ms ? `${WOS.view.date(e.at_ms)} · ${WOS.view.clock(e.at_ms)}` : '—';
      const status = e.status === 'error' ? 'error' : 'ok';
      return `<tr>
        <td class="src-ago">${when}</td>
        <td><span class="src-history-status ${status}">${status}</span></td>
        <td class="src-num">${count(e.fetched)}</td>
        <td class="src-num">${count(e.written)}</td>
        <td class="src-num">${count(e.rejected)}</td>
        <td class="src-num">${e.duration_ms != null ? count(e.duration_ms) + ' ms' : '—'}</td>
        <td class="src-history-error" title="${WOS.esc(e.error || '')}">${WOS.esc(e.error || '—')}</td>
      </tr>`;
    }).join('');
    const audits = audit.map(e => `<div class="src-audit-row">
      <div class="src-audit-when">${e.at_ms ? `${WOS.view.date(e.at_ms)} · ${WOS.view.clock(e.at_ms)}` : ''}</div>
      <div class="src-audit-main"><span class="src-audit-action">${WOS.esc(e.action || 'changed')}</span>
        ${WOS.esc(e.summary || '')}</div>
    </div>`).join('');

    root.innerHTML = `
      <a class="src-back" href="#sources">← All sources</a>
      ${v.masthead({
        eyebrow:`System · Collection · ${s.source || 'source'}`,
        title: WOS.esc(s.query || s.id || 'Source'),
        sub: `${WOS.esc(s.id || '')} · ${s.enabled === false ? 'disabled' : 'enabled'} · ${WOS.esc(fmtInterval(st.interval_effective_s))} interval`,
        side:`<span class="src-health"><span class="src-dot ${dot}"></span>${WOS.esc(health)}</span>`,
      })}
      <div class="src-detail-actions">
        <button type="button" class="btn btn-primary btn-sm" id="srcDetailPoll">${WOS.icon('refresh', 12)} Poll now</button>
        <a class="btn btn-secondary btn-sm" href="#settings">${WOS.icon('settings', 12)} Edit in Settings</a>
        <button type="button" class="btn btn-secondary btn-sm" id="srcDetailObs">${WOS.icon('radio', 12)} View observations</button>
        <button type="button" class="btn btn-ghost btn-sm" id="srcDetailCopy">${WOS.icon('fingerprint', 12)} Copy ID</button>
      </div>
      <div class="ov-stats is-ledger animate-in">
        ${v.stat('clock', 'ink', fmtInterval(st.interval_effective_s), 'interval')}
        ${v.stat('refresh', 'ink', fmtRel(st.last_fetched_ms) || 'never', 'last poll')}
        ${v.stat('radio', 'ink', fmtRel(st.last_observed_ms) || 'never', 'last observed')}
        ${v.stat('calendar', 'ink', st.next_due_ms ? WOS.view.fmtIn(st.next_due_ms) : '—', 'next due')}
        ${v.stat('check', 'ink', count(state.fetched_count), 'fetches')}
        ${v.stat('alert-triangle', 'ink', count(state.error_count), 'errors')}
      </div>
      ${state.last_error ? `<div class="src-detail-error">${WOS.icon('alert-triangle', 16)} <span>${WOS.esc(state.last_error)}</span></div>` : ''}
      <div class="src-detail-grid">
        ${v.panel({
          title:'Polling history', cap:`${history.length} recorded attempt${history.length === 1 ? '' : 's'} · newest first`,
          body: history.length
            ? `<div class="src-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="src-table src-history-table">
                <thead><tr><th>When</th><th>Result</th><th>Fetched</th><th>Written</th><th>Rejected</th><th>Duration</th><th>Error</th></tr></thead>
                <tbody>${rows}</tbody></table></div>`
            : `<div class="empty-state"><h3>No poll attempts yet</h3><p>History starts with the next sweep.</p></div>`,
        })}
        ${v.panel({
          title:'Configuration audit', cap:'spec changes · newest first',
          body: audits ? `<div class="src-audit-list">${audits}</div>`
            : `<div class="empty-state"><h3>No changes recorded</h3><p>Edits from settings will appear here.</p></div>`,
        })}
      </div>
      ${v.panel({
        title:'Current configuration', cap:'the poll spec',
        body:`<dl class="src-config">
          <div><dt>Type</dt><dd><span class="src-pill p-${stl.pill}">${WOS.esc((s.source || '').toUpperCase())}</span></dd></div>
          <div><dt>Query</dt><dd class="src-config-query">${WOS.esc(s.query || '—')}</dd></div>
          <div><dt>Interval</dt><dd>${WOS.esc(fmtInterval(st.interval_effective_s))}${s.interval_s ? ' (spec)' : ' (adapter default)'}</dd></div>
          <div><dt>Enabled</dt><dd>${s.enabled === false ? 'No' : 'Yes'}</dd></div>
          <div><dt>Source id</dt><dd class="src-config-id">${WOS.esc(s.id || '')}</dd></div>
        </dl>`,
      })}`;

    document.getElementById('srcDetailPoll')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      WOS.toast('Queueing ' + s.id + ' in CTES…');
      try {
        const r = await fetch('./api/poll', { method:'POST',
          headers:{ 'Content-Type':'application/json' }, body:JSON.stringify({ id:s.id, force:true }) });
        const j = await r.json();
        if (!r.ok || j.error) throw new Error(j.error || 'HTTP ' + r.status);
        const task = j.task || j;
        WOS.toast('Queued in CTES — ' + task.id);
        const done = await WOS.Store.watchJob(task.id, t => {
          if (t.state === 'running') WOS.toast('Polling ' + s.id + ' in CTES…');
        });
        if (done.state !== 'completed') throw new Error(done.error || done.state);
        const res = done.result || {};
        WOS.toast(`${s.id}: ${res.fetched ?? 0} fetched, ${res.written ?? 0} new`);
        await loadDetail(s.id);
      } catch (e) { WOS.toast('Poll failed: ' + (e.message || e)); btn.disabled = false; }
    });
    document.getElementById('srcDetailObs')?.addEventListener('click', () => {
      WOS.applyFilter({ source:s.source, q:'' });
    });
    document.getElementById('srcDetailCopy')?.addEventListener('click', () => copyId(s.id));
  }

  function loadDetail(id) {
    fetch(`./api/sources/${encodeURIComponent(id)}`)
      .then(r => {
        if (r.status === 404) throw new Error('source not found');
        if (!r.ok) throw new Error('could not read the source');
        return r.json();
      })
      .then(drawDetail)
      .catch(e => detailError(e.message || 'could not read the source'));
  }

  function afterRender(sub = '') {
    if (sub) { loadDetail(decodeURIComponent(sub)); return; }
    // The histogram is drawn by drawActivity() once /api/sources/status lands.

    // ── wire the live toolbar + quick actions ──
    const si = document.getElementById('srcSearchInput');
    si?.addEventListener('input', () => { filter.q = si.value.trim(); page = 0; drawChips(); drawTable(); });
    document.getElementById('srcTypeSel')?.addEventListener('change', e => { filter.type = e.target.value; page = 0; drawChips(); drawTable(); });
    document.getElementById('srcLastSel')?.addEventListener('change', e => { filter.last = e.target.value; page = 0; drawChips(); drawTable(); });
    document.getElementById('srcClearFilters')?.addEventListener('click', () => {
      filter.q = ''; filter.chip = 'all'; filter.type = 'all'; filter.last = 'any';
      if (si) si.value = '';
      const t = document.getElementById('srcTypeSel'); if (t) t.value = 'all';
      const l = document.getElementById('srcLastSel'); if (l) l.value = 'any';
      page = 0; drawChips(); drawTable();
    });
    document.getElementById('srcActRange')?.addEventListener('change', e => {
      actHours = parseInt(e.target.value, 10) || 24;
      WOS.navigate('sources');            // re-render for the new range, then reload
    });

    document.getElementById('srcManage')?.addEventListener('click', () => { location.hash = '#settings'; });
    document.getElementById('srcAddSource')?.addEventListener('click', () => { location.hash = '#settings'; });
    document.getElementById('srcViewFailed')?.addEventListener('click', () => {
      filter.chip = 'failing'; page = 0; drawChips(); drawTable();
    });

    bindRowMenu();
    loadStatus();
  }

  return { render, afterRender };
})();
