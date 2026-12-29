/* AOOS Problematization — the problem declaration register.
 *
 * A problem is a structured declaration (PRB-*): what is wrong, where it shows
 * up, what it costs, the current root-cause hypothesis, its status/severity,
 * and optional links to AOOS actions. Problems live in the CouchDB ``aoos`` DB
 * alongside actions, blocks and sessions. */
window.AO = window.AO || {};

AO.Problems = AO.Problems || {};
AO.Problems.STATUSES = ['open', 'investigating', 'acting', 'resolved', 'dropped'];
AO.Problems.SEVERITIES = ['low', 'medium', 'high', 'critical'];
AO.Problems._statusBadge = {
  open: 'badge-pending', investigating: 'badge-scheduled', acting: 'badge-active',
  resolved: 'badge-completed', dropped: 'badge-archived',
};
AO.Problems._severityBadge = {
  low: 'badge-draft', medium: 'badge-scheduled', high: 'badge-pending', critical: 'badge-blocked',
};

AO._probQuery = AO._probQuery || '';
AO._probStatus = AO._probStatus || '';
AO._probSeverity = AO._probSeverity || '';
AO._probDomain = AO._probDomain || '';

AO.ProblemsView = function () {
  return '<div class="content-header prob-page-head"><div><span class="eyebrow">Problematization</span><h1>Problem</h1>' +
    '<p class="content-sub">Declared problems — what is wrong, where it shows up, and what it costs.</p></div>' +
    '<div class="actions prob-head-actions">' +
      '<button type="button" class="btn btn-ghost btn-sm" id="btnProblemsRefresh" title="Refresh problems" aria-label="Refresh problems"><ao-icon name="refresh-cw" size="16"></ao-icon></button>' +
      '<button type="button" class="btn btn-primary btn-sm" id="btnProblemNew"><ao-icon name="plus" size="16"></ao-icon> Declare problem</button>' +
    '</div></div>' +
    '<div id="problemSummary"></div>' +
    '<div id="problemFilters"></div>' +
    '<div id="problemList"></div>';
};

AO.bindProblems = function () {
  const r = document.getElementById('btnProblemsRefresh');
  if (r) r.addEventListener('click', () => AO.Problems.render());
  const n = document.getElementById('btnProblemNew');
  if (n) n.addEventListener('click', () => AO.Problems.openEditor());
  AO.Problems.render();
};

AO.Problems._filtered = function () {
  const list = AO._problems || [];
  const q = (AO._probQuery || '').trim().toLowerCase();
  return list.filter(function (p) {
    if (AO._probStatus && p.status !== AO._probStatus) return false;
    if (AO._probSeverity && p.severity !== AO._probSeverity) return false;
    if (AO._probDomain && p.domain !== AO._probDomain) return false;
    if (q) {
      const hay = [p.id, p.title, p.statement, p.domain, p.context, p.impact, p.root_cause]
        .filter(Boolean).join(' ').toLowerCase();
      if (hay.indexOf(q) === -1) return false;
    }
    return true;
  });
};

AO.Problems._hasFilters = function () {
  return !!(AO._probQuery || AO._probStatus || AO._probSeverity || AO._probDomain);
};

AO.Problems.setStatusFilter = function (status) {
  AO._probStatus = AO.Problems.STATUSES.indexOf(status) !== -1 ? status : '';
  AO.Problems._renderSummary();
  AO.Problems._syncFilterChrome();
  AO.Problems._renderList();
};

AO.Problems.clearFilters = function () {
  AO._probQuery = '';
  AO._probStatus = '';
  AO._probSeverity = '';
  AO._probDomain = '';
  AO.Problems._renderSummary();
  AO.Problems._renderFilters();
  AO.Problems._renderList();
};

AO.Problems._syncFilterChrome = function () {
  if (!document.getElementById('problemList')) return;
  const total = (AO._problems || []).length;
  const shown = AO.Problems._filtered().length;
  const count = document.getElementById('problemCount');
  if (count) {
    count.textContent = (AO.Problems._hasFilters() ? shown + ' of ' + total : String(total)) +
      ' ' + (total === 1 ? 'problem' : 'problems');
  }
  const clear = document.getElementById('clearProblemFilters');
  if (clear) clear.hidden = !AO.Problems._hasFilters();
};

AO.Problems.render = async function () {
  const listEl = document.getElementById('problemList');
  if (!listEl) return;
  const summaryEl = document.getElementById('problemSummary');
  const filtersEl = document.getElementById('problemFilters');
  if (summaryEl) summaryEl.innerHTML = '';
  if (filtersEl) filtersEl.innerHTML = '';
  listEl.innerHTML = AUTOREGIA.stateHTML('loading', { title: 'Loading problems…', skeleton: true });
  let list;
  try {
    const res = await fetch('/aoos/api/problems');
    if (!res.ok) throw new Error('HTTP ' + res.status);
    list = await res.json();
  } catch (e) {
    AUTOREGIA.renderState(listEl, 'error', {
      title: 'Could not load problems',
      description: e.message + ' Check that the AOOS server is reachable, then retry.',
      onRetry: AO.Problems.render,
    });
    return;
  }
  AO._problems = Array.isArray(list) ? list : [];
  AO.Problems._renderSummary();
  AO.Problems._renderFilters();
  AO.Problems._renderList();
};

AO.Problems._renderSummary = function () {
  const el = document.getElementById('problemSummary');
  if (!el) return;
  const list = AO._problems || [];
  if (!list.length) { el.innerHTML = ''; return; }
  const counts = {};
  AO.Problems.STATUSES.forEach(function (s) { counts[s] = 0; });
  list.forEach(function (p) { counts[p.status] = (counts[p.status] || 0) + 1; });
  const active = list.filter(function (p) { return p.status !== 'resolved' && p.status !== 'dropped'; }).length;
  const high = list.filter(function (p) {
    return p.status !== 'resolved' && p.status !== 'dropped' && (p.severity === 'high' || p.severity === 'critical');
  }).length;
  const chip = function (value, label) {
    const current = (AO._probStatus || '') === value;
    return '<button type="button" class="prob-status-chip' + (current ? ' is-active' : '') +
      '" aria-pressed="' + (current ? 'true' : 'false') + '" data-ui-click="AO.Problems.setStatusFilter" data-ui-arg1="' +
      AO.esc(value) + '"><span>' + AO.esc(label) + '</span><b>' + (value ? (counts[value] || 0) : list.length) + '</b></button>';
  };
  el.innerHTML = '<section class="prob-summary" aria-label="Problem register summary">' +
    '<div class="prob-summary-head">' +
      '<div class="prob-summary-lead">' +
        '<span class="prob-summary-eyebrow">Problem register</span>' +
        '<span class="prob-summary-total"><b>' + list.length + '</b> ' + (list.length === 1 ? 'declared problem' : 'declared problems') + '</span>' +
      '</div>' +
      '<div class="prob-summary-facts">' +
        '<span class="prob-fact prob-fact-active"><b>' + active + '</b> active</span>' +
        (high ? '<span class="prob-fact prob-fact-high"><b>' + high + '</b> high priority</span>' : '') +
      '</div>' +
    '</div>' +
    '<div class="prob-status-filter" role="group" aria-label="Filter by status">' +
      chip('', 'All') + AO.Problems.STATUSES.map(function (s) { return chip(s, AO.prettyEnum(s)); }).join('') +
    '</div>' +
  '</section>';
};

AO.Problems._renderFilters = function () {
  const el = document.getElementById('problemFilters');
  if (!el) return;
  const list = AO._problems || [];
  if (!list.length) { el.innerHTML = ''; return; }
  const sel = function (id, label, blank, value, values) {
    return '<select class="select prob-filter-select" id="' + id + '" aria-label="' + AO.esc(label) + '">' +
      '<option value="">' + AO.esc(blank) + '</option>' +
      values.map(function (v) {
        return '<option value="' + AO.esc(v) + '"' + (value === v ? ' selected' : '') + '>' + AO.esc(AO.prettyEnum(v)) + '</option>';
      }).join('') + '</select>';
  };
  const domains = Array.from(new Set(list.map(function (p) { return (p.domain || '').trim(); }).filter(Boolean))).sort();
  if (AO._probDomain && domains.indexOf(AO._probDomain) === -1) AO._probDomain = '';
  el.innerHTML = '<div class="prob-toolbar" role="group" aria-label="Filter problems">' +
    '<div class="prob-search-wrap">' +
      '<ao-icon name="search" size="16"></ao-icon>' +
      '<label class="sr-only" for="probSearch">Search problems</label>' +
      '<input type="search" id="probSearch" class="search-input prob-search-input" placeholder="Search problems…" aria-label="Search problems" autocomplete="off" value="' + AO.esc(AO._probQuery || '') + '">' +
    '</div>' +
    sel('pf_severity', 'Filter by severity', 'All severities', AO._probSeverity || '', AO.Problems.SEVERITIES) +
    sel('pf_domain', 'Filter by domain', 'All domains', AO._probDomain || '', domains) +
    '<button type="button" class="btn btn-ghost btn-sm prob-clear-btn" id="clearProblemFilters" data-ui-click="AO.Problems.clearFilters"' + (AO.Problems._hasFilters() ? '' : ' hidden') + '><ao-icon name="x" size="12"></ao-icon> Clear</button>' +
    '<span class="list-count prob-count" id="problemCount" aria-live="polite"></span>' +
  '</div>';
  const q = document.getElementById('probSearch');
  if (q) q.addEventListener('input', function () {
    AO._probQuery = this.value;
    AO.Problems._syncFilterChrome();
    AO.Problems._renderList();
  });
  const sev = document.getElementById('pf_severity');
  if (sev) sev.addEventListener('change', function () {
    AO._probSeverity = this.value;
    AO.Problems._syncFilterChrome();
    AO.Problems._renderList();
  });
  const dom = document.getElementById('pf_domain');
  if (dom) dom.addEventListener('change', function () {
    AO._probDomain = this.value;
    AO.Problems._syncFilterChrome();
    AO.Problems._renderList();
  });
  AO.Problems._syncFilterChrome();
};

AO.Problems._actionChips = function (ids) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) return '';
  return '<div class="prob-actions-links">' + list.map(function (id) {
    const a = AO.Store.getById(id);
    if (!a) {
      return '<span class="prob-link-chip prob-link-chip-static"><ao-icon name="link" size="12"></ao-icon><span>' + AO.esc(id) + '</span></span>';
    }
    const title = a.title || AO.prettyEnum(a.kind || '');
    return '<button type="button" class="prob-link-chip" title="' + AO.esc(a.record_id + (title ? ' · ' + title : '')) +
      '" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(a.id) + '">' +
      '<ao-icon name="link" size="12"></ao-icon><span class="prob-link-id">' + AO.esc(a.record_id) + '</span>' +
      (title ? '<span class="prob-link-title">' + AO.esc(title) + '</span>' : '') + '</button>';
  }).join('') + '</div>';
};

AO.Problems._card = function (p) {
  const sev = AO.Problems.SEVERITIES.indexOf(p.severity) !== -1 ? p.severity : 'medium';
  const status = AO.Problems.STATUSES.indexOf(p.status) !== -1 ? p.status : 'open';
  const sb = AO.Problems._statusBadge[status] || 'badge-draft';
  const vb = AO.Problems._severityBadge[sev] || 'badge-draft';
  const details = [
    ['Context', p.context], ['Impact', p.impact], ['Root cause', p.root_cause],
  ].filter(function (r) { return (r[1] || '').trim(); }).map(function (r) {
    return '<div class="prob-detail-item"><dt>' + AO.esc(r[0]) + '</dt><dd>' + AO.esc(r[1]) + '</dd></div>';
  }).join('');
  const links = AO.Problems._actionChips(p.action_ids);
  const updated = p.updated_at ? AO.fmtDate(p.updated_at) : '—';
  const updatedAttr = p.updated_at ? ' datetime="' + AO.esc(p.updated_at) + '"' : '';
  return '<article class="card prob-card prob-sev-' + sev + '">' +
    '<div class="prob-card-head">' +
      '<div class="prob-pills">' +
        '<span class="badge ' + vb + ' prob-sev-pill"><ao-icon name="alert-triangle" size="12"></ao-icon>' + AO.esc(AO.prettyEnum(sev)) + '</span>' +
        '<span class="badge ' + sb + '">' + AO.esc(AO.prettyEnum(status)) + '</span>' +
        (p.domain ? '<span class="prob-domain"><ao-icon name="tag" size="12"></ao-icon>' + AO.esc(p.domain) + '</span>' : '') +
      '</div>' +
      '<span class="prob-id">' + AO.esc(p.id) + '</span>' +
    '</div>' +
    '<div class="prob-card-main">' +
      '<h3 class="prob-title">' + AO.esc(p.title || 'Untitled problem') + '</h3>' +
      (p.statement ? '<p class="prob-statement">' + AO.esc(p.statement) + '</p>' : '') +
    '</div>' +
    (details ? '<dl class="prob-detail-grid">' + details + '</dl>' : '') +
    (links ? '<div class="prob-link-block"><span class="prob-detail-label">Linked actions</span>' + links + '</div>' : '') +
    '<div class="prob-card-foot">' +
      '<span class="prob-updated"><ao-icon name="clock" size="12"></ao-icon><span>Updated <time' + updatedAttr + '>' + AO.esc(updated) + '</time></span></span>' +
      '<div class="prob-btns">' +
        '<button type="button" class="btn-icon-inline prob-icon-btn" title="Edit problem" aria-label="Edit ' + AO.esc(p.title || p.id) + '" data-ui-click="AO.Problems.edit" data-ui-arg1="' + AO.esc(p.id) + '"><ao-icon name="pencil-line" size="16"></ao-icon></button>' +
        '<button type="button" class="btn-icon-inline prob-icon-btn prob-icon-btn-danger" title="Delete problem" aria-label="Delete ' + AO.esc(p.title || p.id) + '" data-ui-click="AO.Problems.confirmDelete" data-ui-arg1="' + AO.esc(p.id) + '"><ao-icon name="trash-2" size="16"></ao-icon></button>' +
      '</div>' +
    '</div>' +
  '</article>';
};

AO.Problems._renderList = function () {
  const el = document.getElementById('problemList');
  if (!el) return;
  const all = AO._problems || [];
  if (!all.length) {
    el.innerHTML = AUTOREGIA.stateHTML('empty', {
      iconHTML: '<ao-icon name="alert-triangle" size="32"></ao-icon>',
      title: 'No problems declared',
      description: 'Declare a problem to record what is wrong, where it shows up, what it costs and your current root-cause hypothesis.',
      actionHTML: '<button type="button" class="btn btn-primary btn-sm" data-ui-click="AO.Problems.openNew"><ao-icon name="plus" size="16"></ao-icon> Declare problem</button>',
    });
    return;
  }
  const list = AO.Problems._filtered();
  if (!list.length) {
    el.innerHTML = AUTOREGIA.stateHTML('empty', {
      iconHTML: '<ao-icon name="search" size="32"></ao-icon>',
      title: 'No problems match',
      description: 'No declared problems match the current search and filters.',
      actionHTML: '<button type="button" class="btn btn-secondary btn-sm" data-ui-click="AO.Problems.clearFilters"><ao-icon name="x" size="16"></ao-icon> Clear filters</button>',
    });
    return;
  }
  const rankStatus = { open: 0, investigating: 1, acting: 2, resolved: 3, dropped: 4 };
  const rankSeverity = { critical: 0, high: 1, medium: 2, low: 3 };
  const ordered = list.slice().sort(function (a, b) {
    return (rankStatus[a.status] ?? 9) - (rankStatus[b.status] ?? 9) ||
      (rankSeverity[a.severity] ?? 9) - (rankSeverity[b.severity] ?? 9) ||
      String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });
  el.innerHTML = '<div class="prob-list">' + ordered.map(function (p) { return AO.Problems._card(p); }).join('') + '</div>';
};

/* ── Editor (declare / edit) ─────────────────────────────── */
AO.Problems.openEditor = function (existing) {
  const modal = document.getElementById('problemModal');
  const title = document.getElementById('problemModalTitle');
  const body = document.getElementById('problemModalBody');
  AO._editingProblem = existing || null;
  const p = existing || {};
  title.textContent = existing ? 'Edit problem' : 'Declare problem';
  const opts = function (arr, sel) {
    return arr.map(function (v) {
      return '<option value="' + v + '"' + (sel === v ? ' selected' : '') + '>' + AO.prettyEnum(v) + '</option>';
    }).join('');
  };
  const linked = Array.isArray(p.action_ids) ? p.action_ids : [];
  const actions = AO.Store.getActions();
  const actionOpts = actions.map(function (a) {
    const label = a.record_id + (a.title ? ' · ' + a.title : ' · ' + AO.prettyEnum(a.kind || ''));
    return '<option value="' + AO.esc(a.id) + '"' + (linked.indexOf(a.id) !== -1 ? ' selected' : '') + '>' +
      AO.esc(label) + '</option>';
  }).join('');
  body.innerHTML =
    '<div class="form-grid prob-form">' +
      '<div class="prob-form-section form-field-wide"><span class="prob-form-eyebrow">The declaration</span><span class="prob-form-sub">What is wrong, where it shows up, and its standing.</span></div>' +
      '<label class="form-field form-field-wide"><span>Title</span><input class="input" id="pf_title" value="' + AO.esc(p.title || '') + '" placeholder="Short problem declaration" required></label>' +
      '<label class="form-field form-field-wide"><span>Statement</span><textarea class="input" id="pf_statement" rows="3" placeholder="What is wrong?">' + AO.esc(p.statement || '') + '</textarea></label>' +
      '<div class="prob-form-meta">' +
        '<label class="form-field"><span>Domain</span><input class="input" id="pf_domain" value="' + AO.esc(p.domain || '') + '" placeholder="Area of operation"></label>' +
        '<label class="form-field"><span>Status</span><select class="select" id="pf_status">' + opts(AO.Problems.STATUSES, p.status || 'open') + '</select></label>' +
        '<label class="form-field"><span>Severity</span><select class="select" id="pf_severity">' + opts(AO.Problems.SEVERITIES, p.severity || 'medium') + '</select></label>' +
      '</div>' +
      '<div class="prob-form-section form-field-wide"><span class="prob-form-eyebrow">Diagnosis</span><span class="prob-form-sub">The evidence, the cost, and the current hypothesis.</span></div>' +
      '<label class="form-field"><span>Context</span><textarea class="input" id="pf_context" rows="2" placeholder="Evidence / where it shows up">' + AO.esc(p.context || '') + '</textarea></label>' +
      '<label class="form-field"><span>Impact</span><textarea class="input" id="pf_impact" rows="2" placeholder="What it costs / what is affected">' + AO.esc(p.impact || '') + '</textarea></label>' +
      '<label class="form-field form-field-wide"><span>Root cause</span><textarea class="input" id="pf_root_cause" rows="2" placeholder="Current hypothesis">' + AO.esc(p.root_cause || '') + '</textarea></label>' +
      '<label class="form-field form-field-wide"><span>Linked actions</span><select class="select prob-action-select" id="pf_action_ids" multiple size="5" aria-label="Linked actions">' + actionOpts + '</select>' +
        '<span class="prob-field-hint">' + (actions.length ? 'Select one or more actions this problem affects.' : 'No actions available to link yet.') + '</span></label>' +
    '</div>';
  modal.classList.remove('hidden');
  AO._problemDlg = AO.openDialog('problemModal', existing ? 'Edit problem' : 'Declare problem');
  const first = document.getElementById('pf_title');
  if (first) setTimeout(function () { first.focus(); }, 30);
};

AO.Problems.closeEditor = function () {
  AO._problemDlg = AO.closeDialog(AO._problemDlg, 'problemModal');
  AO._editingProblem = null;
};

AO.Problems.openNew = function () { AO.Problems.openEditor(); };

AO.Problems.edit = function (id) {
  const p = (AO._problems || []).find(function (x) { return x.id === id; });
  if (p) AO.Problems.openEditor(p);
};

AO.Problems.saveEditor = async function () {
  const val = function (id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const title = val('pf_title'), statement = val('pf_statement');
  if (!title || !statement) { AO.toast('Title and statement are required'); return; }
  const sel = document.getElementById('pf_action_ids');
  const actionIds = sel && sel.selectedOptions ? Array.from(sel.selectedOptions).map(function (o) { return o.value; }) : [];
  const data = {
    title: title,
    statement: statement,
    domain: val('pf_domain'),
    status: val('pf_status'),
    severity: val('pf_severity'),
    context: val('pf_context'),
    impact: val('pf_impact'),
    root_cause: val('pf_root_cause'),
    action_ids: actionIds,
  };
  const existing = AO._editingProblem;
  const wasOnProblems = !!document.getElementById('problemList');
  try {
    const res = await fetch(existing ? '/aoos/api/problems/' + encodeURIComponent(existing.id) : '/aoos/api/problems', {
      method: existing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    AO.Problems.closeEditor();
    AO.toast(existing ? 'Problem updated' : 'Problem declared');
    if (wasOnProblems) AO.Problems.render();
    else AO.navigate('problems');
  } catch (e) { AO.toast('Save failed'); }
};

AO.Problems.confirmDelete = async function (id) {
  if (await AO.confirmDialog({ title: 'Delete problem', message: 'Delete this problem? This cannot be undone.', confirmText: 'Delete' })) {
    try {
      const res = await fetch('/aoos/api/problems/' + encodeURIComponent(id), { method: 'DELETE' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      AO.toast('Problem deleted');
      AO.Problems.render();
    } catch (e) { AO.toast('Delete failed'); }
  }
};
