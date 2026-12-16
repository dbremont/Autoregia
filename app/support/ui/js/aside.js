/* ════════════════════════════════════════════════════════════
   Autoregia Minimap — the right-edge rail of mini apps
   (/ui/js/aside.js) · spec/ui.spec §5.4, §7.13

   Mount:    <aside class="minimap" data-minimap aria-label="Minimap"></aside>
   Requires: /ui/js/icons.js (AUTOREGIA.icon), /ui/css/aside.css

   Five mini apps, each fetched lazily on first open:
     situation        /api/situation                          (read-only)
     world-observation /wos/api/notifications                (badge)
     actions          /aoos/api/actions                       (read-only)
     status           /ate/tool/acms/api/incidents?state=open&unacked=1 (badge)
     capture          /mad/api/records                        (write)

   The panel overlays the page; opening never reflows it. Every
   API path lives here, not in page markup: plates under
   prefix_assets.py TOOLS would have "/api/" rewritten.

   Interaction contract (spec/ui.spec §5.4, §7.13):
   - opening moves focus into the panel; closing returns it
   - every list paints from cache first, then refreshes
   - actions are optimistic, scoped to the rows on screen, and
     roll back with a visible message when the request fails
   - automatic refreshes never throw away focus or scroll
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var mount = document.querySelector('[data-minimap]');
  if (!mount || mount.dataset.ready === '1') return;
  mount.dataset.ready = '1';

  var KEY = 'autoregia.minimap';
  var icon = (window.AUTOREGIA && window.AUTOREGIA.icon)
    ? window.AUTOREGIA.icon
    : function () { return ''; };
  var mobileQuery = window.matchMedia
    ? window.matchMedia('(max-width: 1100px)')
    : null;

  var APPS = [
    { id: 'situation', label: 'Situation', icon: 'compass', render: renderSituation },
    { id: 'world-observation', label: 'World Observation', icon: 'eye', render: renderWorldObservation, badge: true },
    { id: 'actions', label: 'Actions', icon: 'target', render: renderActions },
    { id: 'status', label: 'Cluster Status', icon: 'activity', render: renderStatus, badge: true },
    { id: 'capture', label: 'Capture', icon: 'pencil-line', render: renderCapture }
  ];

  var current = null;
  var bodies = {};
  var tiles = {};
  var caches = {};
  var lastApp = null;
  var lastTrigger = null;
  var inerted = [];
  var liveEl = null;
  var announceTimer = null;
  var badgeBusy = { 'world-observation': false, status: false };

  /* ── helpers ─────────────────────────────────────────── */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fetchJSON(url, options) {
    options = options || {};
    var controller = window.AbortController ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, options.timeout || 15000);
    var config = { headers: { Accept: 'application/json' } };
    if (controller) config.signal = controller.signal;
    if (options.method) config.method = options.method;
    if (options.body != null) {
      config.method = options.method || 'POST';
      config.headers['Content-Type'] = 'application/json';
      config.body = JSON.stringify(options.body);
    }
    return fetch(url, config).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (data) {
      clearTimeout(timer);
      return data;
    }, function (err) {
      clearTimeout(timer);
      throw err;
    });
  }

  function getJSON(url) { return fetchJSON(url); }
  function postJSON(url, body) { return fetchJSON(url, { method: 'POST', body: body }); }

  function cacheFor(id) {
    if (!caches[id]) {
      caches[id] = {
        data: null,
        at: 0,
        loading: false,
        actionBusy: false,
        error: null,
        seq: 0
      };
    }
    return caches[id];
  }

  function emptyMarkup(text) {
    return '<p class="mm-empty">' + esc(text) + '</p>';
  }

  function errorMarkup(text, key) {
    return '<p class="mm-error" role="status">' + esc(text) + '</p>' +
      '<button class="mm-linkbtn" type="button" data-retry data-focus-key="' +
        esc(key) + '">Retry</button>';
  }

  function skeletonMarkup(label) {
    var rows = '';
    for (var i = 0; i < 3; i += 1) rows += '<span class="mm-skeleton-row" aria-hidden="true"></span>';
    return '<div class="mm-skeleton" aria-hidden="true">' + rows + '</div>' +
      '<p class="mm-loading">' + esc(label) + '</p>';
  }

  function foot(href, label) {
    return '<a class="mm-foot-link" href="' + esc(href) + '">' + esc(label) + ' →</a>';
  }

  function clock(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }

  function age(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    var m = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
    if (m < 60) return m + 'm ago';
    var h = Math.round(m / 60);
    if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  function ageMs(ms) {
    return ms ? age(new Date(ms).toISOString()) : '';
  }

  function focusKeyOf(body) {
    var active = document.activeElement;
    if (!active || !body.contains(active)) return null;
    return active.getAttribute('data-focus-key');
  }

  function findByKey(body, key) {
    if (!key) return null;
    var nodes = body.querySelectorAll('[data-focus-key]');
    for (var i = 0; i < nodes.length; i += 1) {
      if (nodes[i].getAttribute('data-focus-key') === key) return nodes[i];
    }
    return null;
  }

  function restoreFocus(body, key, fallbackSelector) {
    if (!key) return;
    var node = findByKey(body, key);
    if (!node && fallbackSelector) node = body.querySelector(fallbackSelector);
    if (!node) node = panel.querySelector('.minimap-close');
    if (node) node.focus({ preventScroll: true });
  }

  function paint(body, html, state, focusKey, fallbackSelector) {
    var top = body.scrollTop;
    body.innerHTML = html;
    body.setAttribute('aria-busy',
      (state && (state.loading || state.actionBusy)) ? 'true' : 'false');
    restoreFocus(body, focusKey, fallbackSelector);
    body.scrollTop = top;
  }

  function announce(message) {
    if (!liveEl) return;
    liveEl.textContent = '';
    window.clearTimeout(announceTimer);
    window.setTimeout(function () {
      liveEl.textContent = message;
    }, 30);
    announceTimer = window.setTimeout(function () {
      liveEl.textContent = '';
    }, 7000);
  }

  function setBadge(appId, count, label, suffix) {
    var tile = tiles[appId];
    var badge = tile && tile.querySelector('.minimap-badge');
    if (!badge) return;
    if (count > 0) {
      badge.textContent = count > 99 ? '99+' : String(count);
      badge.hidden = false;
      tile.setAttribute('aria-label',
        label + ', ' + badge.textContent + ' ' + (suffix || 'unread'));
    } else {
      badge.hidden = true;
      tile.setAttribute('aria-label', label);
    }
  }

  function titleOf(item) {
    var title = String(item.title || item.body || '').replace(/\s+/g, ' ').trim();
    if (title.length > 140) title = title.slice(0, 140) + '…';
    return title || 'Untitled';
  }

  /* ── situation ───────────────────────────────────────── */
  function renderSituation(body, opts) {
    opts = opts || {};
    var st = cacheFor('situation');
    paintSituation(body, st);
    if (opts.refresh === false || st.loading) return;
    st.loading = true;
    st.error = null;
    paintSituation(body, st);
    var seq = ++st.seq;
    getJSON('/api/situation').then(function (brief) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.data = brief || { reading: '' };
      st.at = Date.now();
      st.error = null;
      paintSituation(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.error = err;
      paintSituation(body, st);
    });
  }

  function paintSituation(body, st) {
    var focus = focusKeyOf(body);
    var html = '';
    if (st.data && st.data.reading) {
      html = '<p class="mm-reading">' + esc(st.data.reading) + '</p>';
      var tensions = (st.data.tensions || []).slice(0, 2);
      if (tensions.length) {
        html += '<div class="mm-list">' + tensions.map(function (t) {
          return '<div class="mm-row">' +
            '<div class="mm-row-title">' + esc(t.claim) + '</div>' +
            (t.evidence ? '<div class="mm-row-meta">' + esc(t.evidence) + '</div>' : '') +
            '</div>';
        }).join('') + '</div>';
      }
      var src = st.data.sources || {};
      var meta = [];
      if (clock(st.data.as_of)) meta.push(clock(st.data.as_of));
      if (src.reporting != null && src.of != null) {
        meta.push(src.reporting + '/' + src.of + ' reporting');
      }
      if (meta.length) html += '<p class="mm-foot">' + esc(meta.join(' · ')) + '</p>';
      if (st.loading) html += '<p class="mm-updating">Updating…</p>';
      if (st.error) html += errorMarkup('Could not update the situation.', 'situation-retry');
    } else if (st.data) {
      html = emptyMarkup('No situation reading.') + foot('/api/situation', 'Open the brief');
    } else if (st.error) {
      html = errorMarkup('Situation is not reporting.', 'situation-retry');
    } else {
      html = skeletonMarkup('Reading the situation…');
    }
    paint(body, html, st, focus, '[data-retry]');
  }

  /* ── world observation ───────────────────────────────── */
  function renderWorldObservation(body, opts) {
    opts = opts || {};
    var st = cacheFor('world-observation');
    paintWorld(body, st);
    if (opts.refresh === false || st.loading || st.actionBusy) return;
    st.loading = true;
    st.error = null;
    paintWorld(body, st);
    var seq = ++st.seq;
    getJSON('/wos/api/notifications?limit=8').then(function (feed) {
      if (seq !== st.seq) return;
      st.loading = false;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      st.data = feed;
      st.at = Date.now();
      st.error = null;
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      paintWorld(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.error = err;
      paintWorld(body, st);
    });
  }

  function paintWorld(body, st, focusOverride) {
    var focus = focusOverride || focusKeyOf(body);
    var feed = st.data;
    var html = '';
    if (feed) {
      var unread = Number(feed.unread) || 0;
      var total = Number(feed.total) || 0;
      var items = Array.isArray(feed.items) ? feed.items : [];
      var label;
      if (unread) {
        if (!items.length) label = unread + ' unread remain';
        else if (items.length < unread) label = items.length + ' of ' + unread + ' unread shown';
        else label = unread + ' unread';
      } else {
        label = 'No unread arrivals';
      }
      html += '<p class="mm-section-label">' + esc(label) + '</p>';

      if (!items.length) {
        if (unread) {
          html += emptyMarkup(unread + ' unread remain.') +
            '<div class="mm-notify-actions">' +
              '<button class="mm-btn" type="button" data-load-next data-focus-key="world-load-next">' +
                'Load next' +
              '</button>' +
            '</div>';
        } else if (total) {
          html += emptyMarkup('No unread observations.');
        } else {
          html += emptyMarkup('No observations yet.');
        }
      } else {
        html += '<div class="mm-list">' + items.map(function (o) {
          var open = o.open_url || o.url || '';
          var href = open || '/wos/#observation';
          var target = open ? ' target="_blank" rel="noopener"' : '';
          var dot = o.notification_unread
            ? '<span class="mm-notify-dot" aria-label="Unread"></span>'
            : '';
          var title = titleOf(o);
          var meta = [o.source, ageMs(o.observed_at_ms || o.captured_at_ms)]
            .filter(Boolean).join(' · ');
          return '<div class="mm-row' + (o.notification_unread ? ' is-unread' : '') +
            '" data-notify-row="' + esc(o.id) + '">' +
            '<div class="mm-row-head">' +
              '<a class="mm-row-title mm-row-link" href="' + esc(href) + '"' + target +
                ' data-focus-key="notify-link-' + esc(o.id) + '">' +
                dot + esc(title) + '</a>' +
              '<button class="mm-seen" type="button" data-mark-seen="' + esc(o.id) +
                '" data-focus-key="notify-seen-' + esc(o.id) +
                '" aria-label="Mark as seen: ' + esc(title) +
                '" title="Mark as seen">' + icon('check', 12) + '</button>' +
            '</div>' +
            (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
            '</div>';
        }).join('') + '</div>';

        html += '<div class="mm-notify-actions">' +
          '<button class="mm-btn" type="button" data-mark-shown data-focus-key="notify-bulk"' +
            (st.actionBusy ? ' aria-disabled="true"' : '') + '>' +
            (st.actionBusy ? 'Marking…' : 'Mark ' + items.length + ' shown seen') +
          '</button>' +
          '</div>';
      }
      html += foot('/wos/#observation', 'Open WOS');
      if (st.loading) html += '<p class="mm-updating">Updating…</p>';
      if (st.error) html += errorMarkup('Could not update the inbox.', 'world-retry');
    } else if (st.error) {
      html = errorMarkup('WOS is not reporting.', 'world-retry');
    } else {
      html = skeletonMarkup('Reading the stream…');
    }
    paint(body, html, st, focus, itemsFallback(st));
  }

  function itemsFallback(st) {
    if (st.actionBusy) return '[data-focus-key="notify-bulk"]';
    return '[data-mark-shown], [data-load-next], [data-retry]';
  }

  function markWorldSeen(ids, body, focusKey) {
    var st = cacheFor('world-observation');
    if (!st.data || st.actionBusy) return;
    focusKey = focusKey || 'notify-bulk';
    ids = ids.filter(Boolean);
    if (!ids.length) return;
    var snapshot = {
      items: st.data.items.slice(),
      unread: Number(st.data.unread) || 0,
      total: Number(st.data.total) || 0
    };
    var seen = {};
    ids.forEach(function (id) { seen[id] = true; });
    var before = snapshot.items.length;
    st.data.items = snapshot.items.filter(function (item) { return !seen[item.id]; });
    var removed = before - st.data.items.length;
    if (!removed) return;
    st.data.unread = Math.max(0, snapshot.unread - removed);
    st.actionBusy = true;
    st.error = null;
    setBadge('world-observation', st.data.unread, 'World Observation', 'unread');
    paintWorld(body, st, focusKey);
    announce(removed + ' marked seen · ' + st.data.unread + ' still unread');

    postJSON('/wos/api/notifications/seen', { ids: ids }).then(function (feed) {
      st.actionBusy = false;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      st.data = feed;
      st.at = Date.now();
      st.error = null;
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      announce(removed + ' marked seen · ' + (feed.unread || 0) + ' still unread');
      paintWorld(body, st, focusKey);
      if (!feed.items.length && feed.unread) renderWorldObservation(body, { refresh: true });
    }).catch(function (err) {
      st.actionBusy = false;
      st.data = snapshot;
      st.error = err;
      setBadge('world-observation', snapshot.unread, 'World Observation', 'unread');
      paintWorld(body, st, focusKey);
      announce('Could not mark seen. Nothing changed.');
    });
  }

  /* ── cluster status ──────────────────────────────────── */
  function renderStatus(body, opts) {
    opts = opts || {};
    var st = cacheFor('status');
    paintStatus(body, st);
    if (opts.refresh === false || st.loading || st.actionBusy) return;
    st.loading = true;
    st.error = null;
    paintStatus(body, st);
    var seq = ++st.seq;
    getJSON('/ate/tool/acms/api/incidents?state=open&unacked=1&limit=100').then(function (list) {
      if (seq !== st.seq) return;
      st.loading = false;
      if (!Array.isArray(list)) throw new Error('malformed incident list');
      st.data = list;
      st.at = Date.now();
      st.error = null;
      setBadge('status', list.length, 'Cluster Status', 'open incidents');
      paintStatus(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.error = err;
      paintStatus(body, st);
    });
  }

  function paintStatus(body, st, focusOverride) {
    var focus = focusOverride || focusKeyOf(body);
    var list = st.data;
    var html = '';
    if (list) {
      var shown = list.slice(0, 8);
      html += '<p class="mm-section-label">' +
        esc(list.length + ' unacknowledged' +
          (list.length > shown.length ? ' · ' + shown.length + ' shown' : '')) +
        '</p>';
      if (!list.length) {
        html += emptyMarkup('All clear — no unacknowledged incidents.');
        if (st.at) html += '<p class="mm-foot">Checked ' + esc(clock(new Date(st.at).toISOString())) + '</p>';
      } else {
        html += '<div class="mm-list">' + shown.map(function (i) {
          var sev = String(i.severity || '').toLowerCase();
          var cls = /^(warn|warning|degraded)$/.test(sev) ? 'is-warn' : 'is-alert';
          var meta = '<span class="' + cls + '">' + esc(sev || 'incident') + '</span>';
          if (i.target_name) meta += ' · ' + esc(i.target_name);
          if (i.opened_at) meta += ' · ' + esc(age(i.opened_at));
          var title = i.title || i.id;
          return '<div class="mm-row is-unread" data-incident-row="' + esc(i.id) + '">' +
            '<div class="mm-row-head">' +
              '<a class="mm-row-title mm-row-link" href="/ate/tool/acms/"' +
                ' data-focus-key="incident-link-' + esc(i.id) + '">' +
                esc(title) + '</a>' +
              '<button class="mm-seen" type="button" data-ack-incident="' + esc(i.id) +
                '" data-focus-key="incident-ack-' + esc(i.id) +
                '" aria-label="Acknowledge: ' + esc(title) +
                '" title="Acknowledge">' + icon('check', 12) + '</button>' +
            '</div>' +
            '<div class="mm-row-meta">' + meta + '</div>' +
            '</div>';
        }).join('') + '</div>' +
          '<div class="mm-notify-actions">' +
            '<button class="mm-btn" type="button" data-ack-shown data-focus-key="status-bulk"' +
              (st.actionBusy ? ' aria-disabled="true"' : '') + '>' +
              (st.actionBusy ? 'Acknowledging…' : 'Acknowledge ' + shown.length + ' shown') +
            '</button>' +
          '</div>';
      }
      html += foot('/ate/tool/acms/', 'Open ACMS');
      if (st.loading) html += '<p class="mm-updating">Updating…</p>';
      if (st.error) html += errorMarkup('Could not update cluster status.', 'status-retry');
    } else if (st.error) {
      html = errorMarkup('ACMS is not reporting.', 'status-retry');
    } else {
      html = skeletonMarkup('Reading cluster status…');
    }
    paint(body, html, st, focus, statusFallback(st));
  }

  function statusFallback(st) {
    if (st.actionBusy) return '[data-focus-key="status-bulk"]';
    return '[data-ack-shown], [data-retry]';
  }

  function ackStatus(ids, body, focusKey) {
    var st = cacheFor('status');
    if (!st.data || st.actionBusy) return;
    focusKey = focusKey || 'status-bulk';
    ids = ids.filter(Boolean);
    if (!ids.length) return;
    var snapshot = st.data.slice();
    var seen = {};
    ids.forEach(function (id) { seen[id] = true; });
    var before = st.data.length;
    st.data = st.data.filter(function (i) { return !seen[i.id]; });
    var removed = before - st.data.length;
    if (!removed) return;
    st.actionBusy = true;
    st.error = null;
    setBadge('status', st.data.length, 'Cluster Status', 'open incidents');
    paintStatus(body, st, focusKey);
    announce(removed + ' acknowledged · ' + st.data.length + ' open');

    postJSON('/ate/tool/acms/api/incidents/ack', { ids: ids }).then(function (out) {
      st.actionBusy = false;
      if (!out || typeof out.unacked !== 'number') throw new Error('malformed acknowledgement');
      setBadge('status', out.unacked, 'Cluster Status', 'open incidents');
      announce((out.acked || removed) + ' acknowledged · ' + out.unacked + ' still open');
      renderStatus(body, { refresh: true });
    }).catch(function (err) {
      st.actionBusy = false;
      st.data = snapshot;
      st.error = err;
      setBadge('status', snapshot.length, 'Cluster Status', 'open incidents');
      paintStatus(body, st, focusKey);
      announce('Could not acknowledge. Nothing changed.');
    });
  }

  /* ── actions ─────────────────────────────────────────── */
  function renderActions(body, opts) {
    opts = opts || {};
    var st = cacheFor('actions');
    paintActions(body, st);
    if (opts.refresh === false || st.loading) return;
    st.loading = true;
    st.error = null;
    paintActions(body, st);
    var seq = ++st.seq;
    Promise.all([
      getJSON('/aoos/api/actions?pinned=true'),
      getJSON('/aoos/api/actions')
    ]).then(function (res) {
      if (seq !== st.seq) return;
      st.loading = false;
      var pinned = Array.isArray(res[0]) ? res[0] : [];
      var all = Array.isArray(res[1]) ? res[1] : [];
      st.data = pinned.concat(all.filter(function (a) { return !a.pinned; })).slice(0, 8);
      st.at = Date.now();
      st.error = null;
      paintActions(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.error = err;
      paintActions(body, st);
    });
  }

  function paintActions(body, st) {
    var focus = focusKeyOf(body);
    var html = '';
    if (st.data) {
      if (!st.data.length) {
        html = emptyMarkup('No actions recorded.');
      } else {
        html = '<div class="mm-list">' + st.data.map(function (a) {
          var strategic = a.strategic || {};
          var title = strategic.project || a.kind || a.id;
          var meta = [a.kind, a.scheduling_state,
            a.effort_estimate ? 'effort ' + a.effort_estimate : null]
            .filter(Boolean).join(' · ');
          return '<a class="mm-row" href="/aoos/" data-focus-key="action-' + esc(a.id) + '">' +
            '<div class="mm-row-title">' + esc(title) + '</div>' +
            (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
            '</a>';
        }).join('') + '</div>';
      }
      html += foot('/aoos/', 'Open AOOS');
      if (st.loading) html += '<p class="mm-updating">Updating…</p>';
      if (st.error) html += errorMarkup('Could not update actions.', 'actions-retry');
    } else if (st.error) {
      html = errorMarkup('AOOS is not reporting.', 'actions-retry');
    } else {
      html = skeletonMarkup('Reading actions…');
    }
    paint(body, html, st, focus, '[data-retry]');
  }

  /* ── capture ─────────────────────────────────────────── */
  function renderCapture(body) {
    var st = cacheFor('capture');
    body.innerHTML =
      '<form class="mm-capture">' +
        '<textarea id="mmCaptureText" aria-label="Capture a thought" ' +
          'placeholder="Capture a thought…" rows="3"></textarea>' +
        '<div class="mm-capture-bar">' +
          '<span class="mm-capture-state" role="status" aria-live="polite"></span>' +
          '<button class="mm-btn" type="submit" data-focus-key="capture-save">Save</button>' +
        '</div>' +
      '</form>' +
      '<p class="mm-section-label">Recent captures</p>' +
      '<div class="mm-list" data-recent></div>';

    var form = body.querySelector('form');
    var text = body.querySelector('textarea');
    var state = body.querySelector('.mm-capture-state');
    var button = body.querySelector('button[type="submit"]');
    var recent = body.querySelector('[data-recent]');
    var saving = false;

    function paintRecent() {
      if (st.records) {
        if (!st.records.length) {
          recent.innerHTML = emptyMarkup('No captures yet.');
        } else {
          recent.innerHTML = st.records.map(function (r) {
            var meta = [r.record_type, r.created_at ? r.created_at.slice(0, 10) : null]
              .filter(Boolean).join(' · ');
            return '<div class="mm-row">' +
              '<div class="mm-row-title">' + esc(r.content || '(untitled)') + '</div>' +
              (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
              '</div>';
          }).join('');
        }
        if (st.loading) recent.innerHTML += '<p class="mm-updating">Updating…</p>';
        if (st.error) {
          recent.innerHTML += '<p class="mm-error" role="status">Could not update recent captures.</p>' +
            '<button class="mm-linkbtn" type="button" data-retry-capture>Retry</button>';
        }
      } else if (st.error) {
        recent.innerHTML = '<p class="mm-error" role="status">MAD is not reporting.</p>' +
          '<button class="mm-linkbtn" type="button" data-retry-capture>Retry</button>';
      } else {
        recent.innerHTML = skeletonMarkup('Reading recent captures…');
      }
    }

    function loadRecent(opts) {
      opts = opts || {};
      if (st.loading) return;
      st.loading = true;
      st.error = null;
      paintRecent();
      var seq = ++st.seq;
      getJSON('/mad/api/records').then(function (records) {
        if (seq !== st.seq) return;
        st.loading = false;
        if (!Array.isArray(records)) throw new Error('malformed capture list');
        st.records = records.slice().sort(function (a, b) {
          return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        }).slice(0, 5);
        st.at = Date.now();
        st.error = null;
        paintRecent();
      }).catch(function (err) {
        if (seq !== st.seq) return;
        st.loading = false;
        st.error = err;
        paintRecent();
      });
    }

    body._refresh = loadRecent;

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (saving) return;
      var value = text.value.trim();
      if (!value) { text.focus(); return; }
      saving = true;
      state.textContent = 'Saving…';
      state.classList.remove('is-error');
      form.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-disabled', 'true');
      button.textContent = 'Saving…';
      postJSON('/mad/api/records', {
        content: value,
        detail: '',
        record_type: 'Idea',
        domain: 'General'
      }).then(function () {
        saving = false;
        form.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.textContent = 'Save';
        text.value = '';
        state.textContent = 'Saved';
        loadRecent();
      }).catch(function () {
        saving = false;
        form.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.textContent = 'Save';
        state.textContent = 'Not saved — retry';
        state.classList.add('is-error');
      });
    });

    text.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (form.requestSubmit) form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });

    body.addEventListener('click', function (e) {
      if (e.target.closest('[data-retry-capture]')) loadRecent();
    });

    loadRecent();
  }

  /* ── panel chrome ────────────────────────────────────── */
  var panel = document.createElement('section');
  panel.className = 'minimap-panel';
  panel.id = 'minimapPanel';
  panel.hidden = true;
  panel.tabIndex = -1;
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-labelledby', 'minimapPanelTitle');
  panel.innerHTML =
    '<div class="minimap-panel-head">' +
      '<h2 class="minimap-panel-title" id="minimapPanelTitle"></h2>' +
      '<div class="minimap-panel-actions">' +
        '<a class="minimap-all" href="/index.html">All systems</a>' +
        '<button class="minimap-close" type="button" aria-label="Close mini apps">×</button>' +
      '</div>' +
    '</div>' +
    '<p class="mm-live" role="status" aria-live="polite"></p>';

  var strip = document.createElement('div');
  strip.className = 'minimap-strip';
  strip.setAttribute('role', 'toolbar');
  strip.setAttribute('aria-label', 'Mini apps');
  strip.setAttribute('aria-orientation', 'vertical');

  APPS.forEach(function (app) {
    var tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'minimap-tile';
    tile.dataset.app = app.id;
    tile.dataset.label = app.label;
    tile.title = app.label;
    tile.setAttribute('aria-label', app.label);
    tile.setAttribute('aria-controls', 'minimapPanel');
    tile.setAttribute('aria-expanded', 'false');
    tile.innerHTML = icon(app.icon, 24) +
      (app.badge ? '<span class="minimap-badge" hidden></span>' : '') +
      '<span class="minimap-tooltip" aria-hidden="true" hidden>' +
      esc(app.label) + '</span>';
    var tip = tile.querySelector('.minimap-tooltip');
    function showTip() {
      document.querySelectorAll('.minimap-tooltip').forEach(function (t) {
        if (t !== tip) t.hidden = true;
      });
      tip.hidden = false;
    }
    function hideTip() { tip.hidden = true; }
    tile.addEventListener('mouseenter', showTip);
    tile.addEventListener('mouseleave', hideTip);
    tile.addEventListener('focus', showTip);
    tile.addEventListener('blur', hideTip);
    tile.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { hideTip(); e.stopPropagation(); }
    });
    tile.addEventListener('click', function () {
      lastTrigger = tile;
      if (current === app.id) close();
      else open(app.id);
    });
    strip.appendChild(tile);
    tiles[app.id] = tile;
  });

  var fab = document.createElement('button');
  fab.type = 'button';
  fab.className = 'minimap-fab';
  fab.setAttribute('aria-label', 'Mini apps');
  fab.setAttribute('aria-controls', 'minimapPanel');
  fab.setAttribute('aria-expanded', 'false');
  fab.innerHTML = icon('grid-3x3', 20);
  fab.addEventListener('click', function () {
    lastTrigger = fab;
    if (current) close();
    else open(lastApp || APPS[0].id);
  });

  var scrim = document.createElement('div');
  scrim.className = 'minimap-scrim';
  scrim.hidden = true;
  scrim.addEventListener('click', close);

  mount.appendChild(strip);
  mount.appendChild(panel);
  mount.appendChild(fab);
  mount.appendChild(scrim);
  document.body.classList.add('has-minimap');

  var titleEl = panel.querySelector('.minimap-panel-title');
  var closeBtn = panel.querySelector('.minimap-close');
  liveEl = panel.querySelector('.mm-live');
  closeBtn.addEventListener('click', close);

  /* ── state, cache, focus ─────────────────────────────── */
  function bodyFor(app) {
    if (!bodies[app.id]) {
      var el = document.createElement('div');
      el.className = 'minimap-panel-body';
      el.dataset.app = app.id;
      el.hidden = true;
      panel.appendChild(el);
      bodies[app.id] = el;
      el.addEventListener('click', function (e) {
        if (app.id === 'world-observation') onWorldClick(e, el);
        else if (app.id === 'status') onStatusClick(e, el);
        else if (e.target.closest('[data-retry]')) app.render(el, { refresh: true });
      });
      app.render(el, { first: true });
    }
    return bodies[app.id];
  }

  function onWorldClick(e, body) {
    var st = cacheFor('world-observation');
    if (st.actionBusy) return;
    var mark = e.target.closest('[data-mark-seen]');
    if (mark) {
      var id = mark.getAttribute('data-mark-seen');
      var rows = Array.prototype.slice.call(body.querySelectorAll('[data-notify-row]'));
      var index = -1;
      rows.forEach(function (row, i) {
        if (row.getAttribute('data-notify-row') === id) index = i;
      });
      var nextKey = 'notify-bulk';
      var nextRow = index >= 0 ? rows[index + 1] : null;
      var nextButton = nextRow && nextRow.querySelector('[data-mark-seen]');
      if (nextButton) nextKey = nextButton.getAttribute('data-focus-key');
      markWorldSeen([id], body, nextKey);
      return;
    }
    var bulk = e.target.closest('[data-mark-shown]');
    if (bulk) {
      var ids = [];
      body.querySelectorAll('[data-notify-row]').forEach(function (row) {
        ids.push(row.getAttribute('data-notify-row'));
      });
      markWorldSeen(ids, body);
      return;
    }
    if (e.target.closest('[data-load-next]')) {
      renderWorldObservation(body, { refresh: true });
      return;
    }
    if (e.target.closest('[data-retry]')) {
      st.error = null;
      renderWorldObservation(body, { refresh: true });
    }
  }

  function onStatusClick(e, body) {
    var st = cacheFor('status');
    if (st.actionBusy) return;
    var ack = e.target.closest('[data-ack-incident]');
    if (ack) {
      var id = ack.getAttribute('data-ack-incident');
      var rows = Array.prototype.slice.call(body.querySelectorAll('[data-incident-row]'));
      var index = -1;
      rows.forEach(function (row, i) {
        if (row.getAttribute('data-incident-row') === id) index = i;
      });
      var nextKey = 'status-bulk';
      var nextRow = index >= 0 ? rows[index + 1] : null;
      var nextButton = nextRow && nextRow.querySelector('[data-ack-incident]');
      if (nextButton) nextKey = nextButton.getAttribute('data-focus-key');
      ackStatus([id], body, nextKey);
      return;
    }
    var bulk = e.target.closest('[data-ack-shown]');
    if (bulk) {
      var ids = [];
      body.querySelectorAll('[data-incident-row]').forEach(function (row) {
        ids.push(row.getAttribute('data-incident-row'));
      });
      ackStatus(ids, body);
      return;
    }
    if (e.target.closest('[data-retry]')) {
      st.error = null;
      renderStatus(body, { refresh: true });
    }
  }

  function isMobile() {
    return !!(mobileQuery && mobileQuery.matches);
  }

  function mountRoot() {
    var root = mount;
    while (root.parentElement && root.parentElement !== document.body) root = root.parentElement;
    return root;
  }

  function setInert(on) {
    if (on && !inerted.length) {
      var root = mountRoot();
      Array.prototype.forEach.call(document.body.children, function (el) {
        if (el === root) return;
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK') return;
        if ('inert' in el) el.inert = true;
        else el.setAttribute('inert', '');
        inerted.push(el);
      });
      return;
    }
    if (!on && inerted.length) {
      inerted.forEach(function (el) {
        if ('inert' in el) el.inert = false;
        el.removeAttribute('inert');
      });
      inerted = [];
    }
  }

  function applyModalState() {
    var modal = !!current && isMobile();
    panel.setAttribute('aria-modal', modal ? 'true' : 'false');
    strip.setAttribute('aria-orientation', isMobile() ? 'horizontal' : 'vertical');
    document.body.classList.toggle('minimap-modal', modal);
    setInert(modal);
  }

  function focusables() {
    return Array.prototype.filter.call(
      mount.querySelectorAll('a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])'),
      function (el) { return el.getClientRects().length > 0; }
    );
  }

  function trapTab(e) {
    if (e.key !== 'Tab' || !current || !isMobile()) return;
    var nodes = focusables();
    if (!nodes.length) { e.preventDefault(); panel.focus(); return; }
    var first = nodes[0];
    var last = nodes[nodes.length - 1];
    if (!mount.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
      return;
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  function open(id, opts) {
    opts = opts || {};
    var app = null;
    APPS.forEach(function (a) { if (a.id === id) app = a; });
    if (!app) return;
    current = id;
    lastApp = id;
    titleEl.textContent = app.label;
    panel.hidden = false;
    scrim.hidden = false;
    document.body.classList.add('minimap-open');
    Object.keys(bodies).forEach(function (key) {
      bodies[key].hidden = key !== id;
    });
    var existing = !!bodies[app.id];
    var body = bodyFor(app);
    body.hidden = false;
    if (existing) {
      if (app.id === 'capture' && body._refresh) body._refresh();
      else app.render(body, { refresh: true });
    }
    Object.keys(tiles).forEach(function (key) {
      tiles[key].setAttribute('aria-expanded', key === id ? 'true' : 'false');
    });
    fab.setAttribute('aria-expanded', 'true');
    applyModalState();
    if (opts.focus !== false && !panel.contains(document.activeElement)) {
      panel.focus({ preventScroll: true });
    }
    try { sessionStorage.setItem(KEY, id); } catch (e) {}
  }

  function close() {
    var tile = current ? tiles[current] : null;
    var target = lastTrigger || tile || fab;
    current = null;
    panel.hidden = true;
    scrim.hidden = true;
    document.body.classList.remove('minimap-open');
    document.body.classList.remove('minimap-modal');
    setInert(false);
    Object.keys(tiles).forEach(function (key) {
      tiles[key].setAttribute('aria-expanded', 'false');
    });
    fab.setAttribute('aria-expanded', 'false');
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    if (target && target.getClientRects().length) target.focus({ preventScroll: true });
    else fab.focus({ preventScroll: true });
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && current) {
      close();
      return;
    }
    trapTab(e);
  });

  function refreshOpenPanel() {
    if (document.hidden || !current) return;
    if (current === 'capture') return;
    var app = null;
    APPS.forEach(function (a) { if (a.id === current) app = a; });
    var body = bodies[current];
    if (app && body) app.render(body, { refresh: true });
  }

  function refreshBadges() {
    if (document.hidden) return;
    if (current !== 'world-observation' && !badgeBusy['world-observation']) {
      badgeBusy['world-observation'] = true;
      getJSON('/wos/api/notifications?limit=1').then(function (feed) {
        badgeBusy['world-observation'] = false;
        if (feed && typeof feed.unread === 'number') {
          setBadge('world-observation', feed.unread, 'World Observation', 'unread');
        }
      }).catch(function () { badgeBusy['world-observation'] = false; });
    }
    if (current !== 'status' && !badgeBusy.status) {
      badgeBusy.status = true;
      getJSON('/ate/tool/acms/api/incidents?state=open&unacked=1&limit=100').then(function (list) {
        badgeBusy.status = false;
        if (Array.isArray(list)) setBadge('status', list.length, 'Cluster Status', 'open incidents');
      }).catch(function () { badgeBusy.status = false; });
    }
  }

  function onVisible() {
    if (document.hidden) return;
    refreshOpenPanel();
    refreshBadges();
  }

  if (mobileQuery) {
    if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', applyModalState);
    else if (mobileQuery.addListener) mobileQuery.addListener(applyModalState);
  }
  document.addEventListener('visibilitychange', onVisible);
  window.setTimeout(function () { refreshBadges(); }, 1500);
  window.setInterval(refreshOpenPanel, 60000);
  window.setInterval(refreshBadges, 30000);

  var remembered = null;
  try { remembered = sessionStorage.getItem(KEY); } catch (e) {}
  if (remembered) open(remembered, { focus: false });
})();
