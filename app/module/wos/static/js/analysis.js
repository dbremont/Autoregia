/* ════════════════════════════════════════════════════════════
   WOS Representation — one route, one strip of tabs. The overview
   lives on the Dashboard; these tabs are the readings that are not
   already on it. Every tab renders in place — there are no modals
   or nested drill-down shells. Deep-linkable: #representation/<tab>.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Representation = (() => {
  const v = WOS.view;
  const TABS = [
    { id:'trends',      label:'Trends',      mod:'Trends' },
    { id:'emerging',    label:'Emerging',    mod:'Emerging' },
    { id:'evolution',   label:'Evolution',   mod:'Evolution' },
    { id:'clusters',    label:'Clusters',    mod:'Clusters' },
    { id:'composition', label:'Composition', mod:'Composition' },
    { id:'flow',        label:'Flow',        mod:'Flow' },
    { id:'wordcloud',   label:'Word Cloud',  mod:'Wordcloud' },
    { id:'semantic',    label:'Semantic',    mod:'Semantic' },
  ];
  let active = 'trends';
  const modFor = (id) => WOS[(TABS.find(t=>t.id===id)||TABS[0]).mod];

  function split(sub){
    if (sub && sub.indexOf('/') > 0){
      const p = sub.split('/');
      return { tab: p[0], leaf: p.slice(1).join('/') };
    }
    return { tab: sub || '', leaf: '' };
  }

  function tabStrip(){
    return `<div class="rep-tabstrip animate-in">
      <div class="seg ov-tabs" id="ovTabStrip" role="tablist">${TABS.map(t=>
        `<button class="seg-btn${t.id===active?' active':''}" data-tab="${t.id}" role="tab" aria-selected="${t.id===active}">${t.label}</button>`).join('')}</div>
    </div>`;
  }

  // On a narrow screen the strip scrolls; bring the selected tab into view so
  // a deep link to Semantic does not look like the page is stuck on Trends.
  function centerActive(){
    const strip = document.getElementById('ovTabStrip');
    const act = strip && strip.querySelector('.seg-btn.active');
    if (!strip || !act) return;
    const sr = strip.getBoundingClientRect(), ar = act.getBoundingClientRect();
    strip.scrollLeft += (ar.left - sr.left) - (strip.clientWidth - ar.width) / 2;
  }

  function render(sub){
    const { tab, leaf } = split(sub);
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    return `<div class="ov-page animate-in">
      ${v.masthead({
        eyebrow:'Observation · Instruments',
        title:'Representation',
        sub:'The same stream read many ways — each tab answers one question about the corpus.',
      })}
      ${tabStrip()}
      <div id="ovTabHost">${modFor(active).render(leaf)}</div>
    </div>`;
  }

  // ── one focal reading per tab ──────────────────────────────
  const n = (x) => Number(x || 0).toLocaleString();
  const esc = (x) => WOS.esc(String(x == null ? '' : x));

  function readingFor(id){
    const a = WOS.Store.analytics() || {};
    if (id === 'trends'){
      const t = (a.trending || [])[0], h = (a.hot_now || [])[0];
      if (!t) return null;
      return { lead: `${esc(t.name)} is the rising thread.`,
        sub: `${n(t.recent)} in 24h · baseline ${n(t.baseline)}${h ? ` · ${esc(h.name)} running hot ×${h.heat}` : ''}.` };
    }
    if (id === 'emerging'){
      const rows = a.emerging_clusters || [], t = rows[0];
      if (!t) return null;
      return { lead: `${esc(t.label)} is gathering pace.`,
        sub: `${t.recent} new in 24h · ×${t.score} baseline · ${rows.length} emerging topics.` };
    }
    if (id === 'evolution'){
      const tv = a.term_volume || {}, series = tv.series || [];
      if (!series.length) return null;
      const delta = series.map(s => ({ name: s.name, d: (s.data[s.data.length-1]||0) - (s.data[0]||0) }));
      const t = delta.sort((x,y)=>y.d-x.d)[0];
      return { lead: `${esc(t.name)} is the fastest riser.`,
        sub: `${t.d >= 0 ? '+' : ''}${t.d} net in window · ${series.length} terms tracked · ${(tv.buckets||[]).length} days.` };
    }
    if (id === 'clusters'){
      const cl = ((a.clusters && a.clusters.clusters) || []).slice().sort((x,y)=>y.count-x.count);
      if (!cl.length) return null;
      const t = cl[0], meta = a.clusters || {};
      return { lead: `${esc(t.label)} is the largest topic.`,
        sub: `${n(t.count)} items · ${meta.k || cl.length} clusters · ${n(meta.unassigned)} unassigned.` };
    }
    if (id === 'composition'){
      const items = Object.entries(a.sources || {}).sort((x,y)=>y[1]-x[1]);
      if (!items.length) return null;
      const total = items.reduce((s,[,v])=>s+v,0) || 1;
      const [name, value] = items[0];
      return { lead: `${esc(name)} supplies ${Math.round(value/total*100)}% of the stream.`,
        sub: `${n(total)} observations · ${items.length} active sources · ${items.length-1} others.` };
    }
    if (id === 'flow'){
      const vol = a.volume || {}, total = vol.total || [];
      if (!total.length) return null;
      const peak = total.reduce((m,v,i)=>v>m.v?{v,i}:m,{v:-1,i:0});
      if (peak.v <= 0) return null;
      return { lead: `Volume peaked on ${esc(vol.buckets[peak.i])}.`,
        sub: `${n(peak.v)} items at peak · ${n(total.reduce((s,v)=>s+v,0))} in window · ${(vol.series||[]).length} sources.` };
    }
    if (id === 'wordcloud'){
      const terms = a.top_terms || [], bigrams = a.top_bigrams || [];
      if (!terms.length) return null;
      return { lead: `${esc(terms[0].name)} dominates the vocabulary.`,
        sub: `${n(terms[0].value)} mentions · ${terms.length} terms · ${bigrams.length} bigrams.` };
    }
    if (id === 'semantic'){
      const cl = ((a.clusters && a.clusters.clusters) || []).slice().sort((x,y)=>y.count-x.count);
      if (!cl.length) return null;
      const t = cl[0], meta = a.clusters || {};
      return { lead: `${esc(t.label)} is the stable core.`,
        sub: `${n(t.count)} observations · ${meta.k || cl.length} regions in the atlas.` };
    }
    return null;
  }

  // The chapter bar sits after the tab question. It carries the one focal
  // reading and, when the tab has controls, the same controls in one place.
  function mountChapter(id){
    const host = document.getElementById('ovTabHost');
    if (!host) return;
    const def = TABS.find(t => t.id === id) || TABS[0];
    const quote = host.querySelector('.rep-quote');
    if (quote && !document.getElementById('repChapter')){
      quote.insertAdjacentHTML('afterend', `<div class="rep-chapter" id="repChapter">
        ${v.reading({ id:'repReading' })}
        <div class="rep-controls" id="repControls"></div>
      </div>`);
    }
    const chapter = document.getElementById('repChapter');
    const controls = document.getElementById('repControls');
    host.querySelectorAll('.rep-tab > .ov-toolbar').forEach(t => controls && controls.appendChild(t));
    const r = readingFor(id), box = document.getElementById('repReading');
    if (box){
      if (r){
        box.hidden = false;
        box.innerHTML = `<span class="rep-reading-eye">Reading</span>
          <p class="rep-reading-lead">${r.lead}</p>
          <p class="rep-reading-sub">${r.sub}</p>`;
      } else {
        box.hidden = true;
      }
    }
    if (chapter) chapter.hidden = !(r || (controls && controls.children.length));
    if (!document.getElementById('repEnd')){
      const a = WOS.Store.analytics() || {};
      const total = (a.volume && a.volume.total) ? a.volume.total.reduce((s,x)=>s+(x||0),0) : 0;
      host.insertAdjacentHTML('beforeend', `<div class="rep-end" id="repEnd">
        <span>${def.label}</span>
        <span>WOS · ${v.windowLabel()} · ${n(total)} observations</span>
      </div>`);
    }
  }

  function showTab(id){
    active = id;
    WOS.current = 'representation/'+id;
    history.replaceState(null, '', '#representation/'+id);
    document.querySelectorAll('#ovTabStrip .seg-btn').forEach(x=>{
      const on = x.dataset.tab===id;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on);
    });
    centerActive();
    const m = modFor(id);
    document.getElementById('ovTabHost').innerHTML = m.render();
    mountChapter(id);
    m.afterRender();
    if (WOS.setupWindow) WOS.setupWindow();
    if (WOS.updateFooter) WOS.updateFooter();
    window.scrollTo(0, 0);
  }

  function afterRender(sub){
    const { tab, leaf } = split(sub);
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    document.querySelectorAll('#ovTabStrip .seg-btn').forEach(b=>
      b.addEventListener('click', ()=>{ if(b.dataset.tab!==active) showTab(b.dataset.tab); }));
    centerActive();
    mountChapter(active);
    modFor(active).afterRender(leaf);
  }
  return { render, afterRender, showTab };
})();
