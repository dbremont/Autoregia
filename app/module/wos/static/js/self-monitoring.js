/* ════════════════════════════════════════════════════════════
   WOS Self Monitoring — WOS does not execute; it delegates.

   This view projects the CTES handles that do WOS work and the
   derived-data readiness those handles produce. The raw task
   journal belongs to CTES; this page links to it instead of
   duplicating it.

   Data: /api/self/execution (CTES handles + WOS projections)
         /api/sources/audit  (source configuration changes)
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.SelfMonitoring = (() => {
  const v = WOS.view;
  const REFRESH_MS = 30_000;
  let data = null, audit = null, timer = null;

  const esc = (s) => WOS.esc(s);
  const fmtRel = (ms) => {
    if (!ms) return '—';
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min ago';
    if (s < 86400) return Math.floor(s / 3600) + ' h ago';
    return Math.floor(s / 86400) + ' d ago';
  };
  const dotClass = (state) => state === 'ok' ? 'ok' : state === 'warn' ? 'warn' : 'idle';

  function render() {
    return `<div class="ov-page sm-view animate-in">
      ${v.masthead({
        eyebrow: 'System · Observability',
        title: 'Self Monitoring',
        sub: 'WOS delegates every computation to CTES. Here is the handle projection for WOS work and the readiness of the derived data — not a second execution journal.',
        side: '<a class="sm-open-ctes" href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">Open CTES queue →</a>',
      })}
      <div id="smStats"></div>
      ${v.panel({
        title: 'Handle projection',
        cap: 'CTES handles used by WOS',
        className: 'animate-in',
        body: '<div id="smHandles" class="sm-panel sm-loading">loading…</div>',
      })}
      ${v.panel({
        title: 'Derived data readiness',
        cap: 'what the handles have produced',
        className: 'animate-in',
        body: '<div id="smReady" class="sm-panel sm-loading">loading…</div>',
      })}
      ${v.panel({
        title: 'Source changes',
        cap: 'add · retime · pause · remove — newest first',
        className: 'animate-in',
        body: '<div id="smAudit" class="sm-panel sm-loading">loading…</div>',
      })}
    </div>`;
  }

  function drawStats() {
    const s = (data && data.summary) || {};
    document.getElementById('smStats').innerHTML = v.statRow([
      { icon: 'workflow', tint: 'ink', value: s.handles ?? '—', label: 'handles', opts: { text: false } },
      { icon: 'play', tint: 'ink', value: s.running ?? '—', label: 'running now', opts: { text: false } },
      { icon: 'hourglass', tint: 'ink', value: s.pending ?? '—', label: 'queued', opts: { text: false } },
      { icon: 'circle-x', tint: 'bad', value: s.failed ?? '—', label: 'failed', opts: { text: false } },
      { icon: 'gauge', tint: 'warn', value: s.ivs_pending ?? '—', label: 'IVS pending', opts: { text: false } },
    ], { className: 'is-ledger' });
  }

  function drawHandles() {
    const host = document.getElementById('smHandles');
    host.classList.remove('sm-loading');
    const rows = (data && data.handles) || [];
    if (!rows.length) {
      host.innerHTML = '<div class="empty-state">no handles reported by CTES</div>';
      return;
    }
    host.innerHTML = `<div class="src-table-wrap"><table class="src-table sm-handle-table">
      <thead><tr>
        <th scope="col">Handle</th><th scope="col">State</th>
        <th scope="col">Pending</th><th scope="col">Running</th>
        <th scope="col">Failed</th><th scope="col">Last run</th>
        <th scope="col">Success</th>
      </tr></thead>
      <tbody>${rows.map(h => `<tr>
        <td><div class="src-src-names">
          <a class="sm-handle-link" href="/ate/tool/ctes/#handlers/${encodeURIComponent(h.id)}" target="_blank" rel="noopener">${esc(h.name)}</a>
          <div class="src-id">${esc(h.id)}</div>
        </div></td>
        <td><span class="sm-state"><span class="sm-dot" style="background:var(${h.status === 'active' ? '--color-success' : '--color-text-muted'})"></span>${esc(h.status)}</span></td>
        <td class="src-num">${h.pending}</td>
        <td class="src-num">${h.running}</td>
        <td class="src-num">${h.failed}</td>
        <td class="sm-when"><span class="src-ago">${fmtRel(h.last_run_ms)}</span>
          ${h.last_status ? `<small>${esc(h.last_status)}</small>` : ''}</td>
        <td class="src-num">${h.success == null ? '—' : h.success + '%'}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  function drawReadiness() {
    const host = document.getElementById('smReady');
    host.classList.remove('sm-loading');
    const rows = (data && data.readiness) || [];
    if (!rows.length) {
      host.innerHTML = '<div class="empty-state">no readiness signals</div>';
      return;
    }
    host.innerHTML = `<div class="src-table-wrap"><table class="src-table sm-ready-table">
      <thead><tr><th scope="col">Signal</th><th scope="col">Coverage</th><th scope="col">Freshness</th></tr></thead>
      <tbody>${rows.map(r => `<tr>
        <td><span class="src-health"><span class="src-dot ${dotClass(r.state)}"></span>${esc(r.label)}</span></td>
        <td class="src-num">${esc(r.value)}</td>
        <td class="src-ago">${esc(r.note)}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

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
    ['smStats', 'smHandles', 'smReady', 'smAudit'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      if (id === 'smStats') { el.innerHTML = ''; return; }
      el.classList.add('sm-loading');
      el.innerHTML = 'loading…';
    });
  }

  function setError() {
    document.getElementById('smStats').innerHTML = '';
    for (const id of ['smHandles', 'smReady']) {
      const el = document.getElementById(id);
      if (!el) continue;
      el.classList.remove('sm-loading');
      el.innerHTML = '<div class="empty-state">could not read the CTES projection</div>';
    }
    const retry = document.getElementById('smHandles');
    if (retry) retry.innerHTML += '<button type="button" class="btn-primary" id="smRetry">Retry</button>';
    document.getElementById('smRetry')?.addEventListener('click', () => { setLoading(); load(); });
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
      fetch('./api/self/execution')
        .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(j => { data = j; drawStats(); drawHandles(); drawReadiness(); }),
      loadAudit(),
    ]).catch(setError);
  }

  function afterRender() {
    setLoading();
    load();
    timer = setInterval(() => {
      if (!document.getElementById('smHandles')) {
        clearInterval(timer); timer = null; return;
      }
      load();
    }, REFRESH_MS);
  }

  return { render, afterRender };
})();
