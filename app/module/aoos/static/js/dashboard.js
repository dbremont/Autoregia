/* AOOS Dashboard - at-a-glance statistics */
window.AO = window.AO || {};

AO.DashboardView = function () {
  return '<div class="content-header"><div><span class="eyebrow">Component A/B · Overview</span><h1>Dashboard</h1></div></div>' +
    '<div id="dashGrid"></div>';
};

AO.bindDashboard = function () { AO.renderDashboard(); };

AO.renderDashboard = async function () {
  const grid = document.getElementById('dashGrid'); if (!grid) return;
  await AO.Store.refreshStats();
  const s = AO.Store.getStats() || {};
  const hrs = Math.round((s.scheduled_minutes || 0) / 60 * 10) / 10;
  grid.innerHTML =
    AO._statCard('Total actions', s.total_actions || 0, 'list-checks', '#3F6092') +
    AO._statCard('Scheduled blocks', s.confirmed_blocks || 0, 'calendar', '#2D6A4F') +
    AO._statCard('Scheduled hours', hrs, 'clock', '#B4742A') +
    AO._statCard('Blocked actions', s.blocked_actions || 0, 'alert-triangle', '#A33434') +
    AO._statCard('Pinned', s.pinned || 0, 'bookmark', '#5C4E78') +
    AO._statCard('Conflicts', s.conflicts || 0, 'alert-triangle', '#A33434') +
    '<div class="card stat-card stat-card-wide"><div class="card-body"><div class="stat-label">By kind</div>' +
    AO._barList(s.by_kind) + '</div></div>' +
    '<div class="card stat-card stat-card-wide"><div class="card-body"><div class="stat-label">By scheduling state</div>' +
    AO._barList(s.by_scheduling_state) + '</div></div>';
};

AO._statCard = function (label, val, icon, color) {
  return '<div class="card stat-card"><div class="card-body">' +
    '<ao-icon name="' + icon + '" size="20" style="color:' + color + '"></ao-icon>' +
    '<div class="stat-value">' + val + '</div>' +
    '<div class="stat-label">' + label + '</div></div></div>';
};

AO._barList = function (obj) {
  if (!obj) return '<p class="text-muted">—</p>';
  const entries = Object.entries(obj);
  const max = Math.max.apply(null, entries.map(e => e[1]).concat([1]));
  return entries.map(e =>
    '<div class="bar-row"><span class="bar-label">' + AO.prettyEnum(e[0]) + '</span>' +
    '<div class="bar-track"><div class="bar-fill" style="width:' + (e[1] / max * 100) + '%"></div></div>' +
    '<span class="bar-val">' + e[1] + '</span></div>').join('');
};
