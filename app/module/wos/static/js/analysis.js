/* ════════════════════════════════════════════════════════════
   WOS Representation — one route, one strip of tabs. The overview
   lives on the Dashboard; these tabs are the readings that are not
   already on it. Every tab renders in place — there are no modals
   or nested drill-down shells. Deep-linkable: #representation/<tab>.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Representation = (() => {
  const v = WOS.view;
  // Two epistemic families, per the navigator: Content reads what the corpus
  // IS; Dynamics reads how it CHANGES. Each family carries one icon and an
  // accessible name; its tabs sit inline beside it in a single row.
  const FAMILIES = [
    { name: 'Content',  icon: 'list' },
    { name: 'Dynamics', icon: 'trending-up' },
  ];
  const TABS = [
    { id:'summary',   label:'Summary View',    mod:'Summary',   family:'Content' },
    { id:'topic',     label:'Topic View',      mod:'Topic',     family:'Content' },
    { id:'source',    label:'Source View',     mod:'Source',    family:'Content' },
    { id:'wordcloud', label:'Word Cloud View', mod:'Wordcloud', family:'Content' },
    { id:'trends',    label:'Trend View',      mod:'Trends',    family:'Dynamics' },
    { id:'emerging',  label:'Emerging View',   mod:'Emerging',  family:'Dynamics' },
    { id:'evolution', label:'Evolution View',  mod:'Evolution', family:'Dynamics' },
  ];
  let active = 'summary';
  // Old tab names keep working: the hash is rewritten in place.
  const LEGACY = { flow: 'summary', semantic: 'topic', clusters: 'topic', composition: 'source' };
  const modFor = (id) => WOS[(TABS.find(t=>t.id===id)||TABS[0]).mod];

  function split(sub){
    if (sub && sub.indexOf('/') > 0){
      const p = sub.split('/');
      return { tab: p[0], leaf: p.slice(1).join('/') };
    }
    return { tab: sub || '', leaf: '' };
  }

  function tabStrip(){
    const activeFam = (TABS.find(t => t.id === active) || TABS[0]).family;
    return `<nav class="rep-tabstrip animate-in" id="ovTabStrip" aria-label="Representation views">
      ${FAMILIES.map((fam, i) => {
        const tabs = TABS.filter(t => t.family === fam.name);
        return `${i ? '<span class="rep-nav-sep" role="presentation" aria-hidden="true"></span>' : ''}
        <div class="rep-nav-group${fam.name === activeFam ? ' is-active' : ''}" role="presentation" data-family="${fam.name}">
          <span class="rep-nav-icon" aria-hidden="true">${WOS.icon(fam.icon, 18)}</span>
          <div class="rep-nav-tabs" role="tablist" aria-label="${fam.name}">${tabs.map(t=>
            `<button class="rep-tabbtn${t.id===active?' active':''}" id="repTab-${t.id}" data-tab="${t.id}" role="tab" aria-selected="${t.id===active}" aria-controls="ovTabHost" tabindex="${t.id===active?0:-1}">${t.label}</button>`).join('')}</div>
        </div>`;
      }).join('')}
    </nav>`;
  }

  // On a narrow screen the strip scrolls; bring the selected tab into view so
  // a deep link to Semantic does not look like the page is stuck on Trends.
  function centerActive(){
    const act = document.querySelector('.rep-nav-tabs .rep-tabbtn.active');
    if (!act) return;
    act.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' });
  }

  function render(sub){
    const { tab, leaf } = split(sub);
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    return `<div class="ov-page is-representation animate-in">
      ${v.masthead({
        eyebrow:'Observation · Instruments',
        title:'Representation',
        sub:'The window\'s brief; its topics, sources and words; then what is rising, emerging and shifting.',
        side: v.windowSeg(),
      })}
      ${tabStrip()}
      <div id="ovTabHost" role="tabpanel" aria-labelledby="repTab-${active}">${modFor(active).render(leaf)}</div>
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
    if (id === 'topic'){
      const cl = ((a.clusters && a.clusters.clusters) || []).slice().sort((x,y)=>y.count-x.count);
      if (!cl.length) return null;
      const t = cl[0], meta = a.clusters || {};
      return { lead: `${esc(t.label)} is the largest topic.`,
        sub: `${n(t.count)} items · ${meta.k || cl.length} topics · ${n(meta.unassigned)} unassigned.` };
    }
    if (id === 'source'){
      const items = Object.entries(a.sources || {}).sort((x,y)=>y[1]-x[1]);
      if (!items.length) return null;
      const total = items.reduce((s,[,v])=>s+v,0) || 1;
      const [name, value] = items[0];
      return { lead: `${esc(name)} supplies ${Math.round(value/total*100)}% of the stream.`,
        sub: `${n(total)} observations · ${items.length} active sources · ${items.length-1} others.` };
    }
    if (id === 'summary'){
      const cl = ((a.clusters && a.clusters.clusters) || []).slice().sort((x,y)=>y.count-x.count);
      const t = (a.trending || [])[0];
      const total = ((a.volume || {}).total || []).reduce((s,v)=>s+(v||0),0);
      if (!total && !cl.length) return null;
      const bits = [];
      if (cl.length) bits.push(`${esc(cl[0].label)} leads the topics`);
      if (t) bits.push(`${esc(t.name)} is rising fastest`);
      return { lead: `The window holds ${n(total)} observations.`,
        sub: bits.length ? `${bits.join(' · ')}.` : 'Export it, or wait for the next polls.' };
    }
    if (id === 'wordcloud'){
      const terms = a.top_terms || [], bigrams = a.top_bigrams || [];
      if (!terms.length) return null;
      return { lead: `${esc(terms[0].name)} dominates the vocabulary.`,
        sub: `${n(terms[0].value)} mentions · ${terms.length} terms · ${bigrams.length} bigrams.` };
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
      </div>`);
    }
    const chapter = document.getElementById('repChapter');
    const r = readingFor(id), box = document.getElementById('repReading');
    // A tab's controls live inside the reading bar, not beside it: one
    // full-width reading row with the action at its end.
    const tools = [...host.querySelectorAll('.rep-tab > .ov-toolbar')];
    if (box){
      if (r){
        box.hidden = false;
        box.innerHTML = `<div class="rep-reading-main">
            <span class="rep-reading-eye">Reading</span>
            <p class="rep-reading-lead">${r.lead}</p>
            <p class="rep-reading-sub">${r.sub}</p>
          </div>
          <div class="rep-reading-side" id="repReadingSide"></div>`;
        const side = document.getElementById('repReadingSide');
        tools.forEach(t => side && side.appendChild(t));
      } else {
        box.hidden = true;
      }
    }
    if (chapter) chapter.hidden = !r;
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
    document.querySelectorAll('#ovTabStrip .rep-tabbtn').forEach(x=>{
      const on = x.dataset.tab===id;
      x.classList.toggle('active', on);
      x.setAttribute('aria-selected', on);
      x.setAttribute('tabindex', on ? '0' : '-1');   // roving tabindex per family group
    });
    const fam = (TABS.find(t => t.id === id) || TABS[0]).family;
    document.querySelectorAll('#ovTabStrip .rep-nav-group').forEach(g=>
      g.classList.toggle('is-active', g.dataset.family === fam));
    centerActive();
    const m = modFor(id);
    const host = document.getElementById('ovTabHost');
    host.setAttribute('role', 'tabpanel');
    host.setAttribute('aria-labelledby', `repTab-${id}`);
    host.innerHTML = m.render();
    mountChapter(id);
    m.afterRender();
    if (WOS.setupWindow) WOS.setupWindow();
    if (WOS.updateFooter) WOS.updateFooter();
    window.scrollTo(0, 0);
  }

  // Arrow keys walk one family's tabs; the other family is one Tab stop away.
  function bindNavKeys(){
    const nav = document.querySelector('.rep-tabstrip');
    if (!nav || nav.dataset.navkeys) return;
    nav.dataset.navkeys = '1';
    nav.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const btn = e.target.closest('.rep-tabbtn');
      if (!btn) return;
      const group = [...btn.parentElement.querySelectorAll('.rep-tabbtn')];
      const i = group.indexOf(btn);
      const next = group[(i + (e.key === 'ArrowRight' ? 1 : -1) + group.length) % group.length];
      e.preventDefault();
      showTab(next.dataset.tab);
      next.focus();
    });
  }

  function afterRender(sub){
    let { tab, leaf } = split(sub);
    if (LEGACY[tab]) {
      tab = LEGACY[tab];
      history.replaceState(null, '', '#representation/' + tab);
    }
    if (tab && TABS.some(t=>t.id===tab)) active = tab;
    document.querySelectorAll('#ovTabStrip .rep-tabbtn').forEach(b=>
      b.addEventListener('click', ()=>{ if(b.dataset.tab!==active) showTab(b.dataset.tab); }));
    bindNavKeys();
    centerActive();
    mountChapter(active);
    modFor(active).afterRender(leaf);
  }
  return { render, afterRender, showTab };
})();
