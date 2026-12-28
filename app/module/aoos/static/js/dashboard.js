/* AOOS Overview — what the action system holds, needs attention on, and is actually doing. */
window.AO = window.AO || {};
AO.Dashboard = AO.Dashboard || {};

AO.DashboardView = function () {
  return '<div class="rep-page dash-page">' +
    '<header class="rep-masthead dash-masthead">' +
      '<div class="rep-mast-main">' +
        '<span class="rep-eyebrow">Action system · overview</span>' +
        '<h1>Overview</h1>' +
        '<p class="rep-sub">What the action system holds, what needs attention, and what is actually getting done.</p>' +
      '</div>' +
      '<div class="rep-mast-side dash-mast-side">' +
        '<div class="rep-mast-controls dash-mast-controls">' +
          '<span class="dash-readat" id="dashReadAt"></span>' +
          '<button type="button" class="btn btn-ghost btn-sm" id="btnDashRefresh">' +
            '<ao-icon name="refresh-cw" size="16"></ao-icon> Refresh</button>' +
        '</div>' +
      '</div>' +
    '</header>' +
    '<div class="rep-reading" id="dashReading"></div>' +
    '<div id="dashBody" class="dash-body">' +
      '<div class="dash-skeleton-grid">' +
        Array(4).fill('<div class="dash-skeleton"></div>').join('') +
      '</div>' +
    '</div>' +
  '</div>';
};

AO.bindDashboard = function () {
  const btn = document.getElementById('btnDashRefresh');
  if (btn) btn.addEventListener('click', function () { AO.renderDashboard(); });
  AO.renderDashboard();
};

AO.Dashboard._loadingReading = function () {
  return '<div class="rep-reading-main">' +
    '<span class="rep-reading-eye">Reading</span>' +
    '<p class="rep-reading-lead">Reading the action system…</p>' +
    '<p class="rep-reading-sub">Loading actions, blocks, sessions and problems.</p>' +
  '</div>';
};

AO.renderDashboard = async function () {
  const body = document.getElementById('dashBody');
  if (!body) return;
  const btn = document.getElementById('btnDashRefresh');
  if (btn) btn.disabled = true;
  const reading = document.getElementById('dashReading');
  if (reading) reading.innerHTML = AO.Dashboard._loadingReading();

  let problems = [];
  let problemsOk = true;
  try {
    const results = await Promise.all([
      AO.Store.refreshFromAPI(),
      fetch('/aoos/api/problems').then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function () {
        problemsOk = false;
        return [];
      }),
    ]);
    problems = Array.isArray(results[1]) ? results[1] : [];
  } catch (e) {
    problemsOk = false;
  }

  if (!document.getElementById('dashBody')) return;
  const D = AO.Dashboard._derive(
    AO.Store.getActions(),
    AO.Store.getBlocks(),
    AO.Store.getSessions(),
    problems,
    problemsOk
  );
  AO.Dashboard._paint(D);
  if (btn) btn.disabled = false;
};

AO.Dashboard._paint = function (D) {
  const reading = document.getElementById('dashReading');
  if (reading) {
    reading.innerHTML = '<div class="rep-reading-main">' +
      '<span class="rep-reading-eye">Reading</span>' +
      '<p class="rep-reading-lead">' + AO.Dashboard._readingLead(D) + '</p>' +
      '<p class="rep-reading-sub">' + AO.Dashboard._readingSub(D) + '</p>' +
    '</div>';
  }
  const body = document.getElementById('dashBody');
  if (body) body.innerHTML = AO.Dashboard._bodyHTML(D);
  const stamp = document.getElementById('dashReadAt');
  if (stamp) {
    stamp.textContent = 'Read ' + new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  }
};

AO.Dashboard._fmtShort = function (ms) {
  return AO.Session && AO.Session._fmtShort ? AO.Session._fmtShort(ms) : (Math.round((ms || 0) / 60000) + 'm');
};
AO.Dashboard._sessionDuration = function (s) {
  return AO.Session && AO.Session._duration ? AO.Session._duration(s) : 0;
};
AO.Dashboard._sessionTitle = function (s) {
  const title = ((s && (s.description || s.title)) || '').trim();
  return title || 'Untitled session';
};
AO.Dashboard._dateTime = function (iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
};
AO.Dashboard._blockWhen = function (b) {
  if (!b || !b.starts_at) return '—';
  const start = new Date(b.starts_at);
  if (isNaN(start.getTime())) return '—';
  const end = b.ends_at ? new Date(b.ends_at) : null;
  const day = start.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const time = function (d) { return d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }); };
  if (!end || isNaN(end.getTime())) return day + ' · ' + time(start);
  const sameDay = start.toDateString() === end.toDateString();
  return day + ' · ' + time(start) + '–' +
    (sameDay ? time(end) : end.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) + ' ' + time(end));
};
AO.Dashboard._isBlocked = function (a) {
  return (a.dependencies || []).some(function (d) { return d && d.kind === 'blocked-by'; });
};
AO.Dashboard._actionInline = function (actionId) {
  const a = actionId && AO.Store.getById ? AO.Store.getById(actionId) : null;
  if (!a) return '';
  return '<button type="button" class="dash-inline-link" data-ui-click="AO.Action.openView" data-ui-arg1="' +
    AO.esc(a.id) + '">' + AO.esc(AO._actionLabel(a)) + '</button>';
};

AO.Dashboard._derive = function (actions, blocks, sessions, problems, problemsOk) {
  actions = Array.isArray(actions) ? actions : [];
  blocks = Array.isArray(blocks) ? blocks : [];
  sessions = Array.isArray(sessions) ? sessions : [];
  problems = Array.isArray(problems) ? problems : [];

  const byState = {};
  (AO.ENUMS.scheduling_state || []).forEach(function (s) { byState[s] = 0; });
  actions.forEach(function (a) { if (a.scheduling_state) byState[a.scheduling_state] = (byState[a.scheduling_state] || 0) + 1; });
  const byKind = {};
  (AO.ENUMS.kind || []).forEach(function (k) { byKind[k] = 0; });
  actions.forEach(function (a) { if (a.kind) byKind[a.kind] = (byKind[a.kind] || 0) + 1; });

  const blockedActions = actions.filter(AO.Dashboard._isBlocked);
  const inProgressActions = actions.filter(function (a) { return a.scheduling_state === 'in-progress'; });
  const deferredActions = actions.filter(function (a) { return a.scheduling_state === 'deferred'; });
  const conflictBlocks = blocks.filter(function (b) { return Array.isArray(b.conflict_flags) && b.conflict_flags.length > 0; });
  const conflicts = conflictBlocks.reduce(function (sum, b) { return sum + b.conflict_flags.length; }, 0);
  const confirmedBlocks = blocks.filter(function (b) { return b.status === 'confirmed'; }).length;

  const sortedSessions = sessions.slice().sort(function (a, b) {
    return String(b.started_at || '').localeCompare(String(a.started_at || ''));
  });
  const liveSessions = sortedSessions.filter(function (s) { return s.status === 'active' || s.status === 'paused'; });
  const liveSession = liveSessions[0] || null;
  const latestSession = sortedSessions[0] || null;

  const activeProblems = problems.filter(function (p) { return p.status !== 'resolved' && p.status !== 'dropped'; });
  const highProblems = activeProblems.filter(function (p) { return p.severity === 'critical' || p.severity === 'high'; });

  const now = Date.now();
  const blockEnd = function (b) {
    const t = Date.parse(b.ends_at || b.starts_at || '');
    return isNaN(t) ? null : t;
  };
  const upcomingBlocks = blocks.filter(function (b) {
    return b.status !== 'cancelled' && b.status !== 'completed' &&
      blockEnd(b) !== null && blockEnd(b) >= now;
  }).sort(function (a, b) { return String(a.starts_at || '').localeCompare(String(b.starts_at || '')); });
  const nextBlock = upcomingBlocks[0] || null;
  const lastBlock = blocks.slice().sort(function (a, b) {
    return String(b.starts_at || '').localeCompare(String(a.starts_at || ''));
  })[0] || null;

  const attention = [];
  conflictBlocks.forEach(function (b) {
    const linked = b.action_id ? AO.Store.getById(b.action_id) : null;
    attention.push({
      type: 'conflict', tone: 'danger', reason: 'Conflict', sort: 0,
      label: b.title || (linked ? AO._actionLabel(linked) : b.id),
      meta: [b.id, AO.Dashboard._blockWhen(b), linked ? AO._actionLabel(linked) : ''].filter(Boolean).join(' · '),
    });
  });
  blockedActions.forEach(function (a) {
    const blockers = (a.dependencies || []).filter(function (d) { return d && d.kind === 'blocked-by'; })
      .map(function (d) { return d.target; }).filter(Boolean);
    const meta = [a.record_id || a.id, blockers.length ? 'blocked by ' + blockers.join(', ') : ''].filter(Boolean).join(' · ');
    attention.push({
      type: 'action', tone: 'danger', reason: 'Blocked', sort: 1, actionId: a.id,
      label: AO._actionLabel(a), meta: meta,
    });
  });
  highProblems.forEach(function (p) {
    const critical = p.severity === 'critical';
    attention.push({
      type: 'problem', tone: critical ? 'danger' : 'warn',
      reason: AO.prettyEnum(p.severity) + ' problem', sort: critical ? 2 : 3,
      label: p.title || p.id,
      meta: [p.id, AO.prettyEnum(p.status || 'open'), p.domain].filter(Boolean).join(' · '),
    });
  });
  deferredActions.forEach(function (a) {
    attention.push({
      type: 'action', tone: 'neutral', reason: 'Deferred', sort: 4, actionId: a.id,
      label: AO._actionLabel(a), meta: a.record_id || a.id,
    });
  });
  attention.sort(function (a, b) {
    return a.sort - b.sort || String(a.label).localeCompare(String(b.label));
  });

  const working = actions.filter(function (a) {
    return a.scheduling_state === 'in-progress' || (a.pinned && a.scheduling_state !== 'done');
  }).sort(function (a, b) {
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  return {
    actions: actions, blocks: blocks, sessions: sessions, problems: problems, problemsOk: problemsOk,
    counts: {
      totalActions: actions.length,
      totalBlocks: blocks.length,
      confirmedBlocks: confirmedBlocks,
      conflicts: conflicts,
      byState: byState, byKind: byKind,
      inProgress: inProgressActions.length,
      blocked: blockedActions.length,
      deferred: deferredActions.length,
      openProblems: activeProblems.length,
      highProblems: highProblems.length,
    },
    attention: attention,
    working: working,
    recentSessions: sortedSessions.slice(0, 5),
    liveSession: liveSession,
    latestSession: latestSession,
    nextBlock: nextBlock,
    lastBlock: lastBlock,
  };
};

AO.Dashboard._readingLead = function (D) {
  const c = D.counts;
  if (!c.totalActions) return 'The action register is empty.';
  const parts = ['<strong>' + c.totalActions + '</strong> action' + (c.totalActions === 1 ? '' : 's') + ' on the register',
    '<strong>' + c.inProgress + '</strong> in progress'];
  if (c.blocked) parts.push('<strong>' + c.blocked + '</strong> blocked');
  if (c.deferred) parts.push('<strong>' + c.deferred + '</strong> deferred');
  return parts.join(' · ') + '.';
};

AO.Dashboard._readingSub = function (D) {
  const c = D.counts;
  const parts = [];
  if (D.liveSession) {
    parts.push('Work session ' + AO.esc(AO.prettyEnum(D.liveSession.status)) + ' · ' +
      AO.Dashboard._fmtShort(AO.Dashboard._sessionDuration(D.liveSession)));
  } else {
    parts.push('No live work session');
  }
  parts.push(D.sessions.length + ' session' + (D.sessions.length === 1 ? '' : 's') + ' on record');
  parts.push(c.confirmedBlocks + ' confirmed block' + (c.confirmedBlocks === 1 ? '' : 's'));
  if (c.conflicts) parts.push(c.conflicts + ' conflict' + (c.conflicts === 1 ? '' : 's'));
  if (!D.problemsOk) parts.push('problem register unavailable');
  else parts.push(c.openProblems + ' open problem' + (c.openProblems === 1 ? '' : 's'));
  parts.push(D.attention.length
    ? D.attention.length + ' item' + (D.attention.length === 1 ? ' needs attention' : 's need attention')
    : 'nothing needs attention');
  return parts.join(' · ');
};

AO.Dashboard._section = function (id, eyebrow, title, meta, inner) {
  return '<section class="dash-section" id="dash-' + id + '">' +
    '<div class="dash-section-head">' +
      '<div class="dash-section-heading"><span class="dash-eyebrow">' + eyebrow + '</span><h2>' + title + '</h2></div>' +
      (meta ? '<div class="dash-section-meta">' + meta + '</div>' : '') +
    '</div>' + inner + '</section>';
};

AO.Dashboard._link = function (label, handler, arg) {
  return '<button type="button" class="dash-link-btn" data-ui-click="' + handler + '"' +
    (arg !== undefined ? ' data-ui-arg1="' + AO.esc(arg) + '"' : '') + '>' +
    AO.esc(label) + ' <ao-icon name="chevron-right" size="12"></ao-icon></button>';
};

AO.Dashboard._row = function (opts) {
  return '<button type="button" class="dash-row" data-ui-click="' + opts.handler + '"' +
    (opts.arg !== undefined && opts.arg !== null ? ' data-ui-arg1="' + AO.esc(opts.arg) + '"' : '') + '>' +
    '<span class="dash-row-badge' + (opts.tone ? ' is-' + opts.tone : '') + '">' + AO.esc(opts.badge) + '</span>' +
    '<span class="dash-row-main"><span class="dash-row-title">' + opts.title + '</span>' +
      (opts.meta ? '<span class="dash-row-meta">' + opts.meta + '</span>' : '') +
    '</span>' +
    '<ao-icon name="chevron-right" size="16"></ao-icon>' +
  '</button>';
};

AO.Dashboard._attentionHTML = function (D) {
  if (!D.attention.length) {
    return AO.Dashboard._section('attention', 'Watch', 'Needs attention', '',
      '<p class="dash-empty">Nothing is blocked, deferred, conflicting or carrying a high-severity problem.</p>');
  }
  const rows = D.attention.map(function (item) {
    if (item.type === 'action') {
      return AO.Dashboard._row({ handler: 'AO.Action.openView', arg: item.actionId, badge: item.reason,
        tone: item.tone, title: AO.esc(item.label), meta: AO.esc(item.meta) });
    }
    if (item.type === 'problem') {
      return AO.Dashboard._row({ handler: 'AO.Dashboard.openProblems', badge: item.reason,
        tone: item.tone, title: AO.esc(item.label), meta: AO.esc(item.meta) });
    }
    return AO.Dashboard._row({ handler: 'AO.Dashboard.openCalendar', badge: item.reason,
      tone: item.tone, title: AO.esc(item.label), meta: AO.esc(item.meta) });
  }).join('');
  return AO.Dashboard._section('attention', 'Watch', 'Needs attention',
    '<span class="dash-count">' + D.attention.length + ' open</span>',
    '<div class="dash-list">' + rows + '</div>');
};

AO.Dashboard._workingHTML = function (D) {
  const meta = '<span class="dash-count">' + D.working.length + ' in working set</span>' +
    AO.Dashboard._link('All actions', 'AO.Dashboard.openActions');
  if (!D.working.length) {
    return AO.Dashboard._section('working', 'Focus', 'Working set', meta,
      '<p class="dash-empty">No actions are in progress or pinned.</p>');
  }
  const shown = D.working.slice(0, 6);
  const rows = shown.map(function (a) {
    const badge = a.pinned ? 'Pinned' : AO.prettyEnum(a.scheduling_state);
    const tone = a.pinned ? 'gold' : 'oxford';
    const label = AO._actionLabel(a);
    const ctx = AO._actionContext ? AO._actionContext(a) : '';
    const metaParts = [a.record_id || a.id];
    if (a.title) metaParts.push(a.kind);
    if (ctx && label.indexOf(ctx) === -1) metaParts.push(ctx);
    if (a.pinned) metaParts.push(AO.prettyEnum(a.scheduling_state));
    return AO.Dashboard._row({ handler: 'AO.Action.openView', arg: a.id, badge: badge, tone: tone,
      title: AO.esc(label), meta: AO.esc(metaParts.filter(Boolean).join(' · ')) });
  }).join('');
  return AO.Dashboard._section('working', 'Focus', 'Working set', meta,
    '<div class="dash-list">' + rows + '</div>' +
    (D.working.length > shown.length
      ? '<p class="dash-more">Showing ' + shown.length + ' of ' + D.working.length + ' in the working set.</p>'
      : ''));
};

AO.Dashboard._sessionsHTML = function (D) {
  const meta = '<span class="dash-count">' + D.sessions.length + ' on record</span>' +
    AO.Dashboard._link('Work Session', 'AO.Dashboard.openSessions');
  if (!D.recentSessions.length) {
    return AO.Dashboard._section('sessions', 'Actuals', 'Recent work sessions', meta,
      '<p class="dash-empty">No work sessions have been recorded yet.</p>');
  }
  const rows = D.recentSessions.map(function (s) {
    const status = s.status || 'completed';
    const tone = status === 'paused' ? 'gold' : status === 'active' ? 'warn' : 'neutral';
    const actionId = s.action_id || (Array.isArray(s.action_ids) && s.action_ids[0]) || null;
    const action = actionId ? AO.Store.getById(actionId) : null;
    const parts = [
      AO.Dashboard._dateTime(s.started_at),
      status === 'abandoned' ? '—' : AO.Dashboard._fmtShort(AO.Dashboard._sessionDuration(s)),
      action ? AO._actionLabel(action) : '',
    ].filter(Boolean);
    return AO.Dashboard._row({ handler: 'AO.Session.openView', arg: s.id,
      badge: AO.prettyEnum(status), tone: tone,
      title: AO.esc(AO.Dashboard._sessionTitle(s)), meta: AO.esc(parts.join(' · ')) });
  }).join('');
  return AO.Dashboard._section('sessions', 'Actuals', 'Recent work sessions', meta,
    '<div class="dash-list">' + rows + '</div>');
};

AO.Dashboard._nowHTML = function (D) {
  let html = '<div class="dash-now-stack">';
  if (D.liveSession) {
    const s = D.liveSession;
    const status = AO.prettyEnum(s.status);
    const tone = s.status === 'paused' ? 'gold' : 'warn';
    const dur = s.status === 'abandoned' ? '—' : AO.Dashboard._fmtShort(AO.Dashboard._sessionDuration(s));
    const actionId = s.action_id || (Array.isArray(s.action_ids) && s.action_ids[0]) || null;
    html += '<div class="dash-now-block">' +
      '<div class="dash-now-top"><span class="dash-row-badge is-' + tone + '">' + AO.esc(status) +
        '</span><span class="dash-now-duration">' + AO.esc(dur) + '</span></div>' +
      '<button type="button" class="dash-now-title" data-ui-click="AO.Session.openView" data-ui-arg1="' +
        AO.esc(s.id) + '">' + AO.esc(AO.Dashboard._sessionTitle(s)) + '</button>' +
      '<div class="dash-now-meta">Work session' +
        (actionId && AO.Store.getById(actionId) ? ' · ' + AO.Dashboard._actionInline(actionId) : '') +
      '</div>' +
      '<div class="dash-now-foot">' + AO.Dashboard._link('Work Session', 'AO.Dashboard.openSessions') + '</div>' +
    '</div>';
  } else if (D.latestSession) {
    const s = D.latestSession;
    const dur = s.status === 'abandoned' ? '—' : AO.Dashboard._fmtShort(AO.Dashboard._sessionDuration(s));
    const actionId = s.action_id || (Array.isArray(s.action_ids) && s.action_ids[0]) || null;
    html += '<div class="dash-now-block">' +
      '<div class="dash-now-top"><span class="dash-row-badge is-neutral">Latest session</span>' +
        '<span class="dash-now-duration">' + AO.esc(dur) + '</span></div>' +
      '<button type="button" class="dash-now-title" data-ui-click="AO.Session.openView" data-ui-arg1="' +
        AO.esc(s.id) + '">' + AO.esc(AO.Dashboard._sessionTitle(s)) + '</button>' +
      '<div class="dash-now-meta">No live session · ' + AO.esc(AO.Dashboard._dateTime(s.started_at)) +
        (actionId && AO.Store.getById(actionId) ? ' · ' + AO.Dashboard._actionInline(actionId) : '') +
      '</div>' +
      '<div class="dash-now-foot">' + AO.Dashboard._link('Work Session', 'AO.Dashboard.openSessions') + '</div>' +
    '</div>';
  } else {
    html += '<div class="dash-now-block">' +
      '<div class="dash-now-top"><span class="dash-row-badge is-neutral">No live session</span></div>' +
      '<p class="dash-empty">No work sessions have been recorded yet.</p>' +
      '<div class="dash-now-foot">' + AO.Dashboard._link('Work Session', 'AO.Dashboard.openSessions') + '</div>' +
    '</div>';
  }

  if (D.nextBlock) {
    const b = D.nextBlock;
    const linked = b.action_id ? AO.Store.getById(b.action_id) : null;
    html += '<div class="dash-now-block">' +
      '<div class="dash-now-top"><span class="dash-row-badge is-oxford">Next block</span>' +
        '<span class="dash-now-duration">' + AO.esc(AO.prettyEnum(b.status || 'scheduled')) + '</span></div>' +
      '<div class="dash-now-title dash-now-static">' +
        AO.esc(b.title || (linked ? AO._actionLabel(linked) : b.id)) + '</div>' +
      '<div class="dash-now-meta">' + AO.esc(AO.Dashboard._blockWhen(b)) +
        (linked ? ' · ' + AO.Dashboard._actionInline(linked.id) : '') + '</div>' +
      '<div class="dash-now-foot">' + AO.Dashboard._link('Calendar', 'AO.Dashboard.openCalendar') + '</div>' +
    '</div>';
  } else {
    html += '<div class="dash-now-block">' +
      '<div class="dash-now-top"><span class="dash-row-badge is-neutral">No upcoming block</span></div>' +
      (D.blocks.length
        ? '<p class="dash-empty">' + D.blocks.length + ' calendar block' + (D.blocks.length === 1 ? '' : 's') +
          ' on record · ' + D.counts.confirmedBlocks + ' confirmed.</p>'
        : '<p class="dash-empty">No calendar blocks recorded yet.</p>') +
      (D.lastBlock
        ? '<div class="dash-now-meta">Latest: ' + AO.esc(D.lastBlock.title || D.lastBlock.id) + ' · ' +
          AO.esc(AO.Dashboard._blockWhen(D.lastBlock)) + '</div>'
        : '') +
      '<div class="dash-now-foot">' + AO.Dashboard._link('Calendar', 'AO.Dashboard.openCalendar') + '</div>' +
    '</div>';
  }
  if (D.counts.conflicts) {
    html += '<p class="dash-warn-line"><ao-icon name="alert-triangle" size="12"></ao-icon> ' +
      D.counts.conflicts + ' calendar conflict' + (D.counts.conflicts === 1 ? '' : 's') + '</p>';
  }
  html += '</div>';
  return AO.Dashboard._section('now', 'Now', 'Current focus', '', html);
};

AO.Dashboard._registerHTML = function (D) {
  if (!D.counts.totalActions) {
    return AO.Dashboard._section('register', 'Register', 'Action mix', '',
      '<p class="dash-empty">No actions on the register yet.</p>');
  }
  const stateOrder = ['in-progress', 'scheduled', 'unscheduled', 'deferred', 'done'];
  const max = Math.max.apply(null, stateOrder.map(function (s) { return D.counts.byState[s] || 0; }).concat([1]));
  const stateRows = stateOrder.map(function (state) {
    const count = D.counts.byState[state] || 0;
    return '<button type="button" class="dash-state-row" data-ui-click="AO.Dashboard.openActionState" data-ui-arg1="' +
      state + '"><span class="dash-state-label">' + AO.esc(AO.prettyEnum(state)) +
      '</span><span class="dash-state-track" aria-hidden="true"><i style="width:' +
      Math.round(count / max * 100) + '%"></i></span><span class="dash-state-count">' + count + '</span></button>';
  }).join('');
  const kindOrder = AO.ENUMS.kind || ['Initiative', 'Project', 'Task', 'Routine'];
  const kindButtons = kindOrder.map(function (kind) {
    const count = D.counts.byKind[kind] || 0;
    if (!count) return '';
    return '<button type="button" class="dash-kind-btn" data-ui-click="AO.Dashboard.openActionKind" data-ui-arg1="' +
      AO.esc(kind) + '">' + AO.esc(kind) + ' <b>' + count + '</b></button>';
  }).join('');
  const problemLine = !D.problemsOk
    ? '<span class="text-muted">Problem register unavailable</span>'
    : '<button type="button" class="dash-inline-link" data-ui-click="AO.Dashboard.openProblems">' +
      D.counts.openProblems + ' open problem' + (D.counts.openProblems === 1 ? '' : 's') + '</button>' +
      (D.counts.highProblems ? ' · ' + D.counts.highProblems + ' high/critical' : '');
  return AO.Dashboard._section('register', 'Register', 'Action mix', '',
    '<div class="dash-register">' + stateRows + '</div>' +
    (kindButtons ? '<div class="dash-kinds"><span class="dash-sub-label">Kinds</span>' +
      '<div class="dash-kind-list">' + kindButtons + '</div></div>' : '') +
    '<div class="dash-problem-line"><span class="dash-sub-label">Problems</span>' + problemLine + '</div>');
};

AO.Dashboard._bodyHTML = function (D) {
  return '<div class="dash-grid">' +
    '<div class="dash-main">' +
      AO.Dashboard._attentionHTML(D) +
      AO.Dashboard._workingHTML(D) +
      AO.Dashboard._sessionsHTML(D) +
    '</div>' +
    '<aside class="dash-rail" aria-label="Now and register">' +
      AO.Dashboard._nowHTML(D) +
      AO.Dashboard._registerHTML(D) +
    '</aside>' +
  '</div>';
};

AO.Dashboard.openActions = function () {
  AO._actionQuery = '';
  AO._actionKind = '';
  AO._actionSched = '';
  AO._actionPinned = false;
  AO._actionBlocked = false;
  AO._actionPage = 1;
  AO.navigate('actions');
};
AO.Dashboard.openActionState = function (state) {
  AO._actionQuery = '';
  AO._actionKind = '';
  AO._actionSched = state || '';
  AO._actionPinned = false;
  AO._actionBlocked = false;
  AO._actionPage = 1;
  AO.navigate('actions');
};
AO.Dashboard.openActionKind = function (kind) {
  AO._actionQuery = '';
  AO._actionKind = kind || '';
  AO._actionSched = '';
  AO._actionPinned = false;
  AO._actionBlocked = false;
  AO._actionPage = 1;
  AO.navigate('actions');
};
AO.Dashboard.openSessions = function () { AO.navigate('representation', 'sessions'); };
AO.Dashboard.openProblems = function () { AO.navigate('problems'); };
AO.Dashboard.openCalendar = function () { AO.navigate('calendar'); };
