/* ════════════════════════════════════════════════════════════
   WOS Emerging Topic Detection — "Which topics are newly
   gaining members?" Cluster membership last 24h vs the 7-day
   baseline, plus the emerging clusters isolated on the time
   axis. Requires clustered data (Recompute in Topic View).
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Emerging = (() => {
  const v = WOS.view;

  function render(){
    return `<div class="rep-tab">
      ${v.quote('<strong>Which topics are newly gaining members?</strong> Topic assignments in the last 24 hours against the preceding week — small topics suddenly gathering items. Needs clustered data.')}
      <div class="ov-stats is-ledger animate-in" id="emergingStats"></div>
      <div class="animate-in">
        ${v.panel({
          title:'Emerging topics', cap:'24h vs the preceding week',
          body:'<div id="emergingList" class="em-list"></div>',
          foot:'top 8 by momentum · click a row to read it',
        })}
      </div>
      ${v.panel({
        title:'Their membership over time', cap:'items · emerging clusters only',
        body:'<div id="chartEmerging" class="ov-chart ov-chart--md"></div>',
      })}
    </div>`;
  }

  function afterRender(){
    const a = WOS.Store.analytics()||{};
    const all = (a.emerging_clusters||[]);
    const rows = all.slice(0,8);
    document.getElementById('emergingStats').innerHTML =
      v.stat('sparkles', 'ink', all.length, 'emerging topics') +
      v.stat('zap', 'ink', all.length ? '×'+all[0].score : '—', 'top momentum') +
      v.stat('radio', 'ink', all.length ? all[0].recent : '—', 'new items / 24h (top)') +
      v.stat('circle-dot', 'ink', (a.clusters&&a.clusters.unassigned)||0, 'unassigned items');

    const host = document.getElementById('emergingList');
    if(!rows.length){
      host.innerHTML = `<div class="empty-state"><h3>No emerging topics yet</h3><p>Either the stream is quiet, or nothing is clustered yet — run Recompute in Topic view.</p></div>`;
      document.getElementById('chartEmerging').innerHTML = '';
      return;
    }
    const max = Math.max(...rows.map(r=>r.recent||0), 1);
    host.innerHTML = rows.map(r=>`<div class="em-row" data-cluster="${WOS.esc(r.cluster_id)}" role="button" tabindex="0" title="read this cluster">
      <span class="em-name">${WOS.esc(r.label)}</span>
      <b class="em-score">×${r.score}</b>
      <span class="em-bar"><i style="width:${Math.max(4,Math.round((r.recent||0)/max*100))}%;background:${WOS.view.clusterColor(r.cluster_id)}"></i></span>
      <span class="em-data">${r.recent} new · base ${r.baseline}</span></div>`).join('');
    host.querySelectorAll('[data-cluster]').forEach(c=>c.addEventListener('click',()=>WOS.applyFilter({cluster:c.dataset.cluster})));

    // Isolate the emerging clusters on the time axis. Five named series keep the
    // legend on one line; the tail is aggregated so the chart still totals right.
    const cv = a.cluster_volume||{};
    const series = cv.series||[];
    if(!series.length){ document.getElementById('chartEmerging').innerHTML = '<div class="empty-state">not enough history yet</div>'; return; }
    const topIds = new Set(all.slice(0,5).map(r=>r.cluster_id));
    const picked = series.filter(s=>topIds.has(s.cluster_id));
    const rest = series.filter(s=>!topIds.has(s.cluster_id));
    if(rest.length){
      picked.push({ name:'all other clusters', color:'#C9C4B8',
        data: cv.buckets.map((_,i)=>rest.reduce((sum,s)=>sum+(s.data[i]||0),0)) });
    }
    const drawn = picked.length ? picked : series.slice(0,6);
    WOS.Charts.stackedArea('chartEmerging', cv.buckets,
      drawn.map(s=>({ name:s.name, data:s.data,
        color:s.color||WOS.view.clusterColor(s.cluster_id || s.name) })));
  }
  return { render, afterRender };
})();
