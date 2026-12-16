/* AOOS Representation — S3* audit surface with Analytics + Sessions tabs. */
window.AO = window.AO || {};
AO.Representation = AO.Representation || {};

AO.Representation._tab = 'analytics';
AO.Representation._tabs = [['analytics', 'Analytics'], ['sessions', 'Sessions']];

AO.RepresentationView = function () {
  const tabs = AO.Representation._tabs.map(function (t) {
    const on = AO.Representation._tab === t[0];
    return '<button type="button" role="tab" class="view-switch-btn rep-tab' + (on ? ' is-active' : '') +
      '" aria-selected="' + (on ? 'true' : 'false') + '" data-ui-click="AO.Representation.setTab" data-ui-arg1="' +
      t[0] + '">' + t[1] + '</button>';
  }).join('');
  return '<div class="content-header">' +
    '<div><span class="eyebrow">S3* · Audit surface</span><h1>Representation</h1></div>' +
    '<div class="actions"><div class="view-switch" role="tablist" aria-label="Representation tabs">' + tabs + '</div></div>' +
    '</div>' +
    '<div id="representationBody"></div>';
};

AO.Representation.setTab = function (tab) {
  if (tab !== 'analytics' && tab !== 'sessions') return;
  if (AO.Representation._tab === tab) return;
  AO.Representation._tab = tab;
  AO.Representation.renderPanel();
};

AO.Representation.bind = function () {
  AO.Representation.renderPanel();
};

AO.Representation.renderPanel = function () {
  document.querySelectorAll('.rep-tab').forEach(function (b) {
    const on = b.getAttribute('data-ui-arg1') === AO.Representation._tab;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  if (AO.Analytics && AO.Analytics._teardown) AO.Analytics._teardown();
  const body = document.getElementById('representationBody');
  if (!body) return;
  if (AO.Representation._tab === 'sessions') {
    body.innerHTML = AO.SessionsView();
    AO.bindSessions();
  } else {
    body.innerHTML = AO.AnalyticsView();
    AO.Analytics.bind();
  }
};
