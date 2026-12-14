/* ════════════════════════════════════════════════════════════
   AGS Notes — read-only navigator over the markdown corpus.

   The server owns the index and the files; this script owns the
   tree, the URL state (?p ?dir ?q), the search ranking and the
   reader. Markdown is rendered by the shared /ui/js/md.js.
   ════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var API = 'api/index';
  var RAW = 'raw/';

  var state = {
    index: null,
    byPath: {},
    byDir: {},
    current: null,
    treeQuery: '',
    rawCache: Object.create(null),
    loadToken: 0
  };

  var els = {};

  function $(id) { return document.getElementById(id); }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function encodePath(p) {
    return String(p).split('/').map(encodeURIComponent).join('/');
  }

  function decodePath(p) {
    return String(p).split('/').map(function (s) {
      try { return decodeURIComponent(s); } catch (e) { return s; }
    }).join('/');
  }

  function notify(text) {
    if (els.announce) els.announce.textContent = text;
  }

  function urlFor(params) {
    var sp = new URLSearchParams();
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (v !== undefined && v !== null && v !== '') sp.set(k, v);
    });
    var qs = sp.toString().replace(/%2F/gi, '/');
    return '/ags/notes/' + (qs ? '?' + qs : '');
  }

  /* ── corpus helpers ───────────────────────────────────── */
  function defaultPath() {
    if (state.byPath['index.md']) return 'index.md';
    return state.index && state.index.files.length ? state.index.files[0].path : null;
  }

  function dirOf(path) {
    var i = String(path).lastIndexOf('/');
    return i < 0 ? '' : path.slice(0, i);
  }

  function resolvePath(dir, rel) {
    if (!rel) return rel;
    if (rel.charAt(0) === '/') return rel.replace(/^\/+/, '');
    var segs = (dir ? dir.split('/') : []).concat(rel.split('/'));
    var out = [];
    segs.forEach(function (seg) {
      if (!seg || seg === '.') return;
      if (seg === '..') out.pop();
      else out.push(seg);
    });
    return out.join('/');
  }

  function loadRaw(path) {
    if (state.rawCache[path]) return Promise.resolve(state.rawCache[path]);
    return fetch(RAW + encodePath(path), { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) return null;
        return r.text();
      })
      .then(function (text) {
        if (text != null) state.rawCache[path] = text;
        return text;
      })
      .catch(function () { return null; });
  }

  /* ── front matter / title (mirrors notes_index.py) ────── */
  function frontMatter(text) {
    text = String(text).replace(/\r\n/g, '\n');
    if (text.slice(0, 4) !== '---\n') return { meta: {}, body: text };
    var end = text.indexOf('\n---', 4);
    if (end < 0) return { meta: {}, body: text };
    var block = text.slice(4, end);
    var body = text.slice(end + 4).replace(/^\n/, '');
    var meta = {};
    block.split('\n').forEach(function (line) {
      line = line.trim();
      if (!line || line.charAt(0) === '#' || line.indexOf(':') < 0) return;
      var i = line.indexOf(':');
      var key = line.slice(0, i).trim();
      var raw = line.slice(i + 1).trim();
      if (raw.charAt(0) === '[' && raw.slice(-1) === ']') {
        meta[key] = raw.slice(1, -1).split(',')
          .map(function (v) { return v.trim().replace(/^['"]|['"]$/g, ''); })
          .filter(Boolean);
      } else {
        meta[key] = raw.replace(/^['"]|['"]$/g, '');
      }
    });
    return { meta: meta, body: body };
  }

  function titleOf(body, fallback) {
    var lines = body.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].trim().match(/^#\s+(.+?)\s*#*\s*$/);
      if (m) return m[1].trim();
    }
    return fallback;
  }

  function stripFirstTitle(body) {
    var lines = body.split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (/^#\s+/.test(lines[i].trim())) {
        lines.splice(i, 1);
        return lines.join('\n');
      }
    }
    return body;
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

  /* ── search ───────────────────────────────────────────── */
  function queryParts(q) {
    var tags = [], terms = [];
    String(q || '').trim().toLowerCase().split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      if (tok.charAt(0) === '@' && tok.length > 1) tags.push(tok.slice(1));
      else terms.push(tok);
    });
    return { tags: tags, terms: terms };
  }

  function scoreFile(f, parts) {
    for (var i = 0; i < parts.tags.length; i++) {
      if (f.tags.indexOf(parts.tags[i]) < 0) return 0;
    }
    var score = parts.tags.length ? 10 : 0;
    var title = f.title.toLowerCase();
    var summary = (f.summary || '').toLowerCase();
    var body = (f.text || '').toLowerCase();
    var headings = f.headings.map(function (h) { return h.text.toLowerCase(); });
    var tags = f.tags.concat((f.keywords || []).map(function (k) { return k.toLowerCase(); }));
    for (var t = 0; t < parts.terms.length; t++) {
      var term = parts.terms[t], s = 0;
      if (title.indexOf(term) >= 0) s += 100;
      if (headings.some(function (h) { return h.indexOf(term) >= 0; })) s += 40;
      if (tags.some(function (x) { return x.indexOf(term) >= 0; })) s += 30;
      if (summary.indexOf(term) >= 0) s += 20;
      if (body.indexOf(term) >= 0) s += 10;
      if (!s) return 0;
      score += s;
    }
    return score || 1;
  }

  function searchResults(q) {
    var parts = queryParts(q);
    return state.index.files
      .map(function (f) { return { file: f, score: scoreFile(f, parts) }; })
      .filter(function (r) { return r.score > 0; })
      .sort(function (a, b) {
        return b.score - a.score ||
          a.file.order - b.file.order ||
          a.file.title.localeCompare(b.file.title);
      })
      .map(function (r) { return r.file; });
  }

  function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  function highlight(text, terms) {
    if (!terms.length) return esc(text);
    var re = new RegExp('(' + terms.map(escapeRe).join('|') + ')', 'gi');
    return String(text).split(re).map(function (part, i) {
      return i % 2 ? '<mark>' + esc(part) + '</mark>' : esc(part);
    }).join('');
  }

  function snippetFor(file, terms) {
    var text = file.text || '';
    var idx = -1;
    terms.forEach(function (term) {
      var i = text.toLowerCase().indexOf(term);
      if (i >= 0 && (idx < 0 || i < idx)) idx = i;
    });
    if (idx < 0) return esc(file.summary || text.slice(0, 180));
    var start = Math.max(0, idx - 70);
    var end = Math.min(text.length, idx + 150);
    if (start > 0) {
      var sp = text.indexOf(' ', start);
      if (sp >= 0 && sp < idx) start = sp + 1;
    }
    if (end < text.length) {
      var ep = text.lastIndexOf(' ', end);
      if (ep > idx) end = ep;
    }
    var s = (start > 0 ? '… ' : '') + text.slice(start, end) + (end < text.length ? ' …' : '');
    return highlight(s, terms);
  }

  /* ── tree ─────────────────────────────────────────────── */
  function buildTree(q) {
    state.treeQuery = q;
    var parts = queryParts(q);
    var filtering = !!(parts.tags.length || parts.terms.length);
    var visible = Object.create(null);
    if (filtering) {
      state.index.files.forEach(function (f) {
        if (scoreFile(f, parts) > 0) visible[f.path] = true;
      });
    }

    var frag = document.createDocumentFragment();
    var root = state.index.dirs[''];
    (root ? root.dirs : []).forEach(function (name) {
      var node = dirNode('', name, filtering, visible);
      if (node) frag.appendChild(node);
    });
    (state.byDir[''] || []).forEach(function (f) {
      if (!filtering || visible[f.path]) frag.appendChild(fileNode(f));
    });

    if (!frag.childNodes.length) {
      var empty = document.createElement('div');
      empty.className = 'ags-tree-empty';
      empty.textContent = filtering ? 'No note matches this filter.' : 'The corpus is empty.';
      frag.appendChild(empty);
    }
    els.tree.replaceChildren(frag);
  }

  function dirNode(parent, name, filtering, visible) {
    var path = parent ? parent + '/' + name : name;
    var node = state.index.dirs[path];
    if (!node) return null;

    var childDirs = [];
    node.dirs.forEach(function (child) {
      var el = dirNode(path, child, filtering, visible);
      if (el) childDirs.push(el);
    });
    var childFiles = (state.byDir[path] || []).filter(function (f) {
      return !filtering || visible[f.path];
    });
    if (filtering && !childDirs.length && !childFiles.length) return null;

    var details = document.createElement('details');
    details.className = 'ags-dir';
    details.dataset.dir = path;
    if (state.current && state.current.indexOf(path + '/') === 0) {
      details.classList.add('is-current');
      details.open = true;
    }

    var summary = document.createElement('summary');
    summary.innerHTML =
      '<span class="ags-chevron" aria-hidden="true">' +
        '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>' +
      '</span><span>' + esc(name) + '</span>' +
      '<span class="ags-dir-count">' + node.count + '</span>';
    details.appendChild(summary);

    var kids = document.createElement('div');
    kids.className = 'ags-kids';
    childDirs.forEach(function (el) { kids.appendChild(el); });
    childFiles.forEach(function (f) { kids.appendChild(fileNode(f)); });
    details.appendChild(kids);
    return details;
  }

  function fileNode(f) {
    var a = document.createElement('a');
    var active = state.current === f.path;
    a.className = 'ags-file' + (active ? ' active' : '');
    a.href = '?p=' + encodePath(f.path);
    a.dataset.path = f.path;
    a.title = f.path;
    if (active) a.setAttribute('aria-current', 'page');
    a.innerHTML = '<span class="ags-file-dot" aria-hidden="true"></span>' +
      '<span class="ags-file-name">' + esc(f.title) + '</span>' +
      (f.tags.indexOf('apex') >= 0 ? '<span class="ags-file-tag">apex</span>' : '');
    return a;
  }

  function revealActive(path) {
    var links = els.tree.querySelectorAll('.ags-file.active');
    for (var i = 0; i < links.length; i++) {
      links[i].classList.remove('active');
      links[i].removeAttribute('aria-current');
    }
    var all = els.tree.querySelectorAll('.ags-file');
    for (var j = 0; j < all.length; j++) {
      if (all[j].dataset.path === path) {
        all[j].classList.add('active');
        all[j].setAttribute('aria-current', 'page');
        break;
      }
    }
    var dir = dirOf(path);
    while (dir) {
      var found = null;
      var dirs = els.tree.querySelectorAll('.ags-dir');
      for (var k = 0; k < dirs.length; k++) {
        if (dirs[k].dataset.dir === dir) { found = dirs[k]; break; }
      }
      if (found) found.open = true;
      dir = dirOf(dir);
    }
  }

  /* ── chrome ───────────────────────────────────────────── */
  function crumbs(path, lastIsLink) {
    var parts = path ? path.split('/') : [];
    var out = ['<a href="/ags/notes/?dir=" data-crumb>Notes</a>'];
    var acc = '';
    parts.forEach(function (seg, i) {
      acc = acc ? acc + '/' + seg : seg;
      var isLast = i === parts.length - 1;
      if (isLast && !lastIsLink) {
        out.push('<span class="sep">/</span><span>' + esc(seg) + '</span>');
      } else {
        out.push('<span class="sep">/</span><a href="?dir=' + encodePath(acc) + '">' + esc(seg) + '</a>');
      }
    });
    return out.join('');
  }

  function crumbsForNote(path) {
    var dir = dirOf(path);
    var parts = dir ? dir.split('/') : [];
    var out = ['<a href="/ags/notes/?dir=">Notes</a>'];
    var acc = '';
    parts.forEach(function (seg) {
      acc = acc ? acc + '/' + seg : seg;
      out.push('<span class="sep">/</span><a href="?dir=' + encodePath(acc) + '">' + esc(seg) + '</a>');
    });
    return out.join('');
  }

  function tagChips(tags) {
    return (tags || []).map(function (t) {
      return '<a class="ags-tag" href="?q=' + encodeURIComponent('@' + t) + '">@' + esc(t) + '</a>';
    }).join('');
  }

  function setSearchValue(value) {
    if (els.search && els.search.value !== value) els.search.value = value;
  }

  function setTitle(text) {
    document.title = text + ' — AGS Notes';
  }

  function closeDrawer() {
    document.body.classList.remove('ags-tree-open');
    if (els.browse) els.browse.setAttribute('aria-expanded', 'false');
    if (els.scrim) els.scrim.hidden = true;
  }

  function openDrawer() {
    document.body.classList.add('ags-tree-open');
    if (els.browse) els.browse.setAttribute('aria-expanded', 'true');
    if (els.scrim) els.scrim.hidden = false;
    var first = els.tree.querySelector('a, summary');
    if (first) first.focus();
  }

  /* ── reader ───────────────────────────────────────────── */
  function openNote(path, opts) {
    opts = opts || {};
    var token = ++state.loadToken;
    closeDrawer();

    if (opts.push) {
      history.pushState({}, '', urlFor({ p: path }));
    } else if (opts.replace) {
      history.replaceState({}, '', urlFor({ p: path }));
    }

    state.current = path;
    setSearchValue('');
    if (state.treeQuery) buildTree('');
    revealActive(path);
    openNote.render(path, token, opts);
  }

  openNote.render = async function (path, token, opts) {
    var raw = await loadRaw(path);
    if (token !== state.loadToken) return;

    if (raw == null) {
      setTitle('Note not found');
      els.main.innerHTML = stateHtml(
        'Not found',
        'This note does not exist in the corpus.',
        path,
        'Open the corpus index',
        '?p=' + encodePath(defaultPath() || 'index.md'));
      return;
    }

    var file = state.byPath[path];
    var parsed = frontMatter(raw);
    var body = stripFirstTitle(parsed.body);
    var title = titleOf(parsed.body, file ? file.title : path);
    var outlineItems = outline(body);
    var html = window.AUTOREGIA && AUTOREGIA.Markdown
      ? AUTOREGIA.Markdown.render(body)
      : '<p class="md-empty">Markdown renderer unavailable.</p>';

    var words = file ? file.words : 0;
    var minutes = Math.max(1, Math.round(words / 200));
    var summary = (parsed.meta && parsed.meta.summary) || (file && file.summary) || '';
    var tags = (file && file.tags) || [];

    var toc = '';
    if (outlineItems.length >= 2) {
      toc = '<aside class="ags-toc" aria-label="Contents"><div class="ags-toc-label">Contents</div>' +
        outlineItems.map(function (h) {
          return '<a class="' + (h.level === 3 ? 'is-sub' : '') + '" href="#' + h.id + '">' + esc(h.text) + '</a>';
        }).join('') + '</aside>';
    }

    els.main.innerHTML =
      '<div class="ags-doc-grid' + (toc ? '' : ' no-toc') + '">' +
        '<article class="ags-doc">' +
          '<nav class="ags-crumbs" aria-label="Breadcrumb">' + crumbsForNote(path) +
            '<span class="sep">/</span><span>' + esc(title) + '</span></nav>' +
          '<h1 class="ags-title" id="agsNoteTitle" tabindex="-1">' + esc(title) + '</h1>' +
          (summary ? '<p class="ags-summary">' + esc(summary) + '</p>' : '') +
          '<div class="ags-meta">' +
            tags.map(function (t) { return '<a class="ags-tag" href="?q=' + encodeURIComponent('@' + t) + '">@' + esc(t) + '</a>'; }).join('') +
            '<span class="ags-meta-item">' + (words || '—') + ' words · ' + minutes + ' min</span>' +
            '<a class="ags-raw" href="' + RAW + encodePath(path) + '" target="_blank" rel="noopener noreferrer">raw .md</a>' +
          '</div>' +
          '<div class="ags-body">' + html + '</div>' +
        '</article>' +
        toc +
      '</div>';

    wireNoteLinks(els.main.querySelector('.ags-body'), path);
    setTitle(title);
    notify(title + ' loaded');

    if (opts.focus) {
      var h = $('agsNoteTitle');
      if (h) h.focus({ preventScroll: true });
    }
    if (location.hash && location.hash.indexOf('#h-') === 0) {
      var target = document.getElementById(location.hash.slice(1));
      if (target) target.scrollIntoView();
    } else {
      els.main.scrollTop = 0;
      window.scrollTo(0, 0);
    }
  };

  function wireNoteLinks(bodyEl, path) {
    if (!bodyEl) return;
    var dir = dirOf(path);
    bodyEl.querySelectorAll('a[href]').forEach(function (a) {
      var raw = a.getAttribute('href');
      if (!raw || raw.charAt(0) === '#') return;
      if (/^(https?:|mailto:)/i.test(raw)) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        return;
      }
      a.removeAttribute('target');
      a.removeAttribute('rel');
      var u;
      try { u = new URL(raw, location.origin + '/ags/notes/'); } catch (e) { return; }
      if (u.pathname === '/ags/notes/' && u.searchParams.has('p')) {
        a.href = '?p=' + encodePath(u.searchParams.get('p')) + u.hash;
        return;
      }
      if (/\.md($|#|\?)/.test(raw)) {
        var bits = raw.split('#');
        var resolved = resolvePath(dir, bits[0]);
        a.href = '?p=' + encodePath(resolved) + (bits[1] ? '#' + bits[1] : '');
      }
    });
  }

  /* ── search / folder views ────────────────────────────── */
  function renderResults(q) {
    var parts = queryParts(q);
    var hits = searchResults(q);
    var terms = parts.terms;
    setSearchValue(q);
    setTitle('Search “' + q + '”');
    notify(hits.length + ' notes match ' + q);

    var tagBar = '';
    if (!parts.tags.length) {
      var tags = Object.keys(state.index.tags).sort();
      tagBar = '<div class="ags-result-tags" aria-label="Filter by tag">' +
        tags.map(function (t) {
          return '<a class="ags-tag" href="?q=' + encodeURIComponent('@' + t) + '">@' + esc(t) + ' · ' + state.index.tags[t] + '</a>';
        }).join('') + '</div>';
    }

    var rows = hits.map(function (f) {
      return '<a class="ags-result" href="?p=' + encodePath(f.path) + '">' +
        '<div class="ags-result-title">' + esc(f.title) + '</div>' +
        '<div class="ags-result-path">' + esc(f.path) + '</div>' +
        '<div class="ags-result-snippet">' + snippetFor(f, terms) + '</div>' +
        '<div class="ags-result-tags">' + f.tags.map(function (t) {
          return '<span class="ags-tag">@' + esc(t) + '</span>';
        }).join('') + '</div></a>';
    }).join('');

    els.main.innerHTML =
      '<div class="ags-results-head"><h1>Search</h1>' +
        '<span class="count">' + hits.length + ' of ' + state.index.count + ' notes</span></div>' +
      tagBar +
      (rows ? '<div class="ags-results">' + rows + '</div>'
            : '<div class="ags-state"><h1>No note matches</h1><p>Nothing in the corpus answers “' + esc(q) + '”. Clear the search or try a tag.</p></div>');
  }

  function renderFolder(dir) {
    var node = state.index.dirs[dir];
    if (!node) {
      setTitle('Folder not found');
      els.main.innerHTML = stateHtml('Not found', 'This folder is not part of the corpus.',
        dir, 'Open the corpus index', '?p=' + encodePath(defaultPath() || 'index.md'));
      return;
    }
    setSearchValue('');
    var name = dir ? node.name.charAt(0).toUpperCase() + node.name.slice(1) : 'Notes';
    setTitle(name);
    notify('Folder ' + name + ' — ' + node.count + ' notes');

    var rows = '';
    node.dirs.forEach(function (child) {
      var path = dir ? dir + '/' + child : child;
      var sub = state.index.dirs[path];
      rows += '<a class="ags-folder-row" href="?dir=' + encodePath(path) + '">' +
        '<span class="name">' + esc(child) + '/</span>' +
        '<span class="meta">' + sub.count + ' notes</span></a>';
    });
    (state.byDir[dir] || []).forEach(function (f) {
      rows += '<a class="ags-folder-row" href="?p=' + encodePath(f.path) + '">' +
        '<span class="name">' + esc(f.title) + '</span>' +
        '<span class="meta">' + esc(f.path) + '</span></a>';
    });

    els.main.innerHTML =
      '<div class="ags-doc-grid no-toc"><div>' +
        '<nav class="ags-crumbs" aria-label="Breadcrumb">' + crumbs(dir, false) + '</nav>' +
        '<h1 class="ags-title">' + esc(name) + '</h1>' +
        '<div class="ags-folder-list">' + (rows || '<p class="ags-tree-empty">This folder has no notes.</p>') + '</div>' +
      '</div></div>';
  }

  function stateHtml(eyebrow, message, path, actionLabel, href) {
    return '<div class="ags-state">' +
      '<span class="eyebrow">' + esc(eyebrow) + '</span>' +
      '<h1>No note at this address</h1>' +
      '<p>' + esc(message) + ' <code>' + esc(path || '') + '</code></p>' +
      (actionLabel ? '<a class="btn btn-primary" href="' + esc(href) + '">' + esc(actionLabel) + '</a>' : '') +
      '</div>';
  }

  /* ── routing ──────────────────────────────────────────── */
  function route() {
    var sp = new URLSearchParams(location.search);
    var q = sp.get('q') || '';
    var p = sp.get('p');
    var dir = sp.get('dir');

    if (q) {
      state.current = null;
      buildTree(q);
      renderResults(q);
      return;
    }

    buildTree('');
    setSearchValue('');

    if (p) {
      state.current = p;
      revealActive(p);
      openNote(p, { push: false });
      return;
    }
    if (dir !== null) {
      state.current = null;
      renderFolder(dir);
      return;
    }
    var d = defaultPath();
    if (d) openNote(d, { push: false, replace: true });
  }

  function applySearch(value) {
    var q = String(value || '').trim();
    if (!q) {
      var fallback = state.current || defaultPath();
      if (fallback) {
        history.replaceState({}, '', urlFor({ p: fallback }));
        openNote(fallback, { push: false });
      }
      return;
    }
    history.replaceState({}, '', urlFor({ q: q }));
    state.current = null;
    buildTree(q);
    renderResults(q);
  }

  /* ── boot ─────────────────────────────────────────────── */
  function bindChrome() {
    var input = els.search;
    var timer;

    input.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { applySearch(input.value); }, 120);
    });

    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        input.value = '';
        applySearch('');
        input.blur();
      }
    });

    document.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(tag) || (e.target && e.target.isContentEditable);
      if (e.key === '/' && !typing) {
        e.preventDefault();
        input.focus();
        input.select();
      } else if (e.key === 'Escape' && document.body.classList.contains('ags-tree-open')) {
        closeDrawer();
        els.browse.focus();
      }
    });

    els.browse.addEventListener('click', function () {
      if (document.body.classList.contains('ags-tree-open')) closeDrawer();
      else openDrawer();
    });
    els.scrim.addEventListener('click', closeDrawer);
    window.addEventListener('resize', function () {
      if (window.innerWidth > 980) closeDrawer();
    });

    window.addEventListener('popstate', route);

    // One delegated handler for every internal link: tree, results, tags,
    // breadcrumbs and the absolute links inside notes.
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var u;
      try { u = new URL(a.href, location.href); } catch (err) { return; }
      if (u.origin !== location.origin) return;
      if (u.pathname !== '/ags/notes/' && u.pathname !== '/ags/notes') return;
      if (u.searchParams.has('p')) {
        e.preventDefault();
        openNote(decodePath(u.searchParams.get('p')), { push: true, focus: true });
      } else if (u.searchParams.has('dir')) {
        e.preventDefault();
        history.pushState({}, '', urlFor({ dir: u.searchParams.get('dir') }));
        buildTree('');
        renderFolder(u.searchParams.get('dir'));
      } else if (u.searchParams.has('q')) {
        e.preventDefault();
        state.current = null;
        history.pushState({}, '', urlFor({ q: u.searchParams.get('q') }));
        buildTree(u.searchParams.get('q'));
        renderResults(u.searchParams.get('q'));
      }
    });
  }

  function boot() {
    els.tree = $('agsTree');
    els.main = $('agsContent');
    els.search = $('agsSearch');
    els.browse = $('agsBrowse');
    els.scrim = $('agsScrim');
    els.announce = $('agsAnnounce');
    els.footer = $('agsFooterCount');

    bindChrome();

    fetch(API, { headers: { Accept: 'application/json' }, cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (index) {
        state.index = index;
        state.byPath = {};
        state.byDir = {};
        index.files.forEach(function (f) {
          state.byPath[f.path] = f;
          (state.byDir[f.dir] = state.byDir[f.dir] || []).push(f);
        });
        els.footer.textContent = index.count + ' notes · ' +
          Object.keys(index.tags).length + ' tags';
        buildTree('');
        route();
      })
      .catch(function (err) {
        els.tree.innerHTML = '<div class="ags-tree-empty">The index is unavailable.</div>';
        els.main.innerHTML = stateHtml('Unavailable',
          'The corpus index could not be read: ' + err.message,
          '', 'Reload', '/ags/notes/');
      });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
