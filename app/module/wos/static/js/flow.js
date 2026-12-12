/* ════════════════════════════════════════════════════════════
   WOS Flow — the stream graph (themeRiver) over time. The
   "timeline" view: ribbons flow left→right by day, one per
   source. Uses the analytics volume aggregate for the selected
   window, not the paged observation sheet.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Flow = (() => {
  const v = WOS.view;

  function volume(){
    const a = WOS.Store.analytics() || {};
    return a.volume || { bucket:'day', buckets:[], series:[], total:[] };
  }

  function render(){
    const vol = volume();
    const total = (vol.total || []).reduce((s,n)=>s+(n||0),0);
    const srcs = (vol.series || []).length;
    const peak = (vol.total || []).reduce((m,n,i)=>n>m.v?{v:n,i}:m,{v:-1,i:0});
    return `<div class="rep-tab">
      ${v.quote('<strong>How does volume move through time?</strong> A stream graph of the signal — ribbon thickness is volume; read left to right to see when and where the conversation swells.')}
      ${v.toolbar(v.windowSeg())}
      <div class="ov-stats is-ledger animate-in">
        ${v.stat('radio','ink',total,'items in window')}
        ${v.stat('rss','ink',srcs,'sources flowing')}
        ${v.stat('calendar','ink',peak.v>0 ? vol.buckets[peak.i] : '—','peak day')}
        ${v.stat('hash','ink',peak.v>0 ? peak.v : '—','items at peak')}
      </div>
      ${v.panel({
        title:'Volume by source', cap:'stream graph',
        body:'<div id="chartFlow" class="ov-chart ov-chart--lg"></div>',
      })}
    </div>`;
  }

  function afterRender(){
    const vol = volume();
    const rows = [];
    (vol.series || []).forEach(s => (s.data || []).forEach((n,i) => {
      const day = vol.buckets[i];
      if (day && n != null) rows.push([day, n, s.name]);
    }));
    const host = document.getElementById('chartFlow');
    if (!host) return;
    if (!rows.length){
      host.innerHTML = '<div class="empty-state">no observations in this window</div>';
      return;
    }
    WOS.Charts.streamGraph('chartFlow', rows,
      { names:(vol.series || []).map(s=>s.name) });
  }
  return { render, afterRender };
})();
