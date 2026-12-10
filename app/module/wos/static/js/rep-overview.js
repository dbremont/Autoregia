/* ════════════════════════════════════════════════════════════
   WOS Representation Overview — a grid of instrument cards, each
   showing its visualization at scale; a card opens the complete
   view in a modal (the Clustering card goes to its tab instead).
   Deep-linkable: #representation/overview.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.RepOverview = (() => {
  const v = WOS.view;
  const AREAS = [
    { key:'trends',         label:'Trends',        icon:'trending-up',   note:'rising terms · 24h vs baseline',    mod:'Trends' },
    { key:'emerging',       label:'Emerging',      icon:'sparkles',      note:'first-seen terms',                  mod:'Emerging' },
    { key:'anomalies',      label:'Anomalies',     icon:'alert-triangle',note:'volume against expectation',        mod:'Anomalies' },
    { key:'spatiotemporal', label:'Spatiotemporal',icon:'clock',         note:'spikes · where and when',           mod:'Spatiotemporal' },
    { key:'evolution',      label:'Evolution',     icon:'history',       note:'vocabulary drift',                  mod:'Evolution' },
    { key:'wordcloud',      label:'Word Cloud',    icon:'cloud',         note:'the corpus at a glance',            mod:'Wordcloud' },
    { key:'recent',         label:'Recent',        icon:'inbox',         note:'last polls',                        mod:'Recent' },
    { key:'treemap',        label:'Sources',       icon:'grid-3x3',      note:'volume by feed',                    mod:'Treemap' },
    { key:'flow',           label:'Flow',          icon:'workflow',      note:'attention between sources',         mod:'Flow' },
    { key:'geo',            label:'Geography',     icon:'globe',         note:'regions of the stream',             mod:'Geo' },
    { key:'composition',    label:'Composition',   icon:'hash',          note:'sources · tone · shape',            mod:'Composition' },
    { key:'clustering',     label:'Clustering',    icon:'layers',        note:'5 views · topics in the corpus',    mod:'ClusterProjection', go:'clustering' },
  ];

  const found = (key) => AREAS.find(a => a.key === key);

  function render(){
    const cards = AREAS.map(a => {
      const glyph = a.go ? WOS.icon('arrow-right', 15) : WOS.icon('external-link', 15);
      return `<button type="button" class="card rep-card animate-in" data-card="${a.key}"
          aria-label="${a.label} — open the complete view">
        <span class="rep-card-head">
          <span class="rep-card-icon">${WOS.icon(a.icon, 18)}</span>
          <span class="rep-card-titles">
            <span class="rep-card-title">${a.label}</span>
            <span class="rep-card-note">${a.note}</span>
          </span>
          <span class="rep-card-expand">${glyph}</span>
        </span>
        <span class="rep-preview" data-preview="${a.key}"></span>
      </button>`;
    }).join('');
    return `<div class="animate-in">
      ${v.header('Representation')}
      <p class="text-sm text-muted"><strong>Twelve instruments over one stream.</strong> Each card is the instrument at scale — open one to see it whole.</p>
      <div class="rep-grid">${cards}</div>
    </div>`;
  }

  function afterRender(){
    document.querySelectorAll('.rep-card').forEach(card => {
      const def = found(card.dataset.card);
      card.addEventListener('click', () => {
        if (def.go) { WOS.Representation.showTab(def.go); return; }
        WOS.RepModal.open(def);
      });
      const slot = card.querySelector('.rep-preview');
      if (slot) WOS.RepPreview.mount(slot, def.mod);
    });
  }

  return { render, afterRender };
})();
