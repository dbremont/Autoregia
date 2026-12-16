/* ════════════════════════════════════════════════════════════
   CTES Self monitoring — is CTES itself sound? Store integrity,
   queue and run health, register coherence, backend availability.
   ════════════════════════════════════════════════════════════ */
window.CTES = window.CTES || {};
CTES.SelfMonitoring = (() => {
  const v = CTES.view;
  const STATUS_TOKEN = {
    completed: '--color-info', failed: '--color-danger', timed_out: '--color-warning',
    pending: '--color-warning', running: '--color-success', cancelled: '--ink-5',
  };
  let data = null;

  function token(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || 'var(--ink-5)';
  }
  function statusColor(s) { return token(STATUS_TOKEN[s] || '--ink-5'); }
  function row(label, val, ok) {
    return `<div class="meta-row"><span class="meta-key">${label}</span><span class="meta-val"><span class="src-health"><span class="src-dot" style="background:${ok === false ? 'var(--color-danger)' : (ok === true ? 'var(--color-success)' : 'var(--ink-5)')}"></span>${val}</span></span></div>`;
  }

  function render() {
    return `<div class="ov-page q-page animate-in">
      ${v.masthead({
        eyebrow: 'System',
        title: 'Self monitoring',
        sub: 'Store integrity, queue health, execution outcomes and the environment CTES runs in.',
        side: '<span id="smVerdict" class="ov-live"><span class="ov-pulse is-idle"></span>Checking…</span><span class="ov-asof" id="smUpdated">—</span>',
      })}
      <div id="smStats"></div>
      <div class="duo-grid">
        ${v.panel({
          title: 'Documents by type',
          cap: 'what the store holds',
          actions: '<span class="form-hint" id="smDb"></span>',
          body: '<div id="smDocs"><div class="q-empty">Loading…</div></div>',
        })}
        ${v.panel({
          title: 'Execution health',
          cap: 'queue and runs',
          body: '<div id="smRuns"><div class="q-empty">Loading…</div></div>',
        })}
      </div>
      <div class="duo-grid">
        ${v.panel({
          title: 'Register coherence',
          cap: 'handles and packages',
          body: '<div id="smRegister"><div class="q-empty">Loading…</div></div>',
        })}
        ${v.panel({
          title: 'Backends & footprint',
          cap: 'execution environment',
          body: '<div id="smBackends"><div class="q-empty">Loading…</div></div>',
        })}
      </div>
      ${v.panel({
        title: 'Attention',
        cap: 'last failure and operator follow-up',
        body: '<div id="smFailure"><div class="q-empty">No failures on record.</div></div>',
      })}
    </div>`;
  }

  function draw() {
    const d = data;
    const up = d.uptime_s != null ? CTES.Store.fmtDur(d.uptime_s * 1000) : '—';
    const docs = d.store.docs || {};
    const totalDocs = Object.values(docs).reduce((a, b) => a + b, 0);
    const f = (d.runs || {}).last_failure;
    const reg = d.register || {};
    const failed24 = Object.entries((d.runs || {}).by_status || {})
      .filter(([k]) => k === 'failed' || k === 'timed_out')
      .reduce((a, [, n]) => a + n, 0);
    const attention = !!(reg.code_missing || f || failed24);

    document.getElementById('smStats').innerHTML = v.statRow([
      ['clock', 'ink', up, 'Uptime', 'server process'],
      ['archive', 'ink', totalDocs, 'Docs', 'store'],
      ['clipboard-list', 'ink', docs.task ?? 0, 'Tasks', 'execution history'],
      ['check-circle', 'ink', (d.runs || {}).last_24h ?? 0, 'Runs · 24h', 'executions'],
      ['activity', 'ok', (d.runs || {}).success_rate_24h != null ? Math.round(d.runs.success_rate_24h * 100) + '%' : '—', 'Success · 24h', 'of finished'],
      ['alert-triangle', attention ? 'bad' : 'ink', reg.code_missing || 0, 'Code missing', attention ? 'inspect register' : 'none'],
    ], { className: 'is-ledger' });

    const verdict = document.getElementById('smVerdict');
    if (verdict) verdict.innerHTML = `<span class="ov-pulse${attention ? '' : ' is-idle'}"></span>${attention ? 'Attention' : 'Nominal'}`;
    const updated = document.getElementById('smUpdated');
    if (updated) updated.textContent = `updated ${new Date().toTimeString().slice(0, 8)}`;
    document.getElementById('smDb').textContent = `db ${d.store.db || 'ctes'}`;

    const types = [['handle', 'handles'], ['task', 'tasks'], ['run', 'runs'], ['audit', 'audit records'], ['settings', 'settings']];
    if (docs.task_spec) types.push(['task_spec', 'task specs · legacy API']);
    document.getElementById('smDocs').innerHTML = `<div class="meta-table">
      ${types.map(([k, label]) => row(label, docs[k] ?? 0)).join('')}
    </div>`;

    const byStatus = (d.runs || {}).by_status || {};
    const queue = d.queue || {};
    document.getElementById('smRuns').innerHTML = `<div class="meta-table">
      ${row('queue pending', queue.pending ?? 0)}
      ${row('queue running', queue.running ?? 0)}
      ${row('queue completed', queue.completed ?? 0)}
      ${Object.keys(byStatus).length
        ? Object.entries(byStatus).map(([s, n]) => `<div class="meta-row"><span class="meta-key"><span class="src-health"><span class="src-dot" style="background:${statusColor(s)}"></span>${CTES.esc(s)} runs</span></span><span class="meta-val">${n}</span></div>`).join('')
        : '<div class="q-empty"><div class="q-empty-title">No runs yet.</div></div>'}
      ${row('success rate · 24h', (d.runs || {}).success_rate_24h != null ? Math.round(d.runs.success_rate_24h * 100) + '%' : '—')}
    </div>`;

    document.getElementById('smRegister').innerHTML = `<div class="meta-table">
      ${row('handles registered', reg.handles ?? '—')}
      ${row('active', reg.active ?? '—', (reg.inactive || 0) === 0 ? true : null)}
      ${row('inactive', reg.inactive ?? 0, (reg.inactive || 0) ? false : true)}
      ${row('code missing', reg.code_missing || 0, !reg.code_missing)}
      ${reg.code_missing_ids && reg.code_missing_ids.length
        ? `<div class="meta-row"><span class="meta-key">missing ids</span><span class="meta-val text-mono text-xs">${CTES.esc(reg.code_missing_ids.join(', '))}</span></div>` : ''}
    </div>`;

    const b = d.backends || {};
    const pk = d.packages || {};
    document.getElementById('smBackends').innerHTML = `<div class="meta-table">
      ${row('default backend', CTES.esc(b.default || 'auto'))}
      ${row('docker cli', b.docker_cli ? 'present' : 'absent', b.docker_cli)}
      ${row('docker image', CTES.esc(b.docker_image || '—'), b.docker_cli)}
      ${row('handles on disk', pk.handles_on_disk ?? '—')}
      ${row('packages footprint', CTES.Store.fmtBytes(pk.disk_bytes))}
      ${row('effective log limit', CTES.Store.fmtBytes((d.settings || {}).log_limit))}
      ${row('execution retention', (d.settings || {}).run_retention === 0 ? 'unlimited' : `${(d.settings || {}).run_retention} tasks`)}
    </div>`;

    document.getElementById('smFailure').innerHTML = !f ? '<div class="q-empty"><div class="q-empty-title">No failures on record.</div><p>Nothing needs operator attention from the execution journal.</p></div>' : `
      <div class="meta-table">
        ${row('run', `<a href="#queue" class="text-mono text-xs" id="smFailRun">${CTES.esc(f.id)}</a>`)}
        ${row('handle', CTES.esc(f.handle_id))}
        ${row('status', CTES.esc(f.status))}
        ${row('started', CTES.Store.fmtTime(f.started_at))}
        ${f.error ? row('error', `<span class="q-danger">${CTES.esc(f.error)}</span>`) : ''}
      </div>`;
    document.getElementById('smFailRun')?.addEventListener('click', (e) => {
      e.preventDefault(); CTES.Queue.showRun(f.id);
    });
  }

  async function afterRender() {
    try {
      data = await CTES.Store.selfBlob();
      draw();
    } catch (e) {
      document.getElementById('smStats').innerHTML = '';
      document.getElementById('smDocs').innerHTML = `<div class="q-empty"><div class="q-empty-title">Could not reach the store.</div><p>${CTES.esc(e.message)}</p></div>`;
    }
  }

  return { render, afterRender };
})();
