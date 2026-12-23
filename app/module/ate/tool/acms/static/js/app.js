window.ACMSApp = (() => {
  const content = () => document.getElementById('acmsContent');
  const esc = (s) => {
    const d = document.createElement('div');
    d.textContent = s == null ? '' : String(s);
    return d.innerHTML;
  };
  const icon = (name, size = 16, cls = 'acms-icon') =>
    (window.AUTOREGIA && AUTOREGIA.icon) ? AUTOREGIA.icon(name, size, cls) : '';
  const hydrateIcons = (root = document) => {
    root.querySelectorAll('[data-icon]').forEach(el => {
      el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16, 'acms-nav-ic');
    });
  };

  const fmt = (iso) => iso ? String(iso).replace('T', ' ').replace('Z', '').slice(0, 19) : '—';
  const rel = (ms) => {
    if (!ms) return '—';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 5) return 'just now';
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  };
  const fmtDur = (ms) => {
    if (ms == null) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
    return Math.floor(s / 86400) + 'd';
  };
  const fmtVal = (value, unit, precision) => {
    if (value == null || !Number.isFinite(Number(value))) return '—';
    const v = Number(value);
    const p = precision == null ? (unit === '%' ? 1 : 2) : precision;
    if (unit === '%') return v.toFixed(p) + '%';
    if (unit === 'count') return String(Math.round(v));
    if (unit === 'load') return v.toFixed(2);
    if (unit === 'MB' || unit === 'GB') return Math.round(v) + ' ' + unit;
    if (unit === 'MB/s') return v.toFixed(2) + ' MB/s';
    return v.toFixed(p) + (unit ? ' ' + unit : '');
  };

  const state = {
    self: null, cluster: null, metrics: null, resources: null,
    targets: [], node: null, incidents: [], audit: [],
    targetDetail: null, range: '1h', seriesCache: {},
    incidentFilter: 'open', paletteIndex: 0, paletteCommands: [], paletteOpen: false, paletteInvoker: null,
    nodeFilter: '',
  };

  const CHART_LIMITS = {
    'cpu.percent': [85, 95], 'mem.percent': [85, 95], 'swap.percent': [50, 80],
    'disk.root.percent': [85, 92], 'disk.repo.percent': [85, 92],
  };
  const RESOURCE_CHARTS = ['cpu.percent', 'mem.percent', 'disk.root.percent',
    'disk.read_mbps', 'net.rx_mbps', 'net.tx_mbps'];

  async function api(path, opts) {
    const r = await fetch(path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }
  const toast = (msg) => window.AUTOREGIA?.toast?.(msg);
  const post = (path, body) => api(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const patch = (path, body) => api(path, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  });

  // ── visual language ──────────────────────────────────────────────────
  const dotClass = (status) => status === 'up' ? 'ok' : status === 'degraded' ? 'warn'
    : status === 'down' ? 'bad' : status === 'paused' ? 'paused' : '';
  const statusPill = (item) => {
    if (!item) return '<span class="acms-pill"><span class="acms-dot"></span>unknown</span>';
    if (item.enabled === false) {
      return `<span class="acms-pill"><span class="acms-dot paused"></span>paused</span>`;
    }
    return `<span class="acms-pill"><span class="acms-dot ${dotClass(item.status)}"></span>${esc(item.status || 'unknown')}</span>`;
  };
  const sevBadge = (sev) => `<span class="acms-sev ${esc(sev)}">${esc(sev)}</span>`;
  const meter = (percent, warn, alert) => {
    const v = Math.max(0, Math.min(100, Number(percent) || 0));
    const cls = (alert != null && v >= alert) ? 'bad' : (warn != null && v >= warn) ? 'warn' : '';
    return `<div class="acms-meter ${cls}" role="img" aria-label="${v.toFixed(1)} percent"><span style="width:${v}%"></span></div>`;
  };

  function spark(points, label) {
    const pts = (points || []).filter(p => p && Number.isFinite(Number(p[1])));
    if (pts.length < 2) return '<div class="acms-chart-empty">no history yet</div>';
    const w = 100, h = 32;
    const values = pts.map(p => Number(p[1]));
    let min = Math.min(...values), max = Math.max(...values);
    if (max === min) { max += 1; min -= 1; }
    const x = i => (i / (pts.length - 1)) * w;
    const y = v => h - ((v - min) / (max - min)) * (h - 4) - 2;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)},${y(Number(p[1])).toFixed(2)}`).join(' ');
    const area = `${line} L${w},${h} L0,${h} Z`;
    return `<svg class="acms-spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
      aria-label="${esc(label || 'series')}"><path class="acms-spark-area" d="${area}"/>
      <path class="acms-spark-line" d="${line}"/></svg>`;
  }

  const catalogByKey = () => Object.fromEntries(((state.metrics || {}).catalog || []).map(m => [m.key, m]));
  const pointsFor = (key) => {
    if (state.range === '1h' || !state.range) {
      return ((state.metrics || {}).series || {})[key] || [];
    }
    return state.seriesCache[key + ':' + state.range] || [];
  };

  function chartCard(key) {
    const meta = catalogByKey()[key] || { label: key, unit: '', precision: 1 };
    const points = pointsFor(key);
    const last = points.length ? Number(points[points.length - 1][1]) : null;
    const values = points.map(p => Number(p[1]));
    const limits = CHART_LIMITS[key] || [];
    const cls = last != null && limits[1] != null && last >= limits[1] ? 'is-bad'
      : last != null && limits[0] != null && last >= limits[0] ? 'is-warn' : '';
    const min = values.length ? Math.min(...values) : null;
    const max = values.length ? Math.max(...values) : null;
    return `<article class="acms-chart ${cls}">
      <div class="acms-chart-head"><h3>${esc(meta.label)}</h3>
        <span class="acms-mono">${esc(state.range)}</span></div>
      <div class="acms-chart-value">${fmtVal(last, meta.unit, meta.precision)}</div>
      ${spark(points, meta.label)}
      <div class="acms-chart-foot"><span>min ${fmtVal(min, meta.unit, meta.precision)}</span>
        <span>max ${fmtVal(max, meta.unit, meta.precision)}</span></div>
    </article>`;
  }

  function drawCharts(hostId, keys) {
    const host = document.getElementById(hostId);
    if (!host) return;
    host.innerHTML = keys.map(chartCard).join('');
  }

  function masthead(eyebrow, title, sub, side = '') {
    return `<header class="acms-masthead"><div><span class="acms-eyebrow">${esc(eyebrow)}</span>
      <h1>${esc(title)}</h1><p class="acms-sub">${esc(sub)}</p></div>
      ${side ? `<div class="acms-mast-side">${side}</div>` : ''}</header>`;
  }
  const live = (label, ok) => `<span class="acms-live"><span class="acms-live-dot ${ok ? 'ok' : 'bad'}"></span>${esc(label)}</span>`;
  function stats(items) {
    return `<div class="acms-stats">${items.map(([value, label, tone]) =>
      `<div class="acms-stat ${tone ? 'is-' + tone : ''}"><b>${value}</b><span>${esc(label)}</span></div>`).join('')}</div>`;
  }
  function panel(title, cap, body, actions = '') {
    return `<section class="acms-panel"><div class="acms-phead"><h2>${esc(title)}</h2>
      <span>${cap || ''}</span>${actions ? `<div class="acms-actions">${actions}</div>` : ''}</div>${body}</section>`;
  }
  function table(headers, rows, empty = 'Nothing here.') {
    return `<div class="acms-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="acms-table"><thead><tr>${
      headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}" class="acms-empty">${esc(empty)}</td></tr>`}</tbody></table></div>`;
  }
  const feed = (rows, render, empty) =>
    rows.length ? rows.map(render).join('') : `<div class="acms-empty">${esc(empty || 'Nothing here.')}</div>`;

  const parse = () => {
    const raw = location.hash.slice(1) || 'cluster';
    let [base, id] = raw.split('/');
    if (base === 'dashboard') base = 'cluster';
    return { raw, base, id: id ? decodeURIComponent(id) : '' };
  };
  const setActive = (base) => {
    const group = base === 'nodes' ? 'cluster' : base;
    document.querySelectorAll('.acms-nav a').forEach(a => {
      const on = a.dataset.view === group;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
    });
  };

  // ── cluster ──────────────────────────────────────────────────────────
  const roleLabel = (role) => ({ app: 'Application', store: 'Store', cache: 'Cache',
    dependency: 'Dependency' }[role] || role || 'node');

  function nodeCard(node) {
    const container = node.container_state || {};
    const stats = node.stats || {};
    const cpuSeries = (node.series || []).map(p => [p.ts, p.cpu]).filter(p => p[1] != null);
    const failing = (node.checks_failing || []).length;
    const containerLine = node.container
      ? `${container.status || 'unknown'}${container.health ? ' · ' + container.health : ''}`
      : 'host service';
    const restartTone = (container.restart_count || 0) > 3 ? ' acms-warn' : '';
    return `<a class="acms-node ${dotClass(node.status)}" href="#nodes/${encodeURIComponent(node.id)}">
      <header class="acms-node-head">
        <div><b>${esc(node.name)}</b><small>${esc(roleLabel(node.role))} · ${esc(node.container || 'no container')}</small></div>
        ${statusPill(node)}
      </header>
      <div class="acms-node-meta">
        <span>${esc(containerLine)}</span>
        <span class="acms-mono${restartTone}">restarts ${container.restart_count ?? 0}</span>
      </div>
      <div class="acms-node-metric">
        <b>${stats.cpu_percent == null ? '—' : stats.cpu_percent + '%'}</b><span>cpu</span>
        <b>${stats.mem_used_mb == null ? '—' : fmtVal(stats.mem_used_mb, 'MB', 0)}</b><span>mem</span>
        <span class="acms-mono">${node.checks?.total ?? 0} ${node.checks?.total === 1 ? 'check' : 'checks'}${failing ? ' · ' + failing + ' failing' : ''}</span>
      </div>
      ${spark(cpuSeries, node.name + ' cpu')}
      <footer class="acms-node-foot">
        <span class="acms-mono">${node.required === false ? 'optional' : 'required'}</span>
        <span class="acms-mono">${node.last_probe_ms ? rel(node.last_probe_ms) : 'not checked'}</span>
      </footer>
    </a>`;
  }

  function drawClusterCards() {
    const host = document.getElementById('acmsNodes');
    if (!host || !state.cluster) return;
    const nodes = state.cluster.nodes || [];
    host.innerHTML = nodes.length ? nodes.map(nodeCard).join('')
      : '<div class="acms-empty">No nodes declared.</div>';
    const deps = (state.cluster.dependencies || []).filter(d => (d.depends_on || []).length);
    const depHost = document.getElementById('acmsDeps');
    if (depHost) {
      depHost.innerHTML = deps.length
        ? deps.map(d => `${esc(d.name)} → ${d.depends_on.map(esc).join(', ')}`).join(' · ')
        : 'No declared dependencies.';
    }
  }

  function drawClusterHero() {
    const host = document.getElementById('acmsNow');
    if (!host || !state.cluster) return;
    const c = state.cluster;
    const nodes = c.nodes || [];
    const required = nodes.filter(n => n.required !== false && n.enabled !== false);
    const counts = c.counts?.required || {};
    const up = counts.up || 0;
    const attention = c.attention || [];
    const worst = attention.find(i => i.severity === 'down') || attention[0];
    const parts = [];
    if (counts.degraded) parts.push(`${counts.degraded} degraded`);
    if (counts.down) parts.push(`${counts.down} down`);
    if (counts.unknown) parts.push(`${counts.unknown} unknown`);
    const optionals = nodes.filter(n => n.required === false && n.status !== 'up');
    const optionalLine = optionals.length
      ? ` · optional ${optionals.map(n => `${esc(n.name)} ${esc(n.status)}`).join(', ')}` : '';
    const worstHref = worst
      ? (worst.entity_type === 'node'
        ? '#nodes/' + encodeURIComponent(worst.target_id)
        : (worst.caused_by_node ? '#nodes/' + encodeURIComponent(worst.caused_by_node)
          : '#targets/' + encodeURIComponent(worst.target_id)))
      : '';
    host.innerHTML = `<section class="acms-now${worst ? ' is-attention' : ''}">
      <div class="acms-now-kicker">Posture · cluster</div>
      <p class="acms-now-line"><b>${up} of ${required.length} required nodes healthy</b>${parts.length ? `<span> · ${esc(parts.join(' · '))}</span>` : '<span> · the cluster is whole</span>'}${optionalLine}</p>
      <p class="acms-now-sub">Docker view <b>${c.docker?.available ? 'available' : 'unavailable'}</b>
        · ${(c.docker?.containers || []).length} containers visible
        · checked ${rel(c.checked_ms)}${c.suppressed ? ` · ${c.suppressed} check incident${c.suppressed === 1 ? '' : 's'} collapsed under nodes` : ''}</p>
      ${worst ? `<p class="acms-now-alert">${icon('alert-triangle', 12)} <b>${esc(worst.target_name)}</b> is ${esc(worst.severity)} — ${esc(worst.error || worst.title)}
        · <a href="${worstHref}">root cause →</a></p>` : ''}
      <div class="acms-now-actions">
        <button type="button" class="acms-btn primary" id="acmsCheckAll">Check cluster</button>
        <button type="button" class="acms-btn" id="acmsProbeAll">Probe all checks</button>
        ${attention.length ? `<a class="acms-btn" href="#incidents">${attention.length} open incident${attention.length === 1 ? '' : 's'}</a>` : ''}
      </div>
    </section>`;
    document.getElementById('acmsCheckAll')?.addEventListener('click', checkAll);
    document.getElementById('acmsProbeAll')?.addEventListener('click', probeAll);
  }

  function drawClusterStats() {
    const host = document.getElementById('acmsStats');
    if (!host || !state.cluster) return;
    const c = state.cluster;
    const required = c.counts?.required || {};
    const latest = state.metrics?.latest || {};
    const availability = state.self?.availability_today;
    host.innerHTML = stats([
      [required.up ?? 0, 'nodes up', ''],
      [required.degraded ?? 0, 'degraded', required.degraded ? 'warn' : ''],
      [required.down ?? 0, 'down', required.down ? 'bad' : ''],
      [availability == null ? '—' : availability + '%', 'checks today', ''],
      [latest['disk.root.free_gb'] == null ? '—' : Number(latest['disk.root.free_gb']).toFixed(1) + ' GB', 'disk free', ''],
    ]);
  }

  function drawClusterAttention() {
    const host = document.getElementById('acmsAttention');
    if (!host || !state.cluster) return;
    const attention = state.cluster.attention || [];
    host.innerHTML = feed(attention.slice(0, 8), (i) => {
      const href = i.entity_type === 'node'
        ? `#nodes/${encodeURIComponent(i.target_id)}`
        : `#targets/${encodeURIComponent(i.target_id)}`;
      return `<a href="${href}">
        <span class="acms-dot ${i.severity === 'down' ? 'bad' : 'warn'}"></span>
        <span><b>${esc(i.target_name)}</b><small>${esc(i.error || i.last_error || i.title)}</small></span>
        <time>${rel(Date.parse(i.last_seen || i.opened_at))}</time></a>`;
    }, 'Nothing is failing.');
  }

  async function loadCluster() {
    const [cluster, self, metrics] = await Promise.all([
      api('api/cluster'), api('api/self'), api('api/metrics'),
    ]);
    state.cluster = cluster; state.self = self; state.metrics = metrics;
    const side = document.getElementById('acmsLive');
    if (side) side.outerHTML = live(self.monitor ? 'monitor running' : 'monitor stopped', !!self.monitor);
    const updated = document.getElementById('acmsUpdated');
    if (updated) updated.textContent = 'node check ' + rel(self.last_node_check_ms);
    drawClusterHero(); drawClusterStats();
    drawCharts('acmsCharts', ['cpu.percent', 'mem.percent', 'disk.root.percent']);
    drawNodesAndPanel();
  }

  function drawNodesAndPanel() {
    drawClusterCards();
    const dockerHost = document.getElementById('acmsDocker');
    if (!dockerHost || !state.cluster) return;
    const c = state.cluster;
    const declared = new Set((c.nodes || []).map(n => n.container).filter(Boolean));
    const seen = (c.docker?.containers || []).map(x => x.name);
    const unmanaged = seen.filter(name => !declared.has(name));
    dockerHost.innerHTML = `<div class="acms-facts">
      <div class="acms-fact"><span class="acms-dt">engine</span><span class="acms-dd">${c.docker?.available ? 'read-only view' : 'unavailable'}</span></div>
      <div class="acms-fact"><span class="acms-dt">socket</span><span class="acms-dd acms-mono">${esc(c.docker?.socket || '—')}</span></div>
      <div class="acms-fact"><span class="acms-dt">declared</span><span class="acms-dd">${(c.nodes || []).filter(n => n.container).length} containers</span></div>
      <div class="acms-fact"><span class="acms-dt">unmanaged</span><span class="acms-dd">${unmanaged.length ? unmanaged.length + ' ignored: ' + esc(unmanaged.slice(0, 6).join(', ')) : 'none'}</span></div>
      <div class="acms-fact"><span class="acms-dt">reason</span><span class="acms-dd">${esc(c.docker?.reason || '—')}</span></div>
      <p class="acms-deps-note">${esc(c.docker?.available
        ? 'ACMS reads container state and stats only; environment variables are never read.'
        : 'Without the socket the cluster falls back to service checks: containers are invisible.')}</p>
    </div>`;
  }

  function renderCluster() {
    return `<div class="acms-page">${masthead('Overview', 'Cluster',
      'The declared cluster — containers and the services inside them. One root cause reads as one incident.',
      '<span id="acmsLive"></span><span class="acms-asof" id="acmsUpdated">—</span>')}
      <div id="acmsNow"></div>
      <div id="acmsStats"></div>
      <div class="acms-node-grid" id="acmsNodes"><div class="acms-empty">Loading nodes…</div></div>
      <div class="acms-deps" id="acmsDeps">—</div>
      <div class="acms-charts" id="acmsCharts"></div>
      <div class="acms-grid">
        ${panel('Needs attention', 'root causes · suppressed checks collapsed', '<div id="acmsAttention" class="acms-feed acms-pbody"><div class="acms-empty">Loading…</div></div>')}
        ${panel('Docker plane', 'read-only · declared members', '<div id="acmsDocker" class="acms-pbody"><div class="acms-empty">Loading…</div></div>')}
      </div>
    </div>`;
  }

  // ── node detail ──────────────────────────────────────────────────────
  function nodeSeriesCharts(node) {
    const series = node.series || [];
    const cpu = series.map(p => [p.ts, p.cpu]).filter(p => p[1] != null);
    const mem = series.map(p => [p.ts, p.mem]).filter(p => p[1] != null);
    const lastCpu = cpu.length ? cpu[cpu.length - 1][1] : null;
    const lastMem = mem.length ? mem[mem.length - 1][1] : null;
    return `<div class="acms-charts">
      <article class="acms-chart"><div class="acms-chart-head"><h3>CPU</h3><span class="acms-mono">1h</span></div>
        <div class="acms-chart-value">${lastCpu == null ? '—' : Number(lastCpu).toFixed(1) + '%'}</div>
        ${spark(cpu, node.name + ' cpu')}</article>
      <article class="acms-chart"><div class="acms-chart-head"><h3>Memory</h3><span class="acms-mono">1h</span></div>
        <div class="acms-chart-value">${lastMem == null ? '—' : fmtVal(lastMem, 'MB', 0)}</div>
        ${spark(mem, node.name + ' memory')}</article>
      <article class="acms-chart"><div class="acms-chart-head"><h3>Restarts</h3><span class="acms-mono">total</span></div>
        <div class="acms-chart-value">${node.container_state?.restart_count ?? 0}</div>
        <div class="acms-chart-foot"><span>image</span><span>${esc(node.container_state?.image || '—')}</span></div></article>
    </div>`;
  }

  function drawNode() {
    const host = document.getElementById('acmsDetail');
    if (!host || !state.node) return;
    const n = state.node;
    const container = n.container_state || {};
    const checks = n.checks || [];
    const incidents = n.incidents || [];
    host.innerHTML = `<div class="acms-panel">
      <div class="acms-phead"><div><h2>${esc(n.name)}</h2>
        <span class="acms-muted">${esc(roleLabel(n.role))} · ${esc(n.container || 'no container')} · ${esc(n.id)}</span></div>${statusPill(n)}</div>
      <div class="acms-pbody"><div class="acms-actions">
        <button type="button" class="acms-btn primary" id="acmsNodeCheck">Check now</button>
        <button type="button" class="acms-btn" id="acmsNodeToggle">${n.enabled === false ? 'Enable' : 'Pause'}</button>
        <button type="button" class="acms-btn" id="acmsNodeRequired">${n.required === false ? 'Mark required' : 'Mark optional'}</button>
      </div></div>
      <div class="acms-pbody"><div class="acms-facts">
        <div class="acms-fact"><span class="acms-dt">description</span><span class="acms-dd">${esc(n.description || '—')}</span></div>
        <div class="acms-fact"><span class="acms-dt">container</span><span class="acms-dd">${esc(container.status || (n.container ? 'unknown' : 'host service'))}${container.health ? ' · ' + esc(container.health) : ''}</span></div>
        <div class="acms-fact"><span class="acms-dt">image</span><span class="acms-dd acms-mono">${esc(container.image || '—')} ${container.image_id ? '<span class="acms-muted">' + esc(container.image_id) + '</span>' : ''}</span></div>
        <div class="acms-fact"><span class="acms-dt">restarts</span><span class="acms-dd">${container.restart_count ?? '—'}</span></div>
        <div class="acms-fact"><span class="acms-dt">started</span><span class="acms-dd">${container.started_at ? fmt(container.started_at) : '—'}</span></div>
        <div class="acms-fact"><span class="acms-dt">exit</span><span class="acms-dd">${container.exit_code == null ? '—' : esc(container.exit_code)} ${esc(container.error || '')}</span></div>
        <div class="acms-fact"><span class="acms-dt">depends on</span><span class="acms-dd">${(n.depends_on || []).length ? n.depends_on.map(d => `<a class="acms-task" href="#nodes/${encodeURIComponent(d)}">${esc(d)}</a>`).join(', ') : '—'}</span></div>
        <div class="acms-fact"><span class="acms-dt">own health</span><span class="acms-dd">${esc(n.own_status || 'unknown')} <span class="acms-muted">(container + dependencies)</span></span></div>
        <div class="acms-fact"><span class="acms-dt">last checked</span><span class="acms-dd">${n.last_probe_ms ? rel(n.last_probe_ms) : 'never'}</span></div>
        <div class="acms-fact"><span class="acms-dt">error</span><span class="acms-dd">${esc(n.last_error || '—')}</span></div>
        <div class="acms-fact"><span class="acms-dt">required</span><span class="acms-dd">${n.required === false ? 'no — excluded from posture' : 'yes'}</span></div>
      </div></div>
      ${nodeSeriesCharts(n)}
      <div class="acms-pbody">
        <h2 class="acms-subhead">Checks on this node</h2>
        ${table(['Check', 'Kind', 'Status', 'Latency', 'Checked'],
          checks.map(t => `<tr><td><a class="acms-task" href="#targets/${encodeURIComponent(t.id)}">${esc(t.name)}</a>
            <small class="acms-muted d-block">${esc(t.id)}</small></td>
            <td class="acms-muted">${esc(t.kind)}</td><td>${statusPill(t)}</td>
            <td class="acms-mono">${t.last_latency_ms == null ? '—' : t.last_latency_ms + 'ms'}</td>
            <td class="acms-muted">${t.last_probe_ms ? rel(t.last_probe_ms) : 'never'}</td></tr>`),
          'No checks are bound to this node.')}
      </div>
      <div class="acms-pbody">
        <h2 class="acms-subhead">Node checks</h2>
        ${table(['When', 'Status', 'Checks', 'Detail'],
          (n.probes || []).slice(0, 30).map(p => `<tr><td class="acms-muted">${fmt(p.ts)}</td>
            <td><span class="acms-pill"><span class="acms-dot ${dotClass(p.status)}"></span>${esc(p.status)}</span></td>
            <td class="acms-mono">${esc(JSON.stringify((p.detail || {}).service || {}))}</td>
            <td class="acms-muted">${esc(p.error || (p.detail || {}).container_reason || '—')}</td></tr>`),
          'No node checks recorded yet.')}
      </div>
      <div class="acms-pbody">
        <h2 class="acms-subhead">Incidents</h2>
        ${table(['Opened', 'Severity', 'State', 'Caused by', 'Error'],
          incidents.map(i => `<tr><td class="acms-muted">${fmt(i.opened_at)}</td>
            <td>${sevBadge(i.severity)}</td>
            <td class="acms-muted">${esc(i.state)}${i.suppressed ? ' · suppressed' : ''}</td>
            <td class="acms-mono">${esc(i.caused_by || '—')}</td>
            <td class="acms-muted">${esc(i.error || i.last_error || '—')}</td></tr>`),
          'No incidents for this node.')}
      </div>
      <div class="acms-pbody">
        <h2 class="acms-subhead">Audit</h2>
        ${table(['When', 'Action', 'Summary'],
          (n.audit || []).map(a => `<tr><td class="acms-muted">${fmt(a.ts)}</td>
            <td class="acms-muted">${esc(a.action)}</td><td>${esc(a.summary)}</td></tr>`),
          'No audit records for this node.')}
      </div>
    </div>`;
    document.getElementById('acmsNodeCheck')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const res = await post(`api/nodes/${encodeURIComponent(n.id)}/check`);
        toast(`${res.node.name}: ${res.node.status}`);
        load();
      } catch (err) { toast(err.message); e.target.disabled = false; }
    });
    document.getElementById('acmsNodeToggle')?.addEventListener('click', async () => {
      try { await patch(`api/nodes/${encodeURIComponent(n.id)}`, { enabled: n.enabled === false }); load(); }
      catch (err) { toast(err.message); }
    });
    document.getElementById('acmsNodeRequired')?.addEventListener('click', async () => {
      try { await patch(`api/nodes/${encodeURIComponent(n.id)}`, { required: n.required === false }); load(); }
      catch (err) { toast(err.message); }
    });
  }

  async function loadNode(id) {
    state.node = await api(`api/nodes/${encodeURIComponent(id)}`);
    drawNode();
  }

  function renderNode() {
    return `<div class="acms-page">
      <a class="acms-back" href="#cluster">← Cluster</a>
      <div id="acmsDetail"><div class="acms-empty">Loading node…</div></div>
    </div>`;
  }

  async function checkAll() {
    try {
      const res = await post('api/cluster/check');
      toast(`Cluster checked — ${res.posture}`);
      setTimeout(load, 300);
    } catch (e) { toast(e.message); }
  }

  // ── resources ────────────────────────────────────────────────────────
  function renderResources() {
    const ranges = ['1h', '24h', '7d'].map(r =>
      `<button type="button" class="acms-range${state.range === r ? ' active' : ''}" data-range="${r}">${r}</button>`).join('');
    return `<div class="acms-page">${masthead('Instrument', 'Resources',
      'CPU, memory, disk, I/O and the container footprint. Host figures come from /proc; the container block reads the cgroup limit.',
      `<div class="acms-ranges">${ranges}</div>`)}
      <div id="acmsStats"></div>
      <div class="acms-charts" id="acmsCharts"></div>
      <div id="acmsDisks"></div>
      <div class="acms-grid">
        ${panel('Container', 'cgroup v2 · this process', '<div id="acmsContainer"><div class="acms-empty">Loading…</div></div>')}
        ${panel('Top processes', 'by resident memory', '<div id="acmsTop"><div class="acms-empty">Loading…</div></div>')}
      </div>
      ${panel('Monitor settings', 'sampling · retention', '<div id="acmsSettings"><div class="acms-empty">Loading…</div></div>')}
    </div>`;
  }

  function drawResources() {
    const res = state.resources || {};
    const latest = (state.metrics || {}).latest || {};
    const cpu = res.cpu || {};
    const mem = res.memory || {};
    const statsHost = document.getElementById('acmsStats');
    if (statsHost) statsHost.innerHTML = stats([
      [cpu.cores ?? '—', 'cores', ''],
      [res.load && res.load.length ? res.load[0].toFixed(2) : '—', 'load 1m', ''],
      [mem.percent == null ? '—' : mem.percent + '%', 'memory', mem.percent >= 85 ? 'warn' : ''],
      [res.container?.percent == null ? (latest['container.mem.used_mb'] == null ? '—' : fmtVal(latest['container.mem.used_mb'], 'MB', 0)) : res.container.percent + '%', 'container memory', ''],
      [res.processes ?? '—', 'processes', ''],
    ]);
    drawCharts('acmsCharts', RESOURCE_CHARTS);

    const diskHost = document.getElementById('acmsDisks');
    if (diskHost) {
      const rows = (res.disks || []).map(d => `<tr>
        <td class="acms-name"><b>${esc(d.alias)}</b><small class="acms-muted">${esc(d.path)}</small></td>
        <td class="acms-mono">${d.used_gb} / ${d.total_gb} GB</td>
        <td class="acms-mono">${d.free_gb} GB</td>
        <td class="acms-meter-col">${meter(d.percent, 85, 92)}</td>
        <td class="acms-mono ${d.percent >= 92 ? 'acms-danger' : d.percent >= 85 ? 'acms-warn' : ''}">${d.percent}%</td>
        <td class="acms-mono">${d.inode_percent == null ? '—' : d.inode_percent + '%'}</td>
      </tr>`);
      diskHost.innerHTML = panel('Filesystems', 'usage · inodes',
        table(['Mount', 'Used', 'Free', 'Usage', '%', 'Inodes'], rows, 'No filesystem readable.'));
    }

    const containerHost = document.getElementById('acmsContainer');
    if (containerHost) {
      const c = res.container || {};
      const rates = res.rates || {};
      containerHost.innerHTML = `<div class="acms-facts">
        <div class="acms-fact"><span class="acms-dt">memory</span><span class="acms-dd">${c.used_mb == null ? 'not delegated' : c.used_mb + ' MB' + (c.limit_mb ? ' of ' + c.limit_mb + ' MB' : '')}</span></div>
        <div class="acms-fact"><span class="acms-dt">share</span><span class="acms-dd">${c.percent == null ? '—' : c.percent + '%'}</span></div>
        <div class="acms-fact"><span class="acms-dt">disk read</span><span class="acms-dd">${fmtVal(rates['disk.read_mbps'], 'MB/s')}</span></div>
        <div class="acms-fact"><span class="acms-dt">disk write</span><span class="acms-dd">${fmtVal(rates['disk.write_mbps'], 'MB/s')}</span></div>
        <div class="acms-fact"><span class="acms-dt">net in</span><span class="acms-dd">${fmtVal(rates['net.rx_mbps'], 'MB/s')}</span></div>
        <div class="acms-fact"><span class="acms-dt">net out</span><span class="acms-dd">${fmtVal(rates['net.tx_mbps'], 'MB/s')}</span></div>
        <div class="acms-fact"><span class="acms-dt">uptime</span><span class="acms-dd">${res.uptime_s == null ? '—' : fmtDur(res.uptime_s * 1000)}</span></div>
        <div class="acms-fact"><span class="acms-dt">scope</span><span class="acms-dd">${esc(res.scope_note || '')}</span></div>
      </div>`;
    }

    const topHost = document.getElementById('acmsTop');
    if (topHost) {
      topHost.innerHTML = table(['Process', 'PID', 'RSS', 'CPU'],
        (res.top || []).map(p => `<tr><td>${esc(p.name)}<small class="acms-muted d-block">${esc(p.cmd || '')}</small></td>
          <td class="acms-mono">${p.pid}</td><td class="acms-mono">${p.rss_mb} MB</td>
          <td class="acms-mono">${p.cpu}%</td></tr>`), 'No process list available.');
    }

    const settingsHost = document.getElementById('acmsSettings');
    if (settingsHost) {
      settingsHost.innerHTML = `<div class="acms-pbody"><div class="acms-facts">
        <div class="acms-fact"><span class="acms-dt">sample</span><span class="acms-dd">every ${state.self?.sample_interval_s ?? '—'}s</span></div>
        <div class="acms-fact"><span class="acms-dt">node check</span><span class="acms-dd">every ${state.self?.node_interval_s ?? '—'}s</span></div>
        <div class="acms-fact"><span class="acms-dt">log retention</span><span class="acms-dd">${state.self?.log_retention_days ?? '—'} days</span></div>
        <div class="acms-fact"><span class="acms-dt">base url</span><span class="acms-dd acms-mono">${esc(state.self?.base_url || '—')}</span></div>
        <div class="acms-fact"><span class="acms-dt">storage</span><span class="acms-dd acms-mono">${esc(state.self?.storage?.db || '—')} · ${state.self?.storage?.docs ?? '—'} docs</span></div>
        <div class="acms-fact"><span class="acms-dt">collectors</span><span class="acms-dd">${state.self?.collectors?.psutil ? 'psutil' : 'unavailable'}</span></div>
      </div></div>`;
    }
  }

  async function ensureRange(keys) {
    if (state.range === '1h') return;
    await Promise.all(keys.map(async (key) => {
      const cacheKey = key + ':' + state.range;
      if (state.seriesCache[cacheKey]) return;
      const payload = await api(`api/metrics/${encodeURIComponent(key)}/series?range=${state.range}`);
      state.seriesCache[cacheKey] = payload.points || [];
    }));
  }

  async function loadResources() {
    const [resources, self, metrics] = await Promise.all([
      api('api/resources'), api('api/self'), api('api/metrics'),
    ]);
    state.resources = resources; state.self = self; state.metrics = metrics;
    await ensureRange(RESOURCE_CHARTS);
    drawResources();
  }

  function bindResourceRanges() {
    document.querySelectorAll('.acms-range[data-range]').forEach(btn =>
      btn.addEventListener('click', async () => {
        state.range = btn.dataset.range;
        document.querySelectorAll('.acms-range[data-range]').forEach(b =>
          b.classList.toggle('active', b.dataset.range === state.range));
        await ensureRange(RESOURCE_CHARTS);
        drawCharts('acmsCharts', RESOURCE_CHARTS);
      }));
  }

  // ── checks (targets) ─────────────────────────────────────────────────
  function renderTargets() {
    const kinds = ['http', 'tcp', 'couchdb', 'redis', 'filesystem', 'system', 'gauge']
      .map(k => `<option value="${k}">${k}</option>`).join('');
    return `<div class="acms-page">${masthead('Checks', 'Checks',
      'Every declared check: what it probes, which node it belongs to, and what it last found.',
      '<button type="button" class="acms-btn primary" id="acmsProbeAll">Probe all</button>')}
      <div id="acmsStats"></div>
      ${panel('Register', 'node · kind · interval', '<div id="acmsTargetList"><div class="acms-empty">Loading…</div></div>')}
      ${panel('Add a check', 'kind · spec · thresholds',
        `<form class="acms-pbody acms-form" id="acmsNewTarget">
          <div class="acms-field"><label for="acmsTName">Name</label><input id="acmsTName" name="name" required placeholder="Postgres"></div>
          <div class="acms-field"><label for="acmsTKind">Kind</label><select id="acmsTKind" name="kind">${kinds}</select></div>
          <div class="acms-field"><label for="acmsTGroup">Group</label><input id="acmsTGroup" name="group" value="Custom"></div>
          <div class="acms-field"><label for="acmsTInterval">Interval (s)</label><input id="acmsTInterval" name="interval" type="number" min="10" value="60"></div>
          <div class="acms-field wide"><label for="acmsTSpec">Spec (JSON)</label>
            <textarea id="acmsTSpec" name="spec">{"url": "/api/", "expect_status": 200}</textarea></div>
          <div class="acms-field wide"><label for="acmsTThresholds">Thresholds (JSON)</label>
            <textarea id="acmsTThresholds" name="thresholds">{"warn_latency_ms": 1500}</textarea></div>
          <div class="acms-actions wide"><button type="submit" class="acms-btn primary">Add check</button></div>
        </form>`)}
    </div>`;
  }

  function drawTargetList() {
    const host = document.getElementById('acmsTargetList');
    if (!host) return;
    const nodes = (state.cluster?.nodes || []);
    const nodeName = (id) => (nodes.find(n => n.id === id) || {}).name || id || '—';
    const filter = document.getElementById('acmsNodeFilter');
    const selected = filter ? filter.value : state.nodeFilter;
    const targets = (state.targets || []).filter(t => !selected || t.node === selected);
    const rows = targets.map(t => `<tr data-target="${esc(t.id)}">
      <td class="acms-name"><b>${esc(t.name)}</b><small class="acms-muted">${esc(t.id)}</small></td>
      <td class="acms-muted">${esc(nodeName(t.node))}</td>
      <td class="acms-muted">${esc(t.group || '—')}</td>
      <td class="acms-muted">${esc(t.kind)}</td>
      <td class="acms-mono">${t.interval_s}s</td>
      <td>${statusPill(t)}</td>
      <td class="acms-mono">${t.last_latency_ms == null ? '—' : t.last_latency_ms + 'ms'}</td>
      <td class="acms-muted">${t.last_probe_ms ? rel(t.last_probe_ms) : 'never'}</td>
      <td><button type="button" class="acms-btn sm" data-probe="${esc(t.id)}">Probe</button></td>
    </tr>`);
    host.innerHTML = `<div class="acms-toolbar">
        <label class="acms-mono" for="acmsNodeFilter">node</label>
        <select id="acmsNodeFilter" class="acms-select">
          <option value="">all nodes</option>
          ${nodes.map(n => `<option value="${esc(n.id)}"${selected === n.id ? ' selected' : ''}>${esc(n.name)}</option>`).join('')}
        </select>
      </div>` + table(['Check', 'Node', 'Group', 'Kind', 'Every', 'Status', 'Latency', 'Checked', ''],
        rows, 'No checks match.');
    const select = document.getElementById('acmsNodeFilter');
    select?.addEventListener('change', () => { state.nodeFilter = select.value; drawTargetList(); });
    host.querySelectorAll('tr[data-target]').forEach(tr => {
      tr.addEventListener('click', () => { location.hash = '#targets/' + encodeURIComponent(tr.dataset.target); });
    });
    host.querySelectorAll('[data-probe]').forEach(btn =>
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        btn.disabled = true;
        try {
          const res = await post(`api/targets/${encodeURIComponent(btn.dataset.probe)}/probe`);
          toast(`${res.target.name}: ${res.target.status}`);
          setTimeout(load, 400);
        } catch (err) { toast(err.message); }
        finally { btn.disabled = false; }
      }));
  }

  async function loadTargets() {
    const [self, targets, cluster] = await Promise.all([
      api('api/self'), api('api/targets'), api('api/cluster').catch(() => state.cluster),
    ]);
    state.self = self; state.targets = targets; state.cluster = cluster;
    const t = self.targets || {};
    const statsHost = document.getElementById('acmsStats');
    if (statsHost) statsHost.innerHTML = stats([
      [t.total ?? 0, 'checks', ''], [t.enabled ?? 0, 'enabled', ''],
      [t.degraded ?? 0, 'degraded', t.degraded ? 'warn' : ''],
      [t.down ?? 0, 'down', t.down ? 'bad' : ''],
      [self.incidents?.suppressed ?? 0, 'collapsed under nodes', ''],
    ]);
    drawTargetList();
  }

  function bindTargets() {
    document.getElementById('acmsProbeAll')?.addEventListener('click', probeAll);
    document.getElementById('acmsNewTarget')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const form = e.target;
      let spec = {};
      let thresholds = {};
      try {
        spec = JSON.parse(form.spec.value || '{}');
        thresholds = JSON.parse(form.thresholds.value || '{}');
      } catch (err) { return toast('Spec and thresholds must be valid JSON'); }
      try {
        await post('api/targets', {
          name: form.name.value, kind: form.kind.value, group: form.group.value,
          interval_s: Number(form.interval.value) || 60, spec, thresholds,
        });
        toast('Check added');
        load();
      } catch (err) { toast(err.message); }
    });
  }

  function renderTargetDetail() {
    return `<div class="acms-page">
      <a class="acms-back" href="#targets">← Checks</a>
      <div id="acmsDetail"><div class="acms-empty">Loading check…</div></div>
    </div>`;
  }

  function drawTargetDetail() {
    const host = document.getElementById('acmsDetail');
    if (!host || !state.targetDetail) return;
    const t = state.targetDetail;
    const probes = t.probes || [];
    const incidents = t.incidents || [];
    const availability = t.availability_today;
    const nodeName = (state.cluster?.nodes || []).find(n => n.id === t.node)?.name || t.node;
    host.innerHTML = `<div class="acms-panel">
      <div class="acms-phead"><div><h2>${esc(t.name)}</h2>
        <span class="acms-muted">${esc(t.id)} · ${esc(t.kind)} · ${esc(nodeName || '—')}</span></div>${statusPill(t)}</div>
      <div class="acms-pbody">
        <div class="acms-actions">
          <button type="button" class="acms-btn primary" id="acmsProbe">Probe now</button>
          <button type="button" class="acms-btn" id="acmsToggle">${t.enabled === false ? 'Enable' : 'Pause'}</button>
          <button type="button" class="acms-btn danger" id="acmsDelete">Delete</button>
        </div>
      </div>
      <div class="acms-pbody"><div class="acms-facts">
        <div class="acms-fact"><span class="acms-dt">node</span><span class="acms-dd">${t.node ? `<a class="acms-task" href="#nodes/${encodeURIComponent(t.node)}">${esc(nodeName)} →</a>` : '—'}</span></div>
        <div class="acms-fact"><span class="acms-dt">description</span><span class="acms-dd">${esc(t.description || '—')}</span></div>
        <div class="acms-fact"><span class="acms-dt">every</span><span class="acms-dd">${t.interval_s}s</span></div>
        <div class="acms-fact"><span class="acms-dt">status since</span><span class="acms-dd">${t.status_since ? fmt(t.status_since) : '—'}</span></div>
        <div class="acms-fact"><span class="acms-dt">last checked</span><span class="acms-dd">${t.last_probe_ms ? rel(t.last_probe_ms) : 'never'}</span></div>
        <div class="acms-fact"><span class="acms-dt">latency</span><span class="acms-dd">${t.last_latency_ms == null ? '—' : t.last_latency_ms + 'ms'}</span></div>
        <div class="acms-fact"><span class="acms-dt">today</span><span class="acms-dd">${availability == null ? '—' : availability + '% up'}</span></div>
        <div class="acms-fact"><span class="acms-dt">last error</span><span class="acms-dd">${esc(t.last_error || '—')}</span></div>
        <div class="acms-fact"><span class="acms-dt">spec</span><span class="acms-dd acms-mono">${esc(JSON.stringify(t.spec || {}))}</span></div>
        <div class="acms-fact"><span class="acms-dt">thresholds</span><span class="acms-dd acms-mono">${esc(JSON.stringify(t.thresholds || {}))}</span></div>
      </div></div>
      <div class="acms-pbody">
        ${table(['When', 'Status', 'Latency', 'Trigger', 'Detail'],
          probes.slice(0, 40).map(p => `<tr>
            <td class="acms-muted">${fmt(p.ts)}</td>
            <td><span class="acms-pill"><span class="acms-dot ${dotClass(p.status)}"></span>${esc(p.status)}</span></td>
            <td class="acms-mono">${p.latency_ms == null ? '—' : p.latency_ms + 'ms'}</td>
            <td class="acms-muted">${esc(p.triggered_by || '—')}</td>
            <td class="acms-muted">${esc(p.error || JSON.stringify(p.detail || {}).slice(0, 180))}</td></tr>`),
          'No probes recorded yet.')}
      </div>
      <div class="acms-pbody">
        <h2 class="acms-subhead">Incidents</h2>
        ${table(['Opened', 'Severity', 'State', 'Caused by', 'Error'],
          incidents.map(i => `<tr><td class="acms-muted">${fmt(i.opened_at)}</td>
            <td>${sevBadge(i.severity)}</td>
            <td class="acms-muted">${esc(i.state)}${i.suppressed ? ' · suppressed' : ''}</td>
            <td class="acms-mono">${esc(i.caused_by || '—')}</td>
            <td class="acms-muted">${esc(i.error || i.last_error || '—')}</td></tr>`), 'No incidents for this check.')}
      </div>
    </div>`;
    document.getElementById('acmsProbe')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const res = await post(`api/targets/${encodeURIComponent(t.id)}/probe`);
        toast(`${res.target.name}: ${res.target.status}`);
        load();
      } catch (err) { toast(err.message); e.target.disabled = false; }
    });
    document.getElementById('acmsToggle')?.addEventListener('click', async () => {
      try { await patch(`api/targets/${encodeURIComponent(t.id)}`, { enabled: t.enabled === false }); load(); }
      catch (err) { toast(err.message); }
    });
    document.getElementById('acmsDelete')?.addEventListener('click', async () => {
      const ok = await (window.AUTOREGIA?.confirmDialog?.({ title: 'Delete check?', message: `Remove "${t.name}" and stop probing it. Its history stays.`, confirmText: 'Delete' }) || Promise.resolve(false));
      if (!ok) return;
      try {
        await api(`api/targets/${encodeURIComponent(t.id)}`, { method: 'DELETE' });
        toast('Check deleted');
        location.hash = '#targets';
      } catch (err) { toast(err.message); }
    });
  }

  async function loadTargetDetail(id) {
    state.targetDetail = await api(`api/targets/${encodeURIComponent(id)}`);
    if (!state.cluster) state.cluster = await api('api/cluster').catch(() => null);
    drawTargetDetail();
  }

  // ── incidents ────────────────────────────────────────────────────────
  function renderIncidents() {
    return `<div class="acms-page">${masthead('Checks', 'Incidents',
      'Opened when a node or check crosses a threshold, resolved when it recovers. A failing check under a failing node is collapsed, not repeated.',
      `<div class="acms-ranges">
        <button type="button" class="acms-range${state.incidentFilter === 'open' ? ' active' : ''}" data-state="open">open</button>
        <button type="button" class="acms-range${state.incidentFilter === 'all' ? ' active' : ''}" data-state="all">all</button>
      </div>`)}
      <div id="acmsIncidents"><div class="acms-empty">Loading…</div></div>
    </div>`;
  }

  function drawIncidents() {
    const host = document.getElementById('acmsIncidents');
    if (!host) return;
    const rows = (state.incidents || []).map(i => `<tr class="${i.suppressed ? 'acms-row-suppressed' : ''}">
      <td class="acms-name"><b>${esc(i.target_name)}</b>
        <small class="acms-muted">${esc(i.entity_type === 'node' ? 'node' : (i.group || 'check'))}</small></td>
      <td>${sevBadge(i.severity)}</td>
      <td class="acms-muted">${esc(i.state)}${i.acked_at ? ' · acked' : ''}${i.suppressed ? ' · suppressed' : ''}</td>
      <td class="acms-mono">${i.caused_by_node ? `<a class="acms-task" href="#nodes/${encodeURIComponent(i.caused_by_node)}">${esc(i.caused_by_node)}</a>` : '—'}</td>
      <td class="acms-muted">${esc(i.error || i.last_error || i.title)}</td>
      <td class="acms-mono">${i.occurrences || 1}</td>
      <td class="acms-muted">${fmt(i.opened_at)}</td>
      <td class="acms-mono">${fmtDur(i.duration_ms)}</td>
      <td><button type="button" class="acms-btn sm" data-ack="${esc(i.id)}"${i.acked_at || i.state !== 'open' ? ' disabled' : ''}>Acknowledge</button></td>
    </tr>`);
    host.innerHTML = panel('Register', state.incidentFilter === 'open' ? 'root causes only' : 'last 100 · including suppressed',
      table(['Target', 'Severity', 'State', 'Caused by', 'Detail', 'Hits', 'Opened', 'Duration', ''], rows,
        'No incidents recorded.'));
    host.querySelectorAll('[data-ack]').forEach(btn =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await post(`api/incidents/${encodeURIComponent(btn.dataset.ack)}/ack`);
          toast('Incident acknowledged');
          load();
        } catch (err) { toast(err.message); btn.disabled = false; }
      }));
  }

  async function loadIncidents() {
    const flag = state.incidentFilter === 'all' ? '&include_suppressed=1' : '';
    state.incidents = await api(`api/incidents?state=${state.incidentFilter}&limit=100${flag}`);
    drawIncidents();
  }

  function bindIncidentTabs() {
    document.querySelectorAll('[data-state]').forEach(btn =>
      btn.addEventListener('click', () => {
        state.incidentFilter = btn.dataset.state;
        load();
      }));
  }

  // ── audit ────────────────────────────────────────────────────────────
  function renderAudit() {
    return `<div class="acms-page">${masthead('System', 'Audit',
      'Every mutation of the monitor’s own state: nodes, checks, incidents, settings.')}
      <div id="acmsAudit"><div class="acms-empty">Loading…</div></div>
    </div>`;
  }

  async function loadAudit() {
    state.audit = await api('api/audit?limit=200');
    const host = document.getElementById('acmsAudit');
    if (!host) return;
    host.innerHTML = panel('Trail', 'newest first', table(['When', 'Action', 'Entity', 'Summary'],
      state.audit.map(a => `<tr><td class="acms-muted">${fmt(a.ts)}</td>
        <td class="acms-muted">${esc(a.action)}</td>
        <td class="acms-mono">${esc(a.entity_type)} · ${esc(a.entity_id)}</td>
        <td>${esc(a.summary)}</td></tr>`), 'No audit records yet.'));
  }

  // ── docs ─────────────────────────────────────────────────────────────
  function renderDocs() {
    return `<div class="acms-page">${masthead('Reference · How to use', 'Documentation',
      'The cluster model, what is measured, and how a node becomes an incident.')}
      <div class="acms-doc">
        <h2>The cluster is declared</h2>
        <p>ACMS observes a <strong>declared</strong> set of nodes: Autoregia, CouchDB, Redis, Nitter (with its Redis) and Redlib. Other containers on the host are deliberately ignored. A node is a container plus the checks that belong to it plus the nodes it depends on.</p>
        <h2>Two planes, one verdict</h2>
        <p>The <strong>Docker plane</strong> reads container state and stats — running, healthy, restart count, CPU, memory — through a read-only socket. The <strong>service plane</strong> probes what each node actually does. Every <code>node_interval_s</code> the three inputs combine: the container, the worst of its checks, and its dependencies. A node with no container (a host service) is judged by its checks alone.</p>
        <h2>One root cause, one incident</h2>
        <p>When a node opens an incident, its failing checks are <em>collapsed</em> under it with <code>caused_by</code>: they stay in the node detail and audit but do not raise their own alarm. A down dependency <em>degrades</em> its dependents — nitter without its Redis is degraded, not failed. That is the whole point of cluster monitoring: the register shows causes, not symptoms.</p>
        <h2>Scopes</h2>
        <p>Inside a container <code>/proc</code> describes the <em>host</em>; the cgroup block describes this process. Container stats come from Docker itself. The three are labelled apart because conflating them is how dashboards lie.</p>
        <h2>Check kinds</h2>
        <table>
          <tr><th>Kind</th><th>Answers</th></tr>
          <tr><td><code>http</code></td><td>Url reachable, status in the expected set, optional JSON pointer assertion.</td></tr>
          <tr><td><code>system</code></td><td>An HTTP probe plus declared expectations on the body — e.g. the scheduler is ticking and nothing failed.</td></tr>
          <tr><td><code>tcp</code></td><td>Host:port accepts a connection.</td></tr>
          <tr><td><code>couchdb</code></td><td>CouchDB is up and the listed databases exist; doc count and on-disk size.</td></tr>
          <tr><td><code>redis</code></td><td>Redis answers; memory, clients, queue depths.</td></tr>
          <tr><td><code>filesystem</code></td><td>Path exists, is writable when asked, free space above threshold.</td></tr>
          <tr><td><code>gauge</code></td><td>Binds a sampled metric to the status machine — how disk and memory become incidents.</td></tr>
        </table>
        <h2>Status and damping</h2>
        <p>Up, degraded, down, unknown. Failures need <code>failure_threshold</code> consecutive readings to move a healthy check to down; recoveries need <code>recovery_threshold</code> to move it back. Degraded applies at once — a threshold breach is not a flap.</p>
        <h2>Retention</h2>
        <p>Fine-grained series live in memory for an hour; each completed minute then folds into one CouchDB document per metric per hour (average, min, max), kept seven days. Raw probes are kept per entity, and incidents are durable. A monitor sharing the disk it watches must not be the reason that disk fills.</p>
        <h2>Read-only</h2>
        <p>Probes are HTTP GETs, TCP connects, CouchDB/Redis reads and <code>/proc</code> reads. The Docker view lists containers and reads stats; it never reads environment variables and never starts, stops or restarts anything. Writes go only to the <code>acms</code> database.</p>
      </div>
    </div>`;
  }

  function renderAbout() {
    return `<div class="acms-page">${masthead('Reference · Context', 'About',
      'ACMS — the Autoregia Cluster Monitoring System.')}
      <div class="acms-doc">
        <h2>Where it sits</h2>
        <p>ACMS is a tool of the Agent Toolbox Ecosystem, at <code>/ate/tool/acms/</code>. It is the observability surface of the PVSM: the place where “is the cluster actually working?” has a durable answer instead of a guess.</p>
        <h2>What it is not</h2>
        <p>Not a control loop — <a href="/loop/">The Loop</a> composes the meaning of the whole system, ACMS only reports what the substrate is doing. Not an orchestrator: it never restarts, stops or reconfigures a container. Not a log store: probe evidence, container samples and hourly rollups, not a log search engine.</p>
        <h2>Read-only posture</h2>
        <p>The Docker socket is mounted read-only. ACMS reads container state (status, health, restarts, image, uptime) and stats (CPU, memory, network, pids) for the declared members only. Environment variables are never read. The only writes go to ACMS’s own database.</p>
      </div>
    </div>`;
  }

  // ── router ───────────────────────────────────────────────────────────
  async function load() {
    const { base, id } = parse();
    setActive(base);
    try {
      if (base === 'resources') {
        content().innerHTML = renderResources();
        bindResourceRanges();
        await loadResources();
      } else if (base === 'nodes' && id) {
        content().innerHTML = renderNode();
        await loadNode(id);
      } else if (base === 'targets' && id) {
        content().innerHTML = renderTargetDetail();
        await loadTargetDetail(id);
      } else if (base === 'targets') {
        content().innerHTML = renderTargets();
        bindTargets();
        await loadTargets();
      } else if (base === 'incidents') {
        content().innerHTML = renderIncidents();
        bindIncidentTabs();
        await loadIncidents();
      } else if (base === 'audit') {
        content().innerHTML = renderAudit();
        await loadAudit();
      } else if (base === 'documentation') content().innerHTML = renderDocs();
      else if (base === 'about') content().innerHTML = renderAbout();
      else {
        content().innerHTML = renderCluster();
        await loadCluster();
      }
    } catch (e) {
      content().innerHTML = `<div class="acms-page"><div class="acms-empty">ACMS unavailable — ${esc(e.message)}</div></div>`;
    }
  }

  async function refresh() {
    if (document.hidden || state.paletteOpen) return;
    const active = document.activeElement;
    if (active && content().contains(active) && active !== document.body) return;
    const { base, id } = parse();
    try {
      if (base === 'cluster') await loadCluster();
      else if (base === 'resources') await loadResources();
      else if (base === 'nodes' && id) await loadNode(id);
      else if (base === 'targets' && id) await loadTargetDetail(id);
      else if (base === 'targets') await loadTargets();
      else if (base === 'incidents') await loadIncidents();
      else if (base === 'audit') await loadAudit();
    } catch (_) { /* keep the last good reading */ }
  }

  // ── command palette ──────────────────────────────────────────────────
  function buildCommands() {
    const nav = [
      ['Cluster', 'network', () => { location.hash = '#cluster'; }],
      ['Resources', 'cpu', () => { location.hash = '#resources'; }],
      ['Checks', 'target', () => { location.hash = '#targets'; }],
      ['Incidents', 'alert-triangle', () => { location.hash = '#incidents'; }],
      ['Audit', 'history', () => { location.hash = '#audit'; }],
      ['Documentation', 'book-open', () => { location.hash = '#documentation'; }],
    ];
    const actions = [['Probe all checks', 'play', probeAll]];
    const nodes = [['Check cluster', 'activity', checkAll]];
    (state.cluster?.nodes || []).forEach(n => nodes.push([
      `Open ${n.name}`, 'server', () => { location.hash = '#nodes/' + encodeURIComponent(n.id); },
    ]));
    (state.targets || []).forEach(t => actions.push([
      `Probe ${t.name}`, 'activity',
      async () => {
        try {
          const res = await post(`api/targets/${encodeURIComponent(t.id)}/probe`);
          toast(`${res.target.name}: ${res.target.status}`);
        } catch (err) { toast(err.message); }
      },
    ]));
    state.paletteCommands = [...nav, ...nodes, ...actions]
      .map(([label, iconName, run]) => ({ label, iconName, run }));
  }
  function renderPalette(query) {
    const list = document.getElementById('acmsPaletteList');
    const input = document.getElementById('acmsPaletteInput');
    if (!list) return;
    const needle = query.toLowerCase().trim();
    const rows = state.paletteCommands.filter(c => !needle || c.label.toLowerCase().includes(needle));
    state.paletteIndex = Math.min(state.paletteIndex, Math.max(0, rows.length - 1));
    list.innerHTML = rows.length ? rows.map((c, i) => `<div class="cmd-result-item${i === state.paletteIndex ? ' active' : ''}" role="option" id="acms-cmd-${i}" aria-selected="${i === state.paletteIndex ? 'true' : 'false'}" data-cmd="${state.paletteCommands.indexOf(c)}">
      <span class="cmd-result-icon">${icon(c.iconName, 16, '')}</span><div class="cmd-result-text"><div class="cmd-result-title">${esc(c.label)}</div></div></div>`).join('')
      : '<div class="cmd-group-label" role="presentation">No matching commands.</div>';
    if (input) {
      if (rows.length) input.setAttribute('aria-activedescendant', 'acms-cmd-' + state.paletteIndex);
      else input.removeAttribute('aria-activedescendant');
    }
  }
  function openPalette() {
    buildCommands();
    state.paletteInvoker = document.activeElement;
    state.paletteOpen = true;
    const overlay = document.getElementById('acmsPalette');
    overlay.classList.remove('hidden');
    const input = document.getElementById('acmsPaletteInput');
    input.value = '';
    input.setAttribute('aria-expanded', 'true');
    state.paletteIndex = 0;
    renderPalette('');
    input.focus();
  }
  function closePalette() {
    if (!state.paletteOpen) return;
    state.paletteOpen = false;
    const overlay = document.getElementById('acmsPalette');
    const input = document.getElementById('acmsPaletteInput');
    if (overlay) overlay.classList.add('hidden');
    if (input) { input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    const invoker = state.paletteInvoker;
    state.paletteInvoker = null;
    if (invoker && document.contains(invoker)) invoker.focus();
  }
  function runPalette(command) {
    if (!command) return;
    closePalette();
    command.run();
  }
  function bindPalette() {
    const overlay = document.getElementById('acmsPalette');
    const input = document.getElementById('acmsPaletteInput');
    if (!overlay || !input) return;
    overlay.addEventListener('click', (e) => { if (e.target === overlay) closePalette(); });
    input.addEventListener('input', () => { state.paletteIndex = 0; renderPalette(input.value); });
    input.addEventListener('keydown', (e) => {
      const rows = [...document.querySelectorAll('#acmsPaletteList [data-cmd]')];
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.paletteIndex = Math.min(state.paletteIndex + 1, rows.length - 1);
        renderPalette(input.value);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.paletteIndex = Math.max(state.paletteIndex - 1, 0);
        renderPalette(input.value);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        runPalette(state.paletteCommands[Number(rows[state.paletteIndex]?.dataset.cmd)]);
      } else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    });
    overlay.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cmd]');
      if (btn) runPalette(state.paletteCommands[Number(btn.dataset.cmd)]);
    });
  }

  async function probeAll() {
    try {
      const res = await post('api/probe-all');
      toast(`Probing ${res.queued} checks`);
      setTimeout(load, 1200);
    } catch (e) { toast(e.message); }
  }

  function start() {
    hydrateIcons();
    bindPalette();
    window.addEventListener('hashchange', () => { closePalette(); load(); });
    document.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        state.paletteOpen ? closePalette() : openPalette();
      } else if (e.key === 'Escape' && state.paletteOpen) closePalette();
    });
    load();
    setInterval(refresh, 5000);
  }

  return { start, load };
})();
document.addEventListener('DOMContentLoaded', () => ACMSApp.start());
