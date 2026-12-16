/* ════════════════════════════════════════════════════════════
   CTES Execution queue — the live execution surface.
   One masthead, one ledger, one active-work panel, one history
   panel. Selecting a task opens its own journal page.
   ════════════════════════════════════════════════════════════ */
window.CTES = window.CTES || {};
CTES.Queue = (() => {
  const v = CTES.view;
  const STATE_COLOR = {
    pending: 'var(--color-warning)', running: 'var(--color-success)',
    completed: 'var(--color-info)', failed: 'var(--color-danger)',
    cancelled: 'var(--ink-5)',
  };
  const RUN_COLOR = {
    completed: 'var(--color-info)', failed: 'var(--color-danger)',
    timed_out: 'var(--color-warning)',
  };
  const ACTIVE = new Set(['pending', 'running']);
  const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
  let timer = null;
  let rows = [];
  let loadedAt = null;
  let filters = { state: '', handle: '', q: '' };

  const esc = CTES.esc;
  const fmtTime = CTES.Store.fmtTime;
  const fmtDur = CTES.Store.fmtDur;
  const icon = CTES.icon;

  function atMs(iso) {
    const n = iso ? new Date(iso).getTime() : NaN;
    return Number.isFinite(n) ? n : null;
  }
  function ageOf(iso) {
    const ms = atMs(iso);
    if (ms == null) return '—';
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + 'm';
    if (s < 86400) return Math.floor(s / 3600) + 'h ' + Math.floor((s % 3600) / 60) + 'm';
    return Math.floor(s / 86400) + 'd';
  }
  function statusPill(state) {
    return `<span class="src-health"><span class="src-dot" style="background:${STATE_COLOR[state] || 'var(--ink-5)'}"></span>${esc(state || '—')}</span>`;
  }
  function runPill(state) {
    return `<span class="src-health"><span class="src-dot" style="background:${RUN_COLOR[state] || 'var(--ink-5)'}"></span>${esc(state || '—')}</span>`;
  }
  function mrow(k, val) {
    return `<div class="meta-row"><span class="meta-key">${k}</span><span class="meta-val">${val}</span></div>`;
  }

  function baseRows() {
    let out = rows;
    if (filters.handle) out = out.filter(t => t.handle_id === filters.handle);
    if (filters.q) {
      const q = filters.q.toLowerCase();
      out = out.filter(t => [t.id, t.objective, t.handle_id, t.emitter,
                             JSON.stringify(t.labels || {})]
        .join(' ').toLowerCase().includes(q));
    }
    return out;
  }
  function visibleRows() {
    let out = baseRows();
    if (filters.state) out = out.filter(t => t.state === filters.state);
    return out;
  }
  function sortedRecent(list) {
    return list.slice().sort((a, b) =>
      (atMs(b.finished_at) || atMs(b.updated_at) || 0) -
      (atMs(a.finished_at) || atMs(a.updated_at) || 0));
  }

  /* ── masthead ─────────────────────────────────────────────── */
  function masthead() {
    return v.masthead({
      eyebrow: 'Execution',
      title: 'Execution queue',
      sub: 'Pending and running work, then its journal.',
      side: `<span class="ov-live"><span class="ov-pulse" id="qPulse"></span><span id="qLive">Loading…</span></span>
        <span class="ov-asof" id="qUpdated">—</span>
        <button class="btn btn-secondary btn-sm q-refresh" id="queueRefresh">${icon('refresh', 12)} Refresh</button>`,
    });
  }

  function filterBar() {
    const handles = CTES.Store.handles();
    return `<div class="q-filterbar animate-in">
      <div class="q-filter-row">
        <div class="search-field search-input-wrap q-search">
          <span class="search-icon">${icon('search', 16)}</span>
          <input type="search" id="queueQ" placeholder="Filter tasks, emitters, labels…" value="${esc(filters.q)}" aria-label="Filter tasks">
        </div>
        <select id="queueHandle" class="src-select q-select" aria-label="Filter by handle">
          <option value="">all handles</option>
          ${handles.map(h => `<option value="${esc(h.id)}" ${filters.handle === h.id ? 'selected' : ''}>${esc(h.name || h.id)}</option>`).join('')}
        </select>
        <button type="button" class="btn btn-ghost btn-sm" id="queueClear" hidden>${icon('x', 12)} Clear</button>
        <span class="q-count" id="queueCount"></span>
      </div>
      <div class="src-chips" id="queueChips" role="group" aria-label="Filter by task state"></div>
    </div>`;
  }

  function emptyNow() {
    const finished = sortedRecent(rows.filter(t => TERMINAL.has(t.state)));
    if (!rows.length) {
      return `<div class="q-empty">
        <div class="q-empty-title">No tasks yet.</div>
        <p>WOS and other tools emit tasks here. Run a handler to create the first one.</p>
      </div>`;
    }
    if (finished.length) {
      const last = finished[0];
      return `<div class="q-empty">
        <div class="q-empty-title">Queue is clear.</div>
        <p>Worker idle · last completed ${esc(ageOf(last.finished_at || last.updated_at))} ago.
          <a href="#queue/${esc(last.id)}" class="text-mono text-xs">Open last task →</a></p>
      </div>`;
    }
    return `<div class="q-empty">
      <div class="q-empty-title">No active tasks.</div>
      <p>Nothing is pending or running right now.</p>
    </div>`;
  }

  function nowTable(active) {
    return `<div class="src-table-wrap"><table class="src-table q-table">
      <thead><tr><th>Task</th><th>State</th><th>Emitter</th><th>Handle</th><th>Waiting</th><th></th></tr></thead>
      <tbody>${active.map(t => `<tr data-task="${esc(t.id)}" role="button" tabindex="0">
        <td><div class="src-src-names"><div class="src-name">${esc(t.objective || t.id)}</div>
          <div class="src-id">${esc(t.id)}${t.priority && t.priority !== 'normal' ? ' · ' + esc(t.priority) : ''}</div></div></td>
        <td>${statusPill(t.state)}</td>
        <td class="src-id">${esc(t.emitter || 'operator')}</td>
        <td class="src-id">${esc(t.handle_id)}</td>
        <td class="src-ago">${esc(ageOf(t.submitted_at))}</td>
        <td class="q-chev">${icon('chevron-right', 16)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function recentTable(recent) {
    return `<div class="src-table-wrap"><table class="src-table q-table">
      <thead><tr><th>Task</th><th>State</th><th>Emitter</th><th>Handle</th><th>Duration</th><th>Finished</th><th></th></tr></thead>
      <tbody>${recent.map(t => `<tr data-task="${esc(t.id)}" role="button" tabindex="0">
        <td><div class="src-src-names"><div class="src-name">${esc(t.objective || t.id)}</div>
          <div class="src-id">${esc(t.id)}</div></div></td>
        <td>${statusPill(t.state)}</td>
        <td class="src-id">${esc(t.emitter || 'operator')}</td>
        <td class="src-id">${esc(t.handle_id)}</td>
        <td class="src-num">${t.duration_ms != null ? esc(fmtDur(t.duration_ms)) : '—'}</td>
        <td class="src-ago">${esc(fmtTime(t.finished_at || t.updated_at))}</td>
        <td class="q-chev">${icon('chevron-right', 16)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function drawChips() {
    const host = document.getElementById('queueChips');
    if (!host) return;
    const base = baseRows();
    const count = (s) => base.filter(t => t.state === s).length;
    const items = [['', 'all', base.length], ['pending', 'pending', count('pending')],
      ['running', 'running', count('running')], ['completed', 'completed', count('completed')],
      ['failed', 'failed', count('failed')]];
    host.innerHTML = items.map(([key, label, n]) =>
      `<button type="button" class="src-chip${filters.state === key ? ' on' : ''}" data-qstate="${key}">
        ${key ? `<span class="src-dot" style="background:${STATE_COLOR[key]}"></span>` : ''}
        ${label} <b>${n}</b></button>`).join('');
    host.querySelectorAll('[data-qstate]').forEach(b => b.addEventListener('click', () => {
      filters.state = b.dataset.qstate || '';
      load();
    }));
    const clear = document.getElementById('queueClear');
    if (clear) {
      const hasFilter = !!(filters.q || filters.handle || filters.state);
      clear.hidden = !hasFilter;
      clear.style.display = hasFilter ? '' : 'none';
    }
    const countEl = document.getElementById('queueCount');
    if (countEl) {
      const visible = visibleRows().length;
      countEl.textContent = `${visible} of ${rows.length} task${rows.length === 1 ? '' : 's'}`;
    }
  }

  function draw() {
    const counts = {};
    rows.forEach(t => counts[t.state] = (counts[t.state] || 0) + 1);
    const since = Date.now() - 86400000;
    const recent24 = rows.filter(t => (atMs(t.finished_at) || atMs(t.updated_at) || 0) >= since);
    const completed24 = recent24.filter(t => t.state === 'completed').length;
    const failed24 = recent24.filter(t => t.state === 'failed').length;
    const pending = rows.filter(t => t.state === 'pending');
    const oldest = pending.slice().sort((a, b) => (atMs(a.submitted_at) || 0) - (atMs(b.submitted_at) || 0))[0];
    const running = counts.running || 0;

    const stats = document.getElementById('queueStats');
    if (stats) stats.innerHTML = v.statRow([
      ['hourglass', 'warn', counts.pending || 0, 'Pending', pending.length ? 'waiting for a worker' : 'queue clear'],
      ['play', 'ok', running, 'Running', running ? 'worker active' : 'worker idle'],
      ['check-circle', 'ink', completed24, 'Completed · 24h', 'terminal tasks'],
      ['alert-triangle', 'bad', failed24, 'Failed · 24h', failed24 ? 'needs attention' : 'none'],
      ['timer', 'ink', oldest ? ageOf(oldest.submitted_at) : '—', 'Oldest waiting', oldest ? 'since submission' : 'nothing queued'],
    ], { id: 'queueStatsInner' });

    const live = document.getElementById('qLive');
    if (live) live.textContent = running ? `Working · ${running} running` : (pending.length ? `Queued · ${pending.length} waiting` : 'Idle');
    const pulse = document.getElementById('qPulse');
    if (pulse) pulse.classList.toggle('is-idle', !running);
    const updated = document.getElementById('qUpdated');
    if (updated) updated.textContent = loadedAt ? `updated ${new Date(loadedAt).toTimeString().slice(0, 8)}` : '—';

    drawChips();
    const visible = visibleRows();
    const showNow = !filters.state || filters.state === 'pending' || filters.state === 'running';
    const showRecent = !filters.state || filters.state === 'completed' || filters.state === 'failed';
    const active = visible.filter(t => ACTIVE.has(t.state));
    const recent = sortedRecent(visible.filter(t => TERMINAL.has(t.state)));

    const nowHost = document.getElementById('qNow');
    if (nowHost) {
      if (showNow) {
        nowHost.innerHTML = v.panel({
          title: 'Now',
          cap: active.length ? `${active.length} task${active.length === 1 ? '' : 's'} pending or running` : 'pending and running',
          className: 'q-now',
          body: active.length ? nowTable(active) : emptyNow(),
        });
      } else nowHost.innerHTML = '';
    }

    const recentHost = document.getElementById('qRecent');
    if (recentHost) {
      if (showRecent) {
        const shown = recent.slice(0, 18);
        recentHost.innerHTML = v.panel({
          title: 'Recently finished',
          cap: `${recent.length} terminal task${recent.length === 1 ? '' : 's'}`,
          className: 'q-recent',
          body: shown.length ? recentTable(shown) : '<div class="q-empty"><div class="q-empty-title">No finished tasks yet.</div><p>Completed and failed tasks will collect here.</p></div>',
        });
      } else recentHost.innerHTML = '';
    }

    const filterHost = document.getElementById('qFilterEmpty');
    if (filterHost) {
      if (!visible.length && rows.length) {
        if (nowHost) nowHost.innerHTML = '';
        if (recentHost) recentHost.innerHTML = '';
        filterHost.innerHTML = `<div class="q-empty q-filter-empty">
          <div class="q-empty-title">No tasks match these filters.</div>
          <p><button type="button" class="btn btn-secondary btn-sm" id="queueClearEmpty">Clear filters</button></p>
        </div>`;
        document.getElementById('queueClearEmpty')?.addEventListener('click', clearFilters);
      } else {
        filterHost.innerHTML = '';
      }
    }
    bindRows();
  }

  function bindRows() {
    document.querySelectorAll('tr[data-task]').forEach(tr => {
      tr.addEventListener('click', () => showTask(tr.dataset.task));
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showTask(tr.dataset.task); }
      });
    });
  }

  function clearFilters() {
    filters = { state: '', handle: '', q: '' };
    CTES.navigate('queue');
  }

  /* ── queue page ───────────────────────────────────────────── */
  function render(sub) {
    if (sub) return renderDetailShell();
    return `<div class="ov-page q-page">
      ${masthead()}
      <div id="queueStats"></div>
      ${filterBar()}
      <div id="qNow"></div>
      <div id="qRecent"></div>
      <div id="qFilterEmpty"></div>
    </div>`;
  }

  /* ── task journal page ────────────────────────────────────── */
  function renderDetailShell() {
    return `<div class="ov-page q-page">
      <a class="back-link" href="#queue">${icon('arrow-left', 12)} Execution queue</a>
      <div id="qJournal">${AUTOREGIA.stateHTML('loading', { title: 'Loading task journal…', skeleton: true })}</div>
    </div>`;
  }

  function timeline(events) {
    if (!events || !events.length) return '<div class="q-empty"><div class="q-empty-title">No lifecycle events.</div></div>';
    return `<div class="q-timeline">${events.map(e => `<div class="q-event">
      <span class="q-event-dot" style="background:${STATE_COLOR[String(e.state || '').toLowerCase()] || 'var(--ink-5)'}"></span>
      <div class="q-event-body"><div class="q-event-state">${esc(e.state || '—')}</div>
        <div class="q-event-note">${esc(fmtTime(e.ts))}${e.note ? ' · ' + esc(e.note) : ''}</div></div>
    </div>`).join('')}</div>`;
  }

  function runBlock(t) {
    const r = t.run;
    if (!r) {
      return `<div class="q-empty"><div class="q-empty-title">${t.state === 'pending' ? 'Waiting for a worker.' : t.state === 'running' ? 'Executing now.' : 'No run linked.'}</div>
        <p>${t.state === 'running' ? 'The run appears when the task finishes.' : 'A run is attached when execution completes.'}</p></div>`;
    }
    return `<div class="meta-table q-run-facts">
      ${mrow('run', `<code class="text-mono text-xs">${esc(r.id)}</code>`)}
      ${mrow('status', runPill(r.status))}
      ${mrow('backend', `${esc(r.backend || '—')}${r.image ? ` · <code class="text-mono text-xs">${esc(r.image)}</code>` : ''}`)}
      ${mrow('entry point', `<code class="text-mono text-xs">${esc(r.entry_point || '—')}</code>`)}
      ${mrow('duration / timeout', `${esc(fmtDur(r.duration_ms))} / ${esc(fmtDur((r.timeout_s || 0) * 1000))}`)}
      ${mrow('exit code', r.exit_code != null ? esc(r.exit_code) : '—')}
      ${r.error ? mrow('error', `<span class="q-danger">${esc(r.error)}</span>`) : ''}
    </div>
    <div class="q-code-head">Result</div>
    <pre class="code-view">${r.result != null ? esc(JSON.stringify(r.result, null, 2)) : '<span class="text-faint">null</span>'}</pre>
    <details class="q-details"><summary>Input</summary>
      <pre class="code-view">${esc(JSON.stringify(r.input ?? {}, null, 2))}</pre></details>
    <details class="q-details"><summary>Logs · stdout + stderr</summary>
      <pre class="code-view">${esc((r.stdout || '') + (r.stderr || '')) || '<span class="text-faint">—</span>'}</pre></details>`;
  }

  function auditTable(audit) {
    if (!audit || !audit.length) return '<div class="q-empty"><div class="q-empty-title">No audit records.</div><p>This task has no task-scoped audit events yet.</p></div>';
    return `<div class="src-table-wrap"><table class="src-table">
      <thead><tr><th>When</th><th>Action</th><th>Summary</th></tr></thead>
      <tbody>${audit.map(e => `<tr>
        <td class="src-ago">${esc(fmtTime(e.ts))}</td>
        <td class="src-id">${esc(e.action)}</td>
        <td class="text-sm">${esc(e.summary || '—')}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function drawDetailPage(t) {
    const host = document.getElementById('qJournal');
    if (!host) return;
    const finished = t.finished_at || t.updated_at;
    const queueAge = ageOf(t.submitted_at);
    const stats = v.statRow([
      ['alert-circle', t.priority === 'high' ? 'bad' : 'ink', t.priority || 'normal', 'Priority', 'task weight'],
      ['refresh', 'ink', t.attempts || 0, 'Attempts', 'worker claims'],
      ['hourglass', 'warn', queueAge, 'Age', 'since submission'],
      ['timer', 'ink', t.duration_ms != null ? fmtDur(t.duration_ms) : '—', 'Duration', 'execution time'],
      ['radio', t.run ? 'ok' : 'ink', t.run ? t.run.status : 'not run', 'Run', t.run ? t.run.id : 'waiting'],
    ], { className: 'is-ledger' });

    host.innerHTML = `
      ${v.masthead({
        eyebrow: 'Execution · Task journal',
        title: esc(t.objective || t.id),
        sub: `${esc(t.id)} · handle <a href="#handlers/${esc(t.handle_id)}" class="text-mono text-xs">${esc(t.handle_id)}</a>`,
        side: `${statusPill(t.state)}<span class="ov-asof">${esc(fmtTime(finished || t.submitted_at))}</span>`,
      })}
      ${stats}
      <div class="q-detail-grid">
        <div class="q-detail-col">
          ${v.panel({
            title: 'Lifecycle',
            cap: 'task events, newest last',
            body: timeline(t.events),
          })}
          ${v.panel({
            title: 'Task',
            cap: esc(t.id),
            body: `<div class="meta-table">
              ${mrow('objective', esc(t.objective || '—'))}
              ${mrow('handle', `<a href="#handlers/${esc(t.handle_id)}" class="text-mono text-xs">${esc(t.handle_id)}</a>`)}
              ${mrow('emitter', esc(t.emitter || 'operator'))}
              ${t.emitter === 'wos' ? mrow('source', `WOS · ${esc((t.labels || {}).job || 'derived computation')}`) : ''}
              ${t.emitter === 'wos' ? mrow('scope', 'all observations') : ''}
              ${t.result && (t.result.observations != null || t.result.docs != null) ? mrow('observations read', Number(t.result.observations ?? t.result.docs).toLocaleString()) : ''}
              ${mrow('priority · attempts', `${esc(t.priority || 'normal')} · ${t.attempts || 0}`)}
              ${t.task_spec_id ? mrow('task spec', `<code class="text-mono text-xs">${esc(t.task_spec_id)}</code>`) : ''}
              ${mrow('submitted', esc(fmtTime(t.submitted_at)))}
              ${mrow('started / finished', `${esc(fmtTime(t.started_at))} → ${esc(fmtTime(finished))}`)}
              ${t.error ? mrow('error', `<span class="q-danger">${esc(t.error)}</span>`) : ''}
            </div>
            <details class="q-details"><summary>Payload</summary>
              <pre class="code-view">${esc(JSON.stringify(t.payload ?? {}, null, 2))}</pre></details>
            <details class="q-details"><summary>Labels</summary>
              <pre class="code-view">${esc(JSON.stringify(t.labels || {}, null, 2))}</pre></details>`,
          })}
        </div>
        <div class="q-detail-col">
          ${v.panel({
            title: 'Run',
            cap: t.run ? 'execution outcome' : 'not started',
            body: runBlock(t),
          })}
          ${v.panel({
            title: 'Audit',
            cap: `${(t.audit || []).length} task-scoped records`,
            body: auditTable(t.audit),
          })}
        </div>
      </div>`;
  }

  /* ── data ─────────────────────────────────────────────────── */
  async function load() {
    if (!document.getElementById('queueStats')) return;
    try {
      const data = await fetch('api/queue?limit=500').then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
      rows = data;
      loadedAt = Date.now();
      draw();
    } catch (e) {
      AUTOREGIA.renderState('qRecent', 'error', {
        inline: true,
        title: 'Queue unavailable',
        description: e.message + ' The execution queue could not be read; retry in a moment.',
        onRetry: load,
      });
      const live = document.getElementById('qLive');
      if (live) live.textContent = 'Unavailable';
    }
  }

  async function loadLatest() {
    try {
      const found = await fetch('api/queue?limit=1').then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
      if (found.length) await loadDetail(found[0].id);
      else {
        const host = document.getElementById('qJournal');
        if (host) host.innerHTML = AUTOREGIA.stateHTML('empty', {
          title: 'No tasks yet',
          description: 'Emit a task or run a handler first.',
        });
      }
    } catch (e) {
      AUTOREGIA.renderState('qJournal', 'error', {
        title: 'Task journal unavailable',
        description: e.message + ' The latest task could not be read; retry in a moment.',
        onRetry: loadLatest,
      });
    }
  }

  async function loadDetail(taskId) {
    const host = document.getElementById('qJournal');
    if (host) AUTOREGIA.renderState(host, 'loading', { title: 'Loading task journal…', skeleton: true });
    try {
      const t = await fetch('api/queue/' + encodeURIComponent(taskId)).then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
      if (!document.getElementById('qJournal')) return;
      drawDetailPage(t);
    } catch (e) {
      AUTOREGIA.renderState('qJournal', 'error', {
        title: 'Task journal unavailable',
        description: e.message + ' The task could not be read; retry in a moment.',
        onRetry: function () { loadDetail(taskId); },
      });
    }
  }

  function showTask(taskId) {
    CTES.navigate('queue/' + encodeURIComponent(taskId));
  }

  async function showRun(runId) {
    try {
      const found = await fetch('api/queue?run_id=' + encodeURIComponent(runId)).then(r => {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      });
      if (!found.length) { CTES.toast('no task owns run ' + runId); CTES.navigate('queue'); return; }
      showTask(found[0].id);
    } catch (e) { CTES.toast(e.message); }
  }

  function setFilter(patch) {
    if ('state' in patch) filters.state = patch.state || '';
    if ('handle' in patch) filters.handle = patch.handle || '';
    if ('q' in patch) filters.q = patch.q || '';
    if (CTES.current && CTES.current.startsWith('queue') && !CTES.currentSub) load();
  }

  function bindList() {
    const q = document.getElementById('queueQ');
    q?.addEventListener('input', () => { filters.q = q.value.trim(); draw(); });
    q?.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); load(); } });
    document.getElementById('queueHandle')?.addEventListener('change', (e) => {
      filters.handle = e.target.value; load();
    });
    document.getElementById('queueClear')?.addEventListener('click', clearFilters);
    document.getElementById('queueRefresh')?.addEventListener('click', load);
  }

  function afterRender(sub) {
    if (sub) {
      const loadJournal = () => sub === 'latest' ? loadLatest() : loadDetail(sub);
      loadJournal();
      if (timer) clearTimeout(timer);
      const tick = async () => {
        if (!document.getElementById('qJournal')) return;
        if (document.hidden) { timer = setTimeout(tick, 5000); return; }
        await loadJournal();
        timer = setTimeout(tick, 5000);
      };
      timer = setTimeout(tick, 5000);
      return;
    }
    bindList();
    load();
    if (timer) clearTimeout(timer);
    const tick = async () => {
      if (!document.getElementById('queueStats')) return;
      if (document.hidden) { timer = setTimeout(tick, 5000); return; }
      await load();
      timer = setTimeout(tick, 5000);
    };
    timer = setTimeout(tick, 5000);
  }

  return { render, afterRender, showTask, showRun, setFilter };
})();
