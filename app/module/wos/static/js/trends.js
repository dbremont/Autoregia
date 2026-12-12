/* ════════════════════════════════════════════════════════════
   WOS Trend Detection — "What is rising right now?"
   Rising terms (24h vs 7-day baseline), sources running hot,
   and the daily lines of the top risers. Click a term to read
   it in context.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Trends = (() => {
  const v = WOS.view;
  function render(){
    return `<div class="rep-tab">
      ${v.quote('<strong>What is rising right now?</strong> Terms accelerating in the last 24 hours against their 7-day baseline, and feeds running hot. Click a term to read it in context.')}
      <div class="ov-stats is-ledger animate-in" id="trendStats"></div>
      <div class="duo-grid is-balanced animate-in">
        ${v.panel({
          title:'Rising terms', cap:'24h vs 7-day baseline',
          body:'<div id="trendTerms" class="ov-topics" style="min-height:120px"></div>',
        })}
        ${v.panel({
          title:'Running hot', cap:'heat vs baseline',
          body:'<div id="trendHot" style="min-height:120px"></div>',
          foot:'heat = 24h volume ÷ trailing baseline',
        })}
      </div>
      ${v.panel({
        title:'The climb, day by day', cap:'top risers · daily',
        body:'<div id="chartRisers" class="ov-chart ov-chart--md"></div>',
      })}
    </div>`;
  }

  function afterRender(){
    const a = WOS.Store.analytics()||{};
    const terms = (a.trending||[]).slice(0,12);
    const hot = (a.hot_now||[]).slice(0,8);
    document.getElementById('trendStats').innerHTML =
      v.stat('trending-up', 'ink', terms.length, 'terms rising') +
      v.stat('zap', 'ink', terms.length ? terms[0].name : '—', 'top riser') +
      v.stat('rss', 'ink', hot.length ? hot[0].name : '—', 'hottest feed') +
      v.stat('flame', 'ink', hot.length ? '×'+hot[0].heat : '—', 'top heat');

    const th = document.getElementById('trendTerms');
    if(!terms.length){ th.innerHTML = '<div class="empty-state">no rising terms yet — wait for the next polls</div>'; }
    else {
      const max = terms[0].value||1;
      th.innerHTML = terms.map(t=>`<div class="ov-topic-row" data-term="${WOS.esc(t.name)}" role="button" tabindex="0" title="read in context">
        <span class="ov-topic-name">${WOS.esc(t.name)}</span>
        <span class="ov-topic-bar"><i style="width:${Math.max(4,Math.round(t.value/max*100))}%;background:var(--oxford)"></i></span>
        <b>${t.recent}</b><i class="ov-topic-pct">base ${t.baseline}</i></div>`).join('');
      th.querySelectorAll('[data-term]').forEach(r=>r.addEventListener('click',()=>WOS.applyFilter({q:r.dataset.term})));
    }

    const hh = document.getElementById('trendHot');
    if(!hot.length){ hh.innerHTML = '<div class="empty-state">no heat signals yet</div>'; }
    else {
      const hmax = Math.max(...hot.map(h=>h.heat||0), 1);
      hh.innerHTML = hot.map(h=>`<div class="ov-topic-row">
        <span class="ov-topic-name">${WOS.esc(h.name)}</span>
        <span class="ov-topic-bar"><i style="width:${Math.max(4,Math.round((h.heat||0)/hmax*100))}%;background:${WOS.view.sourceColor(h.name)}"></i></span>
        <b>×${h.heat}</b><i class="ov-topic-pct">${h.value} / 24h</i></div>`).join('');
    }

    // daily lines of the top risers (fall back to the overall top terms)
    const tv = a.term_volume||{};
    const riserNames = terms.slice(0,3).map(t=>t.name);
    let series = riserNames.map(n=>(tv.series||[]).find(s=>s.name===n)).filter(Boolean);
    if(!series.length) series = (tv.series||[]).slice(0,3);
    const chost = document.getElementById('chartRisers');
    if(!series.length){ chost.innerHTML = '<div class="empty-state">not enough history yet — lines appear as days accumulate</div>'; return; }
    WOS.Charts.line('chartRisers',
      series.map(s=>({ name:s.name, area:true, data: tv.buckets.map((b,i)=>({x:b, y:s.data[i]})) })),
      { yName:'items' });
  }
  return { render, afterRender };
})();
