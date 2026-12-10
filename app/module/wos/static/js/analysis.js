/* ════════════════════════════════════════════════════════════
   WOS Representation — one route, one strip of tabs. Overview is
   the landing; the reading tabs answer one question each about
   the corpus; Clustering groups it into topics behind cards.
   The tab modules own their content (this file only hosts them).
   Deep-linkable: #representation/<tab>.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Representation = (() => {
  const TABS = [
    { id:'overview',       label:'Overview',      mod:'RepOverview' },
    { id:'trends',         label:'Trends',        mod:'Trends' },
    { id:'emerging',       label:'Emerging',      mod:'Emerging' },
    { id:'anomalies',      label:'Anomalies',     mod:'Anomalies' },
    { id:'spatiotemporal', label:'Spatiotemporal',mod:'Spatiotemporal' },
    { id:'evolution',      label:'Evolution',     mod:'Evolution' },
    { id:'wordcloud',      label:'Word Cloud',    mod:'Wordcloud' },
    { id:'recent',         label:'Recent',        mod:'Recent' },
    { id:'treemap',        label:'Sources',       mod:'Treemap' },
    { id:'flow',           label:'Flow',          mod:'Flow' },
    { id:'geo',            label:'Geography',     mod:'Geo' },
    { id:'composition',    label:'Composition',   mod:'Composition' },
    { id:'clustering',     label:'Clustering',    mod:'RepClustering' },
  ];
  let active = 'overview';
  const modFor = (id) => WOS[(TABS.find(t=>t.id===id)||TABS[0]).mod];

  /* The page owns the title: a tab's own page header is dropped (the strip
     already names it) and its lede becomes the tab's blockquote. A header
     that carries actions keeps them, as a bare action row. */
  function shape(html){
    const t = document.createElement('template');
    t.innerHTML = html;
    const c = t.content;
    c.querySelectorAll('.content-header h1').forEach(h => h.remove());
    c.querySelectorAll('.content-header').forEach(h => {
      const actions = h.querySelector('.actions');
      if (actions && actions.children.length) h.classList.add('rep-actions');
      else h.remove();
    });
    const lede = c.querySelector('p.text-sm.text-muted, p.rep-lede');
    if (lede){
      const b = document.createElement('blockquote');
      b.className = 'rep-quote animate-in';
      b.innerHTML = lede.innerHTML;
      lede.replaceWith(b);
    }
    return t.innerHTML;
  }

  function split(sub){
    if (sub && sub.indexOf('/') > 0){
      const p = sub.split('/');
      return { tab: p[0], leaf: p.slice(1).join('/') };
    }
    return { tab: sub || '', leaf: '' };
  }

  function render(sub){
    if (WOS.RepClustering && WOS.RepClustering.close) WOS.RepClustering.close();
    const { tab, leaf } = split(sub);
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    return `<div class="rep-head animate-in">
        <span class="eyebrow">Instruments</span>
        <h1>Representation</h1>
      </div>
      <div class="seg ov-tabs animate-in" id="ovTabStrip" role="tablist">${TABS.map(t=>
      `<button class="seg-btn${t.id===active?' active':''}" data-tab="${t.id}" role="tab" aria-selected="${t.id===active}">${t.label}</button>`).join('')}</div>
      <div id="ovTabHost">${shape(modFor(active).render(leaf))}</div>`;
  }

  function showTab(id){
    if (WOS.RepClustering && WOS.RepClustering.close) WOS.RepClustering.close();
    active = id;
    WOS.current = 'representation/'+id;
    history.replaceState(null, '', '#representation/'+id);
    document.querySelectorAll('#ovTabStrip .seg-btn').forEach(x=>{
      const on = x.dataset.tab===id;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on);
    });
    const m = modFor(id);
    document.getElementById('ovTabHost').innerHTML = shape(m.render());
    m.afterRender();
  }

  function afterRender(sub){
    const { tab, leaf } = split(sub);
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    document.querySelectorAll('#ovTabStrip .seg-btn').forEach(b=>
      b.addEventListener('click', ()=>{ if(b.dataset.tab!==active) showTab(b.dataset.tab); }));
    modFor(active).afterRender(leaf);
  }
  return { render, afterRender, showTab, shape };
})();
