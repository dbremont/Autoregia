/* ════════════════════════════════════════════════════════════
   MAD Search — Filter & Search
   The header search is a doorway into the records table: it
   writes the same filter state the toolbar edits.
   ════════════════════════════════════════════════════════════ */
MAD.Search = {
  applyFilter(query) {
    MAD.record.filters.q = query || '';
    const box = document.getElementById('recFilterQ');
    if (box) box.value = query || '';
    MAD.record.refreshList();
  }
};
