/* ════════════════════════════════════════════════════════════
   AGS Policy — one chapter.

   The server renders the chapter header, pager, and footer. This
   script renders the markdown body with the shared /ui/js/md.js
   renderer and builds the contents rail. It never owns navigation:
   chapter URLs are real pages.
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var dataEl = document.getElementById('agsNoteData');
  var bodyEl = document.getElementById('agsBody');
  var tocEl = document.getElementById('agsToc');
  var tocNav = document.getElementById('agsTocNav');
  if (!dataEl || !bodyEl || !window.AUTOREGIA || !AUTOREGIA.Markdown) return;

  var data;
  try { data = JSON.parse(dataEl.textContent); } catch (e) { return; }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function plainInline(s) {
    return String(s)
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function outline(body) {
    var out = [];
    var count = 0;
    var fenced = false;
    body.split('\n').forEach(function (line) {
      if (/^\s*```/.test(line)) { fenced = !fenced; return; }
      if (fenced) return;
      var m = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (!m) return;
      count++;
      var level = m[1].length;
      if (level >= 2 && level <= 3) {
        out.push({ id: 'h-' + count, text: plainInline(m[2]), level: level });
      }
    });
    return out;
  }

  var body = String(data.body || '').replace(/\r\n/g, '\n');
  var html = AUTOREGIA.Markdown.render(body);
  bodyEl.innerHTML = html;

  // The shared renderer opens every link in a new tab. Internal policy
  // links should stay in this tab; external links keep the marker.
  bodyEl.querySelectorAll('a[href]').forEach(function (a) {
    var href = a.getAttribute('href') || '';
    var legacy = href.match(/^\/ags\/notes\/\?p=policy\/([a-z0-9-]+)\.md/);
    if (legacy) a.href = '/ags/policy/' + legacy[1];
    if (a.getAttribute('href').charAt(0) === '/') {
      a.removeAttribute('target');
      a.removeAttribute('rel');
    }
  });

  var items = outline(body);
  if (items.length >= 2 && tocEl && tocNav) {
    tocEl.hidden = false;
    tocNav.innerHTML = items.map(function (h) {
      return '<a class="' + (h.level === 3 ? 'is-sub' : '') + '" href="#' + h.id + '">' +
        esc(h.text) + '</a>';
    }).join('');
    tocEl.open = window.matchMedia('(min-width: 980px)').matches;

    // Reading position: keep the contents rail in step with the heading
    // currently being read, without stealing focus.
    var links = Array.prototype.slice.call(tocNav.querySelectorAll('a'));
    var markCurrent = function (id) {
      links.forEach(function (a) {
        var on = a.getAttribute('href') === '#' + id;
        a.classList.toggle('is-current', on);
        if (on) a.setAttribute('aria-current', 'location');
        else a.removeAttribute('aria-current');
      });
    };
    var targets = links.map(function (a) {
      return document.getElementById((a.getAttribute('href') || '').slice(1));
    }).filter(Boolean);
    if (targets.length && 'IntersectionObserver' in window) {
      var visible = {};
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
        var first = targets.filter(function (el) { return visible[el.id]; })[0];
        if (first) markCurrent(first.id);
      }, { rootMargin: '-96px 0px -65% 0px', threshold: 0 });
      targets.forEach(function (el) { io.observe(el); });
      markCurrent(targets[0].id);
    }
    if (/^#h-\d+$/.test(location.hash)) {
      var activeTarget = document.getElementById(location.hash.slice(1));
      if (activeTarget) markCurrent(activeTarget.id);
    }
  } else {
    var doc = document.querySelector('.policy-doc');
    if (doc) doc.classList.add('no-toc');
  }

  if (/^#h-\d+$/.test(location.hash)) {
    var target = document.getElementById(location.hash.slice(1));
    if (target) target.scrollIntoView();
  }
})();
