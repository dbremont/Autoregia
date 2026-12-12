/* ════════════════════════════════════════════════════════════
   WOS Composition — how the stream is made up. The source share
   lives here (treemap + ranked list + concentration stats), then
   the same question one level down: which feeds make each cluster,
   and which feed leads it. Every source reading filters Search.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Composition = (() => {
  const v = WOS.view;

  function render(){
    return `<div class="rep-tab">
      ${v.quote('<strong>Where does the stream come from, and how does it group?</strong> Source share as area, concentration at a glance, the corpus split by semantic cluster, and the feeds inside each topic.')}
      ${v.toolbar(v.windowSeg())}
      <div class="ov-stats is-ledger animate-in" id="compStats"></div>
      <div class="duo-grid is-balanced animate-in">
        ${v.panel({
          title:'Share of the stream', cap:'sources',
          body:'<div id="chartTreemap" class="ov-chart ov-chart--sm"></div>',
        })}
        ${v.panel({
          title:'Top sources', cap:'ranked · click to filter',
          body:'<div id="compList" class="comp-src-list"></div>',
        })}
      </div>
      ${v.panel({
        title:'By cluster', cap:'semantics',
        body:'<div id="chartCluster" class="ov-chart ov-chart--md"></div>',
      })}
      <div class="duo-grid animate-in">
        ${v.panel({
          title:'Source mix per cluster', cap:'per topic',
          body:'<div id="chartClusterMix" class="ov-chart ov-chart--md"></div>',
        })}
        ${v.panel({
          title:'Per-cluster leader', cap:'dominant source',
          body:'<div id="compClusterLeaders" style="min-height:120px"></div>',
        })}
      </div>
    </div>`;
  }

  function afterRender(){
    const C = WOS.Charts;
    const a = WOS.Store.analytics()||{};
    const items = Object.entries(a.sources||{}).map(([name,value])=>({name, value, color:WOS.view.sourceColor(name)}))
      .sort((x,y)=>y.value-x.value);
    const total = items.reduce((s,i)=>s+i.value,0)||1;
    const host = document.getElementById('chartTreemap');
    const list = document.getElementById('compList');

    document.getElementById('compStats').innerHTML =
      v.stat('database', 'ink', items.length, 'active sources') +
      v.stat('star', 'ink', items.length ? items[0].name : '—', 'top source') +
      v.stat('percent', 'ink', items.length ? Math.round(items[0].value/total*100)+'%' : '—', 'its share') +
      v.stat('radio', 'ink', total, 'observations');

    if (!items.length) {
      if (host) host.innerHTML = '<div class="empty-state">no observations yet — wait for the next polls</div>';
      if (list) list.innerHTML = '';
    } else {
      C.onClick('treemap', (name)=>WOS.applyFilter({source:name}));
      C.treemap('chartTreemap', items);
      list.innerHTML = items.slice(0,12).map((it) =>
        `<button type="button" class="comp-src" data-source="${WOS.esc(it.name)}">
          <span class="src-lg-dot" style="background:${WOS.view.sourceColor(it.name)}"></span>
          <span class="comp-src-name">${WOS.esc(it.name)}</span>
          <b>${it.value}</b>
          <i>${Math.round(it.value/total*100)}%</i>
          <span class="comp-src-track"><i style="width:${Math.round(it.value/total*100)}%;background:${WOS.view.sourceColor(it.name)}"></i></span>
        </button>`).join('');
      list.querySelectorAll('[data-source]').forEach(b =>
        b.addEventListener('click', () => WOS.applyFilter({source: b.dataset.source})));
    }

    const clusters = (a.clusters&&a.clusters.clusters)||[];
    const clusterHost = document.getElementById('chartCluster');
    const mixHost = document.getElementById('chartClusterMix');
    const leaderHost = document.getElementById('compClusterLeaders');
    if (!clusters.length) {
      if (clusterHost) clusterHost.innerHTML = '<div class="empty-state">no clustered topics yet</div>';
      if (mixHost) mixHost.innerHTML = '<div class="empty-state">no clustered topics yet</div>';
      if (leaderHost) leaderHost.innerHTML = '';
      return;
    }

    C.hbar('chartCluster', clusters.slice(0,10).map(c=>({label:c.label, value:c.count,
      color:WOS.view.clusterColor(c.cluster_id)})));

    const totals = {};
    clusters.forEach(c=>Object.entries(c.sources||{}).forEach(([k,n])=>{ totals[k]=(totals[k]||0)+n; }));
    const srcs = Object.keys(totals).sort();
    C.stackedBar('chartClusterMix',
      clusters.map(c=>c.label||c.cluster_id),
      srcs.map(s=>({ name:s, color:WOS.view.sourceColor(s),
        data: clusters.map(c=>(c.sources||{})[s]||0) })),
      { yName:'items' });

    const leaders = clusters.map(c=>{
      const entries = Object.entries(c.sources||{}).sort((x,y)=>y[1]-x[1]);
      const sum = entries.reduce((n,[,v])=>n+v,0)||1;
      const top = entries[0];
      return top ? { label:c.label||c.cluster_id, src:top[0], pct:Math.round(top[1]/sum*100) } : null;
    }).filter(Boolean);
    leaderHost.innerHTML = leaders.map(r=>
      `<div class="comp-leader">
        <div class="comp-leader-top"><span class="ov-lg-dot" style="background:${WOS.view.sourceColor(r.src)}"></span>
          <span class="ov-link-name">${WOS.esc(r.src)} <i class="ov-topic-pct">leads ${WOS.esc(r.label)}</i></span><b>${r.pct}%</b></div>
        <div class="comp-leader-track"><i style="width:${r.pct}%;background:${WOS.view.sourceColor(r.src)}"></i></div>
      </div>`).join('')
      || '<div class="empty-state">no source assignments yet</div>';
  }
  return { render, afterRender };
})();
