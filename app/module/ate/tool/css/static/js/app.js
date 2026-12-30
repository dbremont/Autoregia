window.CSSApp = (() => {
  const content = () => document.getElementById('cssContent');
  const esc = (s) => { const d = document.createElement('div'); d.textContent = s == null ? '' : String(s); return d.innerHTML; };
  const fmt = (iso) => iso ? iso.replace('T', ' ').replace('Z', '').slice(0, 19) : '—';
  const rel = (ms) => {
    if (!ms) return '—';
    const s = Math.round((Date.now() - ms) / 1000);
    if (s < 5) return 'just now';
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.floor(s / 60) + 'm ago';
    if (s < 86400) return Math.floor(s / 3600) + 'h ago';
    return Math.floor(s / 86400) + 'd ago';
  };
  const inFuture = (ms) => {
    if (!ms) return '—';
    const s = Math.round((ms - Date.now()) / 1000);
    if (s <= 0) return 'due';
    if (s < 60) return 'in ' + s + 's';
    if (s < 3600) return 'in ' + Math.floor(s / 60) + 'm';
    return 'in ' + Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  };
  const fmtDur = (ms) => ms == null ? '—' : (ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms');
  const startMs = (r) => r.started_ms || (r.started_at ? Date.parse(r.started_at) : 0);
  const statusPill = (status) => {
    const dot = status === 'completed' ? 'ok' : status === 'failed' ? 'bad' : status === 'running' ? 'warn' : '';
    return `<span class="css-pill"><span class="css-dot ${dot}"></span>${esc(status || 'never')}</span>`;
  };
  const NAME = { 'wos-poll-gen': 'WosPollGen', 'wos-sweep': 'WosPollGen', 'wos-ivs': 'WosIvs', 'wos-enrich': 'WosEnrich', 'wos-poll': 'WosPoll' };
  const displayName = (s) => NAME[s.id] || NAME[s.target] || s.name || s.id;
  const icon = (name, size = 16) => (window.AUTOREGIA && AUTOREGIA.icon)
    ? AUTOREGIA.icon(name, size, 'css-icon') : '';

  function hydrateIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach(el => {
      el.innerHTML = icon(el.dataset.icon, Number(el.dataset.size) || 16);
    });
  }

  let timer = null, schedulesCache = [], paletteOpen = false, runFilter = '';
  let paletteCommands = [], paletteIndex = 0, paletteInvoker = null;

  async function api(path, opts) {
    const r = await fetch(path, opts);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }

  function masthead(eyebrow, title, sub, side = '') {
    return `<header class="css-masthead"><div><span class="css-eyebrow">${esc(eyebrow)}</span>
      <h1>${esc(title)}</h1><p class="css-sub">${esc(sub)}</p></div>
      ${side ? `<div class="css-mast-side">${side}</div>` : ''}</header>`;
  }
  function stats(items) {
    return `<div class="css-stats">${items.map(([n, label]) => `<div class="css-stat"><b>${n}</b><span>${esc(label)}</span></div>`).join('')}</div>`;
  }
  function panel(title, cap, body, actions = '') {
    return `<section class="css-panel"><div class="css-phead"><h2>${esc(title)}</h2><span>${cap || ''}</span>${actions ? `<div class="css-actions">${actions}</div>` : ''}</div>${body}</section>`;
  }
  function table(headers, rows, empty = 'Nothing here.') {
    return `<div class="css-table-wrap"><table class="css-table"><thead><tr>${headers.map(h => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${rows.length ? rows.join('') : `<tr><td colspan="${headers.length}" class="css-empty">${esc(empty)}</td></tr>`}</tbody></table></div>`;
  }

  function parse() {
    const raw = location.hash.slice(1) || 'dashboard';
    let [base, id, tab, run] = raw.split('/');
    if (base === 'scheduler' || base === 'schedules') base = 'schedule';
    return { raw, base, id: id ? decodeURIComponent(id) : '',
             tab: tab || 'overview', run: run ? decodeURIComponent(run) : '' };
  }
  const cleanAudit = (text) => String(text || '')
    .replace(/\s*\((?:scheduler|manual|test|operator)\)\s*$/i, '').trim();

  function setActive(base) {
    document.querySelectorAll('.css-nav a').forEach(a => {
      const on = a.dataset.view === base;
      a.classList.toggle('active', on);
      if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
    });
  }

  function resultSummary(r) {
    const res = r.result || {};
    if (r.error) return 'error';
    if (res.scored !== undefined) return `scored ${res.scored} · pending ${res.pending ?? '—'}`;
    if (res.queued !== undefined) return `queued ${res.queued} · due ${res.due ?? '—'}`;
    if (res.skipped) return 'skipped · ' + res.skipped;
    if (res.ok === false) return 'not ok';
    if (res.task_id) return 'task ' + res.task_id;
    if (res.task && res.task.id) return 'task ' + res.task.id;
    return r.status === 'completed' ? 'ok' : (r.status || '—');
  }
  function taskHref(r) {
    const url = r.result && r.result.task_url;
    if (url) return url;
    const id = (r.result && r.result.task_id) || (r.result && r.result.task && r.result.task.id);
    return id ? `/ate/tool/ctes/#queue/${encodeURIComponent(id)}` : '';
  }
  function runLink(r) {
    const href = taskHref(r);
    return href ? `<a class="css-task" href="${href}" target="_blank" rel="noopener">task ↗</a>` : '<span class="css-muted">—</span>';
  }
  function rowKey(tr, id) {
    tr.setAttribute('tabindex', '0');
    tr.setAttribute('role', 'link');
    tr.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = '#schedule/' + encodeURIComponent(id); }
    });
    return tr;
  }
  function bindRows(host, selector, idAttr = 'schedule') {
    host.querySelectorAll(selector).forEach(tr => {
      const id = tr.dataset[idAttr];
      if (!id) return;
      tr.addEventListener('click', () => { location.hash = '#schedule/' + encodeURIComponent(id); });
      tr.setAttribute('tabindex', '0');
      tr.setAttribute('role', 'link');
      tr.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); location.hash = '#schedule/' + encodeURIComponent(id); }
      });
    });
  }

  function median(values) {
    const xs = values.filter(v => Number.isFinite(v)).sort((a, b) => a - b);
    if (!xs.length) return '—';
    const m = Math.floor(xs.length / 2);
    return xs.length % 2 ? xs[m] : Math.round((xs[m - 1] + xs[m]) / 2);
  }

  function renderDocs() {
    return `<div class="css-page">${masthead('Reference · How to use', 'Documentation', 'Schedule, run history, audit, and the scheduler lifecycle.')}
      <div class="css-doc">
        <h2>What this is</h2><p>CSS schedules recurring work. It does not execute the work: it submits a target, records the run, and links the result. Execution jobs run in CTES.</p>
        <h2>Schedule</h2><p>A schedule is a target plus an interval. Each schedule is enabled or paused and has one next-run timestamp. A run is recorded for every execution; audit records every schedule mutation and every run.</p>
        <h2>WOS schedules</h2><p><strong>WosPollGen</strong> generates a <code>wos-poll</code> CTES task for every due WOS source. <strong>WosIvs</strong> feeds unscored observation IDs to CTES in bounded chunks. <strong>WosEnrich</strong> feeds pending observation IDs for whitespace massage and link extraction into per-observation sidecars. One active projection at a time.</p>
        <h2>Runner</h2><p>The scheduler leases due schedules, runs one at a time, backs off failures, and retains the latest 200 runs. The CSS DB is <code>css</code>.</p>
        <h2>Visibility</h2><p>The dashboard is the live reading. <a href="#schedule">Schedule</a> is the register; open a schedule for its overview and run history, then open a run for its audit.</p>
      </div></div>`;
  }

  function renderAbout() {
    return `<div class="css-page">${masthead('Reference · Context', 'About', 'CSS — the Computation Scheduling System.')}
      <div class="css-doc">
        <h2>Where it sits</h2><p>CSS is the scheduling layer in the Agent Toolbox Ecosystem. It sits between the tools that need recurring work and CTES, which executes and journals the resulting tasks.</p>
        <h2>What it is not</h2><p>It is not a shell executor. Targets are registered code, not arbitrary commands. It is not an industrial workflow engine: there is no DAG, cron expression language, or distributed worker pool.</p>
        <h2>Relationship to CTES</h2><p>CSS decides <em>when</em>. CTES decides <em>how</em> and keeps the task lifecycle, run evidence and task-scoped audit. The two are complementary.</p>
      </div></div>`;
  }

  function renderDashboard() {
    return `<div class="css-page">${masthead('Overview', 'Schedule', 'What is due, what ran, and what needs attention.', '<span class="css-live"><span class="css-live-dot" id="cssLiveDot"></span><span id="cssLive">loading…</span></span><span class="css-asof" id="cssUpdated">—</span>')}
      <div id="cssNow"></div>
      <div id="cssStats"></div>
      <div class="css-grid">
        ${panel('Due next', 'soonest first', '<div id="cssNext" class="css-feed"><div class="css-empty">Loading…</div></div>')}
        ${panel('Needs attention', 'failures in the last day', '<div id="cssFailures" class="css-feed"><div class="css-empty">Loading…</div></div>')}
      </div>
      ${panel('Recent runs', 'newest first', '<div id="cssRecentRuns"><div class="css-empty">Loading…</div></div>')}
    </div>`;
  }

  function renderScheduler() {
    return `<div class="css-page">${masthead('System', 'Schedule', 'The register of recurring and manual work.', '<span class="css-live"><span class="css-live-dot" id="cssLiveDot"></span><span id="cssLive">loading…</span></span>')}
      <div id="cssStats"></div>
      ${panel('Schedule', 'target · interval · last run', '<div id="cssSchedules"><div class="css-empty">Loading…</div></div>')}
    </div>`;
  }

  function renderRunDetail(id, runId) {
    return `<div class="css-page">
      <a class="css-back" href="#schedule/${esc(id)}/runs">← Run history</a>
      <div id="cssRunDetail"><div class="css-empty">Loading run…</div></div>
    </div>`;
  }

  function renderDetail(id, tab) {
    return `<div class="css-page">
      <a class="css-back" href="#schedule">← Schedule</a>
      <div id="cssDetail"><div class="css-empty">Loading schedule…</div></div>
    </div>`;
  }

  function drawSchedules(schedules, runs) {
    const host = document.getElementById('cssSchedules');
    if (!host) return;
    const byId = {};
    (runs || []).forEach(r => { if (!byId[r.schedule_id]) byId[r.schedule_id] = r; });
    const rows = schedules.map(s => {
      const last = byId[s.id] || {};
      const own = (runs || []).filter(r => r.schedule_id === s.id);
      const done = own.filter(r => r.status === 'completed').length;
      const success = own.length ? `${done}/${own.length}` : '—';
      return `<tr data-schedule="${esc(s.id)}">
        <td class="css-name"><b>${esc(displayName(s))}</b><small class="css-muted">${esc(s.id)}</small></td>
        <td><span class="css-muted">${esc(s.target)}</span></td>
        <td><span class="css-muted">${s.enabled === false ? 'paused' : 'every ' + ((s.schedule || {}).every_s || '?') + 's'}</span></td>
        <td>${statusPill(s.last_status)}<div class="css-muted">${s.last_run_ms ? rel(s.last_run_ms) : 'never'}</div></td>
        <td class="css-muted">${s.enabled === false ? '—' : inFuture(s.next_run_ms)}</td>
        <td class="css-muted">${success}</td>
        <td class="css-muted">${esc(resultSummary(last))}</td>
      </tr>`;
    });
    host.innerHTML = table(['Schedule', 'Target', 'Every', 'Last', 'Next', 'Success', 'Last result'], rows, 'No schedules.');
    bindRows(host, 'tr[data-schedule]');
  }

  function drawDetail(s, tab) {
    const host = document.getElementById('cssDetail');
    if (!host) return;
    const runs = (s.runs || []).slice(0, 50);
    const audit = (s.audit || []).slice(0, 50);
    const last = runs[0] || {};
    const task = taskHref(last);
    const body = tab === 'runs'
      ? `<div class="css-pbody">${table(['Run', 'Status', 'Started', 'Duration', 'Audit'],
          runs.map(r => `<tr><td class="css-muted">${esc(r.id)}</td><td>${statusPill(r.status)}</td><td class="css-muted">${fmt(r.started_at)}</td><td class="css-muted">${fmtDur(r.duration_ms)}</td><td><a class="css-task" href="#schedule/${esc(s.id)}/runs/${esc(r.id)}">audit →</a></td></tr>`),
          'No runs yet.')}</div>`
      : `<div class="css-pbody"><dl class="css-facts">
        <div class="css-fact"><dt>target</dt><dd>${esc(displayName(s))} <span class="css-muted">${esc(s.target)}</span></dd></div>
        <div class="css-fact"><dt>schedule</dt><dd>${s.enabled === false ? 'paused' : 'every ' + ((s.schedule || {}).every_s || '?') + 's'}</dd></div>
        <div class="css-fact"><dt>last run</dt><dd>${s.last_run_ms ? rel(s.last_run_ms) : 'never'}</dd></div>
        <div class="css-fact"><dt>next run</dt><dd>${s.enabled === false ? '—' : inFuture(s.next_run_ms)}</dd></div>
        <div class="css-fact"><dt>last status</dt><dd>${statusPill(s.last_status)}</dd></div>
        <div class="css-fact"><dt>last result</dt><dd>${last.id ? esc(resultSummary(last)) : '—'} ${task ? `<a class="css-task" href="${task}" target="_blank" rel="noopener">task ↗</a>` : ''}</dd></div>
        <div class="css-fact"><dt>last error</dt><dd>${esc(s.last_error || '—')}</dd></div>
        <div class="css-fact"><dt>description</dt><dd>${esc(s.description || '—')}</dd></div>
      </dl></div>`;
    host.innerHTML = `<div class="css-panel">
      <div class="css-phead"><div><h2>${esc(displayName(s))}</h2><span class="css-muted">${esc(s.id)}</span></div><span>${statusPill(s.last_status)}</span></div>
      <div class="css-pbody"><div class="css-actions">
        <button type="button" class="css-btn primary" id="cssRunNow">Run now</button>
        <button type="button" class="css-btn" id="cssToggle">${s.enabled === false ? 'Enable' : 'Pause'}</button>
      </div></div>
      <div class="css-tabs"><a class="css-tab${tab === 'overview' ? ' active' : ''}" href="#schedule/${esc(s.id)}">Overview</a>
        <a class="css-tab${tab === 'runs' ? ' active' : ''}" href="#schedule/${esc(s.id)}/runs">Run history</a></div>
      ${body}</div>`;
    document.getElementById('cssRunNow')?.addEventListener('click', async () => {
      try { await api('api/schedules/' + encodeURIComponent(s.id) + '/run', { method: 'POST' }); window.AUTOREGIA?.toast?.('Run queued'); setTimeout(load, 400); }
      catch (e) { window.AUTOREGIA?.toast?.(e.message); }
    });
    document.getElementById('cssToggle')?.addEventListener('click', async () => {
      try { await api('api/schedules/' + encodeURIComponent(s.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: s.enabled === false }) }); load(); }
      catch (e) { window.AUTOREGIA?.toast?.(e.message); }
    });
  }

  function feed(rows, render, empty) {
    return rows.length ? rows.map(render).join('') : `<div class="css-empty">${esc(empty || 'Nothing here.')}</div>`;
  }

  async function loadDashboard() {
    const [self, schedules, runs, ivsCov] = await Promise.all([
      api('api/self'), api('api/schedules'), api('api/runs?limit=100'),
      api('/wos/api/ivs').catch(() => null),
    ]);
    schedulesCache = schedules;
    const now = Date.now();
    const dayAgo = now - 86400000;
    const runs24 = runs.filter(r => startMs(r) >= dayAgo);
    const failures24 = runs24.filter(r => r.status === 'failed');
    const completed24 = runs24.filter(r => r.status === 'completed');
    const durations = completed24.map(r => r.duration_ms).filter(Number.isFinite);
    const next = schedules.filter(s => s.enabled !== false).sort((a, b) => (a.next_run_ms || 0) - (b.next_run_ms || 0));
    const last = runs[0];
    const lastFail = failures24[0];
    const ivsPending = ivsCov ? ivsCov.pending : null;

    const statsHost = document.getElementById('cssStats');
    if (statsHost) statsHost.innerHTML = stats([
      [self.due ?? 0, 'due now'], [runs24.length, 'runs 24h'],
      [failures24.length, 'failures 24h'], [median(durations), 'median duration'],
      [ivsPending ?? '—', 'IVS pending'],
    ]);
    document.getElementById('cssLive').textContent = self.scheduler ? 'scheduler running' : 'scheduler stopped';
    document.getElementById('cssLiveDot')?.classList.toggle('ok', !!self.scheduler);
    document.getElementById('cssUpdated').textContent = 'tick ' + (self.last_tick_ms ? rel(self.last_tick_ms) : '—') + ' · view ' + new Date().toTimeString().slice(0, 8);

    const nowHost = document.getElementById('cssNow');
    if (nowHost) {
      const nextOne = next[0];
      nowHost.innerHTML = `<section class="css-now${lastFail ? ' is-attention' : ''}">
        <div class="css-now-kicker">Scheduler · now</div>
        <p class="css-now-line"><b>${self.scheduler ? 'Running' : 'Stopped'}</b>
          <span>${self.last_tick_ms ? 'last tick ' + rel(self.last_tick_ms) : 'no tick yet'}</span>
          <span>·</span>
          <span>${nextOne ? `next <b>${esc(displayName(nextOne))}</b> ${inFuture(nextOne.next_run_ms)}` : 'no enabled schedule'}</span></p>
        <p class="css-now-sub">${last ? `last run <b>${esc(displayName(last))}</b> ${statusPill(last.status)} ${rel(startMs(last))} · ${esc(resultSummary(last))}` : 'No runs recorded yet.'}</p>
        ${lastFail ? `<p class="css-now-alert">${icon('alert-triangle', 12)} <b>${esc(displayName(lastFail))}</b> failed ${rel(startMs(lastFail))} — ${esc(lastFail.error || 'see run history')} <a href="#schedule/${esc(lastFail.schedule_id)}/runs">open run history</a></p>` : ''}
        <div class="css-now-actions">
          ${nextOne ? `<a class="css-btn primary" href="#schedule/${esc(nextOne.id)}">Open ${esc(displayName(nextOne))}</a>` : ''}
          ${last ? `<a class="css-btn" href="#schedule/${esc(last.schedule_id)}/runs">Run history</a>` : ''}
          <a class="css-btn" href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">CTES queue ↗</a>
        </div>
      </section>`;
    }

    const nextHost = document.getElementById('cssNext');
    if (nextHost) nextHost.innerHTML = feed(next.slice(0, 6), s => `<a href="#schedule/${esc(s.id)}">
      <span class="css-dot ${s.last_status === 'failed' ? 'bad' : s.last_status === 'completed' ? 'ok' : ''}"></span>
      <span><b>${esc(displayName(s))}</b><small>${inFuture(s.next_run_ms)} · ${esc(s.target)} · ${esc(resultSummary(runs.find(r => r.schedule_id === s.id) || {}))}</small></span>
      <time>${s.last_run_ms ? rel(s.last_run_ms) : 'never'}</time></a>`, 'No enabled schedule.');

    const failHost = document.getElementById('cssFailures');
    if (failHost) failHost.innerHTML = feed(failures24.slice(0, 6), r => `<a href="#schedule/${esc(r.schedule_id)}/runs">
      <span class="css-dot bad"></span>
      <span><b>${esc(displayName({ id: r.schedule_id, name: r.schedule_name }))}</b><small>${esc(r.error || 'failed')}</small></span>
      <time>${fmt(r.started_at)}</time></a>`, 'No failures in the last day.');

    const runHost = document.getElementById('cssRecentRuns');
    if (runHost) {
      runHost.innerHTML = table(['Schedule', 'Status', 'Started', 'Duration', 'Result', 'Task'],
        runs.slice(0, 12).map(r => `<tr data-schedule="${esc(r.schedule_id)}">
          <td>${esc(displayName({ id: r.schedule_id, name: r.schedule_name }))}</td><td>${statusPill(r.status)}</td>
          <td class="css-muted">${fmt(r.started_at)}</td><td class="css-muted">${fmtDur(r.duration_ms)}</td>
          <td class="css-muted">${esc(resultSummary(r))}</td><td>${runLink(r)}</td></tr>`),
        'No runs yet.');
      bindRows(runHost, 'tr[data-schedule]');
    }
  }

  async function loadScheduler() {
    const [self, schedules, runs] = await Promise.all([api('api/self'), api('api/schedules'), api('api/runs?limit=200')]);
    schedulesCache = schedules;
    const statsHost = document.getElementById('cssStats');
    if (statsHost) statsHost.innerHTML = stats([
      [self.schedules ?? 0, 'schedules'], [self.enabled ?? 0, 'enabled'],
      [self.due ?? 0, 'due now'], [self.failed ?? 0, 'last failed'],
    ]);
    document.getElementById('cssLive').textContent = self.scheduler ? 'scheduler running' : 'scheduler stopped';
    document.getElementById('cssLiveDot')?.classList.toggle('ok', !!self.scheduler);
    drawSchedules(schedules, runs);
  }

  function drawRunDetail(payload) {
    const host = document.getElementById('cssRunDetail');
    if (!host) return;
    const s = payload.schedule || {};
    const r = payload.run || {};
    const audit = payload.audit || [];
    const task = payload.task_url || taskHref(r);
    const result = r.result || {};
    host.innerHTML = `<div class="css-panel">
      <div class="css-phead"><div><h2>${esc(r.id || 'Run')}</h2>
        <span class="css-muted">${esc(displayName(s))} · ${fmt(r.started_at)}</span></div>
        ${statusPill(r.status)}</div>
      <div class="css-pbody"><div class="css-facts">
        <div class="css-fact"><dt>schedule</dt><dd><a class="css-task" href="#schedule/${esc(s.id || '')}">${esc(displayName(s))} →</a></dd></div>
        <div class="css-fact"><dt>task</dt><dd>${task ? `<a class="css-task" href="${esc(task)}" target="_blank" rel="noopener">${esc((result.task && result.task.id) || result.task_id || 'open task')} ↗</a>` : '—'}</dd></div>
        <div class="css-fact"><dt>started</dt><dd>${fmt(r.started_at)}</dd></div>
        <div class="css-fact"><dt>duration</dt><dd>${fmtDur(r.duration_ms)}</dd></div>
        <div class="css-fact"><dt>status</dt><dd>${statusPill(r.status)}</dd></div>
        <div class="css-fact"><dt>result</dt><dd>${esc(resultSummary(r))}</dd></div>
        <div class="css-fact"><dt>error</dt><dd>${esc(r.error || '—')}</dd></div>
      </div></div>
      <div class="css-pbody">
        ${table(['When', 'Action', 'Summary', 'Details'],
          audit.map(a => `<tr><td class="css-muted">${fmt(a.ts)}</td><td>${esc(a.action)}</td>
            <td>${esc(cleanAudit(a.summary))}</td>
            <td class="css-muted">${esc(a.details ? JSON.stringify(a.details).slice(0, 180) : '—')}</td></tr>`),
          'No audit records for this run.')}
      </div>
    </div>`;
  }

  async function loadRunDetail(id, runId) {
    const payload = await api('api/schedules/' + encodeURIComponent(id)
      + '/runs/' + encodeURIComponent(runId));
    drawRunDetail(payload);
  }

  async function loadDetail(id, tab) {
    const s = await api('api/schedules/' + encodeURIComponent(id));
    drawDetail(s, tab);
  }

  async function load() {
    const { base, id, tab, run } = parse();
    setActive(base);
    try {
      if (base === 'schedule' && id && tab === 'runs' && run) {
        content().innerHTML = renderRunDetail(id, run);
        await loadRunDetail(id, run);
      } else if (base === 'schedule' && id) {
        content().innerHTML = renderDetail(id, tab);
        await loadDetail(id, tab);
      } else if (base === 'schedule') {
        content().innerHTML = renderScheduler();
        await loadScheduler();
      } else if (base === 'documentation') content().innerHTML = renderDocs();
      else if (base === 'about') content().innerHTML = renderAbout();
      else {
        content().innerHTML = renderDashboard();
        await loadDashboard();
      }
    } catch (e) {
      content().innerHTML = `<div class="css-page"><div class="css-empty">CSS unavailable — ${esc(e.message)}</div></div>`;
    }
  }

  async function refresh() {
    if (document.hidden || paletteOpen) return;
    const active = document.activeElement;
    if (active && content().contains(active) && active !== document.body) return;
    const { base, id, tab, run } = parse();
    try {
      if (base === 'dashboard') await loadDashboard();
      else if (base === 'schedule' && id && tab === 'runs' && run) await loadRunDetail(id, run);
      else if (base === 'schedule' && id) await loadDetail(id, tab);
      else if (base === 'schedule') await loadScheduler();
    } catch (_) { /* keep the last good reading */ }
  }

  // ── command palette ─────────────────────────────────────────
  function buildCommands() {
    const nav = [
      ['Dashboard', 'home', () => { location.hash = '#dashboard'; }],
      ['Schedule', 'calendar', () => { location.hash = '#schedule'; }],
      ['Documentation', 'book-open', () => { location.hash = '#documentation'; }],
      ['About', 'info', () => { location.hash = '#about'; }],
    ];
    const actions = schedulesCache.flatMap(s => [
      [`Run ${displayName(s)} now`, 'play', async () => {
        try { await api('api/schedules/' + encodeURIComponent(s.id) + '/run', { method: 'POST' }); window.AUTOREGIA?.toast?.('Run queued'); load(); }
        catch (e) { window.AUTOREGIA?.toast?.(e.message); }
      }],
      [`${s.enabled === false ? 'Enable' : 'Pause'} ${displayName(s)}`, s.enabled === false ? 'play' : 'pause', async () => {
        try { await api('api/schedules/' + encodeURIComponent(s.id), { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: s.enabled === false }) }); load(); }
        catch (e) { window.AUTOREGIA?.toast?.(e.message); }
      }],
    ]);
    paletteCommands = [...nav, ...actions].map(([label, iconName, run]) => ({ label, iconName, run }));
  }
  function renderPalette(q) {
    const list = document.getElementById('cssPaletteList');
    const input = document.getElementById('cssPaletteInput');
    if (!list) return;
    const needle = q.toLowerCase().trim();
    const rows = paletteCommands.filter(c => !needle || c.label.toLowerCase().includes(needle));
    paletteIndex = Math.min(paletteIndex, Math.max(0, rows.length - 1));
    list.innerHTML = rows.length ? rows.map((c, i) => `<div class="cmd-result-item${i === paletteIndex ? ' active' : ''}" role="option" id="css-cmd-${i}" aria-selected="${i === paletteIndex ? 'true' : 'false'}" data-cmd="${paletteCommands.indexOf(c)}">
      <span class="cmd-result-icon">${icon(c.iconName, 16)}</span><div class="cmd-result-text"><div class="cmd-result-title">${esc(c.label)}</div></div></div>`).join('')
      : '<div class="cmd-group-label" role="presentation">No matching commands.</div>';
    if (input) {
      if (rows.length) input.setAttribute('aria-activedescendant', 'css-cmd-' + paletteIndex);
      else input.removeAttribute('aria-activedescendant');
    }
  }
  function openPalette() {
    buildCommands();
    paletteInvoker = document.activeElement;
    paletteOpen = true;
    const overlay = document.getElementById('cssPalette');
    overlay.classList.remove('hidden');
    const input = document.getElementById('cssPaletteInput');
    input.value = '';
    input.setAttribute('aria-expanded', 'true');
    paletteIndex = 0;
    renderPalette('');
    input.focus();
  }
  function closePalette() {
    if (!paletteOpen) return;
    paletteOpen = false;
    const overlay = document.getElementById('cssPalette');
    const input = document.getElementById('cssPaletteInput');
    if (overlay) overlay.classList.add('hidden');
    if (input) { input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); }
    const invoker = paletteInvoker;
    paletteInvoker = null;
    if (invoker && document.contains(invoker)) invoker.focus();
  }
  function runPalette(cmd) {
    if (!cmd) return;
    closePalette();
    cmd.run();
  }
  function bindPalette() {
    const overlay = document.getElementById('cssPalette');
    const input = document.getElementById('cssPaletteInput');
    if (!overlay || !input) return;
    overlay.addEventListener('click', e => { if (e.target === overlay) closePalette(); });
    input.addEventListener('input', () => { paletteIndex = 0; renderPalette(input.value); });
    input.addEventListener('keydown', e => {
      const rows = [...document.querySelectorAll('#cssPaletteList [data-cmd]')];
      if (e.key === 'ArrowDown') { e.preventDefault(); paletteIndex = Math.min(paletteIndex + 1, rows.length - 1); renderPalette(input.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); paletteIndex = Math.max(paletteIndex - 1, 0); renderPalette(input.value); }
      else if (e.key === 'Enter') { e.preventDefault(); const cmd = paletteCommands[Number(rows[paletteIndex]?.dataset.cmd)]; runPalette(cmd); }
      else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    });
    overlay.addEventListener('click', e => {
      const btn = e.target.closest('[data-cmd]');
      if (btn) runPalette(paletteCommands[Number(btn.dataset.cmd)]);
    });
  }

  function start() {
    hydrateIcons();
    bindPalette();
    window.addEventListener('hashchange', () => { closePalette(); load(); });
    document.addEventListener('keydown', e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); paletteOpen ? closePalette() : openPalette(); }
      else if (e.key === 'Escape' && paletteOpen) closePalette();
    });
    load();
    timer = setInterval(refresh, 5000);
    window.addEventListener('beforeunload', () => clearInterval(timer));
  }
  return { start, load };
})();
document.addEventListener('DOMContentLoaded', () => CSSApp.start());
