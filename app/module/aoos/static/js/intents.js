/* AOOS — Intents. A read-only window onto MAD's Intent records: the Active
 * Intent Set is computed and served by MAD, and links to actions are manual
 * metadata on the record (`committed-to` / `fulfilled-by`). This view never
 * writes: intents are created in MAD, and linking is a record edit there. */
window.AO = window.AO || {};

AO.IntentsView = function () {
  return '<div class="content-header"><div><span class="eyebrow">Intent Management · MAD</span>' +
    '<h1>Intents</h1></div><div class="actions">' +
    '<button class="btn btn-ghost btn-sm" id="btnIntentsRefresh">' +
    '<ao-icon name="refresh-cw" size="15"></ao-icon> Refresh</button></div></div>' +
    '<div id="intentsBoard"></div>';
};

AO.bindIntents = function () {
  const refresh = document.getElementById('btnIntentsRefresh');
  if (refresh) refresh.onclick = () => AO.renderIntents();
  AO.renderIntents();
};

AO._intentBadge = function (status) {
  const key = String(status || 'Generated').toLowerCase();
  return '<span class="intent-status ' + AO.esc(key) + '">' + AO.esc(status) + '</span>';
};

AO._intentCard = function (intent) {
  const tags = (intent.tags || []).map(t => '<span class="intent-tag">#' + AO.esc(t) + '</span>').join(' ');
  const links = (intent.actions || []).map(ref => {
    const verb = ref.relation === 'fulfilled-by' ? 'Fulfilled by' : 'Action';
    return '<button type="button" class="btn btn-ghost btn-sm" onclick="AO.Action.showDetail(\'' +
      AO.esc(ref.action) + '\')">' + verb + ' ' + AO.esc(ref.action) + '</button>';
  }).join('');
  const age = intent.age_days == null ? '' : intent.age_days + 'd old';
  return '<article class="intent-card">' +
    '<div class="intent-head">' + AO._intentBadge(intent.status) +
      '<span class="intent-meta">' + AO.esc(age) + '</span></div>' +
    '<h3 class="intent-content">' + AO.esc(intent.content || intent.id) + '</h3>' +
    (intent.detail ? '<p class="intent-detail">' + AO.esc(intent.detail) + '</p>' : '') +
    (tags ? '<div class="intent-tags">' + tags + '</div>' : '') +
    '<div class="intent-foot">' +
      '<a class="btn btn-ghost btn-sm" href="/mad/#record=' + encodeURIComponent(intent.id) + '">Record ↗</a>' +
      '<div class="intent-actions">' + links + '</div>' +
    '</div>' +
  '</article>';
};

AO._intentGroup = function (title, items, empty) {
  const body = items.length
    ? '<div class="intent-grid">' + items.map(AO._intentCard).join('') + '</div>'
    : '<div class="card"><div class="card-body"><p class="text-muted">' + AO.esc(empty) + '</p></div></div>';
  return '<section class="intent-group"><h2>' + AO.esc(title) +
    ' <span class="intent-meta">' + items.length + '</span></h2>' + body + '</section>';
};

AO.renderIntents = async function () {
  const board = document.getElementById('intentsBoard');
  if (!board) return;
  board.innerHTML = '<div class="card"><div class="card-body"><p class="text-muted">Loading intents from MAD…</p></div></div>';
  let data;
  try {
    const response = await fetch('/mad/api/intents/active-set');
    if (!response.ok) throw new Error('HTTP ' + response.status);
    data = await response.json();
  } catch (error) {
    board.innerHTML = '<div class="empty-state"><div class="empty-icon"><ao-icon name="alert-triangle" size="40"></ao-icon></div>' +
      '<h3>Could not load intents</h3><p>' + AO.esc(error.message) +
      ' — MAD is the source of truth; check that /mad/ is reachable.</p></div>';
    return;
  }
  if (!data.total) {
    board.innerHTML = '<div class="empty-state"><div class="empty-icon"><ao-icon name="lightbulb" size="40"></ao-icon></div>' +
      '<h3>No intents yet</h3><p>Create an <code>Intent</code> record in MAD; it appears here with its derived status.</p></div>';
    return;
  }
  const counts = data.aux || {};
  board.innerHTML =
    '<div class="intent-summary">' +
      '<span><b>' + (counts.triage ?? 0) + '</b> in triage</span>' +
      '<span><b>' + (counts.active ?? 0) + '</b> active</span>' +
      '<span><b>' + (counts.history ?? 0) + '</b> in history</span>' +
      '<span class="intent-meta">as of ' + AO.esc((data.as_of || '').replace('T', ' ').slice(0, 19)) + '</span>' +
    '</div>' +
    AO._intentGroup('Triage', (data.groups || {}).triage || [], 'No intents waiting for a decision.') +
    AO._intentGroup('Active', (data.groups || {}).active || [], 'No selected or committed intents.') +
    AO._intentGroup('History', (data.groups || {}).history || [], 'Nothing fulfilled or dropped yet.');
};
