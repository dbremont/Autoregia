/* ════════════════════════════════════════════════════════════
   GSS — General Scratchpad System (client)

   One persistent Markdown document (with LaTeX math) — the agent's general
   working surface. Edit (textarea) ↔ Preview (rendered), autosave
   (Ctrl/Cmd+S or idle), and share by link with view/edit permission.

   Server: ../../server.py — GET/PUT api/scratch, api/scratch/share[s].
   Rendering: AUTOREGIA.Markdown (/ui/js/md.js) + KaTeX.
   ════════════════════════════════════════════════════════════ */
window.GSS = window.GSS || {};

GSS.state = { doc: {}, mode: 'edit', dirty: false, shareOpen: false, timer: null };

/* ── View ────────────────────────────────────────────────────────────── */
GSS.renderToolbar = function () {
  const tb = document.getElementById('scratchToolbar');
  if (!tb) return;
  const edit = GSS.state.mode === 'edit';
  tb.innerHTML =
    '<div class="seg">' +
    '<button class="seg-btn' + (edit ? ' is-active' : '') + '" id="btnEdit"><gss-icon name="pencil-line" size="14"></gss-icon> Edit</button>' +
    '<button class="seg-btn' + (!edit ? ' is-active' : '') + '" id="btnPreview"><gss-icon name="book-open" size="14"></gss-icon> Preview</button>' +
    '</div>' +
    '<button class="btn btn-ghost btn-sm' + (GSS.state.shareOpen ? ' is-active' : '') + '" id="btnShare"><gss-icon name="share-2" size="14"></gss-icon> Share</button>' +
    '<button class="btn btn-primary btn-sm" id="btnSave"><gss-icon name="check" size="14"></gss-icon> Save</button>';
  document.getElementById('btnEdit').onclick = () => GSS.setMode('edit');
  document.getElementById('btnPreview').onclick = () => GSS.setMode('preview');
  document.getElementById('btnShare').onclick = () => GSS.toggleShare();
  document.getElementById('btnSave').onclick = () => GSS.save();
};

GSS.renderSurface = function () {
  const el = document.getElementById('scratchSurface');
  if (!el) return;
  const doc = GSS.state.doc || {};
  if (GSS.state.mode === 'preview') {
    el.innerHTML = '<div class="card"><div class="card-body"><div class="md scratch-doc">' +
      AUTOREGIA.Markdown.render(doc.body || '') + '</div></div></div>';
    return;
  }
  el.innerHTML = '<div class="card"><div class="card-body">' +
    '<textarea id="scratchArea" class="scratch-area" placeholder="# A heading\n\nWrite freely — markdown + LaTeX supported.  $A = \\pi r^2$\n\nCtrl/Cmd+S to save.">' +
    GSS.esc(doc.body || '') + '</textarea></div></div>';
  const ta = document.getElementById('scratchArea');
  ta.addEventListener('input', function () {
    GSS.state.dirty = true;
    GSS.renderStatus();
    clearTimeout(GSS.state.timer);
    GSS.state.timer = setTimeout(GSS.save, 1200);
  });
  ta.addEventListener('keydown', function (e) {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      GSS.save();
    }
  });
  ta.addEventListener('blur', function () {
    if (GSS.state.dirty) GSS.save();
  });
};

GSS.renderStatus = function () {
  const el = document.getElementById('scratchStatus');
  if (!el) return;
  const doc = GSS.state.doc || {};
  const body = (doc.body || '').trim();
  const w = body ? body.split(/\s+/).length : 0;
  el.innerHTML =
    (GSS.state.dirty
      ? '<span class="scratch-dirty">unsaved changes</span>'
      : '<span class="scratch-saved">saved</span>') +
    ' &middot; ' + w + ' word' + (w === 1 ? '' : 's') +
    (doc.updated_at ? ' &middot; last saved ' + GSS.relative(doc.updated_at) : '');
};

/* ── Share panel (view / edit links) ─────────────────────────────────── */
GSS.toggleShare = function () {
  GSS.state.shareOpen = !GSS.state.shareOpen;
  GSS.renderToolbar();
  const panel = document.getElementById('scratchShare');
  if (GSS.state.shareOpen) {
    panel.classList.remove('hidden');
    GSS.renderShare();
  } else {
    panel.classList.add('hidden');
  }
};

GSS.renderShare = function () {
  const panel = document.getElementById('scratchShare');
  if (!panel) return;
  const shares = (GSS.state.doc || {}).shares || [];
  const list = shares.map(function (s) {
    const url = GSS.shareUrl(s);
    const editable = s.permission === 'edit';
    return '<div class="share-row">' +
      '<span class="share-perm ' + (editable ? 'is-edit' : 'is-view') + '" title="Permission">' +
      '<gss-icon name="' + (editable ? 'pencil-line' : 'book-open') + '" size="12"></gss-icon> ' + s.permission + '</span>' +
      '<input class="input share-url" value="' + GSS.esc(url) + '" readonly onclick="this.select()">' +
      '<button class="btn-icon-inline" title="Open in new tab" data-open="' + GSS.esc(url) + '"><gss-icon name="external-link" size="14"></gss-icon></button>' +
      '<button class="btn-icon-inline" title="Copy link" data-copy="' + GSS.esc(url) + '"><gss-icon name="clipboard-list" size="14"></gss-icon></button>' +
      '<button class="btn-icon-inline" title="Revoke" data-revoke="' + GSS.esc(s.token) + '"><gss-icon name="trash-2" size="14"></gss-icon></button>' +
      '</div>';
  }).join('');
  panel.innerHTML =
    '<div class="share-create">' +
    '<span class="share-label">Create a link:</span>' +
    '<button class="btn btn-ghost btn-sm" id="btnShareView"><gss-icon name="book-open" size="13"></gss-icon> View-only</button>' +
    '<button class="btn btn-ghost btn-sm" id="btnShareEdit"><gss-icon name="pencil-line" size="13"></gss-icon> Editable</button>' +
    '<span class="share-hint">view links are read-only; edit links can change the document.</span>' +
    '</div>' +
    (shares.length ? '<div class="share-list">' + list + '</div>' : '<div class="share-empty">No active links yet.</div>');

  document.getElementById('btnShareView').onclick = () => GSS.createShare('view');
  document.getElementById('btnShareEdit').onclick = () => GSS.createShare('edit');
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
  try {
    const grant = await AUTOREGIA.api('api/scratch/share', {
      method: 'POST', body: { permission: permission }
    });
    GSS.state.doc.shares = GSS.state.doc.shares || [];
    GSS.state.doc.shares.push(grant);
    AUTOREGIA.toast((permission === 'edit' ? 'Editable' : 'View') + ' link created');
    GSS.renderShare();
  } catch (e) {
    AUTOREGIA.toast('Could not create link');
  }
};

GSS.revokeShare = async function (token) {
  const ok = await AUTOREGIA.confirmDialog({
    title: 'Revoke share link',
    message: 'Revoke this share link? Anyone holding it loses access.',
    confirmText: 'Revoke'
  });
  if (!ok) return;
  try {
    await AUTOREGIA.api('api/scratch/share/' + encodeURIComponent(token), { method: 'DELETE' });
    GSS.state.doc.shares = (GSS.state.doc.shares || []).filter(function (s) { return s.token !== token; });
    AUTOREGIA.toast('Link revoked');
    GSS.renderShare();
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

/* ── Actions ─────────────────────────────────────────────────────────── */
GSS.esc = function (s) {
  if (s == null) return '';
  const d = document.createElement('div');
  d.textContent = String(s);
  return d.innerHTML;
};

GSS.relative = function (iso) {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const s = Math.round(ms / 1000);
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return m + 'm ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + 'h ago';
  return Math.round(h / 24) + 'd ago';
};

GSS.setMode = async function (mode) {
  if (GSS.state.mode === mode) return;
  if (GSS.state.dirty) await GSS.save();
  GSS.state.mode = mode;
  GSS.renderToolbar();
  GSS.renderSurface();
};

GSS.save = async function () {
  clearTimeout(GSS.state.timer);
  if (GSS.state.mode !== 'edit') {
    GSS.state.dirty = false;
    GSS.renderStatus();
    return;
  }
  const ta = document.getElementById('scratchArea');
  if (!ta) return;
  try {
    GSS.state.doc = await AUTOREGIA.api('api/scratch', {
      method: 'PUT', body: { body: ta.value }
    });
    GSS.state.dirty = false;
    GSS.renderStatus();
  } catch (e) {
    AUTOREGIA.toast('Save failed — server unreachable');
  }
};

/* ── Boot ────────────────────────────────────────────────────────────── */
GSS.init = async function () {
  try {
    GSS.state.doc = await AUTOREGIA.api('api/scratch');
  } catch (e) {
    AUTOREGIA.toast('Could not load the scratchpad');
    GSS.state.doc = { body: '' };
  }
  GSS.renderToolbar();
  GSS.renderStatus();
  GSS.renderSurface();

  document.getElementById('btnShareTop').onclick = () => {
    if (!GSS.state.shareOpen) GSS.toggleShare();
  };
  document.getElementById('btnSaveTop').onclick = () => GSS.save();
  document.getElementById('navShare').onclick = function (e) {
    e.preventDefault();
    if (!GSS.state.shareOpen) GSS.toggleShare();
  };
  document.getElementById('navScratch').onclick = function (e) {
    e.preventDefault();
    GSS.setMode('edit');
    const ta = document.getElementById('scratchArea');
    if (ta) ta.focus();
  };
};

document.addEventListener('DOMContentLoaded', GSS.init);
