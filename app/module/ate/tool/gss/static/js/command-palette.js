/* ════════════════════════════════════════════════════════════
   GSS Command Palette — Ctrl/Cmd + K (shared /ui/css grammar)
   ════════════════════════════════════════════════════════════ */
GSS.CommandPalette = (function () {
  var overlay = null, input = null, results = null, items = [], sel = 0, invoker = null;

  function commands() {
    return [
      { title: 'New scratchpad', icon: 'plus', run: function () { if (GSS.newPad) GSS.newPad(); } },
      { title: 'Save scratchpad', icon: 'check', run: function () { if (GSS.save) GSS.save(); } },
      { title: 'Share this scratchpad', icon: 'share-2', run: function () { var b = document.getElementById('btnShare'); if (b) b.click(); } },
      { title: 'Delete scratchpad', icon: 'trash-2', run: function () { if (GSS.deletePad) GSS.deletePad(); } },
      { title: 'Focus title', icon: 'pencil-line', run: function () { var t = document.getElementById('docTitle'); if (t) t.focus(); } },
      { title: 'Toggle details rail', icon: 'layout-grid', run: function () { var b = document.getElementById('btnRail'); if (b) b.click(); } },
      { title: 'Toggle Vim mode', icon: 'keyboard', run: function () { var b = document.getElementById('btnVim'); if (b) b.click(); } },
      { title: 'Write mode', icon: 'file-text', run: function () { setMode('write'); } },
      { title: 'Split mode', icon: 'layout-grid', run: function () { setMode('split'); } },
      { title: 'Preview mode', icon: 'eye', run: function () { setMode('preview'); } },
      { title: 'Open settings', icon: 'settings', run: function () { location.hash = 'settings'; } },
      { title: 'Open GSS guide', icon: 'help-circle', run: function () { location.href = 'docs.html'; } }
    ];
  }

  function setMode(mode) {
    var b = document.querySelector('#modeSwitch [data-mode="' + mode + '"]');
    if (b) b.click();
  }

  function build() {
    overlay = document.createElement('div');
    overlay.className = 'cmd-palette-overlay hidden';
    overlay.id = 'gssPalette';
    overlay.innerHTML =
      '<div class="cmd-palette" role="dialog" aria-modal="true" aria-label="Command palette">' +
        '<div class="cmd-palette-search">' +
          '<span aria-hidden="true">' + (window.AUTOREGIA && AUTOREGIA.icon ? AUTOREGIA.icon('search', 16) : '') + '</span>' +
          '<input type="text" id="gssCmdInput" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="gssCmdResults" aria-label="Search commands" placeholder="Type a command…" autocomplete="off">' +
          '<span class="kbd">ESC</span>' +
        '</div>' +
        '<div class="cmd-results" id="gssCmdResults" role="listbox" aria-label="Command results"></div>' +
      '</div>';
    document.body.appendChild(overlay);
    input = overlay.querySelector('#gssCmdInput');
    results = overlay.querySelector('#gssCmdResults');
    overlay.addEventListener('click', function (e) { if (e.target === overlay) close(); });
    input.addEventListener('input', function () { render(input.value); });
    input.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key === 'Tab') { e.preventDefault(); input.focus(); return; }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!items.length) return;
      sel = e.key === 'ArrowDown' ? Math.min(sel + 1, items.length - 1) : Math.max(sel - 1, 0);
      mark();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (items[sel]) { var action = items[sel].run; close(); action(); }
    }
  }

  function mark() {
    var rows = results.querySelectorAll('.cmd-result-item');
    rows.forEach(function (row, i) {
      var on = i === sel;
      row.classList.toggle('active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on) input.setAttribute('aria-activedescendant', row.id);
    });
  }

  function iconFor(name) {
    if (window.GSS && GSS.icon) return GSS.icon(name, 16);
    if (window.AUTOREGIA && AUTOREGIA.icon) return AUTOREGIA.icon(name, 16);
    return '';
  }

  function render(q) {
    var needle = String(q || '').toLowerCase().trim();
    items = commands().filter(function (c) { return !needle || c.title.toLowerCase().indexOf(needle) !== -1; });
    sel = 0;
    if (!items.length) {
      results.innerHTML = '<div class="cmd-group-label">No matches</div>';
      input.removeAttribute('aria-activedescendant');
      return;
    }
    results.innerHTML = '<div class="cmd-group-label">Commands</div>' + items.map(function (c, i) {
      return '<div class="cmd-result-item" id="gss-cmd-' + i + '" role="option" aria-selected="false" data-index="' + i + '">' +
        '<span class="cmd-result-icon">' + iconFor(c.icon) + '</span>' +
        '<div class="cmd-result-text"><div class="cmd-result-title">' + c.title + '</div></div>' +
      '</div>';
    }).join('');
    results.querySelectorAll('.cmd-result-item').forEach(function (row) {
      row.addEventListener('click', function () {
        var action = items[Number(row.dataset.index)].run;
        close(); action();
      });
    });
    mark();
  }

  function open() {
    if (!overlay) build();
    invoker = document.activeElement;
    overlay.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
    input.value = '';
    render('');
    input.focus();
  }

  function close() {
    if (!overlay) return;
    overlay.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    if (invoker && typeof invoker.focus === 'function' && document.contains(invoker)) invoker.focus();
    invoker = null;
  }

  document.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (overlay && !overlay.classList.contains('hidden')) close(); else open();
    }
  });

  return { open: open, close: close };
})();
