/* ════════════════════════════════════════════════════════════
   MAD Scratchpad — Quick Capture (Ctrl+Shift+N)
   Three fields: title, tags, details. The record is an Idea in
   the General domain; everything else is appended later.
   ════════════════════════════════════════════════════════════ */
MAD.scratchpad = {
  open() {
    const ov = document.getElementById('scratchpadOverlay');
    ov.classList.remove('hidden');
    this._dlg = AUTOREGIA.dialog(ov, { label: 'Quick capture' });

    const title = document.getElementById('scratchpadTitle');
    const tags = document.getElementById('scratchpadTags');
    title.value = '';
    document.getElementById('scratchpadText').value = '';
    if (tags) [...tags.querySelectorAll('.tag-chip')].forEach(el => el.remove());

    if (!ov.dataset.bound) {
      ov.dataset.bound = '1';
      ov.addEventListener('keydown', e => {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          this.save();
        }
      });
    }
    setTimeout(() => title.focus(), 100);
  },

  close() {
    document.getElementById('scratchpadOverlay').classList.add('hidden');
    if (this._dlg) { this._dlg.close(); this._dlg = null; }
  },

  async save() {
    const titleEl = document.getElementById('scratchpadTitle');
    const title = (titleEl?.value || '').trim();
    if (!title) { titleEl?.focus(); return; }

    const detail = (document.getElementById('scratchpadText')?.value || '').trim();
    const tags = [...document.querySelectorAll('#scratchpadTags .tag-chip')]
      .map(el => String(el.dataset.tag || el.childNodes[0]?.textContent || '').trim().replace(/^@/, ''))
      .filter(Boolean);

    const rec = await MAD.Store.add({
      content: title,
      detail,
      record_type: 'Idea',
      domain: 'General',
      tags
    });
    this.close();
    MAD.navigate(MAD.currentView);
    MAD.toast(rec && rec._persisted === false
      ? 'Saved locally — CouchDB unreachable'
      : 'Record saved');
  }
};
