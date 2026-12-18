/* ════════════════════════════════════════════════════════════
   Autoregia Minimap — the right-edge rail of mini apps
   (/ui/js/aside.js) · spec/ui.spec §5.4, §7.13

   Mount:    <aside class="minimap" data-minimap aria-label="Minimap"></aside>
   Requires: /ui/js/icons.js (AUTOREGIA.icon), /ui/css/aside.css

   Six mini apps, each fetched lazily on first open:
     situation        /api/situation                          (read-only)
     world-observation /wos/api/notifications                (badge)
     actions          /aoos/api/actions                       (read-only)
     work-session     /aoos/api/sessions/active               (start/stop)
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
    ? window.matchMedia('(width < 1100px)')
    : null;

  var APPS = [
    { id: 'situation', label: 'Situation', icon: 'compass', render: renderSituation,
      desc: 'What is going on across the systems right now?',
      footer: { href: '/api/situation', label: 'Open the brief' } },
    { id: 'world-observation', label: 'World Observation', icon: 'eye', render: renderWorldObservation, badge: true,
      desc: 'What arrived since you last looked?',
      footer: { href: '/wos/#observation', label: 'Open WOS' } },
    { id: 'actions', label: 'Actions', icon: 'target', render: renderActions,
      desc: 'What is open, nearest first?',
      footer: { href: '/aoos/', label: 'Open AOOS' } },
    { id: 'work-session', label: 'Work Session', icon: 'timer', render: renderWorkSession,
      desc: 'What are you working on right now?' },
    { id: 'status', label: 'Cluster Status', icon: 'activity', render: renderStatus, badge: true,
      desc: 'What is open across the declared nodes?',
      footer: { href: '/ate/tool/acms/', label: 'Open ACMS' } },
    { id: 'capture', label: 'Capture', icon: 'pencil-line', render: renderCapture,
      desc: 'What is on your mind?' }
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
  var workTick = null;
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
  function putJSON(url, body) { return fetchJSON(url, { method: 'PUT', body: body }); }

  function cacheFor(id) {
    if (!caches[id]) {
      caches[id] = {
        data: null,
        at: 0,
        loading: false,
        loadingMore: false,
        loadMoreError: null,
        nextOffset: 0,
        actionBusy: false,
        actionKind: null,
        error: null,
        seq: 0,
        form: { title: '', actions: [] },
        formForKey: null,
        formDirty: false,
        actionQuery: '',
        comboOpen: false,
        comboActive: 0,
        saveTimer: null,
        formRev: 0,
        newStartedAt: null,
        errorText: null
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

  function skeletonMarkup() {
    var rows = '';
    for (var i = 0; i < 3; i += 1) rows += '<span class="mm-skeleton-row" aria-hidden="true"></span>';
    return '<div class="mm-skeleton" aria-hidden="true">' + rows + '</div>';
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
      (state && (state.loading || state.loadingMore || state.actionBusy)) ? 'true' : 'false');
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

  function setPanelStatus(state, label) {
    if (!panelStatusEl) return;
    var textEl = panelStatusEl.querySelector('.minimap-panel-status-text');
    if (!state) {
      panelStatusEl.hidden = true;
      if (textEl) textEl.textContent = '';
      panelStatusEl.removeAttribute('data-state');
      return;
    }
    panelStatusEl.hidden = false;
    if (textEl) textEl.textContent = label || state;
    panelStatusEl.setAttribute('data-state', state);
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
    if (current === 'situation') {
      if (!st.data && st.error) setPanelStatus('error', 'Error');
      else if (!st.data) setPanelStatus('loading', 'Loading');
      else if (st.loading) setPanelStatus('loading', 'Updating…');
      else setPanelStatus(null);
    }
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
      if (st.error) html += errorMarkup('Could not update the situation.', 'situation-retry');
    } else if (st.data) {
      html = emptyMarkup('No situation reading.');
    } else if (st.error) {
      html = errorMarkup('Situation is not reporting.', 'situation-retry');
    } else {
      html = skeletonMarkup();
    }
    paint(body, html, st, focus, '[data-retry]');
  }

  /* ── world observation ───────────────────────────────── */
  var WORLD_PAGE_SIZE = 8;

  function mergeWorldFeed(existing, feed, mode) {
    var incoming = Array.isArray(feed.items) ? feed.items : [];
    var base = existing && Array.isArray(existing.items) ? existing.items : [];
    var seen = {};
    var items = [];
    function add(list) {
      list.forEach(function (item) {
        if (!item || !item.id || seen[item.id]) return;
        seen[item.id] = true;
        items.push(item);
      });
    }
    if (mode === 'append') add(base);
    add(incoming);
    if (mode !== 'append' && (Number(feed.unread) || 0) > 0) add(base);
    var unread = Number(feed.unread) || 0;
    return {
      items: items,
      unread: unread,
      total: Number(feed.total) || 0,
      last_seen_ms: feed.last_seen_ms || 0,
      checked_at: feed.checked_at || '',
      has_more: mode === 'append' ? Boolean(feed.has_more) : items.length < unread
    };
  }

  function wireWorldSentinel(body) {
    if (!body._worldObserver) return;
    body._worldObserver.disconnect();
    var sentinel = body.querySelector('[data-notify-more]');
    if (sentinel) body._worldObserver.observe(sentinel);
  }

  function loadWorldMore(body) {
    var st = cacheFor('world-observation');
    if (!st.data || !Array.isArray(st.data.items) || !st.data.items.length) return;
    if (st.loading || st.loadingMore || st.actionBusy || st.loadMoreError) return;
    if (!st.data.has_more) return;
    var offset = st.nextOffset != null ? st.nextOffset : st.data.items.length;
    st.loadingMore = true;
    st.loadMoreError = null;
    paintWorld(body, st);
    var seq = st.seq;
    getJSON('/wos/api/notifications?limit=' + WORLD_PAGE_SIZE + '&offset=' + offset).then(function (feed) {
      if (seq !== st.seq) return;
      st.loadingMore = false;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      st.data = mergeWorldFeed(st.data, feed, 'append');
      st.nextOffset = feed.next_offset != null
        ? Math.max(offset, Number(feed.next_offset) || 0)
        : offset + feed.items.length;
      st.at = Date.now();
      st.loadMoreError = null;
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      paintWorld(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loadingMore = false;
      st.loadMoreError = err;
      paintWorld(body, st);
    });
  }

  function renderWorldObservation(body, opts) {
    opts = opts || {};
    var st = cacheFor('world-observation');
    paintWorld(body, st);
    if (opts.refresh === false || st.loading || st.actionBusy) return;
    st.loading = true;
    st.loadingMore = false;
    st.loadMoreError = null;
    st.error = null;
    paintWorld(body, st);
    var seq = ++st.seq;
    var loaded = st.data && Array.isArray(st.data.items) ? st.data.items.length : 0;
    var refreshLimit = Math.max(WORLD_PAGE_SIZE, Math.min(loaded, 50));
    getJSON('/wos/api/notifications?limit=' + refreshLimit + '&offset=0').then(function (feed) {
      if (seq !== st.seq) return;
      st.loading = false;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      var completePage = feed.items.length < refreshLimit;
      st.data = mergeWorldFeed(completePage ? null : st.data, feed, 'refresh');
      st.nextOffset = st.data.items.length;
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

  function worldMoreMarkup(st) {
    if (!st.data || !Array.isArray(st.data.items) || !st.data.items.length) return '';
    if (st.loadingMore) {
      return '<div class="mm-notify-more" data-notify-more>' +
        '<span class="mm-more-status" role="status">Loading more observations…</span>' +
        '<button class="mm-btn" type="button" data-load-more data-focus-key="world-load-more"' +
          ' aria-disabled="true">Loading…</button>' +
        '</div>';
    }
    if (st.loadMoreError) {
      return '<div class="mm-notify-more" data-notify-more>' +
        '<span class="mm-more-status" role="status">Could not load more observations.</span>' +
        '<button class="mm-btn" type="button" data-load-more data-focus-key="world-load-more">Retry</button>' +
        '</div>';
    }
    if (!st.data.has_more) return '';
    return '<div class="mm-notify-more" data-notify-more>' +
      '<button class="mm-btn" type="button" data-load-more data-focus-key="world-load-more">Load more</button>' +
      '</div>';
  }

  function worldIvsMarkup(o) {
    if (o.ivs == null) {
      return '<span class="mm-ivs is-pending" aria-hidden="true"></span>';
    }
    var score = Math.max(0, Math.min(100, Math.round(Number(o.ivs) || 0)));
    var filled = Math.round(score / 10);
    var band = o.ivs_band ? String(o.ivs_band) : '';
    var cls = o.ivs_class ? String(o.ivs_class) : '';
    var title = 'Information value ' + score + ' out of 100' +
      (band ? ' · ' + band : '') + (cls ? ' · ' + cls : '');
    var ticks = '';
    for (var i = 0; i < 10; i += 1) {
      ticks += '<i class="mm-ivs-tick' + (i < filled ? ' is-on' : '') + '"></i>';
    }
    return '<span class="mm-ivs" role="img" aria-label="' + esc(title) + '" title="' + esc(title) + '">' +
      '<span class="mm-ivs-label" aria-hidden="true">IVS</span>' +
      '<span class="mm-ivs-rail" aria-hidden="true">' + ticks + '</span>' +
      '</span>';
  }

  function paintWorld(body, st, focusOverride) {
    var focus = focusOverride || focusKeyOf(body);
    var feed = st.data;
    if (current === 'world-observation') {
      if (!feed && st.error) setPanelStatus('error', 'Error');
      else if (!feed) setPanelStatus('loading', 'Loading');
      else if (st.loading) setPanelStatus('loading', 'Updating…');
      else if (st.loadingMore) setPanelStatus('loading', 'Loading more…');
      else if ((Number(feed.unread) || 0) > 0) setPanelStatus('running', (Number(feed.unread) || 0) + ' unread');
      else setPanelStatus('completed', 'All seen');
    }
    var html = '';
    if (feed) {
      var unread = Number(feed.unread) || 0;
      var total = Number(feed.total) || 0;
      var items = Array.isArray(feed.items) ? feed.items : [];

      var shownBusy = st.actionBusy && st.actionScope === 'shown';
      var allBusy = st.actionBusy && st.actionScope === 'all';
      var footTools = '';
      if (!items.length) {
        if (unread) {
          footTools =
            '<button class="mm-iconbtn' + (allBusy ? ' is-busy' : '') + '" type="button" data-mark-all data-focus-key="notify-bulk-all"' +
              (st.actionBusy ? ' aria-disabled="true"' : '') +
              (allBusy ? ' aria-busy="true"' : '') +
              ' aria-label="Mark all ' + unread + ' unread observation' + (unread === 1 ? '' : 's') + ' as seen"' +
              ' title="' + (allBusy ? 'Marking…' : 'Mark all seen') + '">' +
              icon('check-circle', 12) +
            '</button>';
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
        footTools =
          '<button class="mm-iconbtn' + (shownBusy ? ' is-busy' : '') + '" type="button" data-mark-shown data-focus-key="notify-bulk"' +
            (st.actionBusy ? ' aria-disabled="true"' : '') +
            (shownBusy ? ' aria-busy="true"' : '') +
            ' aria-label="Mark ' + items.length + ' visible observation' + (items.length === 1 ? '' : 's') + ' as seen"' +
            ' title="' + (shownBusy ? 'Marking…' : 'Mark shown seen') + '">' +
            icon('check', 12) +
          '</button>' +
          '<button class="mm-iconbtn' + (allBusy ? ' is-busy' : '') + '" type="button" data-mark-all data-focus-key="notify-bulk-all"' +
            (st.actionBusy ? ' aria-disabled="true"' : '') +
            (allBusy ? ' aria-busy="true"' : '') +
            ' aria-label="Mark all ' + unread + ' unread observation' + (unread === 1 ? '' : 's') + ' as seen"' +
            ' title="' + (allBusy ? 'Marking…' : 'Mark all seen') + '">' +
            icon('check-circle', 12) +
          '</button>';

        html += '<div class="mm-list">' + items.map(function (o) {
          var open = o.open_url || o.url || '';
          var href = open || '/wos/#observation';
          var target = open ? ' target="_blank" rel="noopener"' : '';
          var title = titleOf(o);
          var meta = [o.source, ageMs(o.observed_at_ms || o.captured_at_ms)]
            .filter(Boolean).join(' · ');
          return '<div class="mm-row' + (o.notification_unread ? ' is-unread' : '') +
            '" data-notify-row="' + esc(o.id) + '">' +
            '<div class="mm-row-head">' +
              '<a class="mm-row-title mm-row-link" href="' + esc(href) + '"' + target +
                ' data-focus-key="notify-link-' + esc(o.id) + '">' +
                esc(title) + '</a>' +
            '</div>' +
            '<div class="mm-row-foot">' +
              (meta ? '<div class="mm-row-meta">' + esc(meta) + '</div>' : '<span></span>') +
              worldIvsMarkup(o) +
              '<button class="mm-seen" type="button" data-mark-seen="' + esc(o.id) +
                '" data-focus-key="notify-seen-' + esc(o.id) +
                '" aria-label="Mark as seen: ' + esc(title) +
                '" title="Mark as seen">' + icon('check', 12) + '</button>' +
            '</div>' +
            '</div>';
        }).join('') + '</div>';

        html += worldMoreMarkup(st);
      }
      if (current === 'world-observation') setFootActions(footTools);
      if (st.error) html += errorMarkup('Could not update the inbox.', 'world-retry');
    } else if (st.error) {
      html = errorMarkup('WOS is not reporting.', 'world-retry');
    } else {
      html = skeletonMarkup();
    }
    paint(body, html, st, focus, itemsFallback(st));
    wireWorldSentinel(body);
  }

  function itemsFallback(st) {
    if (st.actionBusy) return st.actionScope === 'all' ? '[data-focus-key="notify-bulk-all"]' : '[data-focus-key="notify-bulk"]';
    return '[data-load-more], [data-mark-shown], [data-mark-all], [data-load-next], [data-retry]';
  }

  function markWorldSeen(ids, body, focusKey) {
    var st = cacheFor('world-observation');
    if (!st.data || st.actionBusy) return;
    focusKey = focusKey || 'notify-bulk';
    ids = ids.filter(Boolean);
    if (!ids.length) return;
    var snapshot = {
      data: Object.assign({}, st.data, { items: (st.data.items || []).slice() }),
      nextOffset: st.nextOffset
    };
    var seen = {};
    ids.forEach(function (id) { seen[id] = true; });
    var before = snapshot.data.items.length;
    st.data.items = snapshot.data.items.filter(function (item) { return !seen[item.id]; });
    var removed = before - st.data.items.length;
    if (!removed) return;
    st.data.unread = Math.max(0, Number(snapshot.data.unread) - removed);
    st.data.has_more = st.data.items.length < st.data.unread;
    st.nextOffset = st.data.items.length;
    st.actionBusy = true;
    st.actionScope = 'shown';
    st.error = null;
    setBadge('world-observation', st.data.unread, 'World Observation', 'unread');
    paintWorld(body, st, focusKey);
    announce(removed + ' marked seen · ' + st.data.unread + ' still unread');

    postJSON('/wos/api/notifications/seen', { ids: ids }).then(function (feed) {
      st.actionBusy = false;
      st.actionScope = null;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      st.data = mergeWorldFeed(st.data, feed, 'refresh');
      st.nextOffset = st.data.items.length;
      st.at = Date.now();
      st.error = null;
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      announce(removed + ' marked seen · ' + (feed.unread || 0) + ' still unread');
      paintWorld(body, st, focusKey);
      if (!st.data.items.length && feed.unread) renderWorldObservation(body, { refresh: true });
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionScope = null;
      st.data = snapshot.data;
      st.nextOffset = snapshot.nextOffset;
      st.error = err;
      setBadge('world-observation', snapshot.data.unread, 'World Observation', 'unread');
      paintWorld(body, st, focusKey);
      announce('Could not mark seen. Nothing changed.');
    });
  }

  function markWorldAllSeen(body, focusKey) {
    var st = cacheFor('world-observation');
    if (!st.data || st.actionBusy) return;
    focusKey = focusKey || 'notify-bulk-all';
    var snapshot = {
      data: Object.assign({}, st.data, { items: (st.data.items || []).slice() }),
      nextOffset: st.nextOffset
    };
    var removed = Number(snapshot.data.unread) || 0;
    if (!removed) return;
    st.data.items = [];
    st.data.unread = 0;
    st.data.has_more = false;
    st.nextOffset = 0;
    st.actionBusy = true;
    st.actionScope = 'all';
    st.error = null;
    setBadge('world-observation', 0, 'World Observation', 'unread');
    paintWorld(body, st, focusKey);
    announce(removed + ' marked seen · 0 still unread');
    postJSON('/wos/api/notifications/seen', { all: true }).then(function (feed) {
      st.actionBusy = false;
      st.actionScope = null;
      if (!feed || !Array.isArray(feed.items)) throw new Error('malformed feed');
      st.data = mergeWorldFeed(null, feed, 'refresh');
      st.nextOffset = st.data.items.length;
      st.at = Date.now();
      st.error = null;
      setBadge('world-observation', feed.unread || 0, 'World Observation', 'unread');
      announce(removed + ' marked seen · ' + (feed.unread || 0) + ' still unread');
      paintWorld(body, st, focusKey);
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionScope = null;
      st.data = snapshot.data;
      st.nextOffset = snapshot.nextOffset;
      st.error = err;
      setBadge('world-observation', snapshot.data.unread, 'World Observation', 'unread');
      paintWorld(body, st, focusKey);
      announce('Could not mark seen. Nothing changed.');
    });
  }

  /* ── work session ───────────────────────────────────── */
  var WORK_TARGET_MS = 3600 * 1000;

  function workDurationMs(s) {
    if (!s || !s.started_at) return 0;
    var start = Date.parse(s.started_at);
    if (isNaN(start)) return 0;
    var end;
    if (s.status === 'paused' && s.paused_at) {
      end = Date.parse(s.paused_at);
      if (isNaN(end)) end = Date.now();
    } else if (s.ended_at) {
      end = Date.parse(s.ended_at);
      if (isNaN(end)) end = Date.now();
    } else {
      end = Date.now();
    }
    return Math.max(0, end - start - (Number(s.paused_ms) || 0));
  }

  function workElapsedMs(ms) {
    var sec = Math.floor(Math.max(0, ms || 0) / 1000);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return pad(h) + ':' + pad(m) + ':' + pad(x);
  }

  function workTime24(iso) {
    var d = new Date(iso || '');
    if (isNaN(d.getTime())) return '--:--:--';
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function workTitle(s) {
    if (!s) return '';
    return String(s.title || s.description || '').trim();
  }

  function workActionIds(s) {
    if (!s) return [];
    if (Array.isArray(s.action_ids)) return s.action_ids.map(String);
    if (s.action_id) return [String(s.action_id)];
    return [];
  }

  function workActionLabel(a) {
    if (!a) return '';
    return (a.record_id || a.id);
  }

  function workActionMeta(a) {
    if (!a) return '';
    var strategic = a.strategic || {};
    return [a.kind, strategic.project, strategic.objective].filter(Boolean).join(' · ');
  }

  function workActionMatches(a, query) {
    var q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    var strategic = (a && a.strategic) || {};
    var hay = [a.id, a.record_id, a.kind, strategic.project, strategic.objective, a.title]
      .filter(Boolean).join(' ').toLowerCase();
    var terms = q.split(/\s+/);
    for (var i = 0; i < terms.length; i += 1) {
      if (hay.indexOf(terms[i]) === -1) return false;
    }
    return true;
  }

  function sameStringList(a, b) {
    if (!a || !b || a.length !== b.length) return false;
    for (var i = 0; i < a.length; i += 1) if (String(a[i]) !== String(b[i])) return false;
    return true;
  }

  function workStateOf(st) {
    if (!st.data) return st.error ? 'error' : 'loading';
    var active = st.data.active;
    if (active) return active.status === 'paused' ? 'paused' : 'running';
    return 'new';
  }

  function workTimelineSnapshot(st) {
    var s = st.data && st.data.active;
    var ms = s ? workDurationMs(s) : 0;
    var startIso, endIso;
    if (s && s.started_at) {
      startIso = s.started_at;
      if (s.status === 'paused' && s.paused_at) endIso = s.paused_at;
      else if (s.ended_at) endIso = s.ended_at;
      else endIso = new Date().toISOString();
    } else {
      if (!st.newStartedAt) st.newStartedAt = Date.now();
      startIso = endIso = new Date(st.newStartedAt).toISOString();
    }
    return {
      ms: ms,
      startIso: startIso,
      endIso: endIso,
      pct: Math.min(Math.max(ms / WORK_TARGET_MS * 100, 0), 100)
    };
  }

  function updateWorkTimeline(body, st) {
    var startEl = body.querySelector('#wsRangeStart');
    if (!startEl) return;
    var time = workTimelineSnapshot(st);
    var endEl = body.querySelector('#wsRangeEnd');
    var elapsedEl = body.querySelector('#wsElapsed');
    var fillEl = body.querySelector('#wsRailFill');
    var headEl = body.querySelector('#wsRailHead');
    if (startEl) startEl.textContent = clock(time.startIso) || '—';
    if (endEl) endEl.textContent = clock(time.endIso) || '—';
    if (elapsedEl) elapsedEl.textContent = workElapsedMs(time.ms);
    if (fillEl) fillEl.style.width = time.pct + '%';
    if (headEl) headEl.style.left = time.pct + '%';
  }

  function workLogMessage(e) {
    var event = e && e.event;
    if (event === 'started') return 'Started';
    if (event === 'paused') return 'Paused';
    if (event === 'resumed') return 'Resumed';
    if (event === 'stopped') return 'Stopped';
    if (event === 'created') return 'Session created';
    if (event === 'restarted') return 'Restarted' + (e.from ? ' · ' + e.from : '');
    if (event === 'edited') {
      var fields = Array.isArray(e.fields) ? e.fields : [];
      var labels = fields.map(function (f) {
        if (f === 'action_ids') return 'subject actions';
        if (f === 'description') return 'title';
        return f;
      });
      return 'Edited' + (labels.length ? ' · ' + labels.join(', ') : '');
    }
    return String(event || 'Event');
  }

  function workLogEntries(st) {
    var s = st.data && st.data.active;
    if (s) {
      var entries = (Array.isArray(s.bitacora) && s.bitacora.length)
        ? s.bitacora
        : (s.started_at ? [{ at: s.started_at, event: 'started' }] : []);
      return entries.map(function (e) {
        return { at: e.at || new Date().toISOString(), msg: workLogMessage(e) };
      });
    }
    if (!st.newStartedAt) st.newStartedAt = Date.now();
    return [{ at: new Date(st.newStartedAt).toISOString(), msg: 'Session created' }];
  }

  function workLogMarkup(st) {
    return workLogEntries(st).map(function (e) {
      return '<div class="mm-ws-log-row">' +
        '<span class="mm-ws-log-time">' + esc(workTime24(e.at)) + '</span>' +
        '<span class="mm-ws-log-node" aria-hidden="true"></span>' +
        '<span class="mm-ws-log-msg">' + esc(e.msg) + '</span>' +
      '</div>';
    }).join('');
  }

  function workComboChips(actions, selected) {
    var byId = {};
    (actions || []).forEach(function (a) { if (a && a.id) byId[String(a.id)] = a; });
    return selected.map(function (id) {
      id = String(id);
      var a = byId[id];
      var label = a ? workActionLabel(a) : id;
      return '<span class="mm-ws-chip" data-ws-chip="' + esc(id) + '">' +
        '<span class="mm-ws-chip-label">' + esc(label) + '</span>' +
        '<button class="mm-ws-chip-remove" type="button" data-ws-chip-remove="' + esc(id) +
          '" aria-label="Remove ' + esc(label) + '" title="Remove">×</button>' +
      '</span>';
    }).join('');
  }

  function workCurrentSuggestions(st) {
    var actions = (st.data && st.data.actions) || [];
    var selected = ((st.form && st.form.actions) || []).map(String);
    var q = (st.actionQuery || '').trim().toLowerCase();
    return actions.filter(function (a) {
      return a && a.id && selected.indexOf(String(a.id)) === -1 && workActionMatches(a, q);
    });
  }

  function renderWorkCombo(body, st) {
    var chipsEl = body.querySelector('#wsChips');
    var countEl = body.querySelector('#wsActionCount');
    var input = body.querySelector('#wsActionSearch');
    var list = body.querySelector('#wsActionList');
    if (!chipsEl || !countEl || !input || !list) return;
    var selected = ((st.form && st.form.actions) || []).map(String);
    var actions = (st.data && st.data.actions) || [];
    chipsEl.innerHTML = workComboChips(actions, selected);
    countEl.textContent = selected.length + ' selected';
    if (input.value !== (st.actionQuery || '')) input.value = st.actionQuery || '';
    var q = (st.actionQuery || '').trim();
    var suggestions = workCurrentSuggestions(st);
    if (!st.comboOpen || (!suggestions.length && !q)) {
      list.hidden = true;
      list.innerHTML = '';
      input.setAttribute('aria-expanded', 'false');
      input.removeAttribute('aria-activedescendant');
      return;
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
    if (!suggestions.length) {
      list.innerHTML = '<li class="mm-ws-option mm-ws-option-empty" role="option" aria-disabled="true">No matching actions</li>';
      input.removeAttribute('aria-activedescendant');
      return;
    }
    var idx = Math.max(0, Math.min(Number(st.comboActive) || 0, suggestions.length - 1));
    st.comboActive = idx;
    list.innerHTML = suggestions.map(function (a, i) {
      var id = String(a.id);
      var meta = workActionMeta(a);
      return '<li class="mm-ws-option' + (i === idx ? ' is-active' : '') + '"' +
        ' id="ws-opt-' + esc(id) + '" role="option" aria-selected="' + (i === idx ? 'true' : 'false') + '"' +
        ' data-ws-option="' + esc(id) + '">' +
        '<span class="mm-ws-opt-body">' +
          '<span class="mm-ws-opt-id">' + esc(workActionLabel(a)) + '</span>' +
          (meta ? '<span class="mm-ws-opt-type">' + esc(meta) + '</span>' : '') +
        '</span>' +
        '<span class="mm-ws-opt-add" aria-hidden="true">+</span>' +
      '</li>';
    }).join('');
    input.setAttribute('aria-activedescendant', 'ws-opt-' + suggestions[idx].id);
  }

  function stopWorkTick() {
    if (workTick) { clearInterval(workTick); workTick = null; }
  }

  function startWorkTick(st, body) {
    stopWorkTick();
    var active = st.data && st.data.active;
    if (!active || active.status !== 'active' || !active.started_at) return;
    workTick = setInterval(function () {
      if (current !== 'work-session') { stopWorkTick(); return; }
      var cur = st.data && st.data.active;
      if (!cur || cur.status !== 'active') { stopWorkTick(); return; }
      updateWorkTimeline(body, st);
    }, 1000);
  }

  function renderWorkSession(body, opts) {
    opts = opts || {};
    var st = cacheFor('work-session');
    paintWorkSession(body, st);
    if (opts.refresh === false || st.loading || st.actionBusy) return;
    st.loading = true;
    st.error = null;
    st.errorText = null;
    paintWorkSession(body, st);
    var seq = ++st.seq;
    Promise.all([
      getJSON('/aoos/api/sessions/active'),
      getJSON('/aoos/api/actions').catch(function () { return []; })
    ]).then(function (res) {
      if (seq !== st.seq) return;
      var activeData = res[0], actions = res[1];
      var active = (activeData && activeData.id) ? activeData : null;
      st.loading = false;
      st.data = { active: active, actions: Array.isArray(actions) ? actions : [] };
      if (!active && !st.newStartedAt) st.newStartedAt = Date.now();
      st.at = Date.now();
      st.error = null;
      st.errorText = null;
      paintWorkSession(body, st);
    }).catch(function (err) {
      if (seq !== st.seq) return;
      st.loading = false;
      st.error = err;
      paintWorkSession(body, st);
    });
  }

  function captureWorkForm(body, st) {
    if (!st.form) st.form = { title: '', actions: [] };
    if (!Array.isArray(st.form.actions)) st.form.actions = [];
    var titleEl = body.querySelector('#wsTitle');
    if (titleEl) st.form.title = titleEl.value;
    return st.form;
  }

  function clearWorkError(st) {
    st.error = null;
    st.errorText = null;
  }

  function clearWorkSaveTimer(st) {
    if (st.saveTimer) {
      clearTimeout(st.saveTimer);
      st.saveTimer = null;
    }
  }

  function scheduleWorkSave(body, st, delay) {
    if (!st || !st.data || !st.data.active) return;
    clearWorkSaveTimer(st);
    st.saveTimer = setTimeout(function () {
      st.saveTimer = null;
      saveWorkSession(body, st);
    }, delay == null ? 450 : delay);
  }

  function saveWorkSession(body, st) {
    st = st || cacheFor('work-session');
    if (!st.data || !st.data.active || !st.formDirty) return Promise.resolve();
    if (st.actionBusy) {
      scheduleWorkSave(body, st, 250);
      return Promise.resolve();
    }
    var active = st.data.active;
    var form = captureWorkForm(body, st);
    var title = (form.title || '').trim();
    var actions = (form.actions || []).slice();
    var rev = st.formRev;
    clearWorkError(st);
    return putJSON('/aoos/api/sessions/' + encodeURIComponent(active.id), {
      title: title, action_ids: actions
    }).then(function (updated) {
      if (!updated || !updated.id) throw new Error('malformed session');
      if (!st.data || !st.data.active || st.data.active.id !== active.id) return;
      var cur = st.data.active;
      var merged = Object.assign({}, cur, {
        title: updated.title,
        description: updated.description,
        action_ids: updated.action_ids,
        action_id: updated.action_id
      });
      if (cur.status === updated.status) merged.bitacora = updated.bitacora;
      st.data.active = merged;
      if (st.formRev === rev) {
        st.formDirty = false;
        st.form = { title: workTitle(merged), actions: workActionIds(merged) };
      } else {
        scheduleWorkSave(body, st, 200);
      }
      paintWorkSession(body, st);
    }).catch(function (err) {
      if (!st.data || !st.data.active || st.data.active.id !== active.id) return;
      st.error = err;
      st.errorText = 'Could not save changes.';
      st.formDirty = true;
      paintWorkSession(body, st);
      announce('Could not save changes.');
    });
  }

  function paintWorkSession(body, st, focusOverride) {
    var focus = focusOverride || focusKeyOf(body);
    var state = workStateOf(st);
    st.uiState = state;
    captureWorkForm(body, st);
    var data = st.data;
    var active = data ? data.active : null;
    var key = active ? 'session:' + active.id : 'idle';
    var seedTitle = active ? workTitle(active) : '';
    var seedActions = active ? workActionIds(active) : [];
    if (st.formForKey !== key) {
      st.form = { title: seedTitle, actions: seedActions };
      st.formForKey = key;
      st.formDirty = false;
      st.actionQuery = '';
      st.comboOpen = false;
      st.comboActive = 0;
    } else if (!st.formDirty) {
      if (st.form.title !== seedTitle || !sameStringList(st.form.actions, seedActions)) {
        st.form = { title: seedTitle, actions: seedActions };
      }
    }
    if (!st.form) st.form = { title: '', actions: [] };
    if (!Array.isArray(st.form.actions)) st.form.actions = [];
    if (typeof st.actionQuery !== 'string') st.actionQuery = '';

    var statusLabels = { loading: 'Loading', error: 'Error', new: 'New', running: 'Active', paused: 'Paused' };
    if (current === 'work-session') {
      if (!data && st.error) setPanelStatus('error', 'Error');
      else if (!data) setPanelStatus('loading', 'Loading');
      else if (st.loading) setPanelStatus('loading', 'Updating…');
      else setPanelStatus(state, statusLabels[state] || state);
    }

    var html = '';
    var busy = !!st.actionBusy;
    var kind = st.actionKind;
    var dis = busy ? ' aria-disabled="true"' : '';

    if (state === 'loading') {
      html = skeletonMarkup();
    } else if (state === 'error') {
      html = errorMarkup('AOOS is not reporting.', 'ws-retry');
    } else {
      var entries = workLogEntries(st);
      var selected = (st.form.actions || []).map(String);
      var primaryIcon = state === 'running' ? 'pause' : 'play';
      var primaryLabel = state === 'running'
        ? (busy && kind === 'pause' ? 'Pausing…' : 'Pause')
        : state === 'paused'
          ? (busy && kind === 'resume' ? 'Resuming…' : 'Resume')
          : (busy && kind === 'start' ? 'Starting…' : 'Start');
      html += '<div class="mm-ws' + (state === 'paused' ? ' is-paused' : '') + '">' +
        '<input id="wsTitle" class="mm-ws-title" type="text" autocomplete="off" spellcheck="false"' +
          ' placeholder="Session title" aria-label="Session title" value="' + esc(st.form.title) + '" data-focus-key="ws-title">' +
        '<section class="mm-ws-timeline" aria-label="Session timeline">' +
          '<div class="mm-ws-mini-top">' +
            '<span id="wsRangeStart">—</span>' +
            '<span class="mm-ws-elapsed" id="wsElapsed">00:00:00</span>' +
            '<span id="wsRangeEnd">—</span>' +
          '</div>' +
          '<div class="mm-ws-rail" aria-hidden="true">' +
            '<div class="mm-ws-rail-fill" id="wsRailFill"></div>' +
            '<div class="mm-ws-rail-head" id="wsRailHead"></div>' +
          '</div>' +
          '<div class="mm-ws-rail-ticks" aria-hidden="true">' +
            '<span>00:00</span><span>15m</span><span>30m</span><span>45m</span><span>60m</span>' +
          '</div>' +
        '</section>' +
        '<section class="mm-ws-actions-section" aria-label="Subject actions">' +
          '<div class="mm-ws-sec-head">' +
            '<span class="mm-ws-sec-label" id="wsActionLabel">Subject Action</span>' +
            '<span class="mm-ws-sec-count" id="wsActionCount">' + selected.length + ' selected</span>' +
          '</div>' +
          '<div class="mm-ws-combo" id="wsCombo">' +
            '<div class="mm-ws-combo-field" id="wsComboField">' +
              '<span class="mm-ws-chips" id="wsChips"></span>' +
              '<input class="mm-ws-combo-input" id="wsActionSearch" type="text" placeholder="Add action…"' +
                ' autocomplete="off" spellcheck="false" role="combobox" aria-expanded="false"' +
                ' aria-controls="wsActionList" aria-autocomplete="list"' +
                ' aria-label="Search and select subject actions" data-focus-key="ws-action-search"' +
                ' value="' + esc(st.actionQuery || '') + '">' +
            '</div>' +
            '<ul class="mm-ws-dropdown" id="wsActionList" role="listbox" hidden></ul>' +
          '</div>' +
        '</section>' +
        '<section class="mm-ws-log-section" aria-label="Session log">' +
          '<div class="mm-ws-sec-head">' +
            '<span class="mm-ws-sec-label">Session log</span>' +
            '<span class="mm-ws-sec-count">' + entries.length + ' ' + (entries.length === 1 ? 'entry' : 'entries') + '</span>' +
          '</div>' +
          '<div class="mm-ws-log" id="wsLog" role="log" aria-live="polite">' + workLogMarkup(st) + '</div>' +
        '</section>' +
        '<div class="mm-ws-footer">' +
          '<button class="mm-btn mm-btn-quiet mm-ws-icon-btn" type="button" data-ws-new data-focus-key="ws-new"' + dis +
            ' aria-label="' + esc(busy && kind === 'new' ? 'Starting new session' : 'New session') +
            '" title="' + esc(busy && kind === 'new' ? 'Starting…' : 'New session') + '">' +
            icon('plus', 16) +
          '</button>' +
          '<button class="mm-btn mm-ws-icon-btn" type="button" data-ws-primary data-focus-key="ws-primary"' + dis +
            ' aria-label="' + esc(primaryLabel.replace('…', '') + ' session') + '" title="' + esc(primaryLabel.replace('…', '') + ' session') + '">' +
            icon(primaryIcon, 16) +
          '</button>' +
        '</div>' +
      '</div>';
      if (st.error) html += errorMarkup(st.errorText || 'Could not update the session.', 'ws-retry');
    }
    paint(body, html, st, focus, '#wsTitle, [data-ws-primary], [data-ws-new], [data-retry]');
    if (state !== 'loading' && state !== 'error') {
      updateWorkTimeline(body, st);
      renderWorkCombo(body, st);
      var logEl = body.querySelector('#wsLog');
      if (logEl) logEl.scrollTop = logEl.scrollHeight;
    }
    startWorkTick(st, body);
  }

  function selectWorkAction(body, st, id) {
    if (st.actionBusy) return;
    id = String(id);
    if (!st.form) st.form = { title: '', actions: [] };
    if (!Array.isArray(st.form.actions)) st.form.actions = [];
    var actions = st.form.actions.map(String);
    if (actions.indexOf(id) === -1) {
      actions.push(id);
      st.form.actions = actions;
      st.formDirty = true;
      st.formRev = (st.formRev || 0) + 1;
    }
    st.actionQuery = '';
    st.comboOpen = true;
    st.comboActive = 0;
    renderWorkCombo(body, st);
    var input = body.querySelector('#wsActionSearch');
    if (input) input.focus({ preventScroll: true });
    scheduleWorkSave(body, st);
  }

  function removeWorkAction(body, st, id) {
    if (st.actionBusy) return;
    id = String(id);
    if (!st.form) st.form = { title: '', actions: [] };
    if (!Array.isArray(st.form.actions)) st.form.actions = [];
    var next = st.form.actions.map(String).filter(function (a) { return a !== id; });
    if (next.length === st.form.actions.length) return;
    st.form.actions = next;
    st.formDirty = true;
    st.formRev = (st.formRev || 0) + 1;
    renderWorkCombo(body, st);
    scheduleWorkSave(body, st);
  }

  function newWorkSession(body) {
    var st = cacheFor('work-session');
    if (st.actionBusy) return;
    clearWorkSaveTimer(st);
    var active = st.data && st.data.active;
    if (!active) {
      st.form = { title: '', actions: [] };
      st.formForKey = null;
      st.formDirty = false;
      st.actionQuery = '';
      st.comboOpen = false;
      st.comboActive = 0;
      st.newStartedAt = Date.now();
      clearWorkError(st);
      paintWorkSession(body, st, 'ws-title');
      return;
    }
    var form = captureWorkForm(body, st);
    var title = (form.title || '').trim();
    var actions = (form.actions || []).slice();
    st.actionBusy = true;
    st.actionKind = 'new';
    clearWorkError(st);
    paintWorkSession(body, st, 'ws-new');
    putJSON('/aoos/api/sessions/' + encodeURIComponent(active.id), {
      title: title, action_ids: actions
    }).then(function () {
      return postJSON('/aoos/api/sessions/stop', { title: title, description: title });
    }).then(function () {
      st.actionBusy = false;
      st.actionKind = null;
      if (st.data) st.data.active = null;
      st.form = { title: '', actions: [] };
      st.formForKey = null;
      st.formDirty = false;
      st.actionQuery = '';
      st.comboOpen = false;
      st.comboActive = 0;
      st.newStartedAt = Date.now();
      clearWorkError(st);
      paintWorkSession(body, st, 'ws-title');
      announce('Ready for a new work session');
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionKind = null;
      if (st.data && st.data.active && st.data.active.id === active.id) {
        st.data.active = Object.assign({}, st.data.active, {
          title: title, description: title, action_ids: actions, action_id: actions[0] || null
        });
        st.formForKey = null;
        st.formDirty = false;
      }
      st.error = err;
      st.errorText = 'Could not start a new session. Nothing changed.';
      paintWorkSession(body, st, 'ws-new');
      announce('Could not start a new session. Nothing changed.');
    });
  }

  function startWorkSession(body) {
    var st = cacheFor('work-session');
    if (st.actionBusy) return;
    var form = captureWorkForm(body, st);
    var title = (form.title || '').trim();
    var actions = (form.actions || []).slice();
    clearWorkSaveTimer(st);
    st.actionBusy = true;
    st.actionKind = 'start';
    clearWorkError(st);
    paintWorkSession(body, st, 'ws-primary');
    postJSON('/aoos/api/sessions/start', {
      title: title, description: title, action_id: actions[0] || null, action_ids: actions
    }).then(function (session) {
      if (!session || !session.id) throw new Error('malformed session');
      st.actionBusy = false;
      st.actionKind = null;
      clearWorkError(st);
      if (!st.data) st.data = { active: null, actions: [] };
      st.data.active = session;
      st.newStartedAt = null;
      st.at = Date.now();
      st.formForKey = null;
      st.formDirty = false;
      st.actionQuery = '';
      st.comboOpen = false;
      st.comboActive = 0;
      paintWorkSession(body, st, 'ws-primary');
      announce('Work session started');
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionKind = null;
      st.error = err;
      paintWorkSession(body, st, 'ws-primary');
      announce('Could not start the session. Nothing changed.');
    });
  }

  function pauseWorkSession(body) {
    var st = cacheFor('work-session');
    if (st.actionBusy || !st.data || !st.data.active || st.data.active.status !== 'active') return;
    var active = st.data.active;
    st.actionBusy = true;
    st.actionKind = 'pause';
    clearWorkError(st);
    paintWorkSession(body, st, 'ws-primary');
    postJSON('/aoos/api/sessions/' + encodeURIComponent(active.id) + '/pause', {}).then(function (updated) {
      if (!updated || !updated.id) throw new Error('malformed session');
      st.actionBusy = false;
      st.actionKind = null;
      st.data.active = updated;
      st.at = Date.now();
      clearWorkError(st);
      paintWorkSession(body, st, 'ws-primary');
      announce('Work session paused');
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionKind = null;
      st.data.active = active;
      st.error = err;
      paintWorkSession(body, st, 'ws-primary');
      announce('Could not pause the session. Nothing changed.');
    });
  }

  function resumeWorkSession(body) {
    var st = cacheFor('work-session');
    if (st.actionBusy || !st.data || !st.data.active || st.data.active.status !== 'paused') return;
    var active = st.data.active;
    st.actionBusy = true;
    st.actionKind = 'resume';
    clearWorkError(st);
    paintWorkSession(body, st, 'ws-primary');
    postJSON('/aoos/api/sessions/' + encodeURIComponent(active.id) + '/resume', {}).then(function (updated) {
      if (!updated || !updated.id) throw new Error('malformed session');
      st.actionBusy = false;
      st.actionKind = null;
      st.data.active = updated;
      st.at = Date.now();
      clearWorkError(st);
      paintWorkSession(body, st, 'ws-primary');
      announce('Work session resumed');
    }).catch(function (err) {
      st.actionBusy = false;
      st.actionKind = null;
      st.data.active = active;
      st.error = err;
      paintWorkSession(body, st, 'ws-primary');
      announce('Could not resume the session. Nothing changed.');
    });
  }

  function onWorkSessionClick(e, body) {
    var chipRemove = e.target.closest('[data-ws-chip-remove]');
    if (chipRemove) {
      removeWorkAction(body, cacheFor('work-session'), chipRemove.getAttribute('data-ws-chip-remove'));
      return;
    }
    var option = e.target.closest('[data-ws-option]');
    if (option) {
      var stOpt = cacheFor('work-session');
      selectWorkAction(body, stOpt, option.getAttribute('data-ws-option'));
      return;
    }
    if (e.target.closest('[data-ws-new]')) { newWorkSession(body); return; }
    if (e.target.closest('[data-ws-primary]')) {
      var st = cacheFor('work-session');
      var state = workStateOf(st);
      if (state === 'running') pauseWorkSession(body);
      else if (state === 'paused') resumeWorkSession(body);
      else startWorkSession(body);
      return;
    }
    if (e.target.closest('[data-retry]')) {
      var rst = cacheFor('work-session');
      clearWorkError(rst);
      renderWorkSession(body, { refresh: true });
    }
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
    if (current === 'status') {
      if (!st.data && st.error) setPanelStatus('error', 'Error');
      else if (!st.data) setPanelStatus('loading', 'Loading');
      else if (st.loading) setPanelStatus('loading', 'Updating…');
      else if (st.data.length > 0) setPanelStatus('error', st.data.length + ' open');
      else setPanelStatus('completed', 'All clear');
    }
    var focus = focusOverride || focusKeyOf(body);
    var list = st.data;
    var html = '';
    if (list) {
      var shown = list.slice(0, 8);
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
            '</div>' +
            '<div class="mm-row-foot">' +
              '<div class="mm-row-meta">' + meta + '</div>' +
              '<button class="mm-seen" type="button" data-ack-incident="' + esc(i.id) +
                '" data-focus-key="incident-ack-' + esc(i.id) +
                '" aria-label="Acknowledge: ' + esc(title) +
                '" title="Acknowledge">' + icon('check', 12) + '</button>' +
            '</div>' +
            '</div>';
        }).join('') + '</div>' +
          '<div class="mm-notify-actions">' +
            '<button class="mm-btn" type="button" data-ack-shown data-focus-key="status-bulk"' +
              (st.actionBusy ? ' aria-disabled="true"' : '') + '>' +
              (st.actionBusy ? 'Acknowledging…' : 'Acknowledge ' + shown.length + ' shown') +
            '</button>' +
          '</div>';
      }
      if (st.error) html += errorMarkup('Could not update cluster status.', 'status-retry');
    } else if (st.error) {
      html = errorMarkup('ACMS is not reporting.', 'status-retry');
    } else {
      html = skeletonMarkup();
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
    if (current === 'actions') {
      if (!st.data && st.error) setPanelStatus('error', 'Error');
      else if (!st.data) setPanelStatus('loading', 'Loading');
      else if (st.loading) setPanelStatus('loading', 'Updating…');
      else setPanelStatus(null);
    }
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
      if (st.error) html += errorMarkup('Could not update actions.', 'actions-retry');
    } else if (st.error) {
      html = errorMarkup('AOOS is not reporting.', 'actions-retry');
    } else {
      html = skeletonMarkup();
    }
    paint(body, html, st, focus, '[data-retry]');
  }

  /* ── capture ─────────────────────────────────────────── */
  var CAPTURE_TYPES = ['Idea','Goal','Decision','Task','Project','Event','Observation','Hypothesis','Question','Principle','Reference','Lesson','Meeting','Procedure','Commitment','Constraint','Resource','Opportunity','Action','Reading','Writing','Listening','Watching','Learning','None'];

  function renderCapture(body) {
    body.innerHTML =
      '<form class="mm-capture">' +
        '<div class="mm-capture-field">' +
          '<label for="mmCaptureTitle">Title</label>' +
          '<input id="mmCaptureTitle" type="text" autocomplete="off" placeholder="A title…">' +
        '</div>' +
        '<div class="mm-capture-field">' +
          '<label for="mmCaptureType">Type</label>' +
          '<select id="mmCaptureType">' +
            CAPTURE_TYPES.map(function (t) {
              return '<option' + (t === 'Idea' ? ' selected' : '') + '>' + esc(t) + '</option>';
            }).join('') +
          '</select>' +
        '</div>' +
        '<div class="mm-capture-field">' +
          '<label for="mmCaptureDetails">Details</label>' +
          '<textarea id="mmCaptureDetails" rows="4" placeholder="Details…"></textarea>' +
        '</div>' +
        '<div class="mm-capture-bar">' +
          '<span class="mm-capture-state" role="status" aria-live="polite"></span>' +
          '<button class="mm-btn" type="submit" data-focus-key="capture-save">Save</button>' +
        '</div>' +
      '</form>';

    var form = body.querySelector('form');
    var title = body.querySelector('#mmCaptureTitle');
    var type = body.querySelector('#mmCaptureType');
    var details = body.querySelector('#mmCaptureDetails');
    var state = body.querySelector('.mm-capture-state');
    var button = body.querySelector('button[type="submit"]');
    var saving = false;

    /* Capture has no list to refresh; keep the draft across panel switches. */
    body._refresh = function () {};

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (saving) return;
      var value = title.value.trim();
      if (!value) { title.focus(); return; }
      saving = true;
      state.textContent = 'Saving…';
      state.classList.remove('is-error');
      form.setAttribute('aria-busy', 'true');
      button.setAttribute('aria-disabled', 'true');
      button.textContent = 'Saving…';
      postJSON('/mad/api/records', {
        content: value,
        record_type: type.value || 'Idea',
        detail: details.value.trim(),
        domain: 'General'
      }).then(function () {
        saving = false;
        form.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.textContent = 'Save';
        title.value = '';
        type.value = 'Idea';
        details.value = '';
        state.textContent = 'Saved';
        title.focus();
      }).catch(function () {
        saving = false;
        form.removeAttribute('aria-busy');
        button.removeAttribute('aria-disabled');
        button.textContent = 'Save';
        state.textContent = 'Not saved — retry';
        state.classList.add('is-error');
      });
    });

    form.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (form.requestSubmit) form.requestSubmit();
        else form.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    });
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
        '<span class="minimap-panel-status" id="minimapPanelStatus" role="status" hidden><span class="minimap-panel-status-dot" aria-hidden="true"></span><span class="minimap-panel-status-text"></span></span>' +
        '<button class="minimap-close" type="button" aria-label="Close mini apps">' + icon('x', 12) + '</button>' +
      '</div>' +
    '</div>' +
    '<p class="minimap-panel-lede" id="minimapPanelLede" hidden></p>' +
    '<p class="mm-live" role="status" aria-live="polite"></p>' +
    '<div class="minimap-panel-foot" id="minimapPanelFoot" hidden></div>';

  var strip = document.createElement('div');
  strip.className = 'minimap-strip';
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', 'Mini apps');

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
    if (APPS.length > 3 && app === APPS[2]) {
      var rule = document.createElement('span');
      rule.className = 'minimap-rule';
      rule.setAttribute('aria-hidden', 'true');
      strip.appendChild(rule);
    }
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
  var panelLedeEl = panel.querySelector('#minimapPanelLede');
  var panelStatusEl = panel.querySelector('#minimapPanelStatus');
  var panelFootEl = panel.querySelector('#minimapPanelFoot');
  function setFootActions(html) {
    var host = panelFootEl.querySelector('#minimapFootActions');
    if (!host) return;
    var active = document.activeElement;
    var key = active && host.contains(active) ? active.getAttribute('data-focus-key') : null;
    host.innerHTML = html || '';
    if (key) {
      var next = host.querySelector('[data-focus-key="' + key + '"]');
      if (next) next.focus({ preventScroll: true });
    }
  }

  var lastFooterClear = -1;
  function updateFooterClear() {
    if (!panel || panel.hidden) return;
    var foot = document.querySelector('footer');
    var clear = 0;
    if (foot) {
      var r = foot.getBoundingClientRect();
      if (r.height > 0 && r.top < window.innerHeight && r.bottom > 0) {
        clear = Math.max(0, Math.round(window.innerHeight - r.top));
      }
    }
    if (clear !== lastFooterClear) {
      lastFooterClear = clear;
      panel.style.setProperty('--mm-footer-clear', clear + 'px');
    }
  }
  window.addEventListener('resize', updateFooterClear, { passive: true });
  document.addEventListener('scroll', updateFooterClear, { passive: true, capture: true });
  var closeBtn = panel.querySelector('.minimap-close');
  liveEl = panel.querySelector('.mm-live');
  closeBtn.addEventListener('click', close);
  panelFootEl.addEventListener('click', function (e) {
    if (current === 'world-observation' && bodies['world-observation']) {
      onWorldClick(e, bodies['world-observation']);
    }
  });

  /* ── state, cache, focus ─────────────────────────────── */
  function bodyFor(app) {
    if (!bodies[app.id]) {
      var el = document.createElement('div');
      el.className = 'minimap-panel-body';
      el.dataset.app = app.id;
      el.hidden = true;
      panel.insertBefore(el, panelFootEl);
      bodies[app.id] = el;
      el.addEventListener('click', function (e) {
        if (app.id === 'world-observation') onWorldClick(e, el);
        else if (app.id === 'status') onStatusClick(e, el);
        else if (app.id === 'work-session') onWorkSessionClick(e, el);
        else if (e.target.closest('[data-retry]')) app.render(el, { refresh: true });
      });
      if (app.id === 'world-observation') {
        if (window.IntersectionObserver) {
          el._worldObserver = new IntersectionObserver(function (entries) {
            for (var i = 0; i < entries.length; i += 1) {
              if (entries[i].isIntersecting) {
                loadWorldMore(el);
                break;
              }
            }
          }, { root: el, rootMargin: '120px 0px' });
        }
        el.addEventListener('scroll', function () {
          if (current !== 'world-observation') return;
          if (el.scrollTop + el.clientHeight >= el.scrollHeight - 96) loadWorldMore(el);
        });
      }
      if (app.id === 'work-session') {
        el.addEventListener('input', function (e) {
          if (!e.target) return;
          var st = cacheFor('work-session');
          if (!st.form) st.form = { title: '', actions: [] };
          if (!Array.isArray(st.form.actions)) st.form.actions = [];
          if (e.target.id === 'wsTitle') {
            st.form.title = e.target.value;
            st.formDirty = true;
            st.formRev = (st.formRev || 0) + 1;
            scheduleWorkSave(el, st);
          } else if (e.target.id === 'wsActionSearch') {
            st.actionQuery = e.target.value;
            st.comboOpen = true;
            st.comboActive = 0;
            renderWorkCombo(el, st);
          }
        });
        el.addEventListener('focusin', function (e) {
          if (!e.target || e.target.id !== 'wsActionSearch') return;
          var st = cacheFor('work-session');
          st.comboOpen = true;
          st.comboActive = 0;
          renderWorkCombo(el, st);
        });
        el.addEventListener('mousedown', function (e) {
          if (e.target.closest('#wsActionList')) {
            e.preventDefault();
            return;
          }
          if (e.target.closest('[data-ws-chip-remove]')) return;
          var field = e.target.closest('#wsComboField');
          if (field && e.target.id === 'wsActionSearch') {
            var stOpen = cacheFor('work-session');
            if (!stOpen.comboOpen) {
              stOpen.comboOpen = true;
              stOpen.comboActive = 0;
              renderWorkCombo(el, stOpen);
            }
            return;
          }
          if (field && e.target.id !== 'wsActionSearch') {
            e.preventDefault();
            var st = cacheFor('work-session');
            st.comboOpen = true;
            st.comboActive = 0;
            renderWorkCombo(el, st);
            var inp = el.querySelector('#wsActionSearch');
            if (inp) inp.focus({ preventScroll: true });
          }
        });
        el.addEventListener('keydown', function (e) {
          if (!e.target) return;
          var st = cacheFor('work-session');
          if (e.target.id === 'wsTitle' && e.key === 'Enter') {
            e.preventDefault();
            if (st.data && st.data.active && st.formDirty) {
              clearWorkSaveTimer(st);
              saveWorkSession(el, st);
            }
            e.target.blur();
            return;
          }
          if (e.target.id !== 'wsActionSearch') return;
          var input = e.target;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!st.comboOpen) {
              st.comboOpen = true;
              st.comboActive = 0;
            }
            var up = workCurrentSuggestions(st);
            if (up.length) {
              var step = e.key === 'ArrowDown' ? 1 : -1;
              st.comboActive = ((Number(st.comboActive) || 0) + step + up.length) % up.length;
            }
            renderWorkCombo(el, st);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            var enterList = workCurrentSuggestions(st);
            if (st.comboOpen && enterList.length) {
              var idx = Math.max(0, Math.min(Number(st.comboActive) || 0, enterList.length - 1));
              selectWorkAction(el, st, enterList[idx].id);
            }
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            st.comboOpen = false;
            st.actionQuery = '';
            renderWorkCombo(el, st);
            input.blur();
          } else if (e.key === 'Backspace' && input.value === '' && st.form && st.form.actions && st.form.actions.length) {
            e.preventDefault();
            removeWorkAction(el, st, st.form.actions[st.form.actions.length - 1]);
          } else if (e.key === 'Tab') {
            st.comboOpen = false;
            renderWorkCombo(el, st);
          }
        });
      }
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
      markWorldSeen(ids, body, 'notify-bulk');
      return;
    }
    if (e.target.closest('[data-mark-all]')) {
      markWorldAllSeen(body, 'notify-bulk-all');
      return;
    }
    if (e.target.closest('[data-load-more]')) {
      st.loadMoreError = null;
      loadWorldMore(body);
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
    if (id !== 'work-session') { stopWorkTick(); setPanelStatus(null); }
    var footHtml = '<div class="mm-foot-actions" id="minimapFootActions"></div>';
    if (app.footer) {
      footHtml += '<a class="mm-foot-link" href="' + esc(app.footer.href) + '">' +
        esc(app.footer.label) + '</a>';
    }
    panelFootEl.innerHTML = footHtml;
    panelFootEl.hidden = !app.footer;
    if (panelLedeEl) {
      panelLedeEl.textContent = app.desc || '';
      panelLedeEl.hidden = !app.desc;
    }
    titleEl.textContent = app.label;
    panel.hidden = false;
    scrim.hidden = false;
    document.body.classList.add('minimap-open');
    lastFooterClear = -1;
    updateFooterClear();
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
    stopWorkTick();
    setPanelStatus(null);
    panelFootEl.hidden = true;
    panelFootEl.innerHTML = '';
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

  document.addEventListener('pointerdown', function (e) {
    if (current !== 'work-session') return;
    var st = cacheFor('work-session');
    if (!st.comboOpen) return;
    var body = bodies['work-session'];
    if (!body) return;
    var combo = body.querySelector('#wsCombo');
    if (combo && !combo.contains(e.target)) {
      st.comboOpen = false;
      renderWorkCombo(body, st);
    }
  });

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
