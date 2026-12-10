/* ════════════════════════════════════════════════════════════
   WOS Representation — the instrument modal. A card opens its
   module here at full size, inside the shared APG dialog. The
   overlay is built fresh and appended to <body> so it clears the
   app's stacking context (the sticky header would paint over it).
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.RepModal = (() => {
  let dlg = null, overlay = null;

  const shell = (def) => `<div class="modal rep-modal" role="dialog" aria-modal="true">
      <div class="modal-header">
        <div class="rep-modal-titles"><h2>${def.label}</h2><span class="rep-card-note">${def.note || ''}</span></div>
        <button class="btn-icon" type="button" aria-label="Close" data-autofocus data-rep-close>${WOS.icon('x', 17)}</button>
      </div>
      <div class="modal-body" id="repModalBody"></div>
    </div>`;

  function teardown(){
    if (overlay) { overlay.remove(); overlay = null; }
    dlg = null;
  }

  async function open(def){
    if (!def || !WOS[def.mod] || typeof WOS[def.mod].render !== 'function') return;
    // a live preview capture owns duplicate element ids — let it finish first
    if (WOS.RepPreview && WOS.RepPreview.idle) await WOS.RepPreview.idle();
    if (dlg) { const d = dlg; dlg = null; d.close(); }
    if (overlay) overlay.remove();
    overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.innerHTML = shell(def);
    document.body.appendChild(overlay);
    const body = overlay.querySelector('#repModalBody');
    body.innerHTML = (WOS.Representation && WOS.Representation.shape)
      ? WOS.Representation.shape(WOS[def.mod].render())
      : WOS[def.mod].render();
    dlg = AUTOREGIA.dialog(overlay, {
      label: def.label,
      invoker: document.activeElement,
      onClose: teardown,
    });
    overlay.querySelector('[data-rep-close]').addEventListener('click', () => close());
    if (typeof WOS[def.mod].afterRender === 'function') WOS[def.mod].afterRender();
  }

  function close(){
    if (dlg) { const d = dlg; dlg = null; d.close(); }
    else teardown();
  }

  return { open, close };
})();
