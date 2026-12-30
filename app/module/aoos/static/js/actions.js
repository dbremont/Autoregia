/* AOOS Actions — searchable, paginated list, read-only detail, editor. */
window.AO = window.AO || {};

AO.ACTION_PAGE_SIZE = 25;
AO._actionQuery = AO._actionQuery || '';
AO._actionKind = AO._actionKind || '';
AO._actionSched = AO._actionSched || '';
AO._actionPinned = !!AO._actionPinned;
AO._actionBlocked = !!AO._actionBlocked;
AO._actionPage = AO._actionPage || 1;

AO.ActionsView = function () {
  return '<div class="content-header"><div><span class="eyebrow">Action organization</span><h1>Action</h1>' +
    '<p class="content-sub">Initiatives, projects, tasks, and routines — what to do and where it stands.</p></div>' +
    '<div class="actions"><button class="btn btn-primary btn-sm" data-ui-click="AO.Action.newAction"><ao-icon name="plus" size="16"></ao-icon> New action</button></div></div>' +
    AO._actionsToolbar() +
    '<div id="actionList"></div>';
};

AO._actionsToolbar = function () {
  const sel = function (arr, cur, blank) {
    return '<option value="">' + blank + '</option>' + arr.map(function (v) {
      return '<option value="' + AO.esc(v) + '"' + (cur === v ? ' selected' : '') + '>' + AO.esc(AO.prettyEnum(v)) + '</option>';
    }).join('');
  };
  return '<div class="list-toolbar action-toolbar" id="actionFilters">' +
    '<label class="sr-only" for="actionSearch">Search actions</label>' +
    '<input type="search" id="actionSearch" class="search-input" placeholder="Search actions…" aria-label="Search actions" autocomplete="off" value="' + AO.esc(AO._actionQuery) + '">' +
    '<select class="select" id="filterKind" aria-label="Filter by kind">' + sel(AO.ENUMS.kind, AO._actionKind, 'All kinds') + '</select>' +
    '<select class="select" id="filterSched" aria-label="Filter by scheduling state">' + sel(AO.ENUMS.scheduling_state, AO._actionSched, 'All states') + '</select>' +
    '<label class="filter-check"><input type="checkbox" id="filterPinned" aria-label="Pinned only"' + (AO._actionPinned ? ' checked' : '') + '> Pinned</label>' +
    '<label class="filter-check"><input type="checkbox" id="filterBlocked" aria-label="Blocked only"' + (AO._actionBlocked ? ' checked' : '') + '> Blocked</label>' +
    '<button type="button" class="btn btn-ghost btn-sm" id="clearActionFilters" data-ui-click="AO.clearActionFilters"' + (AO._hasActionFilters() ? '' : ' hidden') + '>Clear</button>' +
    '<span class="list-count" id="actionCount"></span>' +
    '</div>';
};

AO._hasActionFilters = function () {
  return !!(AO._actionQuery || AO._actionKind || AO._actionSched || AO._actionPinned || AO._actionBlocked);
};

AO.bindActions = function () {
  const q = document.getElementById('actionSearch');
  if (q) q.addEventListener('input', function () {
    AO._actionQuery = this.value;
    AO._actionPage = 1;
    AO.renderActionList();
  });
  const k = document.getElementById('filterKind');
  if (k) k.addEventListener('change', function () { AO._actionKind = this.value; AO._actionPage = 1; AO.renderActionList(); });
  const s = document.getElementById('filterSched');
  if (s) s.addEventListener('change', function () { AO._actionSched = this.value; AO._actionPage = 1; AO.renderActionList(); });
  const p = document.getElementById('filterPinned');
  if (p) p.addEventListener('change', function () { AO._actionPinned = this.checked; AO._actionPage = 1; AO.renderActionList(); });
  const b = document.getElementById('filterBlocked');
  if (b) b.addEventListener('change', function () { AO._actionBlocked = this.checked; AO._actionPage = 1; AO.renderActionList(); });
  AO.renderActionList();
};

AO.clearActionFilters = function () {
  AO._actionQuery = '';
  AO._actionKind = '';
  AO._actionSched = '';
  AO._actionPinned = false;
  AO._actionBlocked = false;
  AO._actionPage = 1;
  const map = { actionSearch: '', filterKind: '', filterSched: '' };
  Object.keys(map).forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.value = map[id];
  });
  ['filterPinned', 'filterBlocked'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.checked = false;
  });
  AO.renderActionList();
};

AO._actionHaystack = function (a) {
  const s = a.strategic || {};
  return [a.id, a.record_id, a.title, a.kind, a.scheduling_state,
    s.project, s.problem || s.objective, s.initiative].filter(Boolean).join(' ').toLowerCase();
};

AO._filteredActions = function () {
  let actions = AO.Store.getActions();
  const q = AO._actionQuery.trim().toLowerCase();
  if (q) actions = actions.filter(function (a) { return AO._actionHaystack(a).indexOf(q) !== -1; });
  if (AO._actionKind) actions = actions.filter(function (a) { return a.kind === AO._actionKind; });
  if (AO._actionSched) actions = actions.filter(function (a) { return a.scheduling_state === AO._actionSched; });
  if (AO._actionPinned) actions = actions.filter(function (a) { return a.pinned; });
  if (AO._actionBlocked) actions = actions.filter(function (a) { return (a.dependencies || []).some(function (d) { return d.kind === 'blocked-by'; }); });
  return actions;
};

AO._actionLabel = function (a) {
  if (a.title) return a.title;
  const ctx = AO._actionContext(a);
  return ctx ? AO.prettyEnum(a.kind) + ' · ' + ctx : AO.prettyEnum(a.kind);
};

AO._actionContext = function (a) {
  const s = a.strategic || {};
  return [s.project, s.problem || s.objective, s.initiative].filter(Boolean).join(' · ');
};

AO.renderActionList = function () {
  const el = document.getElementById('actionList');
  if (!el) return;
  const actions = AO._filteredActions();
  const pages = Math.max(1, Math.ceil(actions.length / AO.ACTION_PAGE_SIZE));
  AO._actionPage = Math.min(Math.max(1, AO._actionPage), pages);
  const start = (AO._actionPage - 1) * AO.ACTION_PAGE_SIZE;
  const slice = actions.slice(start, start + AO.ACTION_PAGE_SIZE);

  const count = document.getElementById('actionCount');
  if (count) count.textContent = actions.length + ' ' + (actions.length === 1 ? 'action' : 'actions');
  const clear = document.getElementById('clearActionFilters');
  if (clear) clear.hidden = !AO._hasActionFilters();

  if (!actions.length) {
    el.innerHTML = '<p class="text-muted">No actions match.</p>';
    return;
  }
  el.innerHTML = AO._actionTable(slice) + AO._actionPager(actions.length, pages, start, slice.length);
};

AO._actionTable = function (actions) {
  const rows = actions.map(function (a) {
    const color = AO.kindColor(a.kind);
    const eff = a.effort_estimate && a.effort_estimate.value != null
      ? a.effort_estimate.value + ' ' + AO.prettyEnum(a.effort_estimate.unit)
      : '—';
    const s = a.strategic || {};
    const blocked = (a.dependencies || []).some(function (d) { return d.kind === 'blocked-by'; });
    const context = AO._actionContext(a);
    const label = AO._actionLabel(a);
    return '<tr class="action-row" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(a.id) + '">' +
      '<td class="action-cell-main">' +
        '<button type="button" class="action-link" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(a.id) + '">' + AO.esc(label) + '</button>' +
        '<span class="action-sub">' +
          '<span class="mono">' + AO.esc(a.record_id) + '</span>' +
          (context ? '<span>' + AO.esc(context) + '</span>' : '') +
          (a.pinned ? '<span class="badge badge-warn">pinned</span>' : '') +
          (blocked ? '<span class="badge badge-danger">blocked</span>' : '') +
        '</span>' +
      '</td>' +
      '<td><span class="rc-type" style="background:' + color + '15;color:' + color + '">' + AO.esc(a.kind) + '</span></td>' +
      '<td>' + AO.esc(AO.prettyEnum(a.scheduling_state)) + '</td>' +
      '<td class="mono">' + AO.esc(eff) + '</td>' +
      '<td>' + AO.esc(s.project || '—') + '</td>' +
      '<td class="mono">' + AO.esc(AO.fmtDate(a.updated_at || a.created_at)) + '</td>' +
      '<td class="action-col-actions"><div class="action-row-actions">' +
        '<button type="button" class="btn-icon-inline action-row-btn" title="Edit action" aria-label="Edit ' + AO.esc(label) + '" data-ui-click="AO.Action.edit" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="pencil-line" size="16"></ao-icon></button>' +
        '<button type="button" class="btn-icon-inline action-row-btn" title="Quick view" aria-label="Quick view ' + AO.esc(label) + '" data-ui-click="AO.Action.showDetail" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="eye" size="16"></ao-icon></button>' +
      '</div></td>' +
      '</tr>';
  }).join('');
  return '<div class="action-table-wrap"><table class="action-table">' +
    '<thead><tr><th scope="col">Action</th><th scope="col">Kind</th><th scope="col">State</th>' +
    '<th scope="col">Effort</th><th scope="col">Project</th><th scope="col">Updated</th>' +
    '<th scope="col" class="action-col-actions"><span class="sr-only">Actions</span></th></tr></thead>' +
    '<tbody>' + rows + '</tbody></table></div>';
};

AO._actionPager = function (total, pages, start, shown) {
  if (total <= AO.ACTION_PAGE_SIZE) return '';
  const from = total ? start + 1 : 0;
  const to = start + shown;
  return '<nav class="action-pager" aria-label="Action pages">' +
    '<span class="action-pager-status" aria-live="polite">' + from + '–' + to + ' of ' + total + '</span>' +
    '<div class="action-pager-buttons">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-ui-click="AO.Action.setPage" data-ui-num1="' + (AO._actionPage - 1) + '"' + (AO._actionPage <= 1 ? ' disabled' : '') + '>Previous</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-ui-click="AO.Action.setPage" data-ui-num1="' + (AO._actionPage + 1) + '"' + (AO._actionPage >= pages ? ' disabled' : '') + '>Next</button>' +
    '</div></nav>';
};

AO.Action = AO.Action || {};
AO.Action.setPage = function (page) {
  const total = AO._filteredActions().length;
  const pages = Math.max(1, Math.ceil(total / AO.ACTION_PAGE_SIZE));
  AO._actionPage = Math.min(Math.max(1, Number(page) || 1), pages);
  AO.renderActionList();
};

AO.Action.newAction = function () { AO.navigateActionEditor(null); };
AO.Action.openEditor = function (existing) { AO.navigateActionEditor(existing && existing.id ? existing.id : null); };

AO._actionCrumbs = function (current, backHandler) {
  return '<nav class="action-crumbs" aria-label="Breadcrumb">' +
    '<button type="button" class="action-crumb-link" data-ui-click="' + (backHandler || 'AO.Action.backToList') + '">Action</button>' +
    '<ao-icon name="chevron-right" size="12"></ao-icon>' +
    '<span class="action-crumb-current" aria-current="page">' + AO.esc(current) + '</span>' +
  '</nav>';
};

AO._actionBadges = function (a) {
  const color = AO.kindColor(a.kind);
  return '<span class="rc-type" style="background:' + color + '15;color:' + color + '">' + AO.esc(a.kind) + '</span>' +
    '<span class="badge badge-neutral">' + AO.prettyEnum(a.scheduling_state) + '</span>' +
    (a.pinned ? '<span class="badge badge-warn">pinned</span>' : '');
};

AO.ActionEditor = {
  _action: null,
  _initial: null,
  _saving: false,
  _shouldFocus: false,
  _form: null,
  _onFormChange: null,
  _onBeforeUnload(e) {
    if (AO.ActionEditor.isDirty()) { e.preventDefault(); e.returnValue = ''; }
  },

  render(existing, route) {
    this.destroy();
    this._action = existing || null;
    this._shouldFocus = !existing;
    const a = existing || {};
    const s = a.strategic || {};
    const opts = function (arr, sel) {
      return arr.map(function (v) {
        return '<option value="' + AO.esc(v) + '"' + (sel === v ? ' selected' : '') + '>' + AO.esc(AO.prettyEnum(v)) + '</option>';
      }).join('');
    };
    const saveLabel = existing ? 'Save changes' : 'Create action';
    const title = existing ? AO._actionLabel(existing) : 'New action';
    const meta = existing
      ? '<div class="action-page-meta">' + AO._actionBadges(existing) +
        '<span class="action-page-id">' + (existing.record_id ? '<span class="mono">' + AO.esc(existing.record_id) + '</span> · ' : '') +
        '<span class="mono">' + AO.esc(existing.id) + '</span></span></div>'
      : '<p class="action-page-note">Add an initiative, project, task, or routine.</p>';

    return '<div class="content-header action-page-head">' +
      '<div class="action-page-heading">' +
        AO._actionCrumbs(existing ? 'Edit' : 'New action', 'AO.ActionEditor.cancel') +
        '<span class="eyebrow">Action organization</span>' +
        '<h1>' + AO.esc(title) + '</h1>' +
        meta +
      '</div>' +
      '<div class="actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.ActionEditor.cancel">Cancel</button>' +
        '<button type="submit" form="actionEditorForm" class="btn btn-primary btn-sm" id="btnSaveActionEditor" data-action-save>' +
          '<ao-icon name="check" size="16"></ao-icon> ' + saveLabel +
        '</button>' +
      '</div>' +
    '</div>' +
    '<form class="action-page-form" id="actionEditorForm" novalidate>' +
      '<div class="action-page-body">' +
        '<main class="action-page-main">' +
          '<section class="action-page-section">' +
            '<div class="action-section-head"><span class="action-section-eyebrow">Essentials</span><h2>What is this action?</h2></div>' +
            '<label class="action-field action-field-title">' +
              '<span class="action-field-label">Title</span>' +
              '<input class="input" id="f_title" value="' + AO.esc(a.title || '') + '" placeholder="Name the action" autocomplete="off">' +
              '<span class="action-field-hint">A short, concrete description of what should happen.</span>' +
            '</label>' +
            '<div class="action-form-row action-form-row-2">' +
              '<label class="action-field"><span class="action-field-label">Kind</span><select class="select" id="f_kind">' + opts(AO.ENUMS.kind, a.kind || 'Task') + '</select></label>' +
              '<label class="action-field"><span class="action-field-label">Scheduling state</span><select class="select" id="f_sched">' + opts(AO.ENUMS.scheduling_state, a.scheduling_state || 'unscheduled') + '</select></label>' +
            '</div>' +
          '</section>' +
          '<section class="action-page-section">' +
            '<div class="action-section-head"><span class="action-section-eyebrow">Focus</span><h2>What does it address?</h2>' +
              '<p class="action-section-sub">Link the action to the problem, project, and initiative it serves.</p>' +
            '</div>' +
            '<div class="action-form-row action-form-row-3">' +
              '<label class="action-field"><span class="action-field-label">Problem</span><input class="input" id="f_problem" value="' + AO.esc(s.problem || s.objective || '') + '" placeholder="PRB-…" autocomplete="off"><span class="action-field-hint">The problem it addresses.</span></label>' +
              '<label class="action-field"><span class="action-field-label">Project</span><input class="input" id="f_project" value="' + AO.esc(s.project || '') + '" placeholder="P-…" autocomplete="off"><span class="action-field-hint">The project it belongs to.</span></label>' +
              '<label class="action-field"><span class="action-field-label">Initiative</span><input class="input" id="f_initiative" value="' + AO.esc(s.initiative || '') + '" placeholder="I-…" autocomplete="off"><span class="action-field-hint">The wider initiative it serves.</span></label>' +
            '</div>' +
          '</section>' +
        '</main>' +
        '<aside class="action-page-rail" aria-label="Planning and record">' +
          '<section class="action-rail-block">' +
            '<div class="action-section-head"><span class="action-section-eyebrow">Planning</span><h2>Effort &amp; capacity</h2></div>' +
            '<div class="action-field">' +
              '<span class="action-field-label" id="effortLabel">Effort estimate</span>' +
              '<div class="action-compound-row" role="group" aria-labelledby="effortLabel">' +
                '<input class="input" id="f_effval" type="number" step="0.5" min="0" value="' + ((a.effort_estimate || {}).value != null ? AO.esc((a.effort_estimate || {}).value) : '') + '" placeholder="Value" aria-label="Effort value">' +
                '<select class="select" id="f_effunit" aria-label="Effort unit">' + opts(AO.ENUMS.effort_unit, (a.effort_estimate || {}).unit) + '</select>' +
              '</div>' +
              '<span class="action-field-hint">Estimated amount of work.</span>' +
            '</div>' +
            '<label class="action-field"><span class="action-field-label">Confidence</span><select class="select" id="f_effconf">' + opts(AO.ENUMS.confidence, (a.effort_estimate || {}).confidence) + '</select></label>' +
            '<div class="action-field">' +
              '<span class="action-field-label" id="capacityLabel">Capacity profile</span>' +
              '<div class="action-compound-row" role="group" aria-labelledby="capacityLabel">' +
                '<select class="select" id="f_capres" aria-label="Capacity resource">' + opts(AO.ENUMS.capacity_resource, (a.capacity_profile || {}).resource) + '</select>' +
                '<select class="select" id="f_capband" aria-label="Capacity band">' + opts(AO.ENUMS.capacity_band, (a.capacity_profile || {}).band) + '</select>' +
              '</div>' +
              '<span class="action-field-hint">Required resource and depth.</span>' +
            '</div>' +
          '</section>' +
          '<section class="action-rail-block">' +
            '<div class="action-section-head"><span class="action-section-eyebrow">Record</span><h2>Link &amp; visibility</h2></div>' +
            '<label class="action-field"><span class="action-field-label">MAD record id</span><input class="input" id="f_record" value="' + AO.esc(a.record_id || '') + '" placeholder="REC-2026-…" autocomplete="off"><span class="action-field-hint">Optional identifier from the source record.</span></label>' +
            '<label class="action-toggle">' +
              '<input type="checkbox" id="f_pinned"' + (a.pinned ? ' checked' : '') + '>' +
              '<span class="action-toggle-text"><span class="action-toggle-title">Pin to top</span><span class="action-field-hint">Keep this action at the top of the list.</span></span>' +
            '</label>' +
          '</section>' +
        '</aside>' +
      '</div>' +
      '<div class="action-savebar">' +
        '<span class="action-savebar-note" id="actionEditorDirtyNote" aria-live="polite"></span>' +
        '<div class="action-savebar-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" data-ui-click="AO.ActionEditor.cancel">Cancel</button>' +
          '<button type="submit" class="btn btn-primary btn-sm" data-action-save><ao-icon name="check" size="16"></ao-icon> ' + saveLabel + '</button>' +
        '</div>' +
      '</div>' +
    '</form>';
  },

  bind() {
    const form = document.getElementById('actionEditorForm');
    if (form) {
      form.addEventListener('submit', e => { e.preventDefault(); AO.ActionEditor.save(); });
      this._form = form;
      this._onFormChange = () => { AO.ActionEditor._updateDirtyState(); };
      form.addEventListener('input', this._onFormChange);
      form.addEventListener('change', this._onFormChange);
    }
    this._initial = JSON.stringify(this._values());
    window.addEventListener('beforeunload', this._onBeforeUnload);
    this._updateDirtyState();
    if (this._shouldFocus) {
      const title = document.getElementById('f_title');
      if (title) title.focus();
    }
  },

  _updateDirtyState() {
    const dirty = this.isDirty();
    const note = document.getElementById('actionEditorDirtyNote');
    if (note) {
      note.textContent = dirty ? 'Unsaved changes' : (this._action ? 'No unsaved changes' : 'Fill in the action details');
      note.classList.toggle('is-dirty', dirty);
    }
    document.querySelectorAll('[data-action-save]').forEach(btn => {
      btn.disabled = this._saving || !dirty;
    });
  },

  _values() {
    const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const check = id => { const el = document.getElementById(id); return !!(el && el.checked); };
    return {
      title: val('f_title'), record_id: val('f_record'), kind: val('f_kind'),
      scheduling_state: val('f_sched'), project: val('f_project'), problem: val('f_problem'),
      initiative: val('f_initiative'), effval: val('f_effval'), effunit: val('f_effunit'),
      effconf: val('f_effconf'), capres: val('f_capres'), capband: val('f_capband'),
      pinned: check('f_pinned'),
    };
  },

  isDirty() {
    return this._initial !== null && JSON.stringify(this._values()) !== this._initial;
  },

  destroy() {
    window.removeEventListener('beforeunload', this._onBeforeUnload);
    if (this._form && this._onFormChange) {
      this._form.removeEventListener('input', this._onFormChange);
      this._form.removeEventListener('change', this._onFormChange);
    }
    this._form = null;
    this._onFormChange = null;
    this._initial = null;
    this._action = null;
    this._saving = false;
  },

  cancel: async function () {
    if (AO.ActionEditor.isDirty()) {
      const ok = await AO.confirmDialog({
        title: 'Discard changes?',
        message: 'Your edits to this action will be lost.',
        confirmText: 'Discard',
        cancelText: 'Keep editing',
      });
      if (!ok) return;
    }
    AO.ActionEditor.destroy();
    AO.navigate('actions');
  },

  save: async function () {
    if (this._saving) return;
    this._saving = true;
    this._updateDirtyState();
    const val = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const num = id => { const v = val(id); return v === '' ? null : parseFloat(v); };
    const data = {
      title: val('f_title'),
      record_id: val('f_record') || undefined,
      kind: val('f_kind'),
      scheduling_state: val('f_sched'),
      strategic: { project: val('f_project') || null, problem: val('f_problem') || null, initiative: val('f_initiative') || null, capability: null },
      effort_estimate: { value: num('f_effval'), unit: val('f_effunit'), confidence: val('f_effconf') },
      capacity_profile: { resource: val('f_capres'), band: val('f_capband') },
      pinned: document.getElementById('f_pinned').checked,
    };
    try {
      if (this._action) {
        await AO.Store.updateAction(this._action.id, data);
        AO.toast('Action updated');
      } else {
        await AO.Store.addAction(data);
        AO.toast('Action created');
      }
    } catch (e) {
      AO.toast('Could not save action');
      this._saving = false;
      this._updateDirtyState();
      return;
    }
    this._initial = null;
    this.destroy();
    AO.navigate('actions');
  },
};

AO._actionSummaryHTML = function (a) {
  const color = AO.kindColor(a.kind);
  const s = a.strategic || {};
  const problem = s.problem || s.objective || '';
  const eff = a.effort_estimate && a.effort_estimate.value != null
    ? a.effort_estimate.value + ' ' + AO.prettyEnum(a.effort_estimate.unit) + ' (' + a.effort_estimate.confidence + ')'
    : '—';
  const deps = (a.dependencies || []).map(function (d) {
    const linked = AO.Store.getById(d.target);
    const target = linked
      ? '<button type="button" class="action-link action-link-inline mono" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(d.target) + '">' + AO.esc(d.target) + '</button>'
      : '<span class="mono">' + AO.esc(d.target) + '</span>';
    return '<div class="detail-row"><span class="badge badge-neutral">' + AO.prettyEnum(d.kind) + '</span> ' + target + '</div>';
  }).join('') || '<p class="text-muted">None</p>';
  return '<div class="detail-section"><span class="rc-type" style="background:' + color + '15;color:' + color + '">' + AO.esc(a.kind) + '</span> ' +
    '<span class="badge badge-neutral">' + AO.prettyEnum(a.scheduling_state) + '</span> ' +
    (a.pinned ? '<span class="badge badge-warn">pinned</span>' : '') +
    '<span class="text-muted mono text-sm ml-2">' + AO.esc(a.id) + '</span></div>' +
    '<div class="detail-grid">' +
    (a.title ? '<div class="detail-field"><label>Title</label><span>' + AO.esc(a.title) + '</span></div>' : '') +
    '<div class="detail-field"><label>MAD record</label><span class="mono">' + AO.esc(a.record_id) + '</span></div>' +
    '<div class="detail-field"><label>Effort estimate</label><span>' + eff + '</span></div>' +
    '<div class="detail-field"><label>Project</label><span>' + AO.esc(s.project || '—') + '</span></div>' +
    '<div class="detail-field"><label>Problem</label><span>' + AO.esc(problem || '—') + '</span></div>' +
    '<div class="detail-field"><label>Initiative</label><span>' + AO.esc(s.initiative || '—') + '</span></div>' +
    '<div class="detail-field"><label>Capacity</label><span>' + AO.prettyEnum((a.capacity_profile || {}).resource) + ' · ' + AO.prettyEnum((a.capacity_profile || {}).band) + '</span></div>' +
    '<div class="detail-field"><label>Created</label><span>' + AO.fmtDate(a.created_at) + '</span></div>' +
    '<div class="detail-field"><label>Updated</label><span>' + AO.fmtDate(a.updated_at) + '</span></div>' +
    '</div>' +
    '<div class="detail-section"><h3>Dependencies</h3>' + deps + '</div>';
};

AO._actionContextItemHTML = function (label, value, code, fallback) {
  const empty = !value;
  return '<div class="action-context-item' + (empty ? ' is-empty' : '') + '">' +
    '<dt>' + AO.esc(label) + '</dt>' +
    '<dd' + (code && !empty ? ' class="is-code"' : '') + '>' + AO.esc(value || fallback || '—') + '</dd>' +
  '</div>';
};

AO._actionFactHTML = function (label, value, code, fallback) {
  const empty = !value;
  return '<div class="action-fact">' +
    '<dt>' + AO.esc(label) + '</dt>' +
    '<dd' + (empty ? ' class="is-empty"' : (code ? ' class="is-code"' : '')) + '>' + AO.esc(value || fallback || '—') + '</dd>' +
  '</div>';
};

AO._actionDependencyRowsHTML = function (a) {
  const deps = a.dependencies || [];
  if (!deps.length) return '<p class="action-empty-note">No dependencies recorded.</p>';
  return '<div class="action-dep-list">' + deps.map(function (d) {
    const linked = AO.Store.getById(d.target);
    let target;
    if (linked) {
      target = '<button type="button" class="action-dep-target" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(d.target) + '">' +
        '<span class="action-dep-name">' + AO.esc(AO._actionLabel(linked)) + '</span>' +
        '<span class="action-dep-id">' + AO.esc(d.target) + '</span>' +
      '</button>';
    } else {
      target = '<div class="action-dep-target action-dep-static"><span class="action-dep-name">' + AO.esc(d.target) + '</span></div>';
    }
    return '<div class="action-dep-row">' +
      '<span class="action-dep-kind">' + AO.esc(AO.prettyEnum(d.kind)) + '</span>' +
      target +
      (d.notes ? '<span class="action-dep-notes">' + AO.esc(d.notes) + '</span>' : '') +
    '</div>';
  }).join('') + '</div>';
};

AO.ActionView = {
  render(a) {
    const s = a.strategic || {};
    const problem = s.problem || s.objective || '';
    const eff = a.effort_estimate || {};
    const cap = a.capacity_profile || {};
    const effortText = eff.value != null ? eff.value + ' ' + AO.prettyEnum(eff.unit) : '';
    const confidenceText = eff.value != null ? (eff.confidence || '') : '';
    const capacityText = [cap.resource ? AO.prettyEnum(cap.resource) : '', cap.band ? AO.prettyEnum(cap.band) : '']
      .filter(Boolean).join(' · ');

    return '<div class="content-header action-page-head">' +
      '<div class="action-page-heading">' +
        AO._actionCrumbs('Detail') +
        '<span class="eyebrow">Action organization</span>' +
        '<h1>' + AO.esc(AO._actionLabel(a)) + '</h1>' +
        '<div class="action-page-meta">' + AO._actionBadges(a) +
          '<span class="action-page-id">' +
            (a.record_id ? '<span class="mono">' + AO.esc(a.record_id) + '</span> · ' : '') +
            '<span class="mono">' + AO.esc(a.id) + '</span>' +
          '</span>' +
        '</div>' +
      '</div>' +
      '<div class="actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Action.togglePinFromView" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="bookmark" size="16"></ao-icon> ' + (a.pinned ? 'Unpin' : 'Pin') + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.confirmDelete" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="trash-2" size="16"></ao-icon> Delete</button>' +
        '<button type="button" class="btn btn-primary btn-sm" data-ui-click="AO.Action.edit" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="pencil-line" size="16"></ao-icon> Edit</button>' +
      '</div>' +
    '</div>' +
    '<div class="action-page-body">' +
      '<main class="action-page-main">' +
        '<section class="action-page-section">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Focus</span><h2>What it addresses</h2></div>' +
          '<dl class="action-context-grid">' +
            AO._actionContextItemHTML('Problem', problem, true, 'No problem linked') +
            AO._actionContextItemHTML('Project', s.project, true, 'No project linked') +
            AO._actionContextItemHTML('Initiative', s.initiative, true, 'No initiative linked') +
          '</dl>' +
        '</section>' +
        '<section class="action-page-section">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Structure</span><h2>Dependencies</h2>' +
            '<p class="action-section-sub">Actions this work supports, depends on, or is blocked by.</p>' +
          '</div>' +
          AO._actionDependencyRowsHTML(a) +
        '</section>' +
        AO.Documents.sectionHTML(a) +
      '</main>' +
      '<aside class="action-page-rail" aria-label="Action details">' +
        '<section class="action-rail-block">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Planning</span><h2>Estimate</h2></div>' +
          '<dl class="action-fact-list">' +
            AO._actionFactHTML('Effort estimate', effortText, false, 'Not estimated') +
            AO._actionFactHTML('Confidence', confidenceText, false, '—') +
            AO._actionFactHTML('Capacity', capacityText, false, 'Not set') +
          '</dl>' +
        '</section>' +
        '<section class="action-rail-block">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Record</span><h2>Source &amp; timing</h2></div>' +
          '<dl class="action-fact-list">' +
            AO._actionFactHTML('MAD record', a.record_id, true, '—') +
            AO._actionFactHTML('Action ID', a.id, true, '—') +
            AO._actionFactHTML('Created', AO.fmtDate(a.created_at), false, '—') +
            AO._actionFactHTML('Updated', AO.fmtDate(a.updated_at), false, '—') +
          '</dl>' +
        '</section>' +
      '</aside>' +
    '</div>';
  },
};

AO.Action.openView = function (id) { AO.Action.closeDetail(); AO.navigateActionView(id); };
AO.Action.backToList = function () { AO.navigate('actions'); };
AO.Action.showDetail = function (id) {
  const a = AO.Store.getById(id); if (!a) return;
  const body = document.getElementById('detailBody');
  document.getElementById('detailTitle').textContent = AO._actionLabel(a);
  body.innerHTML = AO._actionSummaryHTML(a) +
    '<div class="detail-actions">' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="external-link" size="12"></ao-icon> Open view</button> ' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.Action.edit" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="pencil-line" size="12"></ao-icon> Edit</button> ' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.Action.togglePinAndClose" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="bookmark" size="12"></ao-icon> ' + (a.pinned ? 'Unpin' : 'Pin') + '</button> ' +
    '<button class="btn btn-ghost btn-sm" data-ui-click="AO.confirmDelete" data-ui-arg1="' + AO.esc(a.id) + '"><ao-icon name="trash-2" size="12"></ao-icon> Delete</button></div>';
  AO._detailDlg = AO.openDialog('detailModal', 'Action detail');
};
AO.Action.closeDetail = function () { AO._detailDlg = AO.closeDialog(AO._detailDlg, 'detailModal'); };
AO.Action.togglePinAndClose = async function (id) {
  await AO.Store.togglePin(id);
  AO.Action.closeDetail();
  if (AO.currentView === 'action-view') AO.applyRoute();
  else if (AO.currentView === 'actions') AO.renderActionList();
};
AO.Action.togglePinFromView = async function (id) {
  await AO.Store.togglePin(id);
  if (AO.currentView === 'action-view') AO.applyRoute();
  else if (AO.currentView === 'actions') AO.renderActionList();
};
AO.Action.edit = function (id) { AO.Action.closeDetail(); AO.navigateActionEditor(id); };

AO.confirmDelete = async function (id) {
  if (await AO.confirmDialog({ title: 'Delete action', message: 'Delete this action? This cannot be undone.', confirmText: 'Delete' })) {
    await AO.Store.removeAction(id);
    AO.Action.closeDetail();
    AO.toast('Action deleted');
    if (AO.currentView === 'action-view' || AO.currentView === 'action-editor') AO.navigate('actions');
    else if (AO.currentView === 'actions') AO.renderActionList();
  }
};
