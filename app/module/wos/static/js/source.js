/* ════════════════════════════════════════════════════════════
   WOS Source — how the stream is made up. The source share
   lives here (treemap + ranked list + concentration stats), then
   the same question one level down: which feeds make each topic,
   and which feed leads it. Every source reading filters Search.
   The per-topic mix lives in the Topic profile; this page stays
   one reading wide.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Source = (() => {
  const v = WOS.view;

  function render(){
    return `<div class="rep-tab">
      ${v.quote('<strong>Where does the stream come from?</strong> Source share as area and concentration at a glance; then one level down — the feeds inside each topic, and the feed that leads it.')}
      <div class="ov-stats is-ledger animate-in" id="compStats"></div>
      <div class="duo-grid is-balanced animate-in">
        ${v.panel({
          title:'Share of the stream', cap:'sources',
          body:'<div id="chartTreemap" class="ov-chart ov-chart--md"></div>',
        })}
        ${v.panel({
          title:'Top sources', cap:'ranked · click to filter',
          body:'<div id="compList" class="comp-src-list"></div>',
        })}
      </div>
      <div class="duo-grid is-balanced animate-in">
        ${v.panel({
          title:'The corpus by topic', cap:'semantics',
          body:'<div id="chartCluster" class="ov-chart ov-chart--md"></div>',
        })}
        ${v.panel({
          title:'Topic leaders', cap:'the feed that leads each topic',
          body:'<div id="compClusterLeaders" class="ov-mini-chart-lg"></div>',
          bodyClass:'is-scroll panel-list-324',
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
    const leaderHost = document.getElementById('compClusterLeaders');
    if (!clusters.length) {
      if (clusterHost) clusterHost.innerHTML = '<div class="empty-state">no clustered topics yet</div>';
      if (leaderHost) leaderHost.innerHTML = '';
      return;
    }

    C.hbar('chartCluster', clusters.slice(0,10).map(c=>({label:c.label, value:c.count,
      color:WOS.view.clusterColor(c.cluster_id)})));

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
