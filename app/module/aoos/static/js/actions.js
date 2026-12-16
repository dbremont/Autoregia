/* AOOS Actions - list, editor, detail (Component A) */
window.AO = window.AO || {};

AO.ActionsView = function () {
  return '<div class="content-header"><div><span class="eyebrow">Component A · Work organization</span><h1>Action constructs</h1></div>' +
    '<div class="actions"><button class="btn btn-primary btn-sm" data-ui-click="AO.Action.openEditor"><ao-icon name="plus" size="16"></ao-icon> New action</button></div></div>' +
    '<div class="filter-bar" id="actionFilters"></div>' +
    '<div id="actionList"></div>';
};

AO.bindActions = function () {
  AO.renderActionList();
};

AO.renderActionList = function (list) {
  let actions = list || AO.Store.getActions();
  if (AO._kindFilter) actions = actions.filter(a => a.kind === AO._kindFilter);
  const fb = document.getElementById('actionFilters');
  if (fb) {
    const kinds = [''].concat(AO.ENUMS.kind);
    fb.innerHTML = '<select class="select" id="filterKind" aria-label="Filter by kind"><option value="">All kinds</option>' +
      kinds.slice(1).map(k => '<option value="' + k + '"' + (AO._kindFilter === k ? ' selected' : '') + '>' + k + '</option>').join('') +
      '</select> <select class="select" id="filterSched" aria-label="Filter by scheduling state"><option value="">All states</option>' +
      AO.ENUMS.scheduling_state.map(s => '<option value="' + s + '">' + AO.prettyEnum(s) + '</option>').join('') +
      '</select> <label class="filter-check"><input type="checkbox" id="filterPinned" aria-label="Pinned only"> Pinned only</label> ' +
      '<label class="filter-check"><input type="checkbox" id="filterBlocked" aria-label="Blocked only"> Blocked only</label>';
    document.getElementById('filterKind').addEventListener('change', function () { AO._kindFilter = this.value; AO.renderActionList(); });
    document.getElementById('filterSched').addEventListener('change', function () { AO._schedFilter = this.value; AO.renderActionList(); });
    document.getElementById('filterPinned').addEventListener('change', function () { AO._pinnedFilter = this.checked; AO.renderActionList(); });
    document.getElementById('filterBlocked').addEventListener('change', function () { AO._blockedFilter = this.checked; AO.renderActionList(); });
  }
  if (AO._schedFilter) actions = actions.filter(a => a.scheduling_state === AO._schedFilter);
  if (AO._pinnedFilter) actions = actions.filter(a => a.pinned);
  if (AO._blockedFilter) actions = actions.filter(a => (a.dependencies || []).some(d => d.kind === 'blocked-by'));
  const el = document.getElementById('actionList');
  if (!el) return;
  if (!actions.length) { el.innerHTML = '<p class="text-muted">No actions match.</p>'; return; }
  el.innerHTML = actions.map(a => AO._actionCard(a)).join('');
};

AO._actionCard = function (a) {
  const color = AO.kindColor(a.kind);
  const eff = a.effort_estimate ? (a.effort_estimate.value + ' ' + a.effort_estimate.unit) : '—';
  const proj = (a.strategic || {}).project || '—';
  const blocked = (a.dependencies || []).some(d => d.kind === 'blocked-by');
  return '<div class="card action-card" data-ui-click="AO.Action.showDetail" data-ui-arg1="' + a.id + '">' +
    '<div class="card-body">' +
    '<div class="card-row"><span class="rc-type" style="background:' + color + '15;color:' + color + '">' + a.kind + '</span>' +
    (a.pinned ? '<ao-icon name="bookmark" size="12" class="text-warning-ink"></ao-icon>' : '') +
    (blocked ? '<span class="badge badge-danger">blocked</span>' : '') +
    '<span class="text-muted text-sm mono ml-auto">' + a.id + '</span></div>' +
    '<div class="card-title">' + AO.esc(a.record_id) + '</div>' +
    '<div class="card-meta"><span>Effort: ' + eff + '</span> · <span>Project: ' + AO.esc(proj) + '</span> · <span>' + AO.prettyEnum(a.scheduling_state) + '</span></div>' +
    '</div></div>';
};

AO.Action = AO.Action || {};
AO.Action.openEditor = function (existing) {
  const modal = document.getElementById('actionModal');
  const title = document.getElementById('actionModalTitle');
  const body = document.getElementById('actionModalBody');
  title.textContent = existing ? 'Edit action' : 'New action';
  AO._editing = existing || null;
  const a = existing || {};
  const opts = function (arr, sel) { return arr.map(v => '<option value="' + v + '"' + (sel === v ? ' selected' : '') + '>' + (v ? AO.prettyEnum(v) : '—') + '</option>').join(''); };
  body.innerHTML =
    '<div class="form-grid">' +
    '<label class="form-field"><span>Kind</span><select class="select" id="f_kind">' + opts(AO.ENUMS.kind, a.kind || 'Task') + '</select></label>' +
    '<label class="form-field"><span>MAD record id</span><input class="input" id="f_record" value="' + AO.esc(a.record_id || '') + '" placeholder="REC-2026-…"></label>' +
    '<label class="form-field"><span>Scheduling state</span><select class="select" id="f_sched">' + opts(AO.ENUMS.scheduling_state, a.scheduling_state || 'unscheduled') + '</select></label>' +
    '<label class="form-field"><span>Project</span><input class="input" id="f_project" value="' + AO.esc((a.strategic || {}).project || '') + '" placeholder="P-…"></label>' +
    '<label class="form-field"><span>Objective</span><input class="input" id="f_objective" value="' + AO.esc((a.strategic || {}).objective || '') + '" placeholder="O-…"></label>' +
    '<label class="form-field"><span>Initiative</span><input class="input" id="f_initiative" value="' + AO.esc((a.strategic || {}).initiative || '') + '" placeholder="I-…"></label>' +
    '<label class="form-field"><span>Effort value</span><input class="input" id="f_effval" type="number" step="0.5" value="' + ((a.effort_estimate || {}).value || '') + '"></label>' +
    '<label class="form-field"><span>Effort unit</span><select class="select" id="f_effunit">' + opts(AO.ENUMS.effort_unit, (a.effort_estimate || {}).unit) + '</select></label>' +
    '<label class="form-field"><span>Confidence</span><select class="select" id="f_effconf">' + opts(AO.ENUMS.confidence, (a.effort_estimate || {}).confidence) + '</select></label>' +
    '<label class="form-field"><span>Capacity resource</span><select class="select" id="f_capres">' + opts(AO.ENUMS.capacity_resource, (a.capacity_profile || {}).resource) + '</select></label>' +
    '<label class="form-field"><span>Capacity band</span><select class="select" id="f_capband">' + opts(AO.ENUMS.capacity_band, (a.capacity_profile || {}).band) + '</select></label>' +
    '<label class="form-field form-field-wide"><span>Pinned</span><span class="filter-check"><input type="checkbox" id="f_pinned" ' + (a.pinned ? 'checked' : '') + '></span></label>' +
    '</div>';
  modal.classList.remove('hidden');
  AO._editorDlg = AO.openDialog('actionModal', existing ? 'Edit action' : 'New action');
};
AO.Action.closeEditor = function () { AO._editorDlg = AO.closeDialog(AO._editorDlg, 'actionModal'); AO._editing = null; AO._blockEditing = false; };

AO.Action.saveEditor = async function () {
  const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const num = id => { const v = val(id); return v === '' ? null : parseFloat(v); };
  const data = {
    record_id: val('f_record') || undefined,
    kind: val('f_kind'),
    scheduling_state: val('f_sched'),
    strategic: { project: val('f_project') || null, objective: val('f_objective') || null, initiative: val('f_initiative') || null, capability: null },
    effort_estimate: { value: num('f_effval'), unit: val('f_effunit'), confidence: val('f_effconf') },
    capacity_profile: { resource: val('f_capres'), band: val('f_capband') },
    pinned: document.getElementById('f_pinned').checked,
  };
  if (AO._editing) { await AO.Store.updateAction(AO._editing.id, data); AO.toast('Action updated'); }
  else { await AO.Store.addAction(data); AO.toast('Action created'); }
  AO.Action.closeEditor();
};

AO.Action.showDetail = function (id) {
  const a = AO.Store.getById(id); if (!a) return;
  const color = AO.kindColor(a.kind);
  const body = document.getElementById('detailBody');
  document.getElementById('detailTitle').textContent = a.record_id;
  const eff = a.effort_estimate ? (a.effort_estimate.value + ' ' + AO.prettyEnum(a.effort_estimate.unit) + ' (' + a.effort_estimate.confidence + ')') : '—';
  const deps = (a.dependencies || []).map(d => '<div class="detail-row"><span class="badge badge-neutral">' + AO.prettyEnum(d.kind) + '</span> <span class="mono">' + AO.esc(d.target) + '</span></div>').join('') || '<p class="text-muted">None</p>';
  body.innerHTML =
    '<div class="detail-section"><span class="rc-type" style="background:' + color + '15;color:' + color + '">' + a.kind + '</span> ' +
    '<span class="badge badge-neutral">' + AO.prettyEnum(a.scheduling_state) + '</span> ' +
    (a.pinned ? '<span class="badge badge-warn">pinned</span>' : '') +
    '<span class="text-muted mono text-sm ml-2">' + a.id + '</span></div>' +
    '<div class="detail-grid">' +
    '<div class="detail-field"><label>MAD record</label><span class="mono">' + AO.esc(a.record_id) + '</span></div>' +
    '<div class="detail-field"><label>Effort estimate</label><span>' + eff + '</span></div>' +
    '<div class="detail-field"><label>Project</label><span>' + AO.esc((a.strategic || {}).project || '—') + '</span></div>' +
    '<div class="detail-field"><label>Objective</label><span>' + AO.esc((a.strategic || {}).objective || '—') + '</span></div>' +
    '<div class="detail-field"><label>Initiative</label><span>' + AO.esc((a.strategic || {}).initiative || '—') + '</span></div>' +
    '<div class="detail-field"><label>Capacity</label><span>' + AO.prettyEnum((a.capacity_profile || {}).resource) + ' · ' + AO.prettyEnum((a.capacity_profile || {}).band) + '</span></div>' +
    '<div class="detail-field"><label>Created</label><span>' + AO.fmtDate(a.created_at) + '</span></div>' +
    '<div class="detail-field"><label>Updated</label><span>' + AO.fmtDate(a.updated_at) + '</span></div>' +
    '</div>' +
    '<div class="detail-section"><h3>Dependencies</h3>' + deps + '</div>' +
    '<div class="detail-actions"><button class="btn btn-ghost btn-sm" data-ui-click="AO.Action.edit" data-ui-arg1="' + a.id + '"><ao-icon name="pencil-line" size="12"></ao-icon> Edit</button> ' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.Action.togglePinAndClose" data-ui-arg1="' + a.id + '"><ao-icon name="bookmark" size="12"></ao-icon> Pin</button> ' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.confirmDelete" data-ui-arg1="' + a.id + '"><ao-icon name="trash-2" size="12"></ao-icon> Delete</button></div>';
  AO._detailDlg = AO.openDialog('detailModal', 'Action detail');
};
AO.Action.closeDetail = function () { AO._detailDlg = AO.closeDialog(AO._detailDlg, 'detailModal'); };
AO.Action.togglePinAndClose = function (id) { AO.Store.togglePin(id); AO.Action.closeDetail(); };
AO.Action.edit = function (id) { AO.Action.closeDetail(); AO.Action.openEditor(AO.Store.getById(id)); };

AO.confirmDelete = async function (id) {
  if (await AO.confirmDialog({ title: 'Delete action', message: 'Delete this action? This cannot be undone.', confirmText: 'Delete' })) {
    await AO.Store.removeAction(id); AO.Action.closeDetail(); AO.toast('Action deleted');
  }
};
