/* AOOS Documents — links work items (actions) to GDS documents.
 *
 * AOOS owns the link (action.document_ids); GDS owns title, body and the
 * editor. Links are loose references: if GDS is down or a document was
 * deleted, the action still loads and shows the missing reference. */
window.AO = window.AO || {};

AO.Documents = AO.Documents || {};
AO.Documents.GDS_API = '/ate/tool/gds/api/gds/documents';
AO.Documents.GDS_BASE = '/ate/tool/gds/';
AO.Documents._hydrateToken = 0;
AO.Documents._pickerToken = 0;
AO.Documents._pickerActionId = null;
AO.Documents._pickerDocs = [];
AO.Documents._pickerFailed = false;
AO.Documents._searchBound = false;
AO.Documents._busy = false;

AO.Documents.docUrl = function (id) {
  return AO.Documents.GDS_BASE + '#' + encodeURIComponent(id);
};

AO.Documents._fetchDocs = async function () {
  const res = await fetch(AO.Documents.GDS_API);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const data = await res.json();
  return Array.isArray(data.documents) ? data.documents : [];
};

AO.Documents.sectionHTML = function (a) {
  const id = AO.esc(a.id);
  return '<section class="action-page-section" id="actionDocumentsSection" aria-labelledby="actionDocsHeading">' +
    '<div class="action-section-head">' +
      '<span class="action-section-eyebrow">Working files</span>' +
      '<h2 id="actionDocsHeading">Documents</h2>' +
      '<p class="action-section-sub">Markdown documents attached to this work item. Content lives in the General Document System.</p>' +
    '</div>' +
    '<div class="action-docs" id="actionDocuments" data-action-id="' + id + '">' +
      '<p class="action-empty-note">Loading documents…</p>' +
    '</div>' +
    '<div class="action-docs-toolbar">' +
      '<button type="button" class="btn btn-primary btn-sm" data-ui-click="AO.Documents.create" data-ui-arg1="' + id + '"><ao-icon name="plus" size="12"></ao-icon> New document</button>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-ui-click="AO.Documents.openPicker" data-ui-arg1="' + id + '"><ao-icon name="link-2" size="12"></ao-icon> Link existing</button>' +
    '</div>' +
  '</section>';
};

AO.Documents.hydrate = async function (a) {
  const token = ++AO.Documents._hydrateToken;
  const host = document.getElementById('actionDocuments');
  if (!host || !a) return;
  let docs = [];
  let failed = false;
  try {
    docs = await AO.Documents._fetchDocs();
  } catch (e) {
    failed = true;
  }
  if (token !== AO.Documents._hydrateToken || !host.isConnected) return;
  const cur = AO.Store.getById(a.id) || a;
  host.innerHTML = AO.Documents.listHTML(cur, docs, failed);
};

AO.Documents.listHTML = function (a, docs, failed) {
  const ids = Array.isArray(a.document_ids) ? a.document_ids : [];
  if (!ids.length) return '<p class="action-empty-note">No documents attached yet.</p>';
  const byId = {};
  docs.forEach(function (d) { byId[d.id] = d; });
  const rows = ids.map(function (docId) {
    const d = byId[docId];
    const unlink = '<button type="button" class="btn-icon-inline action-doc-unlink" title="Unlink document" aria-label="Unlink ' +
      AO.esc(d ? (d.title || docId) : docId) + '" data-ui-click="AO.Documents.unlink" data-ui-arg1="' +
      AO.esc(a.id) + '" data-ui-arg2="' + AO.esc(docId) + '"><ao-icon name="x" size="12"></ao-icon></button>';
    if (!d) {
      return '<div class="action-doc-row is-missing">' +
        '<span class="action-doc-icon" aria-hidden="true"><ao-icon name="file-text" size="16"></ao-icon></span>' +
        '<div class="action-doc-main">' +
          '<span class="action-doc-title">' + (failed ? 'GDS unavailable' : 'Document unavailable') + '</span>' +
          '<span class="action-doc-meta"><span class="mono">' + AO.esc(docId) + '</span>' +
            (failed ? ' · linked reference kept' : ' · deleted in GDS') + '</span>' +
        '</div>' + unlink +
      '</div>';
    }
    const words = d.words || 0;
    return '<div class="action-doc-row">' +
      '<span class="action-doc-icon" aria-hidden="true"><ao-icon name="file-text" size="16"></ao-icon></span>' +
      '<div class="action-doc-main">' +
        '<a class="action-doc-title" href="' + AO.esc(AO.Documents.docUrl(d.id)) + '" target="_blank" rel="noopener">' +
          AO.esc(d.title || 'Untitled') + '</a>' +
        '<span class="action-doc-meta"><span class="mono">' + AO.esc(d.id) + '</span> · ' +
          words + ' word' + (words === 1 ? '' : 's') + ' · updated ' + AO.esc(AO.fmtDate(d.updated_at)) + '</span>' +
      '</div>' + unlink +
    '</div>';
  }).join('');
  return '<div class="action-doc-list">' + rows + '</div>' +
    (failed ? '<p class="action-docs-note">Could not reach GDS; linked document references are still saved.</p>' : '');
};

AO.Documents._saveIds = async function (actionId, ids) {
  try {
    await AO.Store.updateAction(actionId, { document_ids: ids });
  } catch (e) {
    AO.toast('Could not update linked documents');
    return false;
  }
  if (AO.currentView === 'action-view') AO.applyRoute();
  return true;
};

AO.Documents.unlink = async function (actionId, docId) {
  const a = AO.Store.getById(actionId);
  if (!a) return;
  const ids = (a.document_ids || []).filter(function (id) { return id !== docId; });
  if (await AO.Documents._saveIds(actionId, ids)) AO.toast('Document unlinked');
};

AO.Documents.pick = async function (actionId, docId) {
  const a = AO.Store.getById(actionId);
  if (!a) return;
  const ids = (a.document_ids || []).slice();
  if (ids.indexOf(docId) !== -1) return;
  ids.push(docId);
  AO.Documents.closePicker();
  if (await AO.Documents._saveIds(actionId, ids)) AO.toast('Document linked');
};

AO.Documents.create = async function (actionId) {
  if (AO.Documents._busy) return;
  const a = AO.Store.getById(actionId);
  if (!a) return;
  AO.Documents._busy = true;
  const base = (a.title || AO._actionLabel(a) || 'Untitled').trim();
  try {
    const res = await fetch(AO.Documents.GDS_API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: base + ' — notes', body: '' }),
    });
    let doc = null;
    try { doc = await res.json(); } catch (e) { /* non-json */ }
    if (!res.ok || !doc || !doc.id) throw new Error((doc && doc.error) || 'HTTP ' + res.status);
    const ids = (a.document_ids || []).slice();
    ids.push(doc.id);
    const saved = await AO.Documents._saveIds(actionId, ids);
    if (saved) AO.toast('Document created and linked');
  } catch (e) {
    AO.toast('Could not create a GDS document');
  } finally {
    AO.Documents._busy = false;
  }
};

AO.Documents.openPicker = async function (actionId) {
  AO.Documents._pickerActionId = actionId;
  AO.Documents._pickerDocs = [];
  AO.Documents._pickerFailed = false;
  const input = document.getElementById('docPickerSearch');
  if (input) input.value = '';
  AO.Documents._bindPickerSearch();
  AO.Documents._pickerDlg = AO.openDialog('docPickerModal', 'Link a document');
  const listEl = document.getElementById('docPickerList');
  if (listEl) listEl.innerHTML = '<p class="action-empty-note">Loading documents…</p>';
  const token = ++AO.Documents._pickerToken;
  try {
    const docs = await AO.Documents._fetchDocs();
    if (token !== AO.Documents._pickerToken) return;
    AO.Documents._pickerDocs = docs;
  } catch (e) {
    if (token !== AO.Documents._pickerToken) return;
    AO.Documents._pickerFailed = true;
  }
  AO.Documents._renderPicker();
};

AO.Documents._bindPickerSearch = function () {
  if (AO.Documents._searchBound) return;
  const input = document.getElementById('docPickerSearch');
  if (!input) return;
  input.addEventListener('input', function () { AO.Documents._renderPicker(); });
  AO.Documents._searchBound = true;
};

AO.Documents._renderPicker = function () {
  const listEl = document.getElementById('docPickerList');
  if (!listEl) return;
  if (AO.Documents._pickerFailed) {
    listEl.innerHTML = '<p class="action-empty-note">Could not load GDS documents.</p>';
    return;
  }
  const a = AO.Store.getById(AO.Documents._pickerActionId);
  const linked = a && Array.isArray(a.document_ids) ? a.document_ids : [];
  const input = document.getElementById('docPickerSearch');
  const q = (input && input.value || '').trim().toLowerCase();
  const docs = AO.Documents._pickerDocs.filter(function (d) {
    if (linked.indexOf(d.id) !== -1) return false;
    if (!q) return true;
    return ((d.title || 'Untitled') + ' ' + d.id).toLowerCase().indexOf(q) !== -1;
  });
  if (!docs.length) {
    listEl.innerHTML = '<p class="action-empty-note">' +
      (q ? 'No matching documents.' : 'No other documents to link. Create a new document instead.') +
    '</p>';
    return;
  }
  listEl.innerHTML = docs.map(function (d) {
    const words = d.words || 0;
    return '<button type="button" class="doc-picker-item" data-ui-click="AO.Documents.pick" data-ui-arg1="' +
      AO.esc(AO.Documents._pickerActionId) + '" data-ui-arg2="' + AO.esc(d.id) + '">' +
      '<span class="doc-picker-icon" aria-hidden="true"><ao-icon name="file-text" size="16"></ao-icon></span>' +
      '<span class="doc-picker-main">' +
        '<span class="doc-picker-title">' + AO.esc(d.title || 'Untitled') + '</span>' +
        '<span class="doc-picker-meta"><span class="mono">' + AO.esc(d.id) + '</span> · ' +
          words + ' word' + (words === 1 ? '' : 's') + ' · updated ' + AO.esc(AO.fmtDate(d.updated_at)) + '</span>' +
      '</span>' +
    '</button>';
  }).join('');
};

AO.Documents.closePicker = function () {
  AO.Documents._pickerDlg = AO.closeDialog(AO.Documents._pickerDlg, 'docPickerModal');
};
