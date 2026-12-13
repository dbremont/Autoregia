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
          body:'<div id="emergingList"></div>',
        })}
      </div>
      ${v.panel({
        title:'Their membership over time', cap:'emerging clusters only',
        body:'<div id="chartEmerging" class="ov-chart ov-chart--md"></div>',
      })}
    </div>`;
  }

  function afterRender(){
    const a = WOS.Store.analytics()||{};
    const rows = (a.emerging_clusters||[]).slice(0,10);
    document.getElementById('emergingStats').innerHTML =
      v.stat('sparkles', 'ink', rows.length, 'emerging topics') +
      v.stat('zap', 'ink', rows.length ? '×'+rows[0].score : '—', 'top momentum') +
      v.stat('radio', 'ink', rows.length ? rows[0].recent : '—', 'new items / 24h (top)') +
      v.stat('circle-dot', 'ink', (a.clusters&&a.clusters.unassigned)||0, 'unassigned items');

    const host = document.getElementById('emergingList');
    if(!rows.length){
      host.innerHTML = `<div class="empty-state"><h3>No emerging topics yet</h3><p>Either the stream is quiet, or nothing is clustered yet — run Recompute in Topic View.</p></div>`;
      document.getElementById('chartEmerging').innerHTML = '';
      return;
    }
    const max = Math.max(...rows.map(r=>r.recent||0), 1);
    host.innerHTML = rows.map(r=>`<div class="ov-topic-row" data-cluster="${WOS.esc(r.cluster_id)}" role="button" tabindex="0" title="read this cluster">
      <span class="ov-topic-name">${WOS.esc(r.label)}</span>
      <span class="ov-topic-bar"><i style="width:${Math.max(4,Math.round((r.recent||0)/max*100))}%;background:${WOS.view.clusterColor(r.cluster_id)}"></i></span>
      <b>×${r.score}</b><i class="ov-topic-pct">${r.recent} new · base ${r.baseline}</i></div>`).join('');
    host.querySelectorAll('[data-cluster]').forEach(c=>c.addEventListener('click',()=>WOS.applyFilter({cluster:c.dataset.cluster})));

    // isolate the emerging clusters on the time axis
    const cv = a.cluster_volume||{};
    const ids = new Set(rows.map(r=>r.cluster_id));
    const series = (cv.series||[]).filter(s=>ids.has(s.cluster_id));
    const chost = document.getElementById('chartEmerging');
    if(!series.length){ chost.innerHTML = '<div class="empty-state">not enough history yet</div>'; return; }
    WOS.Charts.stackedArea('chartEmerging', cv.buckets,
      series.map(s=>({ name:s.name, data:s.data,
        color:WOS.view.clusterColor(s.cluster_id || s.name) })), { yName:'items' });
  }
  return { render, afterRender };
})();
