/* ════════════════════════════════════════════════════════════
   GSS — General Scratchpad System (client)

   A list of persistent Markdown documents ("scratchpads"), one open at a
   time: sidebar list, title, markdown + LaTeX editor with Write / Split /
   Preview, metrics, per-document share links, and Markdown export.

   Server: ../../server.py — /api/gss/notes (list, create, get, put, delete),
   /api/gss/notes/<id>/events|ops (live Yjs CRDT sync), manual named
   checkpoints (/api/gss/notes/<id>/checkpoints), and share links.
   Rendering: AUTOREGIA.Markdown + KaTeX.
   ════════════════════════════════════════════════════════════ */
window.GSS = window.GSS || {};

GSS.state = {
  pads: [],
  doc: null,
  mode: 'write',
  dirty: false,
  saving: false,
  timer: null,
  titleTimer: null,
  titleTouched: false,
  shareOpen: false,
  dragId: null,
  suppressClickUntil: 0,
  sync: null,
  syncReady: false,
  syncHydrated: false,
  presence: null,
  openToken: 0,
  composing: false,
  refreshTimer: null,
  derivedTimer: null,
  previewDirty: false,
  previewRendered: '',
  settingsOpen: false,
};

GSS.el = function (id) { return document.getElementById(id); };
GSS.api = function (path, opts) { return AUTOREGIA.api('api/gss/' + path, opts); };

/* ── Boot ────────────────────────────────────────────────────────────── */
GSS.defaultMode = function () {
  let mode = 'write';
  try { mode = localStorage.getItem('gss.defaultMode') || 'write'; } catch (e) { /* ignore */ }
  return ['write', 'split', 'preview'].indexOf(mode) !== -1 ? mode : 'write';
};

GSS.settingsInit = function () {
  document.querySelectorAll('#settingsModeSwitch input[name="defaultMode"]').forEach(function (r) {
    r.onchange = function () {
      if (!r.checked) return;
      try { localStorage.setItem('gss.defaultMode', r.value); } catch (e) { /* ignore */ }
      GSS.setMode(r.value);
    };
  });
  const vim = GSS.el('prefVim');
  if (vim) vim.onchange = function () { GSS.vimSetEnabled(vim.checked); };
  const rail = GSS.el('prefRail');
  if (rail) rail.onchange = function () { GSS.railSet(rail.checked); };
};

GSS.renderSettings = function () {
  const mode = GSS.defaultMode();
  document.querySelectorAll('#settingsModeSwitch input[name="defaultMode"]').forEach(function (r) {
    r.checked = r.value === mode;
  });
  const vim = GSS.el('prefVim');
  if (vim) {
    let on = false;
    try { on = localStorage.getItem('gss.vim') === '1'; } catch (e) { /* ignore */ }
    vim.checked = on;
  }
  const rail = GSS.el('prefRail');
  if (rail) rail.checked = !document.documentElement.classList.contains('gss-rail-off');
};

GSS.showSettings = function () {
  GSS.state.settingsOpen = true;
  const main = document.querySelector('.gss-main');
  if (main) main.classList.add('gss-settings-on');
  GSS.el('settingsView').hidden = false;
  const nav = GSS.el('navSettings');
  if (nav) {
    nav.classList.add('active');
    nav.setAttribute('aria-current', 'page');
  }
  GSS.renderSettings();
  if (GSS.state.presence) GSS.state.presence.refresh();
};

GSS.hideSettings = function () {
  if (!GSS.state.settingsOpen) return;
  GSS.state.settingsOpen = false;
  const main = document.querySelector('.gss-main');
  if (main) main.classList.remove('gss-settings-on');
  GSS.el('settingsView').hidden = true;
  const nav = GSS.el('navSettings');
  if (nav) {
    nav.classList.remove('active');
    nav.removeAttribute('aria-current');
  }
};

GSS.init = async function () {
  GSS.state.mode = GSS.defaultMode();

  GSS.el('navNew').onclick = GSS.newPad;
  GSS.el('btnCheckpoints').onclick = function () { GSS.Checkpoints.open(); };
  GSS.el('btnShare').onclick = GSS.toggleShare;
  GSS.el('btnDelete').onclick = GSS.deletePad;
  GSS.railInit();
  GSS.settingsInit();

  GSS.el('editor').addEventListener('input', GSS.onBodyInput);
  GSS.el('editor').addEventListener('compositionstart', function () {
    GSS.state.composing = true;
  });
  GSS.el('editor').addEventListener('compositionend', function () {
    GSS.state.composing = false;
    GSS.onBodyInput();
    if (GSS.state.sync && GSS.state.syncReady) {
      const text = GSS.state.sync.getText();
      if (text !== GSS.el('editor').value) GSS.applyTextToEditor(text);
    }
  });
  GSS.el('docTitle').addEventListener('input', GSS.onTitleInput);
  window.addEventListener('pagehide', GSS.flushBeacon);
  if (window.GSSPresence) {
    GSS.state.presence = GSSPresence.create({
      textarea: GSS.el('editor'),
      layer: GSS.el('editorPresence'),
      getSession: function () { return GSS.state.sync; },
      isEditable: function () {
        return !!(GSS.state.syncReady && GSS.state.mode !== 'preview' &&
          GSS.el('editor') && !GSS.el('editor').readOnly);
      },
    });
  }

  document.querySelectorAll('[data-wrap]').forEach(function (b) {
    b.onclick = function () { GSS.wrapSelection(b.dataset.wrap); };
  });
  document.querySelectorAll('[data-prefix]').forEach(function (b) {
    b.onclick = function () { GSS.prefixLine(b.dataset.prefix); };
  });
  document.querySelectorAll('[data-insert]').forEach(function (b) {
    b.onclick = function () { GSS.insertText(b.dataset.insert); };
  });
  document.querySelectorAll('#modeSwitch [data-mode]').forEach(function (b) {
    b.onclick = function () { GSS.setMode(b.dataset.mode); };
  });

  document.addEventListener('keydown', GSS.onKey);
  window.addEventListener('hashchange', GSS.onHashChange);
  GSS.vimInit();

  await GSS.loadPads();
  const wanted = (location.hash || '').replace(/^#/, '');
  if (wanted === 'settings') {
    GSS.showSettings();
  } else {
    const target = GSS.state.pads.some(function (p) { return p.id === wanted; })
      ? wanted
      : (GSS.state.pads[0] && GSS.state.pads[0].id);
    if (target) {
      await GSS.openPad(target);
      if (!location.hash) history.replaceState(null, '', '#' + target);
    }
  }
  GSS.setMode(GSS.state.mode);
};

/* ── Documents ───────────────────────────────────────────────────────── */
GSS.loadPads = async function () {
  try {
    const data = await GSS.api('notes');
    GSS.state.pads = data.pads || [];
  } catch (e) {
    GSS.state.pads = [];
    AUTOREGIA.toast('Could not load the scratchpad list');
  }
  GSS.renderDocList();
};

/* ── Live session (SSE + Yjs CRDT) ───────────────────────────────────── */
GSS.refreshPadsSoon = function () {
  clearTimeout(GSS.state.refreshTimer);
  GSS.state.refreshTimer = setTimeout(GSS.refreshPads, 450);
};

GSS.refreshPads = async function () {
  if (GSS.state.dragId) return;
  await GSS.loadPads();
  const doc = GSS.state.doc;
  if (doc && !GSS.state.pads.some(function (p) { return p.id === doc.id; })) {
    const next = GSS.state.pads[0];
    if (next) {
      history.replaceState(null, '', '#' + next.id);
      await GSS.openPad(next.id);
    }
  }
};

GSS.cancelDerived = function () {
  clearTimeout(GSS.state.derivedTimer);
  GSS.state.derivedTimer = null;
};

GSS.clearPreview = function () {
  const target = GSS.el('preview');
  if (target && target.firstChild) target.innerHTML = '';
  GSS.state.previewRendered = '';
  GSS.state.previewDirty = true;
};

/* Keep typing off the Markdown/KaTeX path: metrics and preview are derived
   from the whole document and only need to catch up once the user pauses. */
GSS.scheduleDerived = function (delay) {
  GSS.state.previewDirty = true;
  clearTimeout(GSS.state.derivedTimer);
  GSS.state.derivedTimer = setTimeout(GSS.flushDerived, delay == null ? 140 : delay);
};

GSS.flushDerived = function () {
  GSS.cancelDerived();
  GSS.renderMetrics();
  if (GSS.state.mode === 'write') {
    GSS.clearPreview();
  } else {
    GSS.renderPreview();
  }
};

GSS.closeSync = function () {
  const sync = GSS.state.sync;
  GSS.state.sync = null;
  GSS.state.syncReady = false;
  GSS.state.syncHydrated = false;
  GSS.el('editor').readOnly = true;
  GSS.cancelDerived();
  if (GSS.state.presence) GSS.state.presence.reset();
  if (sync) sync.destroy();
};

GSS.flushSync = async function () {
  const sync = GSS.state.sync;
  if (sync) {
    try { await sync.flush(); } catch (_) { /* noop */ }
  }
  await GSS.saveTitleNow();
};

GSS.flushBeacon = function () {
  const sync = GSS.state.sync;
  if (sync) sync.flushBeacon();
  const doc = GSS.state.doc;
  if (doc && GSS.state.titleTouched) {
    try {
      fetch('api/gss/notes/' + encodeURIComponent(doc.id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: GSS.el('docTitle').value.trim() }),
        keepalive: true,
      });
    } catch (_) { /* noop */ }
  }
};

GSS.onSync = function (data, token) {
  if (token !== GSS.state.openToken) return;
  const sync = GSS.state.sync;
  if (!sync) return;
  GSS.state.syncReady = true;
  const ta = GSS.el('editor');
  if (!GSS.state.syncHydrated) {
    GSS.state.syncHydrated = true;
    ta.value = sync.getText();
    ta.readOnly = false;
    GSS.el('docTitle').value = data.title || GSS.el('docTitle').value || 'Untitled';
    GSS.state.doc.title = data.title || GSS.state.doc.title;
    GSS.state.doc.updated_at = data.updated_at || GSS.state.doc.updated_at;
    if (Array.isArray(data.shares)) GSS.state.doc.shares = data.shares;
    GSS.state.dirty = false;
    GSS.setSaveState('saved');
    GSS.renderAll();
    GSS.renderShare();
    GSS.renderDocList();
    if (GSS.state.presence) GSS.state.presence.refresh();
    return;
  }
  // Reconnect: Yjs merged pending local edits with the server snapshot.
  GSS.applyTextToEditor(sync.getText());
  if (data.title) {
    GSS.state.doc.title = data.title;
    if (document.activeElement !== GSS.el('docTitle') && !GSS.state.titleTouched) {
      GSS.el('docTitle').value = data.title;
    }
  }
  if (data.updated_at) GSS.state.doc.updated_at = data.updated_at;
  GSS.onLiveStatus(sync.pending.length ? 'saving' : 'saved');
  GSS.renderDetails();
};

GSS.updateActiveRow = function (entry) {
  if (!entry) return;
  const row = document.querySelector('.doc-item.is-active[data-id="' + entry.id + '"]');
  if (!row) return;
  const name = row.querySelector('.doc-name');
  const title = entry.title || 'Untitled';
  if (name && name.textContent !== title) name.textContent = title;
  const small = row.querySelector('small');
  if (small) {
    const words = entry.words || 0;
    small.textContent = words + ' word' + (words === 1 ? '' : 's') + ' · ' + GSS.relative(entry.updated_at);
  }
};

GSS.onLiveMeta = function (data) {
  const doc = GSS.state.doc;
  if (!doc || !data) return;
  if (data.pad_id && data.pad_id !== doc.id) return;
  if (data.title != null) {
    doc.title = data.title;
    const input = GSS.el('docTitle');
    if (document.activeElement !== input && !GSS.state.titleTouched) {
      input.value = data.title;
    }
    GSS.el('crumbTitle').textContent = String(data.title || 'Untitled').toUpperCase();
  }
  if (data.updated_at) doc.updated_at = data.updated_at;
  if (Array.isArray(data.shares)) doc.shares = data.shares;
  const entry = GSS.state.pads.find(function (p) { return p.id === doc.id; });
  if (entry) {
    entry.title = doc.title;
    entry.updated_at = doc.updated_at;
    if (data.words != null) entry.words = data.words;
    GSS.updateActiveRow(entry);
  }
  GSS.renderDetails();
  if (Array.isArray(data.shares) && GSS.state.shareOpen) GSS.renderShare();
};

GSS.onPadsEvent = function (data) {
  const doc = GSS.state.doc;
  const reason = data && data.reason;
  const padId = data && data.pad_id;
  // Current-pad edits already arrive as update/meta events; refreshing the
  // whole list here would fetch /notes and rebuild the sidebar on every save.
  if (doc && padId === doc.id && (reason === 'updated' || reason === 'meta')) return;
  GSS.refreshPadsSoon();
};

GSS.onLiveStatus = function (kind) {
  if (kind === 'reconnecting') {
    GSS.state.dirty = true;
    GSS.setSaveState('dirty');
    const label = GSS.el('saveStateText');
    if (label) label.textContent = 'Reconnecting…';
    return;
  }
  GSS.state.dirty = kind !== 'saved';
  GSS.setSaveState(kind === 'saving' ? 'saving' : kind === 'error' ? 'error' : 'saved');
};

GSS.onPadRemoved = function (id, token) {
  if (token !== GSS.state.openToken || !GSS.state.doc || GSS.state.doc.id !== id) return;
  AUTOREGIA.toast('This scratchpad was deleted or is no longer available');
  GSS.closeSync();
  GSS.refreshPadsSoon();
};

GSS.openPad = async function (id) {
  if (!id) return;
  const token = ++GSS.state.openToken;
  const prev = GSS.state.sync;
  if (prev) {
    try { await prev.flush(); } catch (_) { /* noop */ }
    if (token !== GSS.state.openToken) return;
  }
  let doc;
  try {
    doc = await GSS.api('notes/' + encodeURIComponent(id));
  } catch (e) {
    AUTOREGIA.toast('Could not open that scratchpad');
    return;
  }
  if (token !== GSS.state.openToken) return;
  GSS.closeSync();
  GSS.hideSettings();
  GSS.state.doc = doc;
  GSS.state.titleTouched = false;
  GSS.state.dirty = false;
  GSS.state.syncHydrated = false;
  GSS.state.previewRendered = '';
  GSS.state.previewDirty = true;
  GSS.el('docTitle').value = doc.title || '';
  GSS.el('editor').value = doc.body || '';
  GSS.el('editor').readOnly = true;
  GSS.vimReset();
  GSS.setSaveState('saving');
  GSS.renderAll();
  GSS.renderDocList();
  GSS.renderShare();

  const sync = GSSL.create({
    eventsUrl: 'api/gss/notes/' + encodeURIComponent(id) + '/events',
    stateUrl: 'api/gss/notes/' + encodeURIComponent(id) + '/state',
    opsUrl: 'api/gss/notes/' + encodeURIComponent(id) + '/ops',
    presenceUrl: 'api/gss/notes/' + encodeURIComponent(id) + '/presence',
    getTitle: function () { return GSS.el('docTitle').value.trim(); },
    onSync: function (data) { GSS.onSync(data, token); },
    onTextChange: function (text) { GSS.applyTextToEditor(text); },
    onMeta: function (data) { GSS.onLiveMeta(data); },
    onDeleted: function () { GSS.onPadRemoved(id, token); },
    onStatus: function (kind) { GSS.onLiveStatus(kind); },
    onPads: function (data) { GSS.onPadsEvent(data); },
    onPresence: function (list) {
      if (token === GSS.state.openToken && GSS.state.presence) GSS.state.presence.setRemote(list);
    },
  });
  GSS.state.sync = sync;
  sync.connect();
};

GSS.applyTextToEditor = function (newVal) {
  const ta = GSS.el('editor');
  if (!ta || newVal == null) return;
  const oldVal = ta.value;
  if (oldVal !== newVal) {
    if (GSS.state.composing) return; // reconciled on compositionend
    const start = ta.selectionStart;
    const end = ta.selectionEnd;
    const s2 = GSSL.mapIndex(oldVal, newVal, start);
    const e2 = GSSL.mapIndex(oldVal, newVal, end);
    ta.value = newVal;
    try {
      const len = newVal.length;
      ta.selectionStart = Math.max(0, Math.min(s2, len));
      ta.selectionEnd = Math.max(0, Math.min(e2, len));
    } catch (_) { /* noop */ }
  }
  GSS.scheduleDerived(80);
  GSS.renderDetails();
  if (GSS.state.presence) GSS.state.presence.refresh();
};

GSS.newPad = async function () {
  await GSS.flushSync();
  try {
    const doc = await GSS.api('notes', { method: 'POST', body: {} });
    await GSS.loadPads();
    GSS.state.doc = null;
    location.hash = doc.id;
    await GSS.openPad(doc.id);
    GSS.el('docTitle').focus();
    AUTOREGIA.toast('New scratchpad');
  } catch (e) {
    AUTOREGIA.toast('Could not create a scratchpad');
  }
};

GSS.deletePad = async function () {
  const doc = GSS.state.doc;
  if (!doc) return;
  const ok = await AUTOREGIA.confirmDialog({
    title: 'Delete scratchpad',
    message: 'Delete “' + (doc.title || 'Untitled') + '”? This cannot be undone.',
    confirmText: 'Delete',
  });
  if (!ok) return;
  try {
    await GSS.api('notes/' + encodeURIComponent(doc.id), { method: 'DELETE' });
    GSS.closeSync();
    GSS.state.doc = null;
    await GSS.loadPads();
    const next = GSS.state.pads[0] && GSS.state.pads[0].id;
    if (next) {
      history.replaceState(null, '', '#' + next);
      await GSS.openPad(next);
    }
    AUTOREGIA.toast('Scratchpad deleted');
  } catch (e) {
    AUTOREGIA.toast('Could not delete the scratchpad');
  }
};

GSS.onHashChange = async function () {
  const id = (location.hash || '').replace(/^#/, '');
  if (id === 'settings') {
    GSS.showSettings();
    return;
  }
  if (!id) return;
  if (!GSS.state.settingsOpen && GSS.state.doc && id === GSS.state.doc.id) return;
  const sync = GSS.state.sync;
  if (sync) {
    try { await sync.flush(); } catch (_) { /* noop */ }
  }
  await GSS.openPad(id);
};

GSS.renderDocList = function () {
  const list = GSS.el('docList');
  if (!list) return;
  const current = GSS.state.doc && GSS.state.doc.id;
  if (!GSS.state.pads.length) {
    list.innerHTML = '<div class="doc-item"><span class="doc-name">No pages yet</span></div>';
    return;
  }
  list.innerHTML = GSS.state.pads.map(function (p) {
    return '<a class="doc-item' + (p.id === current ? ' is-active' : '') + '" href="#' + p.id +
      (p.id === current ? ' aria-current="page"' : '') +
      '" draggable="true" data-id="' + p.id + '" title="Drag to reorder">' +
      '<span class="doc-name">' + GSS.esc(p.title) + '</span>' +
      '<small>' + (p.words || 0) + ' word' + (p.words === 1 ? '' : 's') + ' · ' + GSS.relative(p.updated_at) + '</small>' +
      '</a>';
  }).join('');
  list.querySelectorAll('.doc-item[data-id]').forEach(function (row) {
    row.addEventListener('dragstart', GSS.onDragStart);
    row.addEventListener('dragend', GSS.onDragEnd);
    row.addEventListener('dragover', GSS.onDragOver);
    row.addEventListener('click', GSS.onDocClick);
    row.addEventListener('keydown', GSS.onDocKey);
  });
  if (!list.dataset.bound) {
    list.addEventListener('dragover', function (e) { e.preventDefault(); });
    list.addEventListener('drop', function (e) { e.preventDefault(); GSS.persistOrder(); });
    list.dataset.bound = '1';
  }
};

/* Drag to reorder — the DOM order is the source of truth; persist on drop. */
GSS.onDragStart = function (e) {
  GSS.state.dragId = this.dataset.id;
  this.classList.add('is-dragging');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', this.dataset.id); } catch (_) { /* noop */ }
};

GSS.onDragOver = function (e) {
  e.preventDefault();
  const drag = document.querySelector('.doc-item.is-dragging');
  if (!drag || drag === this) return;
  const r = this.getBoundingClientRect();
  const after = e.clientY > r.top + r.height / 2;
  this.parentNode.insertBefore(drag, after ? this.nextSibling : this);
};

GSS.onDragEnd = function () {
  this.classList.remove('is-dragging');
  GSS.state.dragId = null;
  GSS.state.suppressClickUntil = Date.now() + 250;
};

GSS.onDocClick = function (e) {
  if (Date.now() < GSS.state.suppressClickUntil) e.preventDefault();
};

GSS.onDocKey = async function (e) {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  const row = this;
  if (e.key === 'ArrowUp' && row.previousElementSibling) {
    row.parentNode.insertBefore(row, row.previousElementSibling);
  } else if (e.key === 'ArrowDown' && row.nextElementSibling) {
    row.parentNode.insertBefore(row.nextElementSibling, row);
  } else {
    return;
  }
  const id = row.dataset.id;
  await GSS.persistOrder();
  const again = document.querySelector('.doc-item[data-id="' + id + '"]');
  if (again) again.focus();
};

GSS.persistOrder = async function () {
  const list = GSS.el('docList');
  const ids = Array.from(list.querySelectorAll('.doc-item[data-id]')).map(function (a) {
    return a.dataset.id;
  });
  if (!ids.length) return;
  const before = GSS.state.pads.map(function (p) { return p.id; });
  if (ids.join('|') === before.join('|')) {
    GSS.renderDocList();
    return;
  }
  try {
    const data = await GSS.api('notes/order', { method: 'PUT', body: { ids: ids } });
    GSS.state.pads = data.pads || GSS.state.pads;
  } catch (e) {
    AUTOREGIA.toast('Could not save the new order');
  }
  GSS.renderDocList();
};

/* ── Editing ─────────────────────────────────────────────────────────── */
GSS.onBodyInput = function () {
  if (GSS.state.composing) return;
  const ta = GSS.el('editor');
  const value = ta.value;
  if (GSS.state.sync && GSS.state.syncReady) {
    GSS.state.sync.applyLocalText(value);
  }
  if (!GSS.state.titleTouched) {
    const derived = GSS.deriveTitle(value);
    const input = GSS.el('docTitle');
    if (input.value !== derived) input.value = derived;
  }
  GSS.state.dirty = true;
  GSS.scheduleDerived();
};

GSS.onTitleInput = function () {
  GSS.state.titleTouched = true;
  GSS.state.dirty = true;
  clearTimeout(GSS.state.titleTimer);
  GSS.state.titleTimer = setTimeout(GSS.saveTitleNow, 500);
};

GSS.saveTitleNow = async function () {
  clearTimeout(GSS.state.titleTimer);
  const doc = GSS.state.doc;
  if (!doc || !GSS.state.titleTouched) return;
  const title = (GSS.el('docTitle').value || '').trim() || 'Untitled';
  if (doc.title === title) return;
  try {
    const saved = await GSS.api('notes/' + encodeURIComponent(doc.id), {
      method: 'PUT', body: { title: title },
    });
    if (GSS.state.doc && GSS.state.doc.id === doc.id) {
      GSS.state.doc.title = saved.title;
      GSS.state.doc.updated_at = saved.updated_at;
    }
    GSS.updateSummary(saved);
  } catch (e) {
    AUTOREGIA.toast('Could not save the title');
  }
};

GSS.save = async function () {
  const sync = GSS.state.sync;
  if (sync) await sync.flush();
  await GSS.saveTitleNow();
};

GSS.updateSummary = function (doc) {
  const body = doc.body || '';
  const entry = {
    id: doc.id,
    title: doc.title,
    updated_at: doc.updated_at,
    created_at: doc.created_at,
    order: doc.order == null ? 0 : doc.order,
    words: body.trim() ? body.trim().split(/\s+/).length : 0,
    shares: (doc.shares || []).length,
  };
  GSS.state.pads = GSS.state.pads.filter(function (p) { return p.id !== doc.id; });
  GSS.state.pads.push(entry);
  GSS.state.pads.sort(function (a, b) {
    return (a.order == null ? 0 : a.order) - (b.order == null ? 0 : b.order);
  });
  GSS.renderDocList();
};

GSS.setSaveState = function (kind) {
  const wrap = GSS.el('saveState');
  const label = GSS.el('saveStateText');
  if (!wrap || !label) return;
  const text = { saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…', error: 'Save failed' }[kind] || 'Saved';
  label.textContent = text;
  wrap.classList.toggle('is-dirty', kind === 'dirty' || kind === 'error');
};

/* ── Rendering ───────────────────────────────────────────────────────── */
GSS.renderAll = function () {
  GSS.renderMetrics();
  GSS.renderPreview(true);
  GSS.renderDetails();
};

GSS.renderMetrics = function () {
  const text = GSS.el('editor').value;
  const words = (text.trim().match(/\S+/g) || []).length;
  const chars = text.length;
  const lines = text.split('\n').length;
  const reading = Math.max(0, Math.ceil(words / 220));
  GSS.el('mWords').textContent = words;
  GSS.el('mChars').textContent = chars.toLocaleString();
  GSS.el('mLines').textContent = lines;
  GSS.el('mReading').textContent = reading + 'm';
  GSS.el('metaWords').textContent = words + ' word' + (words === 1 ? '' : 's');
  GSS.el('charCount').textContent = chars.toLocaleString();
  GSS.el('lineCount').textContent = lines;
  const doc = GSS.state.doc;
  if (doc) {
    const entry = GSS.state.pads.find(function (p) { return p.id === doc.id; });
    if (entry && entry.words !== words) {
      entry.words = words;
      GSS.updateActiveRow(entry);
    }
  }
};

GSS.renderPreview = function (force) {
  const target = GSS.el('preview');
  if (!target) return;
  if (GSS.state.mode === 'write') {
    GSS.clearPreview();
    return;
  }
  const text = GSS.el('editor').value;
  if (!force && GSS.state.previewRendered === text && target.firstChild) {
    GSS.state.previewDirty = false;
    return;
  }
  target.innerHTML = AUTOREGIA.Markdown.render(text);
  GSS.state.previewRendered = text;
  GSS.state.previewDirty = false;
};

GSS.renderDetails = function () {
  const doc = GSS.state.doc;
  if (!doc) return;
  const title = (doc.title || 'Untitled').toUpperCase();
  GSS.el('crumbTitle').textContent = title;
  GSS.el('metaUpdated').textContent = 'updated ' + GSS.relative(doc.updated_at);
  GSS.el('infoCreated').textContent = GSS.stamp(doc.created_at);
  GSS.el('infoUpdated').textContent = GSS.relative(doc.updated_at);
  const shared = (doc.shares || []).length;
  GSS.el('metaShared').textContent = shared ? shared + ' share link' + (shared === 1 ? '' : 's') : 'not shared';
};

GSS.setMode = function (mode) {
  GSS.state.mode = mode;
  const split = mode === 'split';
  const showWrite = mode !== 'preview';
  const showPreview = mode !== 'write';
  GSS.el('edArea').classList.toggle('is-split', split);
  GSS.el('writePane').hidden = !showWrite;
  GSS.el('previewPane').hidden = !showPreview;
  document.querySelectorAll('#modeSwitch [data-mode]').forEach(function (b) {
    b.classList.toggle('is-active', b.dataset.mode === mode);
  });
  if (showPreview) GSS.renderPreview(true);
  else GSS.clearPreview();
  if (GSS.state.presence) GSS.state.presence.refresh();
};

/* ── Vim mode (basic modal editing) ─────────────────────────────────── */
GSS.vim = {
  enabled: false,
  mode: 'insert',
  count: '',
  pending: '',
  yank: '',
  desiredCol: null,
  anchor: 0,
  cursor: 0,
};

GSS.railInit = function () {
  const btn = GSS.el('btnRail');
  if (!btn) return;
  btn.onclick = function () {
    GSS.railSet(document.documentElement.classList.contains('gss-rail-off'));
  };
  GSS.railSet(!document.documentElement.classList.contains('gss-rail-off'));
};

GSS.railSet = function (on) {
  on = !!on;
  document.documentElement.classList.toggle('gss-rail-off', !on);
  try { localStorage.setItem('gss.rail', on ? '1' : '0'); } catch (e) { /* ignore */ }
  const btn = GSS.el('btnRail');
  if (btn) {
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.setAttribute('title', on ? 'Hide the details rail' : 'Show the details rail');
    btn.setAttribute('aria-label', on ? 'Hide the details rail' : 'Show the details rail');
  }
};

GSS.vimInit = function () {
  const ta = GSS.el('editor');
  const btn = GSS.el('btnVim');
  if (!ta || !btn) return;
  try { GSS.vim.enabled = localStorage.getItem('gss.vim') === '1'; } catch (e) { GSS.vim.enabled = false; }
  btn.onclick = function () { GSS.vimSetEnabled(!GSS.vim.enabled); };
  ta.addEventListener('keydown', GSS.onVimKey);
  ta.addEventListener('blur', function () {
    if (!GSS.vim.enabled) return;
    GSS.vim.pending = '';
    GSS.vim.count = '';
    GSS.vim.desiredCol = null;
    if (GSS.vimIsVisual()) {
      GSS.vimSetMode('normal');
      GSS.vimMoveTo(GSS.vim.cursor);
    } else {
      GSS.vimSetMode('normal');
    }
  });
  GSS.vimSetEnabled(GSS.vim.enabled);
};

GSS.vimSetEnabled = function (on) {
  GSS.vim.enabled = !!on;
  try { localStorage.setItem('gss.vim', on ? '1' : '0'); } catch (e) { /* ignore */ }
  const btn = GSS.el('btnVim');
  if (btn) {
    btn.classList.toggle('is-active', GSS.vim.enabled);
    btn.setAttribute('aria-pressed', GSS.vim.enabled ? 'true' : 'false');
  }
  GSS.vim.pending = '';
  GSS.vim.count = '';
  GSS.vim.desiredCol = null;
  GSS.vimSetMode(GSS.vim.enabled ? 'normal' : 'insert');
};

GSS.vimReset = function () {
  GSS.vim.pending = '';
  GSS.vim.count = '';
  GSS.vim.desiredCol = null;
  GSS.vimSetMode(GSS.vim.enabled ? 'normal' : 'insert');
};

GSS.vimSetMode = function (mode) {
  GSS.vim.mode = mode;
  const el = GSS.el('footState');
  if (!el) return;
  if (!GSS.vim.enabled) {
    el.className = '';
    el.textContent = 'Ready to think.';
    return;
  }
  el.className = 'vim-state is-' + mode;
  el.textContent = GSS.vimLabel(mode);
};

GSS.vimLabel = function (mode) {
  return {
    insert: '-- INSERT --',
    normal: '-- NORMAL --',
    visual: '-- VISUAL --',
    vline: '-- VISUAL LINE --',
  }[mode] || '-- NORMAL --';
};

GSS.vimRenderStatus = function () {
  if (!GSS.vim.enabled) return;
  const el = GSS.el('footState');
  if (!el) return;
  const suffix = (GSS.vim.count || '') + (GSS.vim.pending || '');
  el.textContent = GSS.vimLabel(GSS.vim.mode) + (suffix ? '  ' + suffix : '');
  el.className = 'vim-state is-' + GSS.vim.mode;
};

GSS.vimCount = function () {
  return Math.max(1, parseInt(GSS.vim.count || '1', 10) || 1);
};

GSS.vimClear = function () {
  GSS.vim.count = '';
  GSS.vim.pending = '';
  GSS.vimRenderStatus();
};

/* ── Caret / line helpers ───────────────────────────────────────────── */
GSS.vimLineStart = function (v, p) { return v.lastIndexOf('\n', Math.max(0, p - 1)) + 1; };
GSS.vimLineEnd = function (v, p) { const i = v.indexOf('\n', p); return i === -1 ? v.length : i; };
GSS.vimIsWord = function (c) { return !!c && /\w/.test(c); };

GSS.vimMoveTo = function (p) {
  const ta = GSS.el('editor');
  const c = Math.max(0, Math.min(p, ta.value.length));
  ta.selectionStart = ta.selectionEnd = c;
};

GSS.vimIsVisual = function () {
  return GSS.vim.mode === 'visual' || GSS.vim.mode === 'vline';
};

GSS.vimCurrentPos = function () {
  return GSS.vimIsVisual() ? GSS.vim.cursor : GSS.el('editor').selectionStart;
};

GSS.vimSelection = function () {
  const ta = GSS.el('editor');
  const v = ta.value;
  let start = Math.min(GSS.vim.anchor, GSS.vim.cursor);
  let end = Math.max(GSS.vim.anchor, GSS.vim.cursor);
  if (GSS.vim.mode === 'vline') {
    start = GSS.vimLineStart(v, start);
    end = GSS.vimLineEnd(v, end);
    if (end < v.length) end += 1;
  } else {
    end = Math.min(v.length, end + 1);   // charwise selection is inclusive
  }
  return { start: start, end: end };
};

GSS.vimUpdateSelection = function () {
  const ta = GSS.el('editor');
  const sel = GSS.vimSelection();
  ta.selectionStart = sel.start;
  ta.selectionEnd = sel.end;
};

GSS.vimWordFwd = function (v, p) {
  if (p >= v.length) return v.length;
  if (GSS.vimIsWord(v[p])) {
    while (p < v.length && GSS.vimIsWord(v[p])) p++;
  } else {
    while (p < v.length && !GSS.vimIsWord(v[p]) && !/\s/.test(v[p])) p++;
  }
  while (p < v.length && /\s/.test(v[p])) p++;
  return p;
};

GSS.vimWordBack = function (v, p) {
  while (p > 0 && /\s/.test(v[p - 1])) p--;
  if (p > 0) {
    p--;
    while (p > 0 && GSS.vimIsWord(v[p - 1])) p--;
  }
  return p;
};

GSS.vimWordEnd = function (v, p) {
  if (p < v.length) p++;
  while (p < v.length && !GSS.vimIsWord(v[p])) p++;
  while (p < v.length - 1 && GSS.vimIsWord(v[p + 1])) p++;
  return Math.min(p, Math.max(0, v.length - 1));
};

GSS.vimVertical = function (dir, n) {
  const ta = GSS.el('editor');
  const v = ta.value;
  let p = GSS.vimCurrentPos();
  let col = GSS.vim.desiredCol;
  if (col == null) {
    col = p - GSS.vimLineStart(v, p);
    GSS.vim.desiredCol = col;
  }
  for (let i = 0; i < n; i++) {
    const start = GSS.vimLineStart(v, p);
    if (dir < 0) {
      if (start === 0) break;
      p = GSS.vimLineStart(v, start - 1);
    } else {
      const end = GSS.vimLineEnd(v, p);
      if (end >= v.length) break;
      p = end + 1;
    }
  }
  const targetStart = GSS.vimLineStart(v, p);
  const targetEnd = GSS.vimLineEnd(v, p);
  const target = Math.min(targetStart + col, targetEnd);
  if (GSS.vimIsVisual()) {
    GSS.vim.cursor = target;
    GSS.vimUpdateSelection();
  } else {
    ta.selectionStart = ta.selectionEnd = target;
  }
};

GSS.vimMotion = function (key, n) {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = GSS.vimCurrentPos();
  let p = pos;
  switch (key) {
    case 'h': p = Math.max(0, pos - n); break;
    case 'l': p = Math.min(v.length, pos + n); break;
    case '0': p = GSS.vimLineStart(v, pos); break;
    case '^': {
      const s = GSS.vimLineStart(v, pos);
      const e = GSS.vimLineEnd(v, pos);
      p = s;
      while (p < e && /\s/.test(v[p])) p++;
      break;
    }
    case '$': p = GSS.vimLineEnd(v, pos); break;
    case 'w': for (let i = 0; i < n; i++) p = GSS.vimWordFwd(v, p); break;
    case 'b': for (let i = 0; i < n; i++) p = GSS.vimWordBack(v, p); break;
    case 'e': for (let i = 0; i < n; i++) p = GSS.vimWordEnd(v, p); break;
    case 'j': case 'k': GSS.vimVertical(key === 'j' ? 1 : -1, n); return;
    case 'G': p = GSS.vimLineStart(v, v.length); break;
  }
  GSS.vim.desiredCol = null;
  if (GSS.vimIsVisual()) {
    GSS.vim.cursor = p;
    GSS.vimUpdateSelection();
  } else {
    GSS.vimMoveTo(p);
  }
};


/* ── Visual mode (v / V) ─────────────────────────────────────────────── */
GSS.vimEnterVisual = function (linewise) {
  const ta = GSS.el('editor');
  GSS.vim.anchor = ta.selectionStart;
  GSS.vim.cursor = ta.selectionStart;
  GSS.vim.pending = '';
  GSS.vim.count = '';
  GSS.vim.desiredCol = null;
  GSS.vimSetMode(linewise ? 'vline' : 'visual');
  GSS.vimUpdateSelection();
  GSS.vimRenderStatus();
};

GSS.vimExitVisual = function () {
  const ta = GSS.el('editor');
  const pos = GSS.vim.cursor;
  GSS.vimSetMode('normal');
  ta.selectionStart = ta.selectionEnd = Math.max(0, Math.min(pos, ta.value.length));
  GSS.vimRenderStatus();
};

GSS.vimVisualDelete = function (change) {
  const sel = GSS.vimSelection();
  if (sel.start === sel.end) {
    GSS.vimExitVisual();
    return;
  }
  GSS.vimSetMode('normal');
  GSS.vimReplace(sel.start, sel.end, '', sel.start);
  if (change) {
    GSS.vimEnterInsert();
  } else {
    GSS.vimSetMode('normal');
    GSS.vimRenderStatus();
  }
};

GSS.vimVisualYank = function () {
  const sel = GSS.vimSelection();
  GSS.vim.yank = GSS.el('editor').value.slice(sel.start, sel.end);
  AUTOREGIA.toast('Yanked ' + (sel.end - sel.start) + ' character' + (sel.end - sel.start === 1 ? '' : 's'));
  GSS.vimExitVisual();
};

GSS.vimSwapEnds = function () {
  const a = GSS.vim.anchor;
  GSS.vim.anchor = GSS.vim.cursor;
  GSS.vim.cursor = a;
  GSS.vimUpdateSelection();
};

/* ── Mutations (normal mode) ─────────────────────────────────────────── */
GSS.vimAfter = function (caret) {
  const ta = GSS.el('editor');
  if (caret != null) ta.selectionStart = ta.selectionEnd = Math.max(0, Math.min(caret, ta.value.length));
  GSS.vim.desiredCol = null;
  GSS.onBodyInput();
  GSS.vimRenderStatus();
};

GSS.vimReplace = function (start, end, text, caret) {
  const ta = GSS.el('editor');
  ta.value = ta.value.slice(0, start) + text + ta.value.slice(end);
  GSS.vimAfter(caret == null ? start + text.length : caret);
};

GSS.vimDeleteChars = function (n) {
  const ta = GSS.el('editor');
  const pos = ta.selectionStart;
  const end = Math.min(ta.value.length, pos + n);
  if (end === pos) return;
  GSS.vimReplace(pos, end, '', pos);
};

GSS.vimBackspace = function (n) {
  const ta = GSS.el('editor');
  const pos = ta.selectionStart;
  const start = Math.max(0, pos - n);
  if (start === pos) return;
  GSS.vimReplace(start, pos, '', start);
};

GSS.vimDeleteLines = function (n) {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  const s = GSS.vimLineStart(v, pos);
  let e = s;
  for (let i = 0; i < n && e < v.length; i++) {
    const nl = v.indexOf('\n', e);
    if (nl === -1) { e = v.length; break; }
    e = nl + 1;
  }
  if (e === s) return;
  GSS.vimReplace(s, e, '', s);
};

GSS.vimDeleteToEol = function () {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  let end = GSS.vimLineEnd(v, pos);
  if (end === pos && v[pos] === '\n') end += 1;
  if (end === pos) return;
  GSS.vimReplace(pos, end, '', pos);
};

GSS.vimDeleteWord = function (n) {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  let end = pos;
  for (let i = 0; i < n; i++) end = GSS.vimWordFwd(v, end);
  if (end === pos) return;
  GSS.vimReplace(pos, end, '', pos);
};

GSS.vimYankLines = function (n) {
  const ta = GSS.el('editor');
  const v = ta.value;
  const s = GSS.vimLineStart(v, ta.selectionStart);
  let e = s;
  for (let i = 0; i < n && e < v.length; i++) {
    const nl = v.indexOf('\n', e);
    if (nl === -1) { e = v.length; break; }
    e = nl + 1;
  }
  GSS.vim.yank = v.slice(s, e);
  AUTOREGIA.toast('Yanked ' + n + ' line' + (n === 1 ? '' : 's'));
};

GSS.vimPaste = function (before) {
  const text = GSS.vim.yank;
  if (!text) return;
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  const ls = GSS.vimLineStart(v, pos);
  const le = GSS.vimLineEnd(v, pos);
  let at, insert = text;
  if (before) {
    at = ls;
  } else if (le < v.length) {
    at = le + 1;
  } else {
    at = v.length;
    if (v.length && !insert.startsWith('\n')) insert = '\n' + insert;
  }
  GSS.vimReplace(at, at, insert, at + insert.length);
};

GSS.vimEnterInsert = function () {
  GSS.vimSetMode('insert');
  GSS.el('editor').focus();
  GSS.vimRenderStatus();
};

GSS.vimInsertLineStart = function () {
  const ta = GSS.el('editor');
  const v = ta.value;
  const s = GSS.vimLineStart(v, ta.selectionStart);
  const e = GSS.vimLineEnd(v, ta.selectionStart);
  let p = s;
  while (p < e && /\s/.test(v[p])) p++;
  ta.selectionStart = ta.selectionEnd = p;
  GSS.vimEnterInsert();
};

GSS.vimAppend = function () {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  ta.selectionStart = ta.selectionEnd = Math.min(v.length, pos + (v[pos] === '\n' ? 0 : 1));
  GSS.vimEnterInsert();
};

GSS.vimAppendEol = function () {
  const ta = GSS.el('editor');
  const pos = GSS.vimLineEnd(ta.value, ta.selectionStart);
  ta.selectionStart = ta.selectionEnd = pos;
  GSS.vimEnterInsert();
};

GSS.vimOpenLine = function (below) {
  const ta = GSS.el('editor');
  const v = ta.value;
  const pos = ta.selectionStart;
  const ls = GSS.vimLineStart(v, pos);
  const le = GSS.vimLineEnd(v, pos);
  if (below) {
    GSS.vimReplace(le, le, '\n', le + 1);
  } else {
    GSS.vimReplace(ls, ls, '\n', ls);
  }
  GSS.vimEnterInsert();
};

GSS.vimUndo = function () {
  const sync = GSS.state.sync;
  if (!sync || !GSS.state.syncReady) return;
  sync.undo();
  GSS.vimSetMode('normal');
  GSS.vimRenderStatus();
};

GSS.vimRedo = function () {
  const sync = GSS.state.sync;
  if (!sync || !GSS.state.syncReady) return;
  sync.redo();
  GSS.vimSetMode('normal');
  GSS.vimRenderStatus();
};

/* ── Key handling ───────────────────────────────────────────────────── */
GSS.onVimKey = function (e) {
  const ta = this;
  if (!GSS.vim.enabled || e.target !== ta) return;

  if (GSS.vim.mode === 'insert') {
    if (e.key === 'Escape' || (e.ctrlKey && e.key === '[')) {
      e.preventDefault();
      GSS.vimSetMode('normal');
      if (ta.selectionStart === ta.selectionEnd && ta.selectionStart > 0) {
        ta.selectionStart = ta.selectionEnd = ta.selectionStart - 1;
      }
      GSS.vimRenderStatus();
    }
    return;
  }

  if (e.metaKey || e.altKey) return;
  const k = e.key;

  if (e.ctrlKey) {
    if (k.toLowerCase() === 'r') { e.preventDefault(); GSS.vimRedo(); }
    return;
  }

  if (GSS.vimIsVisual()) {
    if (k === 'Escape') { e.preventDefault(); GSS.vimExitVisual(); return; }
    if (/^[1-9]$/.test(k) || (k === '0' && GSS.vim.count)) {
      e.preventDefault();
      GSS.vim.count += k;
      GSS.vimRenderStatus();
      return;
    }
    const vn = GSS.vimCount();
    if ('hjklwbe0^$ '.indexOf(k) !== -1 || k === 'G') {
      e.preventDefault();
      GSS.vimMotion(k === ' ' ? 'l' : k, vn);
      GSS.vim.count = '';
      GSS.vimRenderStatus();
      return;
    }
    if (k === 'd' || k === 'x') { e.preventDefault(); GSS.vimVisualDelete(false); GSS.vim.count = ''; return; }
    if (k === 'c') { e.preventDefault(); GSS.vimVisualDelete(true); GSS.vim.count = ''; return; }
    if (k === 'y') { e.preventDefault(); GSS.vimVisualYank(); GSS.vim.count = ''; return; }
    if (k === 'o') { e.preventDefault(); GSS.vimSwapEnds(); return; }
    if (k === 'v' || k === 'V') {
      e.preventDefault();
      const target = k === 'V' ? 'vline' : 'visual';
      if (GSS.vim.mode === target) GSS.vimExitVisual();
      else { GSS.vimSetMode(target); GSS.vimUpdateSelection(); GSS.vimRenderStatus(); }
      return;
    }
    e.preventDefault();
    return;
  }

  if (k === 'Escape') { e.preventDefault(); GSS.vimClear(); return; }

  if (/^[1-9]$/.test(k) || (k === '0' && GSS.vim.count)) {
    e.preventDefault();
    GSS.vim.count += k;
    GSS.vimRenderStatus();
    return;
  }

  const n = GSS.vimCount();

  if (GSS.vim.pending === 'g') {
    e.preventDefault();
    GSS.vim.pending = '';
    if (k === 'g') GSS.vimMoveTo(0);
    else if (k === 'e') GSS.vimMotion('e', n);
    GSS.vim.count = '';
    GSS.vimRenderStatus();
    return;
  }
  if (GSS.vim.pending === 'd') {
    e.preventDefault();
    GSS.vim.pending = '';
    if (k === 'd') GSS.vimDeleteLines(n);
    else if (k === 'w') GSS.vimDeleteWord(n);
    else if (k === '$' || k === 'D' || k === 'e') GSS.vimDeleteToEol();
    GSS.vim.count = '';
    GSS.vimRenderStatus();
    return;
  }
  if (GSS.vim.pending === 'y') {
    e.preventDefault();
    GSS.vim.pending = '';
    if (k === 'y') GSS.vimYankLines(n);
    GSS.vim.count = '';
    GSS.vimRenderStatus();
    return;
  }

  if ('hjklwbe0^$ '.indexOf(k) !== -1 || k === 'G') {
    e.preventDefault();
    GSS.vimMotion(k === ' ' ? 'l' : k, n);
    GSS.vim.count = '';
    GSS.vimRenderStatus();
    return;
  }
  if (k === 'g') { e.preventDefault(); GSS.vim.pending = 'g'; GSS.vimRenderStatus(); return; }
  if (k === 'd') { e.preventDefault(); GSS.vim.pending = 'd'; GSS.vimRenderStatus(); return; }
  if (k === 'y') { e.preventDefault(); GSS.vim.pending = 'y'; GSS.vimRenderStatus(); return; }

  e.preventDefault();
  switch (k) {
    case 'i': GSS.vimEnterInsert(); break;
    case 'I': GSS.vimInsertLineStart(); break;
    case 'a': GSS.vimAppend(); break;
    case 'A': GSS.vimAppendEol(); break;
    case 'o': GSS.vimOpenLine(true); break;
    case 'O': GSS.vimOpenLine(false); break;
    case 'x': GSS.vimDeleteChars(n); break;
    case 'X': GSS.vimBackspace(n); break;
    case 'p': GSS.vimPaste(false); break;
    case 'P': GSS.vimPaste(true); break;
    case 'u': GSS.vimUndo(); break;
    case 'v': GSS.vimEnterVisual(false); break;
    case 'V': GSS.vimEnterVisual(true); break;
    default: GSS.vimClear(); return;
  }
  GSS.vim.count = '';
  GSS.vimRenderStatus();
};

/* ── Formatting helpers ──────────────────────────────────────────────── */
GSS.wrapSelection = function (mark) {
  const ta = GSS.el('editor');
  const a = ta.selectionStart, z = ta.selectionEnd, v = ta.value;
  ta.value = v.slice(0, a) + mark + v.slice(a, z) + mark + v.slice(z);
  ta.focus();
  ta.selectionStart = a + mark.length;
  ta.selectionEnd = z + mark.length;
  GSS.onBodyInput();
};

GSS.prefixLine = function (prefix) {
  const ta = GSS.el('editor');
  const a = ta.selectionStart;
  const start = ta.value.lastIndexOf('\n', a - 1) + 1;
  ta.value = ta.value.slice(0, start) + prefix + ta.value.slice(start);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = a + prefix.length;
  GSS.onBodyInput();
};

GSS.insertText = function (text) {
  const ta = GSS.el('editor');
  const a = ta.selectionStart, z = ta.selectionEnd, v = ta.value;
  ta.value = v.slice(0, a) + text + v.slice(z);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = a + text.length;
  GSS.onBodyInput();
};

/* ── Share panel ─────────────────────────────────────────────────────── */
GSS.toggleShare = function () {
  GSS.state.shareOpen = !GSS.state.shareOpen;
  const panel = GSS.el('sharePanel');
  panel.classList.toggle('hidden', !GSS.state.shareOpen);
  const btn = GSS.el('btnShare');
  if (btn) btn.setAttribute('aria-expanded', GSS.state.shareOpen ? 'true' : 'false');
  if (GSS.state.shareOpen) GSS.renderShare();
};

GSS.renderShare = function () {
  const panel = GSS.el('sharePanel');
  if (!panel || !GSS.state.doc) return;
  const shares = GSS.state.doc.shares || [];
  const rows = shares.map(function (s) {
    const url = GSS.shareUrl(s);
    const editable = s.permission === 'edit';
    return '<div class="share-row">' +
      '<span class="share-perm ' + (editable ? 'is-edit' : 'is-view') + '" title="Permission">' +
      '<gss-icon name="' + (editable ? 'pencil-line' : 'book-open') + '" size="12"></gss-icon> ' + s.permission + '</span>' +
      '<input class="input share-url" value="' + GSS.esc(url) + '" readonly data-ui-select>' +
      '<button class="btn-icon-inline" title="Open in new tab" aria-label="Open in new tab" data-open="' + GSS.esc(url) + '"><gss-icon name="external-link" size="12"></gss-icon></button>' +
      '<button class="btn-icon-inline" title="Copy link" aria-label="Copy link" data-copy="' + GSS.esc(url) + '"><gss-icon name="clipboard-list" size="12"></gss-icon></button>' +
      '<button class="btn-icon-inline" title="Revoke" aria-label="Revoke link" data-revoke="' + GSS.esc(s.token) + '"><gss-icon name="trash-2" size="12"></gss-icon></button>' +
      '</div>';
  }).join('');
  panel.innerHTML =
    '<div class="share-create">' +
    '<span class="share-label">Create a link:</span>' +
    '<button class="btn btn-ghost btn-sm" id="btnShareView"><gss-icon name="book-open" size="12"></gss-icon> View-only</button>' +
    '<button class="btn btn-ghost btn-sm" id="btnShareEdit"><gss-icon name="pencil-line" size="12"></gss-icon> Editable</button>' +
    '<span class="share-hint">view links are read-only; edit links can change this page.</span>' +
    '</div>' +
    (shares.length ? '<div class="share-list">' + rows + '</div>'
                   : '<div class="share-empty">No active links for this page.</div>');

  GSS.el('btnShareView').onclick = function () { GSS.createShare('view'); };
  GSS.el('btnShareEdit').onclick = function () { GSS.createShare('edit'); };
  panel.querySelectorAll('[data-open]').forEach(function (b) {
    b.onclick = function () { window.open(b.dataset.open, '_blank'); };
  });
  panel.querySelectorAll('[data-copy]').forEach(function (b) {
    b.onclick = function () { GSS.copyUrl(b.dataset.copy); };
  });
  panel.querySelectorAll('[data-revoke]').forEach(function (b) {
    b.onclick = function () { GSS.revokeShare(b.dataset.revoke); };
  });
};

GSS.shareUrl = function (grant) {
  if (grant.url) return grant.url;
  const base = location.origin + location.pathname.replace(/[^/]*$/, '');
  return base + 'share/' + grant.token;
};

GSS.createShare = async function (permission) {
  if (!GSS.state.doc) return;
  try {
    const grant = await GSS.api('notes/' + encodeURIComponent(GSS.state.doc.id) + '/share', {
      method: 'POST', body: { permission: permission },
    });
    GSS.state.doc.shares = GSS.state.doc.shares || [];
    GSS.state.doc.shares.push(grant);
    GSS.renderShare();
    GSS.renderDetails();
    AUTOREGIA.toast((permission === 'edit' ? 'Editable' : 'View') + ' link created');
  } catch (e) {
    AUTOREGIA.toast('Could not create link');
  }
};

GSS.revokeShare = async function (token) {
  if (!GSS.state.doc) return;
  const ok = await AUTOREGIA.confirmDialog({
    title: 'Revoke share link',
    message: 'Revoke this share link? Anyone holding it loses access.',
    confirmText: 'Revoke',
  });
  if (!ok) return;
  try {
    await GSS.api('notes/' + encodeURIComponent(GSS.state.doc.id) + '/share/' + encodeURIComponent(token), {
      method: 'DELETE',
    });
    GSS.state.doc.shares = (GSS.state.doc.shares || []).filter(function (s) { return s.token !== token; });
    GSS.renderShare();
    GSS.renderDetails();
    AUTOREGIA.toast('Link revoked');
  } catch (e) {
    AUTOREGIA.toast('Could not revoke link');
  }
};

GSS.copyUrl = async function (url) {
  try {
    await navigator.clipboard.writeText(url);
    AUTOREGIA.toast('Link copied');
  } catch (e) {
    const ta = document.createElement('textarea');
    ta.value = url;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); AUTOREGIA.toast('Link copied'); }
    catch (_) { AUTOREGIA.toast('Copy failed'); }
    document.body.removeChild(ta);
  }
};

/* ── Manual named checkpoints ────────────────────────────────────────── */
/* Checkpoints are explicit persisted snapshots in CouchDB. Editing or
   saving the page never creates one; restoring replaces the current page
   and leaves every checkpoint untouched. */
GSS.Checkpoints = {
  dialog: null,
  docId: null,
  list: [],
  current: null,
  selectedSeq: null,
  _listToken: 0,
  _previewToken: 0,

  fmtWhen: function (iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '—';
    return d.toLocaleString(undefined, {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
    });
  },

  open: function () {
    const doc = GSS.state.doc;
    if (!doc) return;
    if (this.dialog) this.close();
    this.docId = doc.id;
    this.list = [];
    this.current = null;
    this.selectedSeq = null;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML =
      '<div class="modal chk-modal" role="dialog" aria-modal="true" aria-labelledby="chkTitle">' +
        '<div class="modal-header">' +
          '<h2 id="chkTitle">' + GSS.icon('bookmark', 16) + ' Checkpoints — ' +
            GSS.esc(doc.title || 'Untitled') + '</h2>' +
          '<button class="btn-icon" type="button" aria-label="Close" data-x="close">' +
            GSS.icon('x', 16) + '</button>' +
        '</div>' +
        '<div class="modal-body">' +
          '<form class="chk-create" id="chkCreateForm">' +
            '<label class="chk-label" for="chkName">Save the current page as a named checkpoint</label>' +
            '<div class="chk-create-row">' +
              '<input type="text" id="chkName" maxlength="120" autocomplete="off" ' +
                'placeholder="e.g. before restructuring" aria-label="Checkpoint name" data-autofocus>' +
              '<button class="btn btn-primary btn-sm" type="submit" id="chkSaveBtn">' +
                GSS.icon('bookmark', 12) + ' Save checkpoint</button>' +
            '</div>' +
            '<p class="form-hint">Manual only — editing or saving the page never creates checkpoints. ' +
              'Restoring replaces the current page and does not save it first.</p>' +
          '</form>' +
          '<div class="chk-layout">' +
            '<div class="chk-list-col">' +
              '<div class="chk-col-label">Saved checkpoints</div>' +
              '<div class="chk-list" id="chkList" aria-live="polite">' +
                '<div class="chk-empty">Loading…</div></div>' +
            '</div>' +
            '<div class="chk-preview" id="chkPreview">' +
              '<div class="chk-empty">Select a checkpoint to preview it.</div></div>' +
          '</div>' +
        '</div>' +
      '</div>';
    document.body.appendChild(ov);
    this.dialog = AUTOREGIA.dialog(ov, {
      label: 'Checkpoints',
      onClose: function () {
        ov.remove();
        GSS.Checkpoints.dialog = null;
        GSS.Checkpoints.docId = null;
        GSS.Checkpoints.list = [];
        GSS.Checkpoints.current = null;
        GSS.Checkpoints.selectedSeq = null;
        GSS.Checkpoints._listToken++;
        GSS.Checkpoints._previewToken++;
      },
    });
    ov.querySelector('[data-x="close"]').onclick = function () { GSS.Checkpoints.close(); };
    ov.querySelector('#chkCreateForm').onsubmit = function (e) { GSS.Checkpoints.create(e); };
    this.load();
  },

  close: function () {
    if (this.dialog) this.dialog.close();
  },

  load: async function (selectSeq) {
    const docId = this.docId;
    const token = ++this._listToken;
    const listEl = GSS.el('chkList');
    if (!docId || !listEl) return;
    try {
      const data = await GSS.api('notes/' + encodeURIComponent(docId) + '/checkpoints');
      if (token !== this._listToken || docId !== this.docId || !this.dialog) return;
      this.list = data.checkpoints || [];
      this.renderList();
      if (!this.list.length) {
        this.selectedSeq = null;
        this.current = null;
        this.renderEmptyPreview('No checkpoints yet. Name the current page above and save it to keep a restore point.');
        return;
      }
      const seqs = this.list.map(function (c) { return c.seq; });
      let wanted = this.selectedSeq;
      if (selectSeq != null && seqs.indexOf(selectSeq) !== -1) wanted = selectSeq;
      if (wanted == null || seqs.indexOf(wanted) === -1) wanted = this.list[0].seq;
      await this.select(wanted);
    } catch (err) {
      if (token !== this._listToken || docId !== this.docId) return;
      this.list = [];
      this.selectedSeq = null;
      this.current = null;
      const el = GSS.el('chkList');
      if (el) el.innerHTML = '<div class="chk-empty">' + GSS.esc(err.message || 'Could not load checkpoints') + '</div>';
      this.renderEmptyPreview('Checkpoints could not be loaded.');
    }
  },

  renderList: function () {
    const el = GSS.el('chkList');
    if (!el) return;
    if (!this.list.length) {
      el.innerHTML = '<div class="chk-empty">No checkpoints yet.</div>';
      return;
    }
    el.innerHTML = this.list.map(function (c) {
      const active = GSS.Checkpoints.selectedSeq === c.seq;
      return '<button type="button" class="chk-item' + (active ? ' active' : '') + '" data-seq="' + c.seq +
        '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        '<span class="chk-item-name">' + GSS.esc(c.name) + '</span>' +
        '<span class="chk-item-meta">' + GSS.esc(GSS.Checkpoints.fmtWhen(c.created_at)) + ' · ' +
          (c.words || 0) + ' word' + (c.words === 1 ? '' : 's') + '</span>' +
        '</button>';
    }).join('');
    el.querySelectorAll('.chk-item').forEach(function (b) {
      b.onclick = function () { GSS.Checkpoints.select(parseInt(b.dataset.seq, 10)); };
    });
  },

  select: async function (seq) {
    this.selectedSeq = seq;
    this.renderList();
    const docId = this.docId;
    const token = ++this._previewToken;
    const el = GSS.el('chkPreview');
    if (!docId || !el) return;
    el.innerHTML = '<div class="chk-empty">Loading checkpoint…</div>';
    try {
      const cp = await GSS.api('notes/' + encodeURIComponent(docId) + '/checkpoints/' + seq);
      if (token !== this._previewToken || docId !== this.docId || !this.dialog) return;
      this.current = cp;
      this.renderPreview(cp);
    } catch (err) {
      if (token !== this._previewToken || docId !== this.docId) return;
      this.current = null;
      this.renderEmptyPreview(err.message || 'Could not load that checkpoint.');
    }
  },

  renderEmptyPreview: function (message) {
    const el = GSS.el('chkPreview');
    if (el) el.innerHTML = '<div class="chk-empty">' + GSS.esc(message) + '</div>';
  },

  renderPreview: function (cp) {
    const el = GSS.el('chkPreview');
    if (!el) return;
    const words = cp.words || 0;
    const body = cp.body
      ? AUTOREGIA.Markdown.render(cp.body)
      : '<p class="chk-empty">This checkpoint has an empty body.</p>';
    el.innerHTML =
      '<div class="chk-preview-head">' +
        '<div class="chk-preview-meta">' +
          '<div class="chk-preview-name">' + GSS.esc(cp.name) + '</div>' +
          '<div class="chk-preview-sub">' + GSS.esc(this.fmtWhen(cp.created_at)) + ' · ' +
            words + ' word' + (words === 1 ? '' : 's') + ' · title “' +
            GSS.esc(cp.title || 'Untitled') + '”</div>' +
        '</div>' +
        '<div class="chk-preview-actions">' +
          '<button type="button" class="btn btn-secondary btn-sm" id="chkDeleteBtn">' +
            GSS.icon('trash-2', 12) + ' Delete</button>' +
          '<button type="button" class="btn btn-primary btn-sm" id="chkRestoreBtn">' +
            GSS.icon('history', 12) + ' Restore</button>' +
        '</div>' +
      '</div>' +
      '<div class="chk-preview-body"><div class="scratch-doc">' + body + '</div></div>';
    el.querySelector('#chkRestoreBtn').onclick = function () { GSS.Checkpoints.restore(cp); };
    el.querySelector('#chkDeleteBtn').onclick = function () { GSS.Checkpoints.remove(cp); };
  },

  create: async function (e) {
    e.preventDefault();
    const docId = this.docId;
    const input = GSS.el('chkName');
    if (!docId || !input) return;
    const name = input.value.trim();
    if (!name) {
      input.focus();
      AUTOREGIA.toast('Name the checkpoint first');
      return;
    }
    const btn = GSS.el('chkSaveBtn');
    if (btn) { btn.disabled = true; btn.setAttribute('aria-busy', 'true'); }
    try {
      await GSS.save();  // flush pending edits so the snapshot is the visible page
      if (!this.dialog || docId !== this.docId) return;
      const cp = await GSS.api('notes/' + encodeURIComponent(docId) + '/checkpoints', {
        method: 'POST', body: { name: name },
      });
      if (!this.dialog || docId !== this.docId) return;
      input.value = '';
      await this.load(cp.seq);
      AUTOREGIA.toast('Checkpoint saved');
    } catch (err) {
      AUTOREGIA.toast(err.message || 'Could not save checkpoint');
    } finally {
      if (btn) { btn.disabled = false; btn.removeAttribute('aria-busy'); }
    }
  },

  remove: async function (cp) {
    const docId = this.docId;
    if (!docId || !cp) return;
    const ok = await AUTOREGIA.confirmDialog({
      title: 'Delete checkpoint',
      message: 'Delete checkpoint “' + cp.name + '”? The current page is not affected.',
      confirmText: 'Delete',
    });
    if (!ok || docId !== this.docId) return;
    try {
      await GSS.api('notes/' + encodeURIComponent(docId) + '/checkpoints/' + cp.seq, { method: 'DELETE' });
      if (!this.dialog || docId !== this.docId) return;
      if (this.selectedSeq === cp.seq) this.selectedSeq = null;
      this.current = null;
      await this.load();
      const first = document.querySelector('#chkList .chk-item');
      if (first) first.focus();
      AUTOREGIA.toast('Checkpoint deleted');
    } catch (err) {
      AUTOREGIA.toast(err.message || 'Could not delete checkpoint');
    }
  },

  restore: async function (cp) {
    const docId = this.docId;
    if (!docId || !cp) return;
    const ok = await AUTOREGIA.confirmDialog({
      title: 'Restore checkpoint',
      message: 'Replace the current title and body with checkpoint “' + cp.name +
        '”? The current content is not saved automatically — save it as a checkpoint first if you want to keep it.',
      confirmText: 'Restore',
    });
    if (!ok || docId !== this.docId) return;
    try {
      await GSS.save();  // flush pending edits before the restore lands
      if (!this.dialog || docId !== this.docId) return;
      const saved = await GSS.api('notes/' + encodeURIComponent(docId) + '/checkpoints/' + cp.seq + '/restore', {
        method: 'POST',
      });
      this.close();
      if (GSS.state.doc && GSS.state.doc.id === saved.id) {
        GSS.updateSummary(saved);
        await GSS.openPad(saved.id);
      }
      AUTOREGIA.toast('Restored checkpoint “' + cp.name + '”');
    } catch (err) {
      AUTOREGIA.toast(err.message || 'Could not restore checkpoint');
    }
  },
};

/* ── Keyboard ────────────────────────────────────────────────────────── */
GSS.onKey = function (e) {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  const key = e.key.toLowerCase();
  const inEditor = document.activeElement === GSS.el('editor');
  if (key === 's') {
    e.preventDefault();
    GSS.save();
  } else if (key === 'b' && inEditor) {
    e.preventDefault();
    GSS.wrapSelection('**');
  } else if (key === 'i' && inEditor) {
    e.preventDefault();
    GSS.wrapSelection('*');
  } else if (key === 'n' && e.altKey) {
    e.preventDefault();
    GSS.newPad();
  }
};

/* ── Utilities ───────────────────────────────────────────────────────── */
GSS.deriveTitle = function (body) {
  const text = body || '';
  let start = 0;
  while (start <= text.length) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = text.length;
    if (text.charCodeAt(start) === 35 && text.charCodeAt(start + 1) === 32) {
      return text.slice(start + 2, end).trim().slice(0, 120) || 'Untitled';
    }
    if (end === text.length) break;
    start = end + 1;
  }
  return 'Untitled';
};

GSS.esc = function (s) {
  if (s == null) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
};

GSS.relative = function (iso) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + 'h ago';
  const d = Math.round(h / 24);
  if (d < 30) return d + 'd ago';
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

GSS.stamp = function (iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
};

document.addEventListener('DOMContentLoaded', GSS.init);
