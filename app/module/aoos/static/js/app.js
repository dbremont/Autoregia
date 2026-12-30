/* AOOS App - Main Application, Router, View Switching, Shared helpers */
window.AO = window.AO || {};

AO.KIND_COLORS = {
  Initiative: '#B4742A', Project: '#3F6092', Task: '#2D6A4F', Routine: '#5C4E78',
};
AO.KIND_ICONS = {
  Initiative: 'flag', Project: 'folder', Task: 'list-checks', Routine: 'repeat',
};
AO.SCHED_COLORS = {
  unscheduled: '#8C877B', scheduled: '#3F6092', deferred: '#B4742A',
  'in-progress': '#2D6A4F', done: '#7A1A2A',
};
AO.ENUMS = {
  kind: ['Initiative', 'Project', 'Task', 'Routine'],
  scheduling_state: ['unscheduled', 'scheduled', 'deferred', 'in-progress', 'done'],
  effort_unit: ['hours', 'points', 'sessions'],
  confidence: ['Low', 'Medium', 'High'],
  capacity_resource: ['time', 'focus', 'energy', 'attention'],
  capacity_band: ['deep', 'shallow', 'low'],
  dep_kind: ['part-of', 'contains', 'addresses-problem', 'depends-on', 'blocked-by',
             'required-by', 'enables', 'uses-capability', 'fulfills',
             'governed-by', 'scheduled-in', 'recurs-from', 'spawned-from', 'mirrors-external'],
};

AO.init = async function () {
  await AO.Store.load();
  this.currentView = '';
  this.setupRouter();
  this.setupGlobalSearch();
  this.setupKeyboard();
  this.setupHeaderButtons();
  if (!location.hash) history.replaceState(null, '', '#dashboard');
  this.applyRoute();
};

AO.setupRouter = function () {
  window.addEventListener('hashchange', () => this.applyRoute());
};
AO.getHashView = function () { return location.hash.slice(1); };

AO.parseRoute = function () {
  const raw = location.hash.replace(/^#/, '');
  const parts = raw.split('/').filter(Boolean);
  if (parts.length === 2 && parts[0] === 'actions' && parts[1] === 'new') {
    return { view: 'action-editor', mode: 'new', raw };
  }
  if (parts.length === 3 && parts[0] === 'actions' && parts[2] === 'edit') {
    let id;
    try { id = decodeURIComponent(parts[1]); } catch (e) { id = parts[1]; }
    return { view: 'action-editor', mode: 'edit', id, raw };
  }
  if (parts.length === 2 && parts[0] === 'actions') {
    let id;
    try { id = decodeURIComponent(parts[1]); } catch (e) { id = parts[1]; }
    return { view: 'action-view', id, raw };
  }
  if (parts.length === 3 && parts[0] === 'representation' && parts[1] === 'sessions') {
    let id;
    try { id = decodeURIComponent(parts[2]); } catch (e) { id = parts[2]; }
    return { view: 'session-view', id, raw };
  }
  if (parts.length === 2 && parts[0] === 'sessions') {
    let id;
    try { id = decodeURIComponent(parts[1]); } catch (e) { id = parts[1]; }
    return { view: 'session-view', id, raw };
  }
  if (raw === 'analytics') return { view: 'representation', tab: 'overview', raw };
  if (raw === 'sessions') return { view: 'representation', tab: 'sessions', raw };
  if (raw === 'representation') return { view: 'representation', tab: '', raw };
  if (parts.length === 2 && parts[0] === 'representation') {
    let tab;
    try { tab = decodeURIComponent(parts[1]); } catch (e) { tab = parts[1]; }
    return { view: 'representation', tab, raw };
  }
  if (raw === 'goals') return { view: 'problems', raw };
  return { view: raw || 'dashboard', raw };
};

AO.applyRoute = function () {
  const route = this.parseRoute();
  if (route.view === 'action-editor') {
    this._renderActionEditor(route);
    return;
  }
  if (route.view === 'action-view') {
    this._renderActionView(route);
    return;
  }
  if (route.view === 'session-view') {
    this._renderSessionView(route);
    return;
  }
  const pending = this._pendingTab;
  this._pendingTab = null;
  this._applyView(route.view, pending || route.tab);
};

AO._activeNav = function (view) {
  if (view === 'session-view') return 'sessions';
  if (view === 'representation') {
    const tab = AO.Representation && AO.Representation._tab;
    return tab === 'sessions' ? 'sessions' : 'representation';
  }
  return view;
};

AO._highlightNav = function (view) {
  const activeView = AO._activeNav ? AO._activeNav(view) : view;
  document.querySelectorAll('.sidebar-nav a').forEach(a => { a.classList.remove('active'); a.removeAttribute('aria-current'); });
  const active = document.querySelector('.sidebar-nav a[data-view="' + activeView + '"]');
  if (active) { active.classList.add('active'); active.setAttribute('aria-current', 'page'); }
};

AO._beforeViewChange = function (view) {
  if (AO.Analytics && AO.Analytics._teardown) AO.Analytics._teardown();
  if (AO.Session && AO.Session._teardown) AO.Session._teardown();
  if (this.currentView === 'about' && view !== 'about' && AO.About && AO.About._docIO) {
    AO.About._docIO.disconnect(); AO.About._docIO = null;
  }
  if (this.currentView === 'action-editor' && AO.ActionEditor) AO.ActionEditor.destroy();
};

AO._renderActionEditor = function (route) {
  const existing = route.mode === 'edit' ? AO.Store.getById(route.id) : null;
  if (route.mode === 'edit' && !existing) {
    AO.toast('Action not found');
    this.navigate('actions');
    return;
  }
  this._beforeViewChange('action-editor');
  if (AO.Action && AO.Action.closeDetail) AO.Action.closeDetail();
  this.currentView = 'action-editor';
  this._highlightNav('actions');
  const c = document.getElementById('appContent');
  c.innerHTML = AO.ActionEditor.render(existing, route);
  AO.ActionEditor.bind();
};

AO._renderActionView = function (route) {
  const existing = AO.Store.getById(route.id);
  if (!existing) {
    AO.toast('Action not found');
    this.navigate('actions');
    return;
  }
  this._beforeViewChange('action-view');
  if (AO.Action && AO.Action.closeDetail) AO.Action.closeDetail();
  this.currentView = 'action-view';
  this._highlightNav('actions');
  const c = document.getElementById('appContent');
  c.innerHTML = AO.ActionView.render(existing);
  if (AO.Documents) AO.Documents.hydrate(existing);
};

AO._renderSessionView = function (route) {
  const existing = AO.Store.getSessions().find(function (s) { return s.id === route.id; });
  if (!existing) {
    AO.toast('Session not found');
    this.navigate('representation', 'sessions');
    return;
  }
  this._beforeViewChange('session-view');
  if (AO.Action && AO.Action.closeDetail) AO.Action.closeDetail();
  this.currentView = 'session-view';
  this._highlightNav('session-view');
  const c = document.getElementById('appContent');
  c.innerHTML = AO.SessionView.render(existing);
};

AO._applyView = function (view, tab) {
  if (view === 'analytics') { view = 'representation'; tab = 'overview'; }
  else if (view === 'sessions') { view = 'representation'; tab = 'sessions'; }
  else if (view === 'goals') { view = 'problems'; }
  this._beforeViewChange(view);
  if (view === 'representation') {
    const rep = AO.Representation;
    const explicit = tab ? rep.resolveTab(tab) : '';
    if (explicit) rep._tab = explicit;
    else if (tab || this.currentView !== 'representation') rep._tab = 'overview';
  }
  this.currentView = view;
  this._highlightNav(view);
  const c = document.getElementById('appContent');
  if (view === 'dashboard') c.innerHTML = AO.DashboardView();
  else if (view === 'actions') c.innerHTML = AO.ActionsView();
  else if (view === 'problems') { c.innerHTML = AO.ProblemsView(); AO.bindProblems(); }
  else if (view === 'calendar') { c.innerHTML = AO.CalendarView(); AO.Calendar.bind(); }
  else if (view === 'representation') { c.innerHTML = AO.RepresentationView(); AO.Representation.bind(); }
  else if (view === 'about') { c.innerHTML = AO.About.render(); AO.About.afterRender(); }
  else c.innerHTML = '<div class="content-header"><h1>Not found</h1></div>';
  if (view === 'dashboard') AO.bindDashboard();
  if (view === 'actions') AO.bindActions();
};

AO.navigate = function (view, tab) {
  if (view === 'analytics') { view = 'representation'; tab = 'overview'; }
  else if (view === 'sessions') { view = 'representation'; tab = 'sessions'; }
  else if (view === 'goals') { view = 'problems'; }
  if (view === 'representation') {
    const resolved = AO.Representation && AO.Representation.resolveTab ? AO.Representation.resolveTab(tab) : '';
    const target = resolved || 'overview';
    this._pendingTab = target;
    const repHash = '#representation/' + target;
    if (location.hash !== repHash) {
      location.hash = repHash;
      return;
    }
    const pendingRep = this._pendingTab;
    this._pendingTab = null;
    this._applyView(view, pendingRep || target);
    return;
  }
  const hash = '#' + view;
  if (location.hash !== hash) {
    location.hash = hash;
    return;
  }
  const pending = this._pendingTab;
  this._pendingTab = null;
  this._applyView(view, pending || tab);
};

AO.navigateActionEditor = function (id) {
  const hash = id ? '#actions/' + encodeURIComponent(id) + '/edit' : '#actions/new';
  if (location.hash === hash) { this.applyRoute(); return; }
  location.hash = hash;
};

AO.navigateActionView = function (id) {
  const hash = '#actions/' + encodeURIComponent(id);
  if (location.hash === hash) { this.applyRoute(); return; }
  location.hash = hash;
};

AO.setupGlobalSearch = function () {
  const s = document.getElementById('globalSearch');
  if (!s) return;
  s.addEventListener('input', function () {
    if (AO.currentView !== 'actions') return;
    AO._actionQuery = this.value;
    AO._actionPage = 1;
    const inPage = document.getElementById('actionSearch');
    if (inPage && inPage.value !== this.value) inPage.value = this.value;
    AO.renderActionList();
  });
  s.addEventListener('keydown', function (e) {
    if (e.key !== 'Enter' || AO.currentView === 'actions') return;
    AO._actionQuery = this.value;
    AO._actionPage = 1;
    AO.navigate('actions');
  });
};

AO.setupKeyboard = function () {
  document.addEventListener('keydown', function (e) {
    const meta = e.metaKey || e.ctrlKey;
    if (meta && e.key.toLowerCase() === 'k') { e.preventDefault(); AO.CommandPalette.toggle(); }
    else if (meta && e.key.toLowerCase() === 'n') { e.preventDefault(); AO.Action.newAction(); }
    else if (e.key === 'n' && !isInputFocused() && !isInteractive(e.target) && AO.currentView === 'actions') { e.preventDefault(); AO.Action.newAction(); }
    else if (e.key === '/' && !isInputFocused() && !e.altKey && !e.shiftKey) { e.preventDefault(); document.getElementById('globalSearch').focus(); }
    // F1 (?) — quick help
    else if (e.key === 'F1') { e.preventDefault(); AO.Help.toggle(); }
    else if (e.key === '?' && !isInputFocused() && !e.shiftKey) { AO.Help.open(); }
    if (e.key === 'Escape') { AO.CommandPalette.close(); if (AO.Action) AO.Action.closeDetail(); if (AO.Calendar) AO.Calendar.closeBlockEditor(); AO.Help.close(); AO.Problems.closeEditor(); }
  });
};
function isInputFocused() {
  const t = document.activeElement && document.activeElement.tagName;
  return t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT' || (document.activeElement && document.activeElement.isContentEditable);
}
// Any focusable control: its own activation keys must not be hijacked.
function isInteractive(el) {
  if (!el || !el.closest) return false;
  return !!el.closest('button, a[href], [role="button"], [role="link"], input[type="checkbox"], input[type="radio"], input[type="button"], input[type="submit"], select, summary, [tabindex]:not([tabindex="-1"])');
}

AO.setupHeaderButtons = function () {
  const na = document.getElementById('btnNewAction'); if (na) na.addEventListener('click', () => AO.Action.newAction());
  const np = document.getElementById('btnNewProblem'); if (np) np.addEventListener('click', () => AO.Problems.openNew());
  const hp = document.getElementById('btnHelp'); if (hp) hp.addEventListener('click', e => { e.preventDefault(); AO.Help.toggle(); });
};

/* ── Help modal (F1 / ?) — quick in-app guidance ─────────────── */
AO.Help = AO.Help || {};
AO.Help.open = function () {
  if (AO._helpDlg) return;
  const m = document.getElementById('helpModal');
  if (m) { m.classList.remove('hidden'); AO._helpDlg = AUTOREGIA.dialog(m, { label: 'AOOS help' }); }
};
AO.Help.close = function () {
  const m = document.getElementById('helpModal');
  if (m) m.classList.add('hidden');
  if (AO._helpDlg) { AO._helpDlg.close(); AO._helpDlg = null; }
};
AO.Help.toggle = function () {
  const m = document.getElementById('helpModal');
  if (!m) return;
  if (m.classList.contains('hidden')) AO.Help.open(); else AO.Help.close();
};

AO.esc = function (s) { if (s == null) return ''; const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; };

AO.confirmDialog = function (opts) { return AUTOREGIA.confirmDialog(opts); };
AO.openDialog = function (id, label) {
  const ov = document.getElementById(id);
  if (!ov) return null;
  ov.classList.remove('hidden');
  return AUTOREGIA.dialog(ov, { label: label || id });
};
AO.closeDialog = function (handle, id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
  if (handle) handle.close();
  return null;
};
AO.kindColor = function (k) { return AO.KIND_COLORS[k] || '#8C877B'; };
AO.prettyEnum = function (s) {
  if (s == null) return '—'; return String(s).replace(/[-_]/g, ' ').replace(/(?:^|\s)\S/g, c => c.toUpperCase());
};
AO.toast = function (msg) { AUTOREGIA.toast(msg); };
AO.badge = function (cls, text) { return '<span class="badge ' + cls + '">' + AO.esc(text) + '</span>'; };
AO.fmtDate = function (iso) { if (!iso) return '—'; const d = new Date(iso); return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }); };
