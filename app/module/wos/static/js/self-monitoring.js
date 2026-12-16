/* ════════════════════════════════════════════════════════════
   WOS Self monitoring — WOS does not execute; it delegates.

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
  const AUDIT_ROWS = 5;
  let data = null, audit = null, timer = null;

  const esc = (s) => WOS.esc(s);
  const dotClass = (state) => state === 'ok' ? 'ok' : state === 'warn' ? 'warn' : 'idle';
  const rel = (ms) => ms ? v.fmtRel(ms) : '—';
  const exact = (ms) => ms ? `${v.date(ms)} · ${v.clock(ms)}` : '';

  // The server records a diff as `key: repr → repr` ("enabled: True →
  // False", "interval_s: 3600 → 7200"). Say it in words.
  function humanDetail(e) {
    const raw = String(e.summary || '').trim();
    if (!raw) return '—';
    return raw
      .replace(/enabled: True → False/g, 'enabled → disabled')
      .replace(/enabled: False → True/g, 'disabled → enabled')
      .replace(/\binterval_s:/g, 'interval:')
      .replace(/\bTrue\b/g, 'on')
      .replace(/\bFalse\b/g, 'off');
  }

  // ── loading placeholders ────────────────────────────────────
  function skel(w) { return `<span class="sm-skel" style="width:${w}"></span>`; }
  function listSkeleton(n, widths) {
    return `<div class="sm-skel-list" aria-hidden="true">${Array.from({ length: n }, () =>
      `<div class="sm-skel-row">${widths.map(skel).join('')}</div>`).join('')}</div>`;
  }
  function readySkeleton(n) {
    return `<div class="sm-skel-list" aria-hidden="true">${Array.from({ length: n }, () =>
      `<div class="sm-skel-block">${skel('45%')}<span class="sm-skel sm-skel-track"></span>${skel('30%')}</div>`).join('')}</div>`;
  }

  function emptyState(icon, head, line, action = '') {
    return `<div class="empty-state sm-empty">
      <div class="empty-icon">${WOS.icon(icon, 32)}</div>
      <h3>${esc(head)}</h3>
      <p>${esc(line)}</p>
      ${action}
    </div>`;
  }

  // ── page ────────────────────────────────────────────────────
  function render() {
    return `<div class="ov-page sm-view animate-in">
      ${v.masthead({
        eyebrow: 'System · Observability',
        title: 'Self monitoring',
        sub: 'WOS delegates every computation to CTES. This is the handle projection for WOS work and the readiness of the derived data — not a second execution journal.',
        side: '<span class="sm-asof" id="smAsOf" aria-live="polite">reading CTES…</span>',
      })}
      <div class="sm-verdict is-idle" id="smVerdict">
        <span class="sm-verdict-dot" aria-hidden="true"></span>
        <p class="sm-verdict-text" id="smVerdictText">Reading the CTES projection…</p>
      </div>
      <div id="smStats"></div>
      <div class="sm-grid">
        ${v.panel({
          title: 'Handle projection',
          cap: 'CTES handles used by WOS',
          className: 'animate-in',
          actions: '<a class="sm-open-ctes" href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">Open CTES queue →</a>',
          body: `<div id="smHandles" class="sm-panel" aria-busy="true">${listSkeleton(6, ['42%', '18%', '16%', '12%'])}</div>`,
        })}
        ${v.panel({
          title: 'Derived data readiness',
          cap: 'Coverage and freshness',
          className: 'animate-in',
          body: `<div id="smReady" class="sm-panel" aria-busy="true">${readySkeleton(6)}</div>`,
        })}
      </div>
      ${v.panel({
        title: 'Source change',
        cap: 'Newest first',
        className: 'animate-in',
        actions: '<a class="sm-open-ctes" href="#sources">Open sources →</a>',
        body: `<div id="smAudit" class="sm-panel" aria-busy="true">${listSkeleton(4, ['20%', '14%', '30%', '28%'])}</div>`,
      })}
    </div>`;
  }

  // ── verdict ─────────────────────────────────────────────────
  function setVerdict(tone, html) {
    const el = document.getElementById('smVerdict');
    if (!el) return;
    el.className = 'sm-verdict is-' + tone;
    const text = document.getElementById('smVerdictText');
    if (text) text.innerHTML = html;
  }

  function drawVerdict() {
    const s = (data && data.summary) || {};
    const handles = (data && data.handles) || [];
    const active = handles.filter(h => h.status === 'active').length;
    const missing = handles.length - active;
    const parts = [];
    if (s.running) parts.push(`${s.running} running`);
    if (s.pending) parts.push(`${s.pending} queued`);
    if (s.failed) parts.push(`${s.failed} failed run${s.failed === 1 ? '' : 's'}`);
    if (s.ivs_pending) parts.push(`${s.ivs_pending} IVS pending`);
    if (s.enrich_pending) parts.push(`${s.enrich_pending} enrichment pending`);

    let tone = 'ok';
    let lead = handles.length
      ? `All ${active} handle${active === 1 ? '' : 's'} active`
      : 'No handles reported';
    if (missing) {
      tone = 'bad';
      lead = `${missing} handle${missing === 1 ? '' : 's'} not active`;
    } else if (s.failed || s.ivs_pending || s.enrich_pending) {
      tone = 'warn';
    }
    const tail = parts.length ? parts.join(' · ') : 'nothing queued';
    setVerdict(tone, `<b>${esc(lead)}</b> — ${esc(tail)}.`);
  }

  // ── KPI ledger ──────────────────────────────────────────────
  function drawStats() {
    const s = (data && data.summary) || {};
    const host = document.getElementById('smStats');
    if (!host) return;
    host.innerHTML = v.statRow([
      { icon: 'workflow', tint: 'ink', value: s.handles ?? '—', label: 'Handle', opts: { text: false } },
      { icon: 'play', tint: 'ink', value: s.running ?? '—', label: 'Running', opts: { text: false } },
      { icon: 'hourglass', tint: 'ink', value: s.pending ?? '—', label: 'Queued', opts: { text: false } },
      { icon: 'circle-x', tint: 'bad', value: s.failed ?? '—', label: 'Failed', opts: { text: false } },
      { icon: 'gauge', tint: 'warn', value: s.ivs_pending ?? '—', label: 'IVS pending', opts: { text: false } },
    ], { className: 'is-ledger' });
  }

  // ── handles ─────────────────────────────────────────────────
  function drawHandles() {
    const host = document.getElementById('smHandles');
    if (!host) return;
    host.removeAttribute('aria-busy');
    const rows = (data && data.handles) || [];
    if (!rows.length) {
      host.innerHTML = emptyState('workflow', 'No handle reported',
        'CTES returned no handle projection for WOS.',
        '<a class="btn btn-secondary btn-sm" href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">Open CTES queue</a>');
      return;
    }
    host.innerHTML = `<div class="src-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="src-table sm-handle-table">
      <thead><tr>
        <th scope="col">Handle</th>
        <th scope="col">Live</th>
        <th scope="col" class="sm-num">Last run</th>
        <th scope="col" class="sm-num">Success</th>
      </tr></thead>
      <tbody>${rows.map(h => {
        const live = [
          h.running ? `${h.running} running` : '',
          h.pending ? `${h.pending} queued` : '',
        ].filter(Boolean);
        const state = h.status === 'active' ? 'ok' : 'bad';
        const last = h.last_status && h.last_status !== 'completed'
          ? `<small class="sm-fail">${esc(h.last_status)}</small>` : '';
        return `<tr>
          <td><div class="src-src-names">
            <a class="sm-handle-link" href="/ate/tool/ctes/#handlers/${encodeURIComponent(h.id)}" target="_blank" rel="noopener">
              <span class="src-dot ${state}" aria-hidden="true"></span>${esc(h.name)}</a>
            <div class="src-id">${esc(h.id)}</div>
          </div></td>
          <td class="sm-live${live.length ? '' : ' is-idle'}">${esc(live.join(' · ') || 'idle')}</td>
          <td class="sm-when"><span class="src-ago" title="${esc(exact(h.last_run_ms))}">${rel(h.last_run_ms)}</span>${last}</td>
          <td class="sm-success"><span class="src-num">${h.success == null ? '—' : h.success + '%'}</span>
            ${h.failed ? `<small class="sm-fail">${h.failed} failed</small>` : ''}</td>
        </tr>`;
      }).join('')}</tbody></table></div>`;
  }

  // ── readiness ───────────────────────────────────────────────
  function drawReadiness() {
    const host = document.getElementById('smReady');
    if (!host) return;
    host.removeAttribute('aria-busy');
    const rows = (data && data.readiness) || [];
    if (!rows.length) {
      host.innerHTML = emptyState('database', 'No readiness signal',
        'The derived-data projections have not reported yet.');
      return;
    }
    host.innerHTML = `<div class="sm-ready">${rows.map(r => {
      const pct = Number.isFinite(r.pct) ? Math.max(0, Math.min(100, r.pct)) : null;
      const note = r.note ? esc(r.note) : '';
      return `<div class="sm-ready-row">
        <div class="sm-ready-head">
          <span class="src-health"><span class="src-dot ${dotClass(r.state)}" aria-hidden="true"></span>${esc(r.label)}</span>
          <span class="sm-ready-val">${esc(r.value)}</span>
        </div>
        ${pct == null ? '' : `<div class="sm-ready-track" role="img" aria-label="${pct}% ready"><i style="width:${pct}%"></i></div>`}
        <div class="sm-ready-note">${note}${pct == null ? '' : (note ? ' · ' : '') + pct + '%'}</div>
      </div>`;
    }).join('')}</div>`;
  }

  // ── source change ───────────────────────────────────────────
  function drawAudit() {
    const host = document.getElementById('smAudit');
    if (!host) return;
    host.removeAttribute('aria-busy');
    const rows = ((audit && audit.entries) || []).slice(0, AUDIT_ROWS);
    if (!rows.length) {
      host.innerHTML = emptyState('file-text', 'No source change',
        'The configuration change log is empty.',
        '<a class="btn btn-secondary btn-sm" href="#sources">Open sources</a>');
      return;
    }
    host.innerHTML = `<div class="src-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="src-table sm-audit-table">
      <thead><tr>
        <th scope="col">When</th><th scope="col">Change</th>
        <th scope="col">Source</th><th scope="col">Detail</th>
      </tr></thead>
      <tbody>${rows.map(e => `<tr>
        <td class="sm-when"><span class="src-ago" title="${esc(exact(e.at_ms))}">${rel(e.at_ms)}</span>
          <small>${esc(e.at_ms ? v.date(e.at_ms) : '')}</small></td>
        <td><span class="sm-audit-a sm-audit-${esc(e.action)}">${esc(e.action)}</span></td>
        <td><div class="src-src-names"><div class="src-name">${esc(e.id)}</div>
          <div class="src-id">${esc(e.source || '')}</div></div></td>
        <td class="sm-audit-d">${esc(humanDetail(e))}</td>
      </tr>`).join('')}</tbody></table></div>`;
  }

  // ── states ──────────────────────────────────────────────────
  function setLoading() {
    data = null;
    setVerdict('idle', 'Reading the CTES projection…');
    const stats = document.getElementById('smStats');
    if (stats) stats.innerHTML = v.statRow([], { skeleton: 5, className: 'is-ledger' });
    const handles = document.getElementById('smHandles');
    if (handles) {
      handles.setAttribute('aria-busy', 'true');
      handles.innerHTML = listSkeleton(6, ['42%', '18%', '16%', '12%']);
    }
    const ready = document.getElementById('smReady');
    if (ready) {
      ready.setAttribute('aria-busy', 'true');
      ready.innerHTML = readySkeleton(6);
    }
    const auditHost = document.getElementById('smAudit');
    if (auditHost) {
      auditHost.setAttribute('aria-busy', 'true');
      auditHost.innerHTML = listSkeleton(4, ['20%', '14%', '30%', '28%']);
    }
  }

  function setError() {
    data = null;
    setVerdict('bad', '<b>The CTES projection could not be read.</b> Retry, or open the Execution queue.');
    const stats = document.getElementById('smStats');
    if (stats) stats.innerHTML = '';
    const handles = document.getElementById('smHandles');
    if (handles) {
      handles.removeAttribute('aria-busy');
      handles.innerHTML = emptyState('circle-x', 'Projection unavailable',
        'CTES did not answer the handle projection.',
        '<button type="button" class="btn btn-secondary btn-sm" id="smRetry">Retry</button>');
      document.getElementById('smRetry')?.addEventListener('click', () => { setLoading(); load(); });
    }
    const ready = document.getElementById('smReady');
    if (ready) {
      ready.removeAttribute('aria-busy');
      ready.innerHTML = emptyState('database', 'Readiness unavailable',
        'The derived-data projections could not be read.');
    }
    const auditHost = document.getElementById('smAudit');
    if (auditHost) {
      auditHost.removeAttribute('aria-busy');
      auditHost.innerHTML = emptyState('file-text', 'Source audit unavailable',
        'The configuration change log could not be read.',
        '<button type="button" class="btn btn-secondary btn-sm" id="smAuditRetry">Retry</button>');
      document.getElementById('smAuditRetry')?.addEventListener('click', () => {
        auditHost.setAttribute('aria-busy', 'true');
        auditHost.innerHTML = listSkeleton(4, ['20%', '14%', '30%', '28%']);
        loadAudit();
      });
    }
  }

  function setAsOf() {
    const el = document.getElementById('smAsOf');
    if (el) el.textContent = `updated ${v.clock(Date.now())}`;
  }

  // ── data ────────────────────────────────────────────────────
  function loadAudit() {
    return fetch('./api/sources/audit?limit=20')
      .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(j => { audit = j; drawAudit(); })
      .catch(() => {
        audit = null;
        const host = document.getElementById('smAudit');
        if (!host) return;
        host.removeAttribute('aria-busy');
        host.innerHTML = emptyState('file-text', 'Source audit unavailable',
          'The configuration change log could not be read.',
          '<button type="button" class="btn btn-secondary btn-sm" id="smAuditRetry">Retry</button>');
        document.getElementById('smAuditRetry')?.addEventListener('click', () => {
          host.setAttribute('aria-busy', 'true');
          host.innerHTML = listSkeleton(4, ['20%', '14%', '30%', '28%']);
          loadAudit();
        });
      });
  }

  function load() {
    return Promise.all([
      fetch('./api/self/execution')
        .then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(j => {
          data = j;
          drawVerdict();
          drawStats();
          drawHandles();
          drawReadiness();
          setAsOf();
        }),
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
