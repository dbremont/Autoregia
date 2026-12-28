/* AOOS Work Sessions - Component D (Execution & Actuals)
 *
 * A session is just a session — a span of focused work described in free text,
 * with an optional link to an action. The minimap's Work Session mini app runs
 * the timer; this module provides:
 *   • an editorial Sessions view: a 7-day overview + a timesheet grouped by day
 *   • the manual session editor (add / edit / delete)
 *
 * Design: Autoregia UI spec — Oxford/parchment, Spectral/Inter/DM Mono. */
window.AO = window.AO || {};
AO.Session = AO.Session || {};

/* ── Helpers ─────────────────────────────────────────────── */
AO.Session._fmtShort = function (ms) {
  if (!ms || ms < 0) ms = 0;
  const m = Math.round(ms / 60000);
  if (m < 1) return '0m';
  if (m < 60) return m + 'm';
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
};
AO.Session._duration = function (s) {
  if (!s || !s.started_at) return 0;
  const end = s.status === 'paused' && s.paused_at
    ? new Date(s.paused_at).getTime()
    : (s.ended_at ? new Date(s.ended_at).getTime() : Date.now());
  return Math.max(0, end - new Date(s.started_at).getTime() - Number(s.paused_ms || 0));
};
AO.Session._title = function (s) {
  const d = ((s && s.description) || '').trim();
  return d ? AO.esc(d) : '<span class="text-muted">untitled session</span>';
};
AO.Session._actionChip = function (ids) {
  const list = Array.isArray(ids) ? ids : (ids ? [ids] : []);
  return list.map(function (id) {
    const a = AO.Store.getById(id);
    const label = a ? AO.esc(a.record_id) : AO.esc(id);
    return '<span class="sess-action-chip" title="Subject Action"><ao-icon name="link" size="12"></ao-icon> ' + label + '</span>';
  }).join(' ');
};
AO.Session._todayMinutes = function () {
  const today = new Date().toISOString().slice(0, 10);
  return Math.round(AO.Store.getSessions()
    .filter(function (s) { return (s.started_at || '').slice(0, 10) === today && s.status !== 'abandoned'; })
    .reduce(function (acc, s) { return acc + AO.Session._duration(s); }, 0) / 60000);
};
AO.Session._sevenDay = function () {
  const labels = [], minutes = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    const iso = d.toISOString().slice(0, 10);
    const lbl = d.toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 2);
    const min = Math.round(AO.Store.getSessions()
      .filter(function (s) { return (s.started_at || '').slice(0, 10) === iso && s.status !== 'abandoned'; })
      .reduce(function (acc, s) { return acc + AO.Session._duration(s); }, 0) / 60000);
    labels.push(lbl); minutes.push(min);
  }
  return { labels: labels, minutes: minutes };
};
AO.Session._dayLabel = function (iso) {
  if (!iso) return 'Undated';
  const d = new Date(iso + 'T00:00:00');
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((today - d) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
};
AO.Session._dow = function (iso) {
  if (!iso) return '—';
  return new Date(iso + 'T00:00:00').toLocaleDateString('en-US', { weekday: 'short' }).slice(0, 3).toUpperCase();
};

/* ── Sessions view (editorial timesheet) ─────────────────── */
AO.SessionsView = function () {
  return '<div class="rep-chapter" id="repChapter">' +
      '<div class="rep-reading" id="repReading">' +
        '<div class="rep-reading-main">' +
          '<span class="rep-reading-eye">Reading</span>' +
          '<p class="rep-reading-lead" id="sessionReadingLead">Reading work sessions…</p>' +
          '<p class="rep-reading-sub" id="sessionReadingSub"></p>' +
        '</div>' +
        '<div class="rep-reading-side"><div class="rep-reading-tools">' +
          '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Session.openEditor" data-ui-arg1="">' +
            '<ao-icon name="plus" size="16"></ao-icon> Add manually</button>' +
        '</div></div>' +
      '</div>' +
    '</div>' +
    '<div id="sessionOverview"></div>' +
    '<div class="sessions-tools" id="sessionFilters" aria-label="Session filters"></div>' +
    '<div id="sessionList"></div>';
};
AO.bindSessions = function () { AO.renderSessions(); };

AO.renderSessions = async function () {
  await AO.Store.refreshFromAPI();
  AO.Session._renderReading();
  AO.Session._renderOverview();
  AO.Session._renderFilters();
  AO.renderSessionList();
};

AO.Session._renderReading = function () {
  const lead = document.getElementById('sessionReadingLead');
  const sub = document.getElementById('sessionReadingSub');
  if (!lead || !sub) return;
  const sessions = AO.Store.getSessions();
  if (!sessions.length) {
    lead.textContent = 'No sessions have been logged yet.';
    sub.textContent = 'Start one from the Work Session mini app or add one manually.';
    return;
  }
  const today = AO.Session._todayMinutes();
  const seven = AO.Session._sevenDay();
  const weekMin = seven.minutes.reduce(function (a, b) { return a + b; }, 0);
  const count = sessions.filter(function (s) { return s.status === 'completed'; }).length;
  if (!today && !weekMin) {
    lead.textContent = 'No time is logged today or over the last seven days.';
  } else if (!today) {
    lead.innerHTML = 'Nothing is logged today; <strong>' + AO.esc(AO.Session._fmtShort(weekMin * 60000)) +
      '</strong> over the last seven days.';
  } else {
    lead.innerHTML = 'You logged <strong>' + AO.esc(AO.Session._fmtShort(today * 60000)) +
      '</strong> today and <strong>' + AO.esc(AO.Session._fmtShort(weekMin * 60000)) +
      '</strong> over the last seven days.';
  }
  sub.textContent = sessions.length + ' session' + (sessions.length === 1 ? '' : 's') +
    ' on record · ' + count + ' completed';
};

AO.Session._renderOverview = function () {
  const el = document.getElementById('sessionOverview');
  if (!el) return;
  const seven = AO.Session._sevenDay();
  const weekMin = seven.minutes.reduce(function (a, b) { return a + b; }, 0);
  el.innerHTML = '<div class="sessions-overview">' +
    '<div class="so-card so-chart-card"><div class="so-chart-head"><div class="so-label">Last 7 days</div>' +
      '<div class="so-chart-meta">' + AO.Session._fmtShort(weekMin * 60000) + ' total</div></div>' +
      '<div id="soChart"></div></div>' +
    '</div>';
  AO.Session._renderChart(seven);
};
AO.Session._teardown = function () {
  window.removeEventListener('resize', AO.Session._resize);
  if (AO.Session._chart) {
    try { AO.Session._chart.dispose(); } catch (e) {}
    AO.Session._chart = null;
  }
};
AO.Session._resize = function () {
  if (AO.Session._chart) AO.Session._chart.resize();
};
AO.Session._renderChart = function (seven) {
  const el = document.getElementById('soChart');
  if (!el || !window.echarts) return;
  AO.Session._teardown();
  const total = seven.minutes.reduce(function (a, b) { return a + b; }, 0);
  if (!total) {
    el.innerHTML = '<div class="so-chart-empty">No sessions in the last 7 days.</div>';
    return;
  }
  const ch = echarts.init(el);
  AO.Session._chart = ch;
  window.addEventListener('resize', AO.Session._resize);
  ch.setOption({
    grid: { left: 10, right: 10, top: 14, bottom: 20 },
    xAxis: { type: 'category', data: seven.labels, axisLine: { show: false }, axisTick: { show: false },
      axisLabel: { color: '#6B665B', fontSize: 11, fontFamily: 'DM Mono, monospace' } },
    yAxis: { type: 'value', show: false },
    series: [{ type: 'bar', data: seven.minutes, barWidth: '46%',
      itemStyle: { color: '#A8854A', borderRadius: [3, 3, 0, 0] },
      emphasis: { itemStyle: { color: '#7A1A2A' } } }],
    tooltip: { trigger: 'axis', formatter: function (p) { return p[0].name + ' · ' + AO.Session._fmtShort(p[0].value * 60000); },
      backgroundColor: '#1E1C19', borderColor: '#1E1C19',
      textStyle: { color: getComputedStyle(document.documentElement).getPropertyValue('--paper-on-accent').trim() || '#FAF1E6' } }
  });
};

AO.Session._renderFilters = function () {
  const fb = document.getElementById('sessionFilters');
  if (!fb) return;
  fb.innerHTML = '<select class="select" id="sfAction" aria-label="Filter by action"><option value="">All actions</option>' +
    AO.Store.getActions().map(function (a) { return '<option value="' + a.id + '"' + (AO._sfAction === a.id ? ' selected' : '') + '>' + AO.esc(a.record_id) + '</option>'; }).join('') +
    '</select> <select class="select" id="sfStatus" aria-label="Filter by status"><option value="">All statuses</option>' +
    '<option value="completed"' + (AO._sfStatus === 'completed' ? ' selected' : '') + '>Completed</option>' +
    '<option value="active"' + (AO._sfStatus === 'active' ? ' selected' : '') + '>Active</option>' +
    '<option value="paused"' + (AO._sfStatus === 'paused' ? ' selected' : '') + '>Paused</option>' +
    '<option value="abandoned"' + (AO._sfStatus === 'abandoned' ? ' selected' : '') + '>Abandoned</option></select>';
  document.getElementById('sfAction').addEventListener('change', function () { AO._sfAction = this.value; AO.renderSessionList(); });
  document.getElementById('sfStatus').addEventListener('change', function () { AO._sfStatus = this.value; AO.renderSessionList(); });
};

AO.renderSessionList = function () {
  const el = document.getElementById('sessionList');
  if (!el) return;
  let sessions = AO.Store.getSessions();
  if (AO._sfAction) sessions = sessions.filter(function (s) { return s.action_id === AO._sfAction; });
  if (AO._sfStatus) sessions = sessions.filter(function (s) { return s.status === AO._sfStatus; });
  if (!sessions.length) {
    el.innerHTML = AUTOREGIA.stateHTML('empty', {
      iconHTML: '<ao-icon name="timer" size="32"></ao-icon>',
      title: 'No sessions yet',
      description: 'Start one from the Work Session mini app in the minimap, or add one manually.',
    });
    return;
  }
  const byDay = {};
  sessions.forEach(function (s) { const k = (s.started_at || '').slice(0, 10) || '—'; (byDay[k] = byDay[k] || []).push(s); });
  el.innerHTML = Object.keys(byDay).sort().reverse().map(function (day) {
    const items = byDay[day].sort(function (a, b) { return (b.started_at || '').localeCompare(a.started_at || ''); });
    const dayMs = items.reduce(function (acc, s) { return acc + (s.status === 'abandoned' ? 0 : AO.Session._duration(s)); }, 0);
    return '<div class="sess-day"><div class="sess-day-head">' +
      '<span class="sess-day-dow">' + AO.Session._dow(day) + '</span>' +
      '<span class="sess-day-date">' + AO.Session._dayLabel(day) + '</span>' +
      '<span class="sess-day-rule"></span>' +
      '<span class="sess-day-total">' + (dayMs ? AO.Session._fmtShort(dayMs) : '—') + '</span>' +
      '</div>' + items.map(AO.Session._row).join('') + '</div>';
  }).join('');
};

AO.Session._row = function (s) {
  const start = s.started_at ? new Date(s.started_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : '—';
  const end = s.ended_at ? new Date(s.ended_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }) : 'now';
  const dur = s.status === 'abandoned' ? '—' : AO.Session._fmtShort(AO.Session._duration(s));
  const srcIcon = s.source === 'timer' ? 'timer' : 'pencil-line';
  const live = s.status === 'active' || s.status === 'paused';
  const badge = s.status === 'active' ? '<span class="sess-badge active">active</span>'
    : (s.status === 'paused' ? '<span class="sess-badge paused">paused</span>'
    : (s.status === 'abandoned' ? '<span class="sess-badge abandoned">abandoned</span>' : ''));
  const sid = AO.esc(s.id);
  return '<div class="sess-row' + (live ? ' is-active' : '') + '" data-ui-click="AO.Session.openView" data-ui-arg1="' + sid + '">' +
    '<div class="sess-time">' + start + '–' + end + '</div>' +
    '<div class="sess-dur">' + dur + '</div>' +
    '<div class="sess-main"><div class="sess-title"><button type="button" class="sess-title-link" data-ui-click="AO.Session.openView" data-ui-arg1="' + sid + '">' + AO.Session._title(s) + '</button></div>' +
      '<div class="sess-sub">' + AO.Session._actionChip((s.action_ids && s.action_ids.length) ? s.action_ids : s.action_id) +
        '<span class="sess-src"><ao-icon name="' + srcIcon + '" size="12"></ao-icon>' + AO.esc(s.source || 'manual') + '</span></div></div>' +
    '<div class="sess-act">' + badge +
      '<button type="button" class="btn-icon-inline" title="View session" aria-label="View session" data-ui-click="AO.Session.openView" data-ui-arg1="' + sid + '"><ao-icon name="eye" size="12"></ao-icon></button>' +
      '<button type="button" class="btn-icon-inline" title="Edit session" aria-label="Edit session" data-ui-click="AO.Session.openEditor" data-ui-arg1="' + sid + '"><ao-icon name="pencil-line" size="12"></ao-icon></button>' +
      '<button type="button" class="btn-icon-inline" title="Delete session" aria-label="Delete session" data-ui-click="AO.Session.confirmDelete" data-ui-arg1="' + sid + '"><ao-icon name="trash-2" size="12"></ao-icon></button></div>' +
  '</div>';
};

AO.Session.openView = function (id) {
  if (!id) return;
  const hash = '#representation/sessions/' + encodeURIComponent(id);
  if (location.hash === hash) { AO.applyRoute(); return; }
  location.hash = hash;
};
AO.Session.backToList = function () {
  const hash = '#representation/sessions';
  if (location.hash === hash) { AO.applyRoute(); return; }
  location.hash = hash;
};

/* ── Session detail page (read-only view) ───────────────── */
AO.Session._fmtDateTime = function (iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
};
AO.Session._factHTML = function (label, value, code, fallback) {
  const empty = !value;
  return '<div class="action-fact">' +
    '<dt>' + AO.esc(label) + '</dt>' +
    '<dd' + (empty ? ' class="is-empty"' : (code ? ' class="is-code"' : '')) + '>' +
    AO.esc(value || fallback || '—') + '</dd></div>';
};
AO.Session._viewTitle = function (s) {
  const title = ((s && (s.description || s.title)) || '').trim();
  return title || 'Untitled session';
};
AO.Session._linkedWorkHTML = function (s) {
  const ids = Array.isArray(s.action_ids) && s.action_ids.length ? s.action_ids : (s.action_id ? [s.action_id] : []);
  const blocks = AO.Store.getBlocks ? AO.Store.getBlocks() : [];
  const block = s.block_id ? blocks.find(function (b) { return b.id === s.block_id; }) : null;
  let html = '';

  if (ids.length) {
    html += '<div class="sess-link-section"><span class="sess-link-eyebrow">Subject action</span>' +
      '<div class="sess-link-list">' + ids.map(function (id) {
        const a = AO.Store.getById(id);
        if (a) {
          return '<div class="sess-link-item">' +
            '<button type="button" class="sess-link-btn" data-ui-click="AO.Action.openView" data-ui-arg1="' + AO.esc(a.id) + '">' +
              '<span class="sess-link-name">' + AO.esc(AO._actionLabel(a)) + '</span>' +
              '<span class="sess-link-meta">' + AO.esc(a.record_id || a.id) + ' · ' + AO.esc(a.kind || 'Action') + '</span>' +
            '</button></div>';
        }
        return '<div class="sess-link-item"><div class="sess-link-static">' +
          '<span class="sess-link-name mono">' + AO.esc(id) + '</span>' +
          '<span class="sess-link-meta">Linked action not in the register</span>' +
        '</div></div>';
      }).join('') + '</div></div>';
  }

  if (s.block_id) {
    const blockName = block ? (block.title || block.id) : s.block_id;
    const blockMeta = block
      ? [block.id, AO.prettyEnum(block.status || 'scheduled'), block.starts_at ? AO.Session._fmtDateTime(block.starts_at) : ''].filter(Boolean).join(' · ')
      : 'Block not in the register';
    html += '<div class="sess-link-section"><span class="sess-link-eyebrow">Planned block</span>' +
      '<div class="sess-link-list"><div class="sess-link-item"><div class="sess-link-static">' +
        '<span class="sess-link-name">' + AO.esc(blockName) + '</span>' +
        '<span class="sess-link-meta">' + AO.esc(blockMeta) + '</span>' +
      '</div></div></div></div>';
  }

  if (!html) return '<p class="action-empty-note">No action or block linked to this session.</p>';
  return html;
};
AO.Session._bitacoraHTML = function (s) {
  const entries = Array.isArray(s.bitacora) ? s.bitacora.slice() : [];
  if (!entries.length) return '<p class="action-empty-note">No lifecycle events recorded for this session.</p>';
  entries.sort(function (a, b) {
    return String((a && a.at) || '').localeCompare(String((b && b.at) || ''));
  });
  return '<ol class="sess-timeline">' + entries.map(function (e) {
    const details = [];
    if (e.fields) {
      const fields = Array.isArray(e.fields) ? e.fields : [e.fields];
      details.push('Changed ' + fields.map(function (f) { return AO.prettyEnum(f); }).join(', '));
    }
    if (e.from) details.push('Restarted from ' + e.from);
    if (e.note) details.push(e.note);
    if (e.detail) details.push(e.detail);
    return '<li class="sess-timeline-item">' +
      '<span class="sess-timeline-dot" aria-hidden="true"></span>' +
      '<div class="sess-timeline-body">' +
        '<div class="sess-timeline-head">' +
          '<span class="sess-timeline-event">' + AO.esc(AO.prettyEnum(e.event || 'event')) + '</span>' +
          (e.at ? '<time class="sess-timeline-time" datetime="' + AO.esc(e.at) + '">' + AO.esc(AO.Session._fmtDateTime(e.at)) + '</time>' : '') +
        '</div>' +
        (details.length ? '<p class="sess-timeline-detail">' + AO.esc(details.join(' · ')) + '</p>' : '') +
      '</div></li>';
  }).join('') + '</ol>';
};

AO.SessionView = {
  render(s) {
    const sid = AO.esc(s.id);
    const title = AO.Session._viewTitle(s);
    const desc = (s.description || s.title || '').trim();
    const status = s.status || 'completed';
    const live = status === 'active' || status === 'paused';
    const statusBadgeClass = live ? 'badge badge-warn' : 'badge badge-neutral';
    const sourceLabel = AO.prettyEnum(s.source || 'manual');
    const srcIcon = s.source === 'timer' ? 'timer' : 'pencil-line';
    const started = AO.Session._fmtDateTime(s.started_at);
    const ended = s.ended_at ? AO.Session._fmtDateTime(s.ended_at)
      : (status === 'paused' ? 'Paused' : (status === 'active' ? 'In progress' : '—'));
    const duration = status === 'abandoned' ? '—' : AO.Session._fmtShort(AO.Session._duration(s));
    const cap = s.capacity || {};
    const capacityText = [cap.resource ? AO.prettyEnum(cap.resource) : '', cap.band ? AO.prettyEnum(cap.band) : '']
      .filter(Boolean).join(' · ');
    const pausedMs = Number(s.paused_ms || 0);

    return '<div class="content-header action-page-head">' +
      '<div class="action-page-heading">' +
        '<nav class="action-crumbs" aria-label="Breadcrumb">' +
          '<button type="button" class="action-crumb-link" data-ui-click="AO.Session.backToList">Sessions</button>' +
          '<ao-icon name="chevron-right" size="12"></ao-icon>' +
          '<span class="action-crumb-current" aria-current="page">' + sid + '</span>' +
        '</nav>' +
        '<span class="eyebrow">Representation · Work session</span>' +
        '<h1>' + AO.esc(title) + '</h1>' +
        '<div class="action-page-meta">' +
          '<span class="' + statusBadgeClass + '">' + AO.esc(AO.prettyEnum(status)) + '</span>' +
          '<span class="sess-src"><ao-icon name="' + srcIcon + '" size="12"></ao-icon> ' + AO.esc(sourceLabel) + '</span>' +
          '<span class="action-page-id"><span class="mono">' + sid + '</span></span>' +
        '</div>' +
      '</div>' +
      '<div class="actions">' +
        '<button type="button" class="btn btn-ghost btn-sm" data-ui-click="AO.Session.backToList">' +
          '<ao-icon name="arrow-left" size="16"></ao-icon> All sessions</button>' +
      '</div>' +
    '</div>' +
    '<div class="action-page-body">' +
      '<main class="action-page-main">' +
        '<section class="action-page-section">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Session</span><h2>What was done</h2></div>' +
          (desc ? '<p class="sess-view-note">' + AO.esc(desc) + '</p>'
            : '<p class="action-empty-note">No description recorded for this session.</p>') +
        '</section>' +
        '<section class="action-page-section">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Context</span><h2>Linked work</h2></div>' +
          AO.Session._linkedWorkHTML(s) +
        '</section>' +
        '<section class="action-page-section">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Bitácora</span><h2>Lifecycle</h2></div>' +
          AO.Session._bitacoraHTML(s) +
        '</section>' +
      '</main>' +
      '<aside class="action-page-rail" aria-label="Session details">' +
        '<section class="action-rail-block">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Timing</span><h2>When it ran</h2></div>' +
          '<dl class="action-fact-list">' +
            AO.Session._factHTML('Status', AO.prettyEnum(status)) +
            AO.Session._factHTML('Started', started, false, '—') +
            AO.Session._factHTML('Ended', ended, false, '—') +
            AO.Session._factHTML('Duration', duration, false, '—') +
            (pausedMs > 0 ? AO.Session._factHTML('Paused for', AO.Session._fmtShort(pausedMs)) : '') +
            AO.Session._factHTML('Source', sourceLabel) +
            AO.Session._factHTML('Capacity', capacityText, false, 'Not set') +
          '</dl>' +
        '</section>' +
        '<section class="action-rail-block">' +
          '<div class="action-section-head"><span class="action-section-eyebrow">Record</span><h2>Identifiers &amp; record</h2></div>' +
          '<dl class="action-fact-list">' +
            AO.Session._factHTML('Session ID', s.id, true, '—') +
            (s.block_id ? AO.Session._factHTML('Block ID', s.block_id, true, '—') : '') +
            AO.Session._factHTML('Created', AO.Session._fmtDateTime(s.created_at)) +
            AO.Session._factHTML('Updated', AO.Session._fmtDateTime(s.updated_at)) +
          '</dl>' +
        '</section>' +
      '</aside>' +
    '</div>';
  },
};

/* ── Editor (manual entry / edit) ────────────────────────── */
AO.Session.openEditor = function (existing) {
  let rec = existing;
  if (typeof rec === 'string') {
    rec = AO.Store.getSessions().find(function (s) { return s.id === rec; }) || null;
  } else if (rec && !rec.id) {
    rec = null;
  }
  const modal = document.getElementById('sessionModal');
  const title = document.getElementById('sessionModalTitle');
  const body = document.getElementById('sessionModalBody');
  AO._editingSession = rec;
  const s = rec || {};
  title.textContent = rec ? 'Edit session' : 'New session';
  const opts = function (arr, sel) { return arr.map(function (v) { return '<option value="' + v + '"' + (sel === v ? ' selected' : '') + '>' + AO.prettyEnum(v) + '</option>'; }).join(''); };
  const actionOpts = '<option value="">No linked action</option>' + AO.Store.getActions().map(function (a) {
    return '<option value="' + a.id + '"' + (s.action_id === a.id ? ' selected' : '') + '>' + AO.esc(a.record_id) + ' · ' + a.kind + '</option>';
  }).join('');
  body.innerHTML =
    '<div class="form-grid">' +
    '<label class="form-field form-field-wide"><span>Description</span><input class="input" id="sf_desc" value="' + AO.esc(s.description || '') + '" placeholder="What did you work on?"></label>' +
    '<label class="form-field"><span>Started at</span><input class="input" id="sf_start" type="datetime-local" value="' + AO.Session._toLocal(s.started_at) + '"></label>' +
    '<label class="form-field"><span>Ended at</span><input class="input" id="sf_end" type="datetime-local" value="' + AO.Session._toLocal(s.ended_at) + '"></label>' +
    '<label class="form-field"><span>Action (optional)</span><select class="select" id="sf_action">' + actionOpts + '</select></label>' +
    '<label class="form-field"><span>Status</span><select class="select" id="sf_status">' + opts(['completed', 'active', 'paused', 'abandoned'], s.status || 'completed') + '</select></label>' +
    '<label class="form-field"><span>Source</span><select class="select" id="sf_source">' + opts(['manual', 'timer'], s.source || 'manual') + '</select></label>' +
    '</div>';
  modal.classList.remove('hidden');
  AO._sessionDlg = AO.openDialog('sessionModal', rec ? 'Edit session' : 'New session');
};
AO.Session.closeEditor = function () { AO._sessionDlg = AO.closeDialog(AO._sessionDlg, 'sessionModal'); AO._editingSession = null; };
AO.Session._toLocal = function (iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes());
};
AO.Session._fromLocal = function (v) { return v ? new Date(v).toISOString() : null; };

AO.Session.saveEditor = async function () {
  const val = function (id) { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
  const data = {
    description: val('sf_desc'),
    started_at: AO.Session._fromLocal(val('sf_start')),
    ended_at: AO.Session._fromLocal(val('sf_end')),
    action_id: val('sf_action') || null,
    status: val('sf_status'),
    source: val('sf_source'),
  };
  if (AO._editingSession) { await AO.Store.updateSession(AO._editingSession.id, data); AO.toast('Session updated'); }
  else { await AO.Store.addSession(data); AO.toast('Session added'); }
  AO.Session.closeEditor();
  AO.renderSessions();
};
AO.Session.confirmDelete = async function (id) {
  if (await AO.confirmDialog({ title: 'Delete session', message: 'Delete this session? This cannot be undone.', confirmText: 'Delete' })) {
    await AO.Store.removeSession(id); AO.renderSessions(); AO.toast('Session deleted');
  }
};
