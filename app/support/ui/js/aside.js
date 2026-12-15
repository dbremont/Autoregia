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
  var lastApp = null;

  /* ── helpers ─────────────────────────────────────────── */
  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function getJSON(url) {
    return fetch(url, { headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }
  function empty(body, text) {
    body.innerHTML = '<p class="mm-empty">' + esc(text) + '</p>';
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

  /* ── mini apps ───────────────────────────────────────── */
  function renderSituation(body) {
    getJSON('/api/situation').then(function (brief) {
      if (!brief || !brief.reading) return empty(body, 'No situation reading.');
      var html = '<p class="mm-reading">' + esc(brief.reading) + '</p>';
      var tensions = (brief.tensions || []).slice(0, 2);
      if (tensions.length) {
        html += '<div class="mm-list">' + tensions.map(function (t) {
          return '<div class="mm-row">' +
            '<div class="mm-row-title">' + esc(t.claim) + '</div>' +
            (t.evidence ? '<div class="mm-row-meta">' + esc(t.evidence) + '</div>' : '') +
            '</div>';
        }).join('') + '</div>';
      }
      var src = brief.sources || {};
      var meta = [];
      if (clock(brief.as_of)) meta.push(clock(brief.as_of));
      if (src.reporting != null && src.of != null) {
        meta.push(src.reporting + '/' + src.of + ' reporting');
      }
      if (meta.length) html += '<p class="mm-foot">' + esc(meta.join(' · ')) + '</p>';
      body.innerHTML = html;
    });
  }

  function renderWorldObservation(body) {
    getJSON('/wos/api/notifications?limit=8').then(function (feed) {
      if (!feed || !Array.isArray(feed.items)) return empty(body, 'WOS is not reporting.');
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      var unread = feed.unread || 0;
      var html = '<p class="mm-section-label">' +
        (unread ? unread + ' unread' : 'No unread arrivals') + '</p>';

      if (!feed.items.length) {
        body.innerHTML = html + '<p class="mm-empty">' +
          (feed.total ? 'No unread observations.' : 'No observations yet.') + '</p>' +
          foot('/wos/#observation', 'Open WOS');
        return;
      }

      html += '<div class="mm-list">' + feed.items.map(function (o) {
        var title = String(o.title || o.body || '').replace(/\s+/g, ' ').trim();
        if (title.length > 140) title = title.slice(0, 140) + '…';
        title = title || 'Untitled';
        var open = o.open_url || o.url || '';
        var href = open || '/wos/#observation';
        var target = open ? ' target="_blank" rel="noopener"' : '';
        var dot = o.notification_unread
          ? '<span class="mm-notify-dot" aria-label="Unread"></span>'
          : '';
        var seenButton = '<button class="mm-seen" type="button" data-mark-seen="' +
          esc(o.id) + '" aria-label="Mark as seen" title="Mark as seen">' +
          icon('check', 12) + '</button>';
        var meta = [o.source, ageMs(o.observed_at_ms || o.captured_at_ms)]
          .filter(Boolean).join(' · ');
        return '<div class="mm-row' + (o.notification_unread ? ' is-unread' : '') +
          '" data-notify-row="' + esc(o.id) + '">' +
          '<div class="mm-row-head">' +
            '<a class="mm-row-title mm-row-link" href="' + esc(href) + '"' + target + '>' +
              dot + esc(title) + '</a>' + seenButton +
          '</div>' +
          (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
          '</div>';
      }).join('') + '</div>';

      html += '<div class="mm-notify-actions">' +
        '<button class="mm-btn" type="button" data-mark-all>Mark all seen</button>' +
        '</div>' + foot('/wos/#observation', 'Open WOS');
      body.innerHTML = html;

      body.querySelectorAll('[data-mark-seen]').forEach(function (button) {
        button.addEventListener('click', function () {
          button.disabled = true;
          markNotificationsSeen({ ids: [button.dataset.markSeen] }).then(function (feed) {
            if (feed) renderWorldObservation(body);
            else button.disabled = false;
          });
        });
      });
      var markAll = body.querySelector('[data-mark-all]');
      if (markAll) markAll.addEventListener('click', function () {
        markAll.disabled = true;
        markNotificationsSeen({ all: true }).then(function (feed) {
          if (feed) renderWorldObservation(body);
          else markAll.disabled = false;
        });
      });
    });
  }

  function markNotificationsSeen(payload) {
    return fetch('/wos/api/notifications/seen', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (feed) {
      if (feed && typeof feed.unread === 'number') {
        setBadge('world-observation', feed.unread, 'World Observation', 'unread');
      }
      return feed;
    }).catch(function () { return null; });
  }

  function renderActions(body) {
    Promise.all([
      getJSON('/aoos/api/actions?pinned=true'),
      getJSON('/aoos/api/actions')
    ]).then(function (res) {
      var pinned = Array.isArray(res[0]) ? res[0] : [];
      var all = Array.isArray(res[1]) ? res[1] : [];
      var rows = pinned.concat(all.filter(function (a) { return !a.pinned; })).slice(0, 8);
      if (!rows.length) return empty(body, 'No actions recorded.');
      body.innerHTML = '<div class="mm-list">' + rows.map(function (a) {
        var strategic = a.strategic || {};
        var title = strategic.project || a.kind || a.id;
        var meta = [a.kind, a.scheduling_state,
          a.effort_estimate ? 'effort ' + a.effort_estimate : null]
          .filter(Boolean).join(' · ');
        return '<a class="mm-row" href="/aoos/">' +
          '<div class="mm-row-title">' + esc(title) + '</div>' +
          (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
          '</a>';
      }).join('') + '</div>' + foot('/aoos/', 'Open AOOS');
    });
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

  function renderStatus(body) {
    getJSON('/ate/tool/acms/api/incidents?state=open&unacked=1&limit=100').then(function (list) {
      if (!Array.isArray(list)) return empty(body, 'ACMS is not reporting.');
      setBadge('status', list.length, 'Cluster Status', 'open incidents');
      if (!list.length) return empty(body, 'All clear — no unacknowledged incidents.');

      var html = '<p class="mm-section-label">' +
        list.length + ' unacknowledged</p><div class="mm-list">' +
        list.slice(0, 8).map(function (i) {
          var sev = String(i.severity || '').toLowerCase();
          var cls = /^(warn|warning|degraded)$/.test(sev) ? 'is-warn' : 'is-alert';
          var meta = '<span class="' + cls + '">' + esc(sev || 'incident') + '</span>';
          if (i.target_name) meta += ' · ' + esc(i.target_name);
          if (i.opened_at) meta += ' · ' + esc(age(i.opened_at));
          return '<div class="mm-row is-unread" data-incident-row="' + esc(i.id) + '">' +
            '<div class="mm-row-head">' +
              '<a class="mm-row-title mm-row-link" href="/ate/tool/acms/">' +
                esc(i.title || i.id) + '</a>' +
              '<button class="mm-seen" type="button" data-ack-incident="' + esc(i.id) +
                '" aria-label="Mark as seen" title="Mark as seen">' +
                icon('check', 12) + '</button>' +
            '</div>' +
            '<div class="mm-row-meta">' + meta + '</div>' +
            '</div>';
        }).join('') + '</div>' +
        '<div class="mm-notify-actions">' +
          '<button class="mm-btn" type="button" data-ack-all>Mark all seen</button>' +
        '</div>' + foot('/ate/tool/acms/', 'Open ACMS');
      body.innerHTML = html;

      body.querySelectorAll('[data-ack-incident]').forEach(function (button) {
        button.addEventListener('click', function () {
          button.disabled = true;
          ackIncidents({ ids: [button.dataset.ackIncident] }).then(function (out) {
            if (out) renderStatus(body);
            else button.disabled = false;
          });
        });
      });
      var ackAll = body.querySelector('[data-ack-all]');
      if (ackAll) ackAll.addEventListener('click', function () {
        ackAll.disabled = true;
        ackIncidents({ all: true }).then(function (out) {
          if (out) renderStatus(body);
          else ackAll.disabled = false;
        });
      });
    });
  }

  function ackIncidents(payload) {
    return fetch('/ate/tool/acms/api/incidents/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true
    }).then(function (r) {
      return r.ok ? r.json() : null;
    }).then(function (out) {
      if (out && typeof out.unacked === 'number') {
        setBadge('status', out.unacked, 'Cluster Status', 'open incidents');
      }
      return out;
    }).catch(function () { return null; });
  }

  function renderCapture(body) {
    body.innerHTML =
      '<form class="mm-capture">' +
        '<textarea id="mmCaptureText" aria-label="Capture a thought" ' +
          'placeholder="Capture a thought…" rows="3"></textarea>' +
        '<div class="mm-capture-bar">' +
          '<span class="mm-capture-state" role="status" aria-live="polite"></span>' +
          '<button class="mm-btn" type="submit">Save</button>' +
        '</div>' +
      '</form>' +
      '<p class="mm-section-label">Recent captures</p>' +
      '<div class="mm-list" data-recent><p class="mm-empty">Loading…</p></div>';

    var form = body.querySelector('form');
    var text = body.querySelector('textarea');
    var state = body.querySelector('.mm-capture-state');
    var recent = body.querySelector('[data-recent]');

    function loadRecent() {
      getJSON('/mad/api/records').then(function (records) {
        if (!Array.isArray(records)) {
          recent.innerHTML = '<p class="mm-empty">MAD is not reporting.</p>';
          return;
        }
        var latest = records.slice().sort(function (a, b) {
          return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        }).slice(0, 5);
        if (!latest.length) {
          recent.innerHTML = '<p class="mm-empty">No captures yet.</p>';
          return;
        }
        recent.innerHTML = latest.map(function (r) {
          var meta = [r.record_type, r.created_at ? r.created_at.slice(0, 10) : null]
            .filter(Boolean).join(' · ');
          return '<div class="mm-row">' +
            '<div class="mm-row-title">' + esc(r.content || '(untitled)') + '</div>' +
            (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '') +
            '</div>';
        }).join('');
      });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var value = text.value.trim();
      if (!value) { text.focus(); return; }
      state.textContent = '';
      fetch('/mad/api/records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: value,
          detail: '',
          record_type: 'Idea',
          domain: 'General'
        })
      }).then(function (r) {
        if (!r.ok) throw new Error('save failed');
        return r.json();
      }).then(function () {
        text.value = '';
        state.textContent = 'Saved';
        loadRecent();
      }).catch(function () {
        state.textContent = 'Not saved';
      });
    });

    text.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (form.requestSubmit) form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });

    loadRecent();
  }

  /* ── chrome ──────────────────────────────────────────── */
  var panel = document.createElement('section');
  panel.className = 'minimap-panel';
  panel.id = 'minimapPanel';
  panel.hidden = true;
  panel.innerHTML =
    '<div class="minimap-panel-head">' +
      '<span class="minimap-panel-title"></span>' +
      '<button class="minimap-close" type="button" aria-label="Close panel">×</button>' +
    '</div>';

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
      '<span class="minimap-tooltip" role="tooltip" id="mmitip-' + app.id + '" hidden>' +
      esc(app.label) + '</span>';
    tile.setAttribute('aria-describedby', 'mmitip-' + app.id);
    var tip = tile.querySelector('.minimap-tooltip');
    function showTip() { document.querySelectorAll('.minimap-tooltip').forEach(function (t) { if (t !== tip) t.hidden = true; }); tip.hidden = false; }
    function hideTip() { tip.hidden = true; }
    tile.addEventListener('mouseenter', showTip);
    tile.addEventListener('mouseleave', hideTip);
    tile.addEventListener('focus', showTip);
    tile.addEventListener('blur', hideTip);
    tile.addEventListener('keydown', function (e) { if (e.key === 'Escape') { hideTip(); e.stopPropagation(); } });
    tile.addEventListener('click', function () {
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
  fab.innerHTML = icon('grid-3x3', 20);
  fab.addEventListener('click', function () {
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
  closeBtn.addEventListener('click', close);

  /* one body per mini app, created on first open — an app keeps
     its DOM (draft text, scroll position) while another is shown */
  function bodyFor(app) {
    if (!bodies[app.id]) {
      var el = document.createElement('div');
      el.className = 'minimap-panel-body';
      el.dataset.app = app.id;
      el.hidden = true;
      panel.appendChild(el);
      bodies[app.id] = el;
      el.innerHTML = '<p class="mm-empty">Reading…</p>';
      app.render(el);
    }
    return bodies[app.id];
  }

  function open(id) {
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
    /* World Observation is a live inbox: refetch on every open */
    if (existing && app.id === 'world-observation') app.render(body);
    Object.keys(tiles).forEach(function (key) {
      tiles[key].setAttribute('aria-expanded', key === id ? 'true' : 'false');
    });
    try { sessionStorage.setItem(KEY, id); } catch (e) {}
  }

  function close() {
    var tile = current ? tiles[current] : null;
    var inside = panel.contains(document.activeElement);
    current = null;
    panel.hidden = true;
    scrim.hidden = true;
    document.body.classList.remove('minimap-open');
    Object.keys(tiles).forEach(function (key) {
      tiles[key].setAttribute('aria-expanded', 'false');
    });
    try { sessionStorage.removeItem(KEY); } catch (e) {}
    /* return focus to where it came from — the rail on desktop,
       the floating button when the rail is the drawer's tabs */
    if (inside) {
      var target = (tile && tile.offsetParent) ? tile : fab;
      target.focus();
    }
  }

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && current) close();
  });

  /* badges are cheap to poll; the WOS inbox also refreshes while open */
  function refreshStatusBadge() {
    if (document.hidden) return;
    getJSON('/ate/tool/acms/api/incidents?state=open&unacked=1&limit=100').then(function (list) {
      if (Array.isArray(list)) setBadge('status', list.length, 'Cluster Status', 'open incidents');
    });
  }
  function refreshWorldBadge() {
    if (document.hidden) return;
    if (current === 'world-observation' && bodies['world-observation']) {
      renderWorldObservation(bodies['world-observation']);
      return;
    }
    getJSON('/wos/api/notifications?limit=1').then(function (feed) {
      if (feed && typeof feed.unread === 'number') {
        setBadge('world-observation', feed.unread, 'World Observation', 'unread');
      }
    });
  }
  setTimeout(function () { refreshStatusBadge(); refreshWorldBadge(); }, 1500);
  setInterval(refreshStatusBadge, 120000);
  setInterval(refreshWorldBadge, 30000);

  var remembered = null;
  try { remembered = sessionStorage.getItem(KEY); } catch (e) {}
  if (remembered) open(remembered);
})();
