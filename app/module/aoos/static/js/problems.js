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

AO.ProblemsView = function () {
  return '<div class="content-header"><div><span class="eyebrow">Problematization</span><h1>Problem</h1>' +
    '<p class="content-sub">Declared problems — what is wrong, where it shows up, and what it costs.</p></div><div class="actions">' +
    '<button class="btn btn-ghost btn-sm" id="btnProblemsRefresh"><ao-icon name="refresh-cw" size="16"></ao-icon> Refresh</button>' +
    '<button class="btn btn-primary btn-sm" id="btnProblemNew"><ao-icon name="plus" size="16"></ao-icon> Declare problem</button>' +
    '</div></div>' +
    '<div id="problemSummary"></div>' +
    '<div class="filter-bar" id="problemFilters"></div>' +
    '<div id="problemList"></div>';
};

AO.bindProblems = function () {
  const r = document.getElementById('btnProblemsRefresh');
  if (r) r.onclick = () => AO.Problems.render();
  const n = document.getElementById('btnProblemNew');
  if (n) n.onclick = () => AO.Problems.openEditor();
  AO.Problems.render();
};

AO.Problems._filtered = function () {
  const list = AO._problems || [];
  return list.filter(function (p) {
    if (AO._probStatus && p.status !== AO._probStatus) return false;
    if (AO._probSeverity && p.severity !== AO._probSeverity) return false;
    if (AO._probDomain && p.domain !== AO._probDomain) return false;
    return true;
  });
};

AO.Problems.render = async function () {
  const listEl = document.getElementById('problemList');
  if (!listEl) return;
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
  const counts = {};
  AO.Problems.STATUSES.forEach(function (s) { counts[s] = 0; });
  list.forEach(function (p) { counts[p.status] = (counts[p.status] || 0) + 1; });
  el.innerHTML = '<div class="prob-summary">' +
    '<span><b>' + list.length + '</b> total</span>' +
    AO.Problems.STATUSES.map(function (s) {
      return '<span><b>' + (counts[s] || 0) + '</b> ' + s + '</span>';
    }).join('') +
    '</div>';
};

AO.Problems._renderFilters = function () {
  const el = document.getElementById('problemFilters');
  if (!el) return;
  const list = AO._problems || [];
  const sel = function (id, label, value, values) {
    return '<select class="select" id="' + id + '" aria-label="' + label + '">' +
      '<option value="">All ' + label.toLowerCase() + '</option>' +
      values.map(function (v) {
        return '<option value="' + AO.esc(v) + '"' + (value === v ? ' selected' : '') + '>' + AO.prettyEnum(v) + '</option>';
      }).join('') + '</select>';
  };
  const domains = Array.from(new Set(list.map(function (p) { return (p.domain || '').trim(); }).filter(Boolean))).sort();
  if (AO._probDomain && domains.indexOf(AO._probDomain) === -1) AO._probDomain = '';
  el.innerHTML =
    sel('pf_status', 'Status', AO._probStatus || '', AO.Problems.STATUSES) +
    sel('pf_severity', 'Severity', AO._probSeverity || '', AO.Problems.SEVERITIES) +
    sel('pf_domain', 'Domain', AO._probDomain || '', domains);
  document.getElementById('pf_status').addEventListener('change', function () { AO._probStatus = this.value; AO.Problems._renderList(); });
  document.getElementById('pf_severity').addEventListener('change', function () { AO._probSeverity = this.value; AO.Problems._renderList(); });
  document.getElementById('pf_domain').addEventListener('change', function () { AO._probDomain = this.value; AO.Problems._renderList(); });
};

AO.Problems._actionChips = function (ids) {
  const list = Array.isArray(ids) ? ids : [];
  if (!list.length) return '';
  return '<div class="prob-actions-links">' + list.map(function (id) {
    const a = AO.Store.getById(id);
    const label = a ? a.record_id : id;
    return '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Action.openView" data-ui-arg1="' +
      AO.esc(id) + '"><ao-icon name="link" size="12"></ao-icon> ' + AO.esc(label) + '</button>';
  }).join('') + '</div>';
};

AO.Problems._card = function (p) {
  const sb = AO.Problems._statusBadge[p.status] || 'badge-draft';
  const vb = AO.Problems._severityBadge[p.severity] || 'badge-draft';
  const rows = [
    ['Context', p.context], ['Impact', p.impact], ['Root cause', p.root_cause],
  ].filter(function (r) { return (r[1] || '').trim(); }).map(function (r) {
    return '<div class="prob-detail-row"><b>' + r[0] + '</b>' + AO.esc(r[1]) + '</div>';
  }).join('');
  const updated = p.updated_at ? AO.fmtDate(p.updated_at) : '—';
  return '<article class="card prob-card"><div class="card-body">' +
    '<div class="prob-head"><div class="prob-pills">' +
      '<span class="badge ' + vb + '">' + AO.esc(p.severity || 'medium') + '</span>' +
      '<span class="badge ' + sb + '">' + AO.esc(p.status || 'open') + '</span>' +
      (p.domain ? '<span class="prob-meta">' + AO.esc(p.domain) + '</span>' : '') +
    '</div><span class="prob-meta mono">' + AO.esc(p.id) + '</span></div>' +
    '<h3 class="prob-title">' + AO.esc(p.title) + '</h3>' +
    '<p class="prob-statement">' + AO.esc(p.statement) + '</p>' +
    (rows ? '<div class="prob-detail">' + rows + '</div>' : '') +
    AO.Problems._actionChips(p.action_ids) +
    '<div class="prob-actions">' +
      '<span class="prob-meta">Updated ' + updated + '</span>' +
      '<div class="prob-btns">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Problems.edit" data-ui-arg1="' + AO.esc(p.id) + '"><ao-icon name="pencil-line" size="12"></ao-icon> Edit</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Problems.confirmDelete" data-ui-arg1="' + AO.esc(p.id) + '"><ao-icon name="trash-2" size="12"></ao-icon> Delete</button>' +
      '</div>' +
    '</div>' +
  '</div></article>';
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
    });
    return;
  }
  const list = AO.Problems._filtered();
  if (!list.length) {
    el.innerHTML = AUTOREGIA.stateHTML('empty', {
      iconHTML: '<ao-icon name="alert-triangle" size="32"></ao-icon>',
      title: 'No problems match these filters',
      description: 'Clear the status, severity or domain filter to see the rest of the register.',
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
  el.innerHTML = '<div class="prob-list">' + ordered.map(AO.Problems._card).join('') + '</div>';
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
  const actionOpts = AO.Store.getActions().map(function (a) {
    return '<option value="' + AO.esc(a.id) + '"' + (linked.indexOf(a.id) !== -1 ? ' selected' : '') + '>' +
      AO.esc(a.record_id) + ' · ' + AO.esc(a.kind) + '</option>';
  }).join('');
  body.innerHTML =
    '<div class="form-grid">' +
    '<label class="form-field form-field-wide"><span>Title</span><input class="input" id="pf_title" value="' + AO.esc(p.title || '') + '" placeholder="Short problem declaration" required></label>' +
    '<label class="form-field form-field-wide"><span>Statement</span><textarea class="input" id="pf_statement" rows="3" placeholder="What is wrong?">' + AO.esc(p.statement || '') + '</textarea></label>' +
    '<label class="form-field"><span>Domain</span><input class="input" id="pf_domain" value="' + AO.esc(p.domain || '') + '" placeholder="Area of operation"></label>' +
    '<label class="form-field"><span>Status</span><select class="select" id="pf_status">' + opts(AO.Problems.STATUSES, p.status || 'open') + '</select></label>' +
    '<label class="form-field"><span>Severity</span><select class="select" id="pf_severity">' + opts(AO.Problems.SEVERITIES, p.severity || 'medium') + '</select></label>' +
    '<label class="form-field"><span>Context</span><textarea class="input" id="pf_context" rows="2" placeholder="Evidence / where it shows up">' + AO.esc(p.context || '') + '</textarea></label>' +
    '<label class="form-field"><span>Impact</span><textarea class="input" id="pf_impact" rows="2" placeholder="What it costs / what is affected">' + AO.esc(p.impact || '') + '</textarea></label>' +
    '<label class="form-field form-field-wide"><span>Root cause</span><textarea class="input" id="pf_root_cause" rows="2" placeholder="Current hypothesis">' + AO.esc(p.root_cause || '') + '</textarea></label>' +
    '<label class="form-field form-field-wide"><span>Linked actions</span><select class="select" id="pf_action_ids" multiple size="5" aria-label="Linked actions">' + actionOpts + '</select></label>' +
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
  try {
    const res = await fetch(existing ? '/aoos/api/problems/' + encodeURIComponent(existing.id) : '/aoos/api/problems', {
      method: existing ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    AO.Problems.closeEditor();
    AO.toast(existing ? 'Problem updated' : 'Problem declared');
    AO.Problems.render();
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
