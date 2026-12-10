/* ════════════════════════════════════════════════════════════
   WOS Representation — Clustering. Five cards, each showing its
   cluster view at scale; a card opens the complete view in the
   instrument modal. Deep-linkable: #representation/clustering/<view>.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.RepClustering = (() => {
  const v = WOS.view;
  const VIEWS = [
    { key:'projection',          label:'Projection',  icon:'scatter-chart', note:'the corpus in two dimensions',  mod:'ClusterProjection' },
    { key:'profiles',            label:'Profiles',    icon:'layers',        note:'topics · size · members',       mod:'Clusters' },
    { key:'cluster-trends',      label:'Trends',      icon:'trending-up',   note:'topics rising and fading',      mod:'ClusterTrends' },
    { key:'cluster-composition', label:'Composition', icon:'scale',         note:'sources and tones per topic',   mod:'ClusterComposition' },
    { key:'cluster-similarity',  label:'Similarity',  icon:'share-2',       note:'near-duplicate topics',         mod:'ClusterSimilarity' },
  ];

  const found = (key) => VIEWS.find(x => x.key === key) || VIEWS.find(x => x.key === 'cluster-' + key);

  function render(){
    const cards = VIEWS.map(x => `<button type="button" class="card rep-card animate-in" data-card="${x.key}"
        aria-label="${x.label} — open the complete view">
        <span class="rep-card-head">
          <span class="rep-card-icon">${WOS.icon(x.icon, 18)}</span>
          <span class="rep-card-titles">
            <span class="rep-card-title">${x.label}</span>
            <span class="rep-card-note">${x.note}</span>
          </span>
          <span class="rep-card-expand">${WOS.icon('external-link', 15)}</span>
        </span>
        <span class="rep-preview" data-preview="${x.key}"></span>
      </button>`).join('');
    return `<div class="animate-in">
      ${v.header('Clustering')}
      <p class="text-sm text-muted"><strong>What topics does the corpus fall into?</strong> Grouped by a local embedding model — nothing leaves the machine. Each card is the view at scale; open one to see it whole.</p>
      <div class="rep-grid">${cards}</div>
    </div>`;
  }

  async function afterRender(sub){
    const jobs = [];
    document.querySelectorAll('.rep-card').forEach(card => {
      const def = found(card.dataset.card);
      card.addEventListener('click', () => WOS.RepModal.open(def));
      const slot = card.querySelector('.rep-preview');
      if (slot) jobs.push(WOS.RepPreview.mount(slot, def.mod));
    });
    if (sub) { await Promise.all(jobs); open(sub); }
  }

  function open(id){
    const def = found(id);
    if (def) WOS.RepModal.open(def);
  }

  function close(){ WOS.RepModal.close(); }

  return { render, afterRender, open, close };
})();
