/* ════════════════════════════════════════════════════════════
   WOS Self Monitoring — "What is the system working on right
   now?" Observability of ongoing computations, especially the
   tasks delegated to CTES. Data: /api/self/tasks (fixture until
   the CTES integration contract exists — see spec/ctes/).

   Design notes (audit 2026-12-10):
   · the table lives inside .src-table-wrap — without it the six
     original columns were clipped by the card at every width;
   · the detail pane is a <dl class="sm-facts"> — the shared
     .ov-link-row is a 10px/1fr/auto grid built for topic rows and
     collapsed these labels to a 10px column ("o." / "i.");
   · journal rows use .sm-event (46px time column) because the
     shared .ov-feed-item allots 30px, narrower than HH:MM:SS;
   · colours come from /ui/css/tokens.css via var(), never hex;
   · rows are keyboard reachable (Enter/Space) and selection is
     exposed with aria-current + a visible rule;
   · relative times refresh every 30s while the view stays mounted.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.SelfMonitoring = (() => {
  const v = WOS.view;
  // state → token name (the palette itself lives in tokens.css)
  const STATE_TOKEN = {
    Created: '--ink-7', Submitted: '--ink-5', Pending: '--color-warning',
    Dispatched: '--gold', Running: '--color-success',
    Completed: '--color-info', Failed: '--color-danger',
    Cancelled: '--ink-5',
  };
  const REFRESH_MS = 30_000;
  const filter = { state: 'all' };
  let data = null, audit = null, selectedId = null, timer = null;

  const esc = (s) => WOS.esc(s);
  const token = (state) => STATE_TOKEN[state] || '--ink-5';

  const fmtRel = (ms) => {
    if (!ms) return '—';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return Math.floor(s / 86400) + ' d ago';
  };
  const fmtDur = (ms) => {
    if (ms == null) return '—';
    const s = Math.round(ms / 1000);
    if (s < 60) return s + 's';
    if (s < 3600) return Math.floor(s / 60) + 'm ' + (s % 60) + 's';
    return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
  };
  const hhmmss = (ms) => ms ? new Date(ms).toTimeString().slice(0, 8) : '';

  const dot = (state) =>
    `<span class="sm-dot" style="background:var(${token(state)})"></span>`;
  const statePill = (state) =>
    `<span class="sm-state">${dot(state)}${esc(state)}</span>`;

  function render() {
    return `<div class="sm-view">
      ${v.header('Self Monitoring', '<span id="smSource"></span>')}
      <p class="text-sm text-muted animate-in measure">Observability of the ongoing computations — the tasks WOS delegates to the Computation Task Execution System, from submission to result.</p>
      <div class="stat-row animate-in" id="smStats"></div>
      <div class="duo-grid animate-in">
        <div class="chart-card">
          <div class="chart-head">
            <div><span class="eyebrow">delegated tasks</span><h3>Task lifecycle</h3></div>
            <select class="src-select" id="smStateSel" aria-label="Filter by state">
              <option value="all">All states</option>
              ${Object.keys(STATE_TOKEN).map(s => `<option value="${s}">${s}</option>`).join('')}
            </select>
          </div>
          <div class="sm-count" id="smCount" aria-live="polite"></div>
          <div id="smTable" class="sm-panel sm-loading">loading…</div>
        </div>
        <div class="chart-card">
          <div class="chart-head"><div><span class="eyebrow">task detail</span><h3 id="smDetailTitle">—</h3></div></div>
          <div id="smDetail" class="sm-panel sm-loading">loading…</div>
        </div>
      </div>
      <div class="chart-card animate-in">
        <div class="chart-head"><div><span class="eyebrow">journal</span><h3>Recent execution events</h3></div></div>
        <div id="smJournal" class="sm-panel sm-loading">loading…</div>
      </div>
      <div class="chart-card animate-in">
        <div class="chart-head">
          <div><span class="eyebrow">configuration</span><h3>Source changes</h3></div>
          <span class="sm-audit-note">add · retime · pause · remove — newest first</span>
        </div>
        <div id="smAudit" class="sm-panel sm-loading">loading…</div>
      </div>
    </div>`;
  }

  function drawStats() {
    const t = (data && data.summary) || {};
    const total = t.total ?? '—';
    document.getElementById('smStats').innerHTML =
      v.statCard(total, 'tasks in flight') +
      v.statCard(t.running ?? '—', 'running now', 'var(--color-accent)') +
      v.statCard((t.pending ?? 0) + (t.dispatched ?? 0), 'queued (pending + dispatched)') +
      v.statCard(t.completed ?? '—', 'completed') +
      v.statCard(t.failed ?? '—', 'failed');
  }

  function drawSource() {
    const host = document.getElementById('smSource');
    if (!host) return;
    const src = data && data.source;
    host.innerHTML = src
      ? `<span class="sm-badge" title="Data provenance">${esc(src)}</span>`
      : '';
  }

  function tasksForView() {
    let rows = (data && data.tasks) || [];
    if (filter.state !== 'all') rows = rows.filter(t => t.state === filter.state);
    return rows;
  }

  function drawTable() {
    const host = document.getElementById('smTable');
    const all = (data && data.tasks) || [];
    const rows = tasksForView();
    const count = document.getElementById('smCount');
    if (count) count.textContent = filter.state === 'all'
      ? `${all.length} tasks`
      : `${rows.length} of ${all.length} shown`;

    host.classList.remove('sm-loading');
    if (!rows.length) {
      host.innerHTML = '<div class="empty-state">no tasks in this state</div>';
      return;
    }
    host.innerHTML = `<div class="src-table-wrap"><table class="src-table sm-table">
      <thead><tr>
        <th scope="col">Task</th><th scope="col">State</th>
        <th scope="col">Priority</th><th scope="col">Last update</th>
      </tr></thead>
      <tbody>${rows.map(t => `<tr class="sm-row" data-id="${esc(t.id)}" tabindex="0"
          aria-current="${t.id === selectedId ? 'true' : 'false'}">
        <td><div class="src-src-names">
          <div class="src-name">${esc(t.objective)}</div>
          <div class="src-id">${esc(t.id)} · ${esc(t.operation)}</div>
        </div></td>
        <td>${statePill(t.state)}${t.retries
          ? ` <span class="sm-retry" title="retries">${t.retries}×</span>` : ''}</td>
        <td class="src-ago">${esc(t.priority)}</td>
        <td class="sm-when"><span class="src-ago">${fmtRel(t.started_at_ms || t.submitted_at_ms)}</span>
          <small>${fmtDur(t.duration_ms)} elapsed</small></td>
      </tr>`).join('')}</tbody></table></div>`;

    host.querySelectorAll('tr.sm-row').forEach(tr => {
      tr.addEventListener('click', () => select(tr.dataset.id));
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          select(tr.dataset.id);
        }
      });
    });
  }

  function select(id) {
    selectedId = id;
    drawTable();
    drawDetail();
    const row = [...document.querySelectorAll('tr.sm-row')]
      .find(tr => tr.dataset.id === id);
    if (row) row.focus({ preventScroll: true });
  }

  function drawDetail() {
    const host = document.getElementById('smDetail');
    const title = document.getElementById('smDetailTitle');
    host.classList.remove('sm-loading');
    const t = ((data && data.tasks) || []).find(x => x.id === selectedId) ||
              tasksForView()[0] || null;
    if (!t) {
      host.innerHTML = '<div class="empty-state">select a task</div>';
      title.textContent = '—';
      return;
    }
    selectedId = t.id;
    title.textContent = t.id;
    const fact = (k, val) =>
      val ? `<div class="sm-fact"><dt>${k}</dt><dd>${val}</dd></div>` : '';
    host.innerHTML = `
      <p class="sm-objective">${esc(t.objective)}</p>
      ${statePill(t.state)}
      <dl class="sm-facts">
        ${fact('operation', esc(t.operation))}
        ${fact('input', esc(t.input))}
        ${fact('expected', esc(t.expected_output))}
        ${fact('deadline', t.constraints && t.constraints.deadline_s
          ? fmtDur(t.constraints.deadline_s * 1000) : '')}
        ${fact('dependencies', t.dependencies && t.dependencies.length
          ? t.dependencies.map(esc).join(', ') : '')}
        ${fact('target', esc(t.target))}
        ${fact('result', t.result ? esc(t.result) : '')}
        ${t.error ? `<div class="sm-fact"><dt>error</dt><dd class="sm-error">${esc(t.error)}</dd></div>` : ''}
      </dl>
      <div class="eyebrow sm-journal-head">journal</div>
      <div class="sm-journal">${(t.events || []).slice().reverse()
        .map(smEvent).join('') || '<div class="empty-state">no events</div>'}</div>`;
  }

  const smEvent = (e) => `<div class="sm-event">
    ${dot(e.state)}<span class="sm-event-t">${hhmmss(e.ts_ms)}</span>
    <span class="sm-event-x">${esc(e.state)} — ${esc(e.note)}</span></div>`;

  function drawJournal() {
    const host = document.getElementById('smJournal');
    host.classList.remove('sm-loading');
    const events = [];
    ((data && data.tasks) || []).forEach(t => (t.events || []).forEach(e =>
      events.push({ ...e, task: t.id })));
    events.sort((a, b) => b.ts_ms - a.ts_ms);
    host.innerHTML = events.slice(0, 14).map(e => `<div class="sm-event">
      ${dot(e.state)}<span class="sm-event-t">${hhmmss(e.ts_ms)}</span>
      <span class="sm-event-x"><b>${esc(e.task)}</b> — ${esc(e.state)} · ${esc(e.note)}</span>
    </div>`).join('') || '<div class="empty-state">no events yet</div>';
  }

  // The spec layer is edited from Settings and from the seed file; a source
  // that silently stops (paused, retimed, removed) is the one failure the
  // dashboard cannot show, because a missing source renders as nothing.
  function drawAudit() {
    const host = document.getElementById('smAudit');
    if (!host) return;
    host.classList.remove('sm-loading');
    const rows = (audit && audit.entries) || [];
    if (!rows.length) {
      host.innerHTML = '<div class="empty-state">no source changes recorded yet</div>';
      return;
    }
    host.innerHTML = `<div class="src-table-wrap"><table class="src-table sm-audit-table">
      <thead><tr>
        <th scope="col">When</th><th scope="col">Action</th>
        <th scope="col">Source</th><th scope="col">Detail</th>
      </tr></thead>
      <tbody>${rows.map(e => `<tr>
        <td class="sm-when"><span class="src-ago" title="${esc(e.at || '')}">${fmtRel(e.at_ms)}</span>
          <small>${esc((e.at || '').slice(11, 19))}Z</small></td>
        <td><span class="sm-audit-a sm-audit-${esc(e.action)}">${esc(e.action)}</span></td>
        <td><div class="src-src-names"><div class="src-name">${esc(e.id)}</div>
          <div class="src-id">${esc(e.source || '')}</div></div></td>
        <td class="sm-audit-d">${esc(e.summary || '—')}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function setLoading() {
    data = null;
    ['smStats', 'smTable', 'smDetail', 'smJournal', 'smAudit'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === 'smStats') { el.innerHTML = ''; return; }
      el.classList.add('sm-loading');
      el.innerHTML = 'loading…';
    });
    const count = document.getElementById('smCount');
    if (count) count.textContent = '';
    const title = document.getElementById('smDetailTitle');
    if (title) title.textContent = '—';
    drawSource();
  }

  function setError() {
    document.getElementById('smStats').innerHTML = '';
    const count = document.getElementById('smCount');
    if (count) count.textContent = '';
    const table = document.getElementById('smTable');
    table.classList.remove('sm-loading');
    table.innerHTML = `<div class="empty-state">
      <p>Could not reach the task store.</p>
      <button type="button" class="btn-primary" id="smRetry">Retry</button></div>`;
    document.getElementById('smDetail').innerHTML =
      '<div class="empty-state">select a task</div>';
    document.getElementById('smJournal').innerHTML =
      '<div class="empty-state">no events yet</div>';
    document.getElementById('smAudit').innerHTML =
      '<div class="empty-state">source audit unavailable</div>';
    document.getElementById('smRetry')
      ?.addEventListener('click', () => { setLoading(); load(); });
    const host = document.getElementById('smSource');
    if (host) host.innerHTML = '<span class="sm-badge sm-badge-error">unavailable</span>';
  }

  function loadAudit() {
    return fetch('./api/sources/audit?limit=20')
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => { audit = j; drawAudit(); })
      .catch(() => {
        audit = null;
        const host = document.getElementById('smAudit');
        if (host) {
          host.classList.remove('sm-loading');
          host.innerHTML = '<div class="empty-state">source audit unavailable</div>';
        }
      });
  }

  function load() {
    return Promise.all([
      fetch('./api/self/tasks')
        .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(j => {
          data = j;
          if (!selectedId) {
            const running = j.tasks.find(t => t.state === 'Running');
            selectedId = (running || j.tasks[0] || {}).id || null;
          }
          drawStats(); drawSource(); drawTable(); drawDetail(); drawJournal();
        }),
      loadAudit(),
    ]).catch(setError);
  }

  function afterRender() {
    setLoading();
    load();
    document.getElementById('smStateSel')?.addEventListener('change', e => {
      filter.state = e.target.value;
      drawTable();
    });
    // Relative times ("5 min ago") go stale; refresh while mounted and
    // cancel as soon as the router replaces the view.
    timer = setInterval(() => {
      if (!document.getElementById('smTable')) {
        clearInterval(timer); timer = null; return;
      }
      drawStats(); drawTable(); drawAudit();
    }, REFRESH_MS);
  }

  return { render, afterRender };
})();
