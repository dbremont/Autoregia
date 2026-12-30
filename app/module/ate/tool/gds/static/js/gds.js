/* ════════════════════════════════════════════════════════════
   GDS — General Document System (client)

   A list of persistent Markdown + LaTeX documents ("documents"), one open
   at a time: sidebar list, title, Write / Split / Preview editor, and
   debounced REST autosave. No rail, shares, checkpoints, vim, or CRDT.

   Server: ../../server.py — /api/gds/documents (list, create, get, put, delete).
   Rendering: AUTOREGIA.Markdown + KaTeX.
   ════════════════════════════════════════════════════════════ */
window.GDS = window.GDS || {};

GDS.state = {
  docs: [],
  doc: null,
  mode: 'write',
  dirty: false,
  saving: false,
  saveTimer: null,
  savePromise: null,
  pendingSave: false,
  derivedTimer: null,
  editSeq: 0,
  openToken: 0,
  titleTouched: false,
  composing: false,
  previewDirty: false,
  previewRendered: '',
};

GDS.el = function (id) { return document.getElementById(id); };
GDS.api = function (path, opts) { return AUTOREGIA.api('api/gds/' + path, opts); };

/* ── Boot ────────────────────────────────────────────────────────────── */
GDS.defaultMode = function () {
  let mode = 'write';
  try { mode = localStorage.getItem('gds.defaultMode') || 'write'; } catch (e) { /* ignore */ }
  return ['write', 'split', 'preview'].indexOf(mode) !== -1 ? mode : 'write';
};

GDS.init = async function () {
  GDS.state.mode = GDS.defaultMode();

  GDS.el('navNew').onclick = GDS.newDoc;
  GDS.el('emptyNew').onclick = GDS.newDoc;
  GDS.el('btnDelete').onclick = GDS.deleteDoc;

  const editor = GDS.el('editor');
  editor.addEventListener('input', GDS.onBodyInput);
  editor.addEventListener('compositionstart', function () { GDS.state.composing = true; });
  editor.addEventListener('compositionend', function () {
    GDS.state.composing = false;
    GDS.onBodyInput();
  });
  GDS.el('docTitle').addEventListener('input', GDS.onTitleInput);
  window.addEventListener('pagehide', GDS.flushBeacon);
  window.addEventListener('hashchange', GDS.onHashChange);

  document.querySelectorAll('[data-wrap]').forEach(function (b) {
    b.onclick = function () { GDS.wrapSelection(b.dataset.wrap); };
  });
  document.querySelectorAll('[data-prefix]').forEach(function (b) {
    b.onclick = function () { GDS.prefixLine(b.dataset.prefix); };
  });
  document.querySelectorAll('[data-insert]').forEach(function (b) {
    b.onclick = function () { GDS.insertText(b.dataset.insert); };
  });
  document.querySelectorAll('#modeSwitch [data-mode]').forEach(function (b) {
    b.onclick = function () { GDS.setMode(b.dataset.mode, true); };
  });
  document.addEventListener('keydown', GDS.onKey);

  GDS.setMode(GDS.state.mode, false);
  await GDS.loadDocs();

  const wanted = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  if (wanted) {
    const ok = await GDS.openDoc(wanted);
    if (!ok) {
      if (GDS.state.docs.length) await GDS.openDoc(GDS.state.docs[0].id);
      else GDS.showEmpty(true);
    }
  } else if (GDS.state.docs.length) {
    await GDS.openDoc(GDS.state.docs[0].id);
  } else {
    GDS.showEmpty(true);
  }
};

/* ── Document list ───────────────────────────────────────────────────── */
GDS.loadDocs = async function () {
  try {
    const data = await GDS.api('documents');
    GDS.state.docs = data.documents || [];
  } catch (e) {
    GDS.state.docs = [];
    AUTOREGIA.toast('Could not load documents');
  }
  GDS.renderDocList();
};

GDS.renderDocList = function () {
  const list = GDS.el('docList');
  if (!list) return;
  const current = GDS.state.doc && GDS.state.doc.id;
  if (!GDS.state.docs.length) {
    list.innerHTML = '<div class="doc-item doc-item-empty"><span class="doc-name">No documents yet</span></div>';
    return;
  }
  list.innerHTML = GDS.state.docs.map(function (d) {
    return '<a class="doc-item' + (d.id === current ? ' is-active' : '') + '" href="#' + GDS.esc(d.id) + '"' +
      (d.id === current ? ' aria-current="page"' : '') + ' data-id="' + GDS.esc(d.id) + '">' +
      '<span class="doc-name">' + GDS.esc(d.title || 'Untitled') + '</span>' +
      '<small>' + (d.words || 0) + ' word' + (d.words === 1 ? '' : 's') + ' · ' + GDS.relative(d.updated_at) + '</small>' +
      '</a>';
  }).join('');
};

GDS.updateListEntry = function (doc) {
  const entry = GDS.state.docs.find(function (d) { return d.id === doc.id; });
  if (!entry) {
    GDS.state.docs.unshift({
      id: doc.id, title: doc.title, words: (doc.body || '').split(/\s+/).filter(Boolean).length,
      created_at: doc.created_at, updated_at: doc.updated_at,
    });
  } else {
    entry.title = doc.title;
    entry.updated_at = doc.updated_at;
    entry.words = (doc.body || '').split(/\s+/).filter(Boolean).length;
  }
  GDS.renderDocList();
};

GDS.onHashChange = async function () {
  const id = decodeURIComponent((location.hash || '').replace(/^#/, ''));
  if (!id) return;
  if (GDS.state.doc && GDS.state.doc.id === id) return;
  await GDS.openDoc(id);
};

/* ── Document lifecycle ─────────────────────────────────────────────── */
GDS.showEmpty = function (show) {
  const empty = GDS.el('emptyState');
  const workspace = GDS.el('workspace');
  if (empty) empty.hidden = !show;
  if (workspace) workspace.hidden = !!show;
  if (show) {
    GDS.state.doc = null;
    GDS.state.dirty = false;
    GDS.state.previewRendered = '';
    GDS.setSaveState('none');
    GDS.renderDocList();
  }
};

GDS.openDoc = async function (id) {
  if (!id) return false;
  const token = ++GDS.state.openToken;
  await GDS.flush();
  if (token !== GDS.state.openToken) return false;

  let doc;
  try {
    doc = await GDS.api('documents/' + encodeURIComponent(id));
  } catch (e) {
    AUTOREGIA.toast('Could not open that document');
    return false;
  }
  if (token !== GDS.state.openToken) return false;

  clearTimeout(GDS.state.saveTimer);
  GDS.state.saveTimer = null;
  GDS.state.doc = doc;
  GDS.state.titleTouched = false;
  GDS.state.dirty = false;
  GDS.state.saving = false;
  GDS.state.pendingSave = false;
  GDS.state.editSeq = 0;
  GDS.state.composing = false;
  GDS.state.previewRendered = '';
  GDS.state.previewDirty = true;

  GDS.el('docTitle').value = doc.title || '';
  GDS.el('editor').value = doc.body || '';
  GDS.showEmpty(false);
  GDS.renderAll();
  GDS.renderDocList();
  GDS.setSaveState('saved');
  if (location.hash !== '#' + doc.id) {
    history.replaceState(null, '', '#' + doc.id);
  }
  return true;
};

GDS.newDoc = async function () {
  await GDS.flush();
  let doc;
  try {
    doc = await GDS.api('documents', { method: 'POST', body: { title: 'Untitled', body: '' } });
  } catch (e) {
    AUTOREGIA.toast('Could not create a document');
    return;
  }
  GDS.updateListEntry(doc);
  history.replaceState(null, '', '#' + doc.id);
  await GDS.openDoc(doc.id);
};

GDS.deleteDoc = async function () {
  const doc = GDS.state.doc;
  if (!doc) return;
  const ok = await AUTOREGIA.confirmDialog({
    title: 'Delete document',
    message: 'Delete “' + (doc.title || 'Untitled') + '”? This cannot be undone. Actions that link to it will show it as unavailable.',
    confirmText: 'Delete',
    cancelText: 'Cancel',
  });
  if (!ok) return;

  clearTimeout(GDS.state.saveTimer);
  GDS.state.saveTimer = null;
  try {
    await GDS.api('documents/' + encodeURIComponent(doc.id), { method: 'DELETE' });
  } catch (e) {
    AUTOREGIA.toast('Could not delete the document');
    return;
  }
  GDS.state.docs = GDS.state.docs.filter(function (d) { return d.id !== doc.id; });
  AUTOREGIA.toast('Document deleted');
  if (GDS.state.docs.length) {
    const next = GDS.state.docs[0];
    history.replaceState(null, '', '#' + next.id);
    await GDS.openDoc(next.id);
  } else {
    history.replaceState(null, '', location.pathname + location.search);
    GDS.showEmpty(true);
  }
};

/* ── Editing & saving ───────────────────────────────────────────────── */
GDS.onBodyInput = function () {
  if (GDS.state.composing || !GDS.state.doc) return;
  const value = GDS.el('editor').value;
  if (!GDS.state.titleTouched) {
    const derived = GDS.deriveTitle(value);
    const input = GDS.el('docTitle');
    if (input.value !== derived) input.value = derived;
  }
  GDS.markChanged();
  GDS.scheduleDerived();
};

GDS.onTitleInput = function () {
  if (!GDS.state.doc) return;
  GDS.state.titleTouched = true;
  GDS.markChanged();
};

GDS.markChanged = function () {
  GDS.state.editSeq++;
  GDS.state.dirty = true;
  GDS.setSaveState('dirty');
  GDS.scheduleSave(600);
};

GDS.scheduleSave = function (delay) {
  clearTimeout(GDS.state.saveTimer);
  GDS.state.saveTimer = setTimeout(function () { GDS.save(); }, delay == null ? 600 : delay);
};

GDS.save = async function () {
  if (!GDS.state.doc) return;
  clearTimeout(GDS.state.saveTimer);
  GDS.state.saveTimer = null;
  if (GDS.state.saving) {
    GDS.state.pendingSave = true;
    return GDS.state.savePromise;
  }

  const id = GDS.state.doc.id;
  const seq = GDS.state.editSeq;
  const title = (GDS.el('docTitle').value || '').trim() || 'Untitled';
  const body = GDS.el('editor').value;
  GDS.state.saving = true;
  GDS.state.pendingSave = false;
  GDS.setSaveState('saving');

  GDS.state.savePromise = (async function () {
    try {
      const saved = await GDS.api('documents/' + encodeURIComponent(id), {
        method: 'PUT', body: { title: title, body: body },
      });
      if (GDS.state.doc && GDS.state.doc.id === id) {
        GDS.state.doc.title = saved.title;
        GDS.state.doc.body = saved.body;
        GDS.state.doc.created_at = saved.created_at;
        GDS.state.doc.updated_at = saved.updated_at;
        GDS.updateListEntry(saved);
        GDS.renderMeta();
        if (GDS.state.editSeq === seq) {
          GDS.state.dirty = false;
          GDS.setSaveState('saved');
        }
      }
    } catch (e) {
      if (GDS.state.doc && GDS.state.doc.id === id) GDS.setSaveState('error');
      AUTOREGIA.toast('Could not save the document');
    } finally {
      GDS.state.saving = false;
      GDS.state.savePromise = null;
      if (GDS.state.pendingSave || (GDS.state.doc && GDS.state.doc.id === id && GDS.state.dirty && GDS.state.editSeq !== seq)) {
        GDS.state.pendingSave = false;
        GDS.scheduleSave(300);
      }
    }
  })();
  return GDS.state.savePromise;
};

GDS.flush = async function () {
  let guard = 0;
  while (GDS.state.doc && GDS.state.dirty && guard++ < 3) {
    await GDS.save();
    if (GDS.state.dirty && !GDS.state.saving) {
      // A failed save should not trap document switching forever.
      break;
    }
  }
};

GDS.flushBeacon = function () {
  const doc = GDS.state.doc;
  if (!doc || !GDS.state.dirty) return;
  const title = (GDS.el('docTitle').value || '').trim() || 'Untitled';
  const body = GDS.el('editor').value;
  try {
    fetch('api/gds/documents/' + encodeURIComponent(doc.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title, body: body }),
      keepalive: true,
    });
  } catch (e) { /* page is unloading */ }
};

GDS.setSaveState = function (kind) {
  const wrap = GDS.el('saveState');
  const label = GDS.el('saveStateText');
  if (!wrap || !label) return;
  const text = {
    saved: 'Saved', dirty: 'Unsaved changes', saving: 'Saving…',
    error: 'Save failed', none: 'No document',
  }[kind] || 'Saved';
  label.textContent = text;
  wrap.classList.toggle('is-dirty', kind === 'dirty' || kind === 'error');
  wrap.classList.toggle('is-none', kind === 'none');
};

/* ── Rendering ──────────────────────────────────────────────────────── */
GDS.renderAll = function () {
  GDS.renderMeta();
  GDS.renderPreview(true);
  const doc = GDS.state.doc;
  if (!doc) return;
  GDS.el('crumbTitle').textContent = (doc.title || 'Untitled').toUpperCase();
};

GDS.renderMeta = function () {
  const text = GDS.el('editor').value;
  const words = (text.trim().match(/\S+/g) || []).length;
  const chars = text.length;
  const lines = text.split('\n').length;
  const doc = GDS.state.doc;
  GDS.el('metaWords').textContent = words + ' word' + (words === 1 ? '' : 's');
  GDS.el('charCount').textContent = chars.toLocaleString();
  GDS.el('lineCount').textContent = lines;
  if (doc) GDS.el('metaUpdated').textContent = 'updated ' + GDS.relative(doc.updated_at);
  const entry = doc && GDS.state.docs.find(function (d) { return d.id === doc.id; });
  if (entry && entry.words !== words) {
    entry.words = words;
    GDS.renderDocList();
  }
  const title = doc ? (doc.title || 'Untitled') : '';
  if (GDS.el('crumbTitle')) GDS.el('crumbTitle').textContent = title.toUpperCase();
};

GDS.scheduleDerived = function () {
  if (GDS.state.derivedTimer) return;
  GDS.state.derivedTimer = setTimeout(function () {
    GDS.state.derivedTimer = null;
    GDS.renderMeta();
    GDS.state.previewDirty = true;
    if (GDS.state.mode !== 'write') GDS.renderPreview();
  }, 80);
};

GDS.renderPreview = function (force) {
  const target = GDS.el('preview');
  if (!target) return;
  if (GDS.state.mode === 'write') {
    target.innerHTML = '';
    GDS.state.previewRendered = '';
    GDS.state.previewDirty = false;
    return;
  }
  const text = GDS.el('editor').value;
  if (!force && GDS.state.previewRendered === text && target.firstChild) {
    GDS.state.previewDirty = false;
    return;
  }
  target.innerHTML = AUTOREGIA.Markdown.render(text);
  GDS.state.previewRendered = text;
  GDS.state.previewDirty = false;
};

GDS.setMode = function (mode, persist) {
  if (['write', 'split', 'preview'].indexOf(mode) === -1) mode = 'write';
  GDS.state.mode = mode;
  if (persist) {
    try { localStorage.setItem('gds.defaultMode', mode); } catch (e) { /* ignore */ }
  }
  const split = mode === 'split';
  const showWrite = mode !== 'preview';
  const showPreview = mode !== 'write';
  GDS.el('edArea').classList.toggle('is-split', split);
  GDS.el('writePane').hidden = !showWrite;
  GDS.el('previewPane').hidden = !showPreview;
  document.querySelectorAll('#modeSwitch [data-mode]').forEach(function (b) {
    b.classList.toggle('is-active', b.dataset.mode === mode);
  });
  if (showPreview) GDS.renderPreview(true);
  else GDS.clearPreview();
};

GDS.clearPreview = function () {
  const target = GDS.el('preview');
  if (target) target.innerHTML = '';
  GDS.state.previewRendered = '';
  GDS.state.previewDirty = false;
};

/* ── Formatting helpers ──────────────────────────────────────────────── */
GDS.wrapSelection = function (mark) {
  const ta = GDS.el('editor');
  const a = ta.selectionStart, z = ta.selectionEnd, v = ta.value;
  ta.value = v.slice(0, a) + mark + v.slice(a, z) + mark + v.slice(z);
  ta.focus();
  ta.selectionStart = a + mark.length;
  ta.selectionEnd = z + mark.length;
  GDS.onBodyInput();
};

GDS.prefixLine = function (prefix) {
  const ta = GDS.el('editor');
  const a = ta.selectionStart;
  const start = ta.value.lastIndexOf('\n', a - 1) + 1;
  ta.value = ta.value.slice(0, start) + prefix + ta.value.slice(start);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = a + prefix.length;
  GDS.onBodyInput();
};

GDS.insertText = function (text) {
  const ta = GDS.el('editor');
  const a = ta.selectionStart, z = ta.selectionEnd, v = ta.value;
  ta.value = v.slice(0, a) + text + v.slice(z);
  ta.focus();
  ta.selectionStart = ta.selectionEnd = a + text.length;
  GDS.onBodyInput();
};

GDS.onKey = function (e) {
  const mod = e.metaKey || e.ctrlKey;
  if (!mod) return;
  const key = e.key.toLowerCase();
  const inEditor = document.activeElement === GDS.el('editor');
  if (key === 's') {
    e.preventDefault();
    GDS.save();
  } else if (key === 'b' && inEditor) {
    e.preventDefault();
    GDS.wrapSelection('**');
  } else if (key === 'i' && inEditor) {
    e.preventDefault();
    GDS.wrapSelection('*');
  }
};

/* ── Utilities ──────────────────────────────────────────────────────── */
GDS.deriveTitle = function (body) {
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

GDS.esc = function (s) {
  if (s == null) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
};

GDS.relative = function (iso) {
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

document.addEventListener('DOMContentLoaded', GDS.init);
