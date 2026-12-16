/* ════════════════════════════════════════════════════════════
   CTES Dashboard — the live overview: what is running now,
   what needs attention, then outcomes and environment.
   Data: /api/self + /api/runs + /api/queue.
   ════════════════════════════════════════════════════════════ */
window.CTES = window.CTES || {};
CTES.Dashboard = (() => {
  const v = CTES.view;
  const STATUS_TOKEN = {
    completed: '--color-info', failed: '--color-danger', timed_out: '--color-warning',
    pending: '--color-warning', running: '--color-success', cancelled: '--ink-5',
  };
  let selfBlob = null, runs = [], queue = [];

  function token(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
      || 'var(--ink-5)';
  }
  function statusColor(s) { return token(STATUS_TOKEN[s] || '--ink-5'); }
  function atMs(iso) { const n = iso ? new Date(iso).getTime() : NaN; return Number.isFinite(n) ? n : 0; }
  function activeQueue() { return queue.filter(t => t.state === 'pending' || t.state === 'running'); }
  function lastTerminal() {
    return queue.filter(t => t.state === 'completed' || t.state === 'failed')
      .sort((a, b) => (atMs(b.finished_at) || atMs(b.updated_at)) - (atMs(a.finished_at) || atMs(a.updated_at)))[0] || null;
  }
  const skelRows = (n = 3) => `<div class="q-skel-stack" aria-hidden="true">${
    Array.from({ length: n }).map(() => '<div class="q-skel-row"></div>').join('')}</div>`;

  function render() {
    return `<div class="ov-page q-page animate-in">
      ${v.masthead({
        eyebrow: 'Overview',
        title: 'Dashboard',
        sub: 'What CTES is doing now, what needs attention, and how execution is moving.',
        side: `<span class="ov-live"><span class="ov-pulse" id="dashPulse"></span><span id="dashLive" role="status" aria-live="polite">Reading…</span></span>
          <span class="ov-asof" id="dashUpdated">—</span>`,
      })}
      <div id="dashStats">${v.statRow([], { skeleton: 6, className: 'is-ledger' })}</div>
      <div class="duo-grid">
        ${v.panel({
          title: 'Now',
          cap: 'pending and running work',
          className: 'q-now',
          body: `<div id="dashQueue">${skelRows(3)}</div>`,
        })}
        ${v.panel({
          title: 'Attention',
          cap: 'code, failures, register',
          body: `<div id="dashAttention">${skelRows(2)}</div>`,
        })}
      </div>
      <div class="duo-grid">
        ${v.panel({
          title: 'Runs by status',
          cap: 'all recorded runs',
          bodyClass: 'q-chart-body',
          body: '<div class="chart-box q-skel-chart" id="dashStatus" aria-hidden="true"></div>',
        })}
        ${v.panel({
          title: 'Runs per handle',
          cap: 'execution share',
          bodyClass: 'q-chart-body',
          body: '<div class="chart-box q-skel-chart" id="dashHandles" aria-hidden="true"></div>',
        })}
      </div>
      <div class="duo-grid">
        ${v.panel({
          title: 'Execution environments',
          cap: 'backend availability',
          body: `<div id="dashBackends">${skelRows(3)}</div>`,
        })}
        ${v.panel({
          title: 'Latest runs',
          cap: 'newest first',
          actions: '<a href="#queue" class="text-mono text-xs">all tasks →</a>',
          body: `<div id="dashRecent">${skelRows(3)}</div>`,
        })}
      </div>
    </div>`;
  }

  function attention() {
    const reg = (selfBlob && selfBlob.register) || {};
    const recentFailures = runs.filter(r =>
      (r.status === 'failed' || r.status === 'timed_out') &&
      atMs(r.started_at) >= Date.now() - 86400000);
    const items = [];
    if (recentFailures.length) items.push([`${recentFailures.length} failed run${recentFailures.length === 1 ? '' : 's'} · 24h`, 'Review the latest task journals.', '#queue']);
    if (reg.code_missing) items.push([`${reg.code_missing} handle${reg.code_missing === 1 ? '' : 's'} missing code`, 'The register points at packages that are not on disk.', '#handlers']);
    if (reg.inactive) items.push([`${reg.inactive} inactive handle${reg.inactive === 1 ? '' : 's'}`, 'Inactive handles refuse new tasks.', '#handlers']);
    if (!items.length) {
      return '<div class="q-empty"><div class="q-empty-title">No attention needed.</div><p>Register coherent · no recent failures · backends available.</p></div>';
    }
    return `<div class="q-attention">${items.map(([title, note, href]) =>
      `<a class="q-attention-row" href="${href}"><span class="src-dot" style="background:var(--color-warning)"></span>
        <span><b>${CTES.esc(title)}</b><span>${CTES.esc(note)}</span></span>
        ${CTES.icon('chevron-right', 12)}</a>`).join('')}</div>`;
  }

  function draw() {
    const reg = selfBlob.register || {};
    const r24 = selfBlob.runs || {};
    const q = selfBlob.queue || {};
    const failed24 = runs.filter(r =>
      (r.status === 'failed' || r.status === 'timed_out') &&
      atMs(r.started_at) >= Date.now() - 86400000).length;
    document.getElementById('dashStats').innerHTML = v.statRow([
      ['box', 'ink', `${reg.active ?? '—'}/${reg.handles ?? '—'}`, 'Active handles', 'registered'],
      ['hourglass', 'warn', q.pending || 0, 'Queued', 'waiting'],
      ['play', 'ok', q.running || 0, 'Running', 'worker active'],
      ['check-circle', 'ink', r24.last_24h || 0, 'Runs · 24h', 'executions'],
      ['activity', 'ok', r24.success_rate_24h != null ? Math.round(r24.success_rate_24h * 100) + '%' : '—', 'Success · 24h', 'of finished'],
      ['alert-triangle', failed24 ? 'bad' : 'ink', failed24, 'Failed · 24h', failed24 ? 'needs attention' : 'none'],
    ], { className: 'is-ledger' });

    const active = activeQueue();
    const qHost = document.getElementById('dashQueue');
    if (qHost) {
      if (active.length) {
        qHost.innerHTML = active.slice(0, 8).map(t => `<a class="q-feed-row" href="#queue/${CTES.esc(t.id)}">
          <span class="src-dot" style="background:${statusColor(t.state)}"></span>
          <span class="q-feed-main"><b>${CTES.esc(t.objective || t.handle_id)}</b>
            <span>${CTES.esc(t.emitter || 'operator')} · ${CTES.esc(t.handle_id)} · ${CTES.esc(t.state)}</span></span>
          <span class="q-feed-age">${CTES.esc(CTES.Store.fmtTime(t.submitted_at).slice(11))}</span>
          ${CTES.icon('chevron-right', 12)}</a>`).join('');
      } else {
        const last = lastTerminal();
        qHost.innerHTML = `<div class="q-empty"><div class="q-empty-title">Queue is clear.</div>
          <p>Worker idle${last ? ` · last completed ${CTES.esc(CTES.Store.fmtTime(last.finished_at || last.updated_at))}` : ''}.
          ${last ? `<a href="#queue/${CTES.esc(last.id)}" class="text-mono text-xs">Open last task →</a>` : ''}</p></div>`;
      }
    }
    const attentionHost = document.getElementById('dashAttention');
    if (attentionHost) attentionHost.innerHTML = attention();

    const live = document.getElementById('dashLive');
    if (live) live.textContent = q.running ? `Working · ${q.running} running` : (q.pending ? `Queued · ${q.pending} waiting` : 'Idle');
    const pulse = document.getElementById('dashPulse');
    if (pulse) pulse.classList.toggle('is-idle', !q.running);
    const updated = document.getElementById('dashUpdated');
    if (updated) updated.textContent = `updated ${new Date().toTimeString().slice(0, 8)}`;

    drawCharts();
    drawBackends();
    drawRecent();
  }

  function drawCharts() {
    (CTES._charts || []).forEach(c => { try { c.dispose(); } catch (e) {} });
    CTES._charts = [];
    ['dashStatus', 'dashHandles'].forEach(id => document.getElementById(id)?.classList.remove('q-skel-chart'));
    const byStatus = (selfBlob.runs || {}).by_status || {};
    const chart1 = echarts.init(document.getElementById('dashStatus'));
    chart1.setOption({
      color: Object.keys(byStatus).map(statusColor),
      tooltip: { trigger: 'item' },
      series: [{
        type: 'pie', radius: ['52%', '78%'], center: ['50%', '50%'],
        label: { show: true, formatter: '{b}\n{c}', fontFamily: 'DM Mono', fontSize: 11, color: token('--ink-3') },
        data: Object.entries(byStatus).map(([name, value]) => ({ name, value })),
        itemStyle: { borderColor: token('--paper'), borderWidth: 2 },
      }],
    });
    chart1.on('click', p => CTES.applyFilter({ status: p.name }));
    CTES._charts.push(chart1);

    const byHandle = {};
    (CTES.Store.handles() || []).forEach(h => {
      if (h.stats && h.stats.total) byHandle[h.id] = h.stats.total;
    });
    const names = Object.keys(byHandle).sort();
    const chart2 = echarts.init(document.getElementById('dashHandles'));
    chart2.setOption({
      grid: { left: 8, right: 16, top: 12, bottom: 8, containLabel: true },
      tooltip: { trigger: 'axis' },
      xAxis: { type: 'value', splitLine: { show: false } },
      yAxis: { type: 'category', data: names, axisLabel: { fontFamily: 'DM Mono', fontSize: 11, color: token('--ink-3') } },
      series: [{ type: 'bar', data: names.map(n => byHandle[n]), itemStyle: { color: token('--gold'), borderRadius: [0, 3, 3, 0] }, barMaxWidth: 16 }],
    });
    chart2.on('click', p => CTES.applyFilter({ handle: p.name }));
    CTES._charts.push(chart2);
  }

  function drawBackends() {
    const b = (selfBlob && selfBlob.backends) || {};
    const row = (k, val, ok) => `<div class="meta-row"><span class="meta-key">${k}</span><span class="meta-val"><span class="src-health"><span class="src-dot" style="background:${ok ? 'var(--color-success)' : 'var(--ink-5)'}"></span>${val}</span></span></div>`;
    document.getElementById('dashBackends').innerHTML = `<div class="meta-table">
      ${row('docker cli', b.docker_cli ? 'present' : 'absent', b.docker_cli)}
      ${row('docker image', `${CTES.esc(b.docker_image || '—')}${b.docker_image_ready ? '' : ' (pulled on first use)'}`, b.docker_cli)}
      ${row('subprocess fallback', 'always available', true)}
      ${row('default backend', CTES.esc(b.default || 'auto'), true)}
      ${row('store', CTES.esc((selfBlob.store || {}).db || 'ctes'), true)}
    </div>`;
  }

  function drawRecent() {
    const host = document.getElementById('dashRecent');
    if (!host) return;
    if (!runs.length) {
      host.innerHTML = '<div class="q-empty"><div class="q-empty-title">No runs yet.</div><p>Run a handle to create the first task.</p></div>';
      return;
    }
    host.innerHTML = runs.slice(0, 8).map(r => `<a class="q-feed-row" href="#queue" data-run="${CTES.esc(r.id)}">
      <span class="src-dot" style="background:${statusColor(r.status)}"></span>
      <span class="q-feed-main"><b>${CTES.esc(r.handle_id)}</b><span>${CTES.esc(r.status)} · ${CTES.esc(CTES.Store.fmtDur(r.duration_ms))}</span></span>
      <span class="q-feed-age">${CTES.esc(CTES.Store.fmtTime(r.started_at).slice(11))}</span>
      ${CTES.icon('chevron-right', 12)}</a>`).join('');
    host.querySelectorAll('[data-run]').forEach(el => el.addEventListener('click', (e) => {
      e.preventDefault();
      CTES.Queue.showRun(el.dataset.run);
    }));
  }

  async function afterRender() {
    const routeAtStart = CTES.current;
    try {
      const [, selfData, runRows, queueRows] = await Promise.all([
        CTES.Store.load(),
        CTES.Store.selfBlob(),
        fetch('api/runs?limit=200').then(r => r.json()),
        fetch('api/queue?limit=500').then(r => r.json()),
      ]);
      if (CTES.current !== routeAtStart) return;
      selfBlob = selfData;
      runs = runRows;
      queue = queueRows;
      draw();
    } catch (e) {
      if (CTES.current !== routeAtStart) return;
      const stats = document.getElementById('dashStats');
      const recent = document.getElementById('dashRecent');
      if (stats) stats.innerHTML = '';
      if (recent) recent.innerHTML = `<div class="q-empty"><div class="q-empty-title">Could not reach the store.</div><p>${CTES.esc(e.message)}</p></div>`;
    } finally {
      // A slow dashboard read must not mark a view the reader has moved to.
      if (CTES.current === routeAtStart) CTES.setUIState('ready');
    }
  }

  return { render, afterRender };
})();
