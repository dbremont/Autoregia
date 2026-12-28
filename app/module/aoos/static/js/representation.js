/* AOOS Representation — WOS-style editorial readings over the action system.
 *
 * One masthead, one grouped tabstrip, one focal reading per tab, then evidence.
 * Deep-linkable: #representation/<tab>; legacy #analytics and #sessions aliases
 * continue to resolve to their canonical tabs.
 */
window.AO = window.AO || {};
AO.Representation = AO.Representation || {};

AO.Representation._families = [
  { name: 'System', icon: 'bar-chart-3' },
  { name: 'Practice', icon: 'briefcase' },
];

AO.Representation._tabs = [
  { id: 'overview', label: 'Overview', family: 'System' },
  { id: 'flow', label: 'Flow', family: 'System' },
  { id: 'patterns', label: 'Patterns', family: 'System' },
  { id: 'risk', label: 'Risk', family: 'System' },
  { id: 'dynamics', label: 'Dynamics', family: 'System' },
  { id: 'projects', label: 'Projects', family: 'Practice' },
  { id: 'insight', label: 'Insight', family: 'Practice' },
  { id: 'sessions', label: 'Sessions', family: 'Practice' },
];

AO.Representation._aliases = {
  analytics: 'overview',
  performance: 'overview',
  temporal: 'patterns',
  health: 'risk',
  compare: 'insight',
  eval: 'insight',
};

AO.Representation._tab = 'overview';

AO.Representation.resolveTab = function (tab) {
  if (!tab) return '';
  const key = String(tab).toLowerCase();
  const resolved = AO.Representation._aliases[key] || key;
  return AO.Representation._tabs.some(function (t) { return t.id === resolved; }) ? resolved : '';
};

AO.Representation._windowSwitch = function () {
  const wins = [[7, '7d'], [30, '30d'], [90, '90d'], [365, '1y']];
  const current = AO.Analytics && AO.Analytics._window ? AO.Analytics._window : 30;
  return '<div class="view-switch" role="group" aria-label="Time window">' +
    wins.map(function (w) {
      const on = current === w[0];
      return '<button type="button" class="view-switch-btn rep-window-btn' + (on ? ' is-active' : '') +
        '" aria-pressed="' + (on ? 'true' : 'false') + '" data-ui-click="AO.Analytics.setWindow" data-ui-num1="' +
        w[0] + '">' + w[1] + '</button>';
    }).join('') +
  '</div>';
};

AO.Representation._tabStrip = function (active) {
  const activeTab = AO.Representation._tabs.find(function (t) { return t.id === active; }) || AO.Representation._tabs[0];
  return '<nav class="rep-tabstrip" id="repTabStrip" aria-label="Representation views">' +
    AO.Representation._families.map(function (fam, i) {
      const tabs = AO.Representation._tabs.filter(function (t) { return t.family === fam.name; });
      const isActive = fam.name === activeTab.family;
      return (i ? '<span class="rep-nav-sep" role="presentation" aria-hidden="true"></span>' : '') +
        '<div class="rep-nav-group' + (isActive ? ' is-active' : '') + '" role="presentation" data-family="' + AO.esc(fam.name) + '">' +
          '<span class="rep-nav-icon" aria-hidden="true">' + AO.icon(fam.icon, 16) + '</span>' +
          '<div class="rep-nav-tabs" role="tablist" aria-label="' + AO.esc(fam.name) + '">' +
            tabs.map(function (t) {
              const on = t.id === active;
              return '<button type="button" class="rep-tabbtn' + (on ? ' is-active' : '') + '" id="repTab-' + t.id +
                '" data-tab="' + t.id + '" role="tab" aria-selected="' + (on ? 'true' : 'false') +
                '" aria-controls="representationBody" tabindex="' + (on ? 0 : -1) +
                '" data-ui-click="AO.Representation.setTab" data-ui-arg1="' + t.id + '">' + AO.esc(t.label) + '</button>';
            }).join('') +
          '</div>' +
        '</div>';
    }).join('') +
  '</nav>';
};

AO.RepresentationView = function () {
  const active = AO.Representation._tab = (AO.Representation.resolveTab(AO.Representation._tab) || 'overview');
  const isAnalytics = active !== 'sessions';
  const side = isAnalytics
    ? '<div class="rep-mast-side"><div class="rep-mast-controls">' +
        AO.Representation._windowSwitch() +
        '<select class="select an-select" id="anProject" aria-label="Filter by project" data-ui-change="AO.Analytics.onProjectChange">' +
          '<option value="">All projects</option>' +
        '</select>' +
      '</div></div>'
    : '';
  return '<div class="rep-page">' +
    '<header class="rep-masthead">' +
      '<div class="rep-mast-main">' +
        '<span class="rep-eyebrow">Action system · representation</span>' +
        '<h1>Representation</h1>' +
        '<p class="rep-sub">The action system as a reading: performance, flow, patterns, risk, projects, insight, and the sessions behind it.</p>' +
      '</div>' +
      side +
    '</header>' +
    AO.Representation._tabStrip(active) +
    '<div id="representationBody" class="rep-tabpanel" role="tabpanel" aria-labelledby="repTab-' + active + '"></div>' +
  '</div>';
};

AO.Representation._focusActiveTab = function () {
  const act = document.querySelector('.rep-nav-tabs .rep-tabbtn.is-active');
  if (act) act.focus();
};

AO.Representation.setTab = function (tab) {
  const resolved = AO.Representation.resolveTab(tab);
  if (!resolved) return;
  const hash = '#representation/' + resolved;
  AO.Representation._focusActive = true;
  if (location.hash === hash) {
    if (AO.Representation._tab === resolved) {
      AO.Representation._focusActive = false;
      return;
    }
    AO.Representation._tab = resolved;
    AO.Representation.renderPanel();
    AO.Representation._focusActive = false;
    AO.Representation._focusActiveTab();
    return;
  }
  AO.Representation._tab = resolved;
  location.hash = hash;
};

AO.Representation._onKeydown = function (e) {
  const strip = e.currentTarget;
  const tabs = Array.from(strip.querySelectorAll('[role="tab"]'));
  const i = tabs.indexOf(document.activeElement);
  if (i < 0) return;
  let next = i;
  if (e.key === 'ArrowRight') next = (i + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') next = (i - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = tabs.length - 1;
  else return;
  e.preventDefault();
  tabs[next].focus();
  AO.Representation.setTab(tabs[next].getAttribute('data-tab'));
};

AO.Representation.centerActive = function () {
  const act = document.querySelector('.rep-nav-tabs .rep-tabbtn.is-active');
  if (act && act.scrollIntoView) act.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'auto' });
};

AO.Representation.bind = function () {
  const strip = document.getElementById('repTabStrip');
  if (strip) strip.addEventListener('keydown', AO.Representation._onKeydown);
  AO.Representation.centerActive();
  AO.Representation.renderPanel();
  if (AO.Representation._focusActive) {
    AO.Representation._focusActive = false;
    AO.Representation._focusActiveTab();
  }
};

AO.Representation.renderPanel = function () {
  const tab = AO.Representation._tab = (AO.Representation.resolveTab(AO.Representation._tab) || 'overview');
  if (AO.Analytics && AO.Analytics._teardown) AO.Analytics._teardown();
  if (AO.Session && AO.Session._teardown) AO.Session._teardown();
  const body = document.getElementById('representationBody');
  if (!body) return;
  body.setAttribute('aria-labelledby', 'repTab-' + tab);
  if (tab === 'sessions') {
    body.innerHTML = AO.SessionsView();
    AO.bindSessions();
  } else {
    body.innerHTML = AO.AnalyticsView(tab);
    AO.Analytics.bind(tab);
  }
};
