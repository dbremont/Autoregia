/* ════════════════════════════════════════════════════════════
   WOS Word Cloud — "What is everyone talking about?"
   The vocabulary as a cloud, beside its ranked list and the
   phrases (bigrams) people use. Click any term to filter.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Wordcloud = (() => {
  const v = WOS.view;

  function render(){
    return `<div class="rep-tab">
      ${v.quote('<strong>What is everyone talking about?</strong> The vocabulary of the stream — area is frequency; words and phrases are clickable.')}
      <div class="ov-stats is-ledger animate-in" id="wcStats"></div>
      <div class="duo-grid is-balanced animate-in">
        ${v.panel({
          title:'The Cloud', cap:'terms',
          body:'<div id="chartWordCloud" class="ov-chart ov-chart--xl"></div>',
        })}
        ${v.panel({
          title:'Top Terms', cap:'ranked',
          body:'<div id="wcList" class="ov-topics" style="min-height:120px"></div>',
          bodyClass:'is-scroll panel-list-444',
        })}
      </div>
      ${v.panel({
        title:'Top Bigrams', cap:'phrases · click to filter',
        body:'<div id="wcBigrams" class="wc-bigrams" style="min-height:80px"></div>',
      })}
    </div>`;
  }

  function afterRender(){
    const a = WOS.Store.analytics()||{};
    const terms = (a.top_terms||[]).filter(t=>t.value>=2).slice(0,120);
    const bigrams = (a.top_bigrams||[]).slice(0,8);
    const total = (a.top_terms||[]).reduce((s,t)=>s+t.value,0)||1;
    document.getElementById('wcStats').innerHTML =
      v.stat('hash', 'ink', terms.length, 'terms in view') +
      v.stat('star', 'ink', terms.length ? terms[0].name : '—', 'dominant term') +
      v.stat('percent', 'ink', terms.length ? Math.round(terms[0].value/total*100)+'%' : '—', 'its share of usage') +
      v.stat('message-square', 'ink', bigrams.length, 'notable phrases');

    const host = document.getElementById('chartWordCloud');
    if(!terms.length){
      host.innerHTML = '<div class="empty-state">no terms yet — wait for the next polls</div>';
      document.getElementById('wcList').innerHTML = document.getElementById('wcBigrams').innerHTML = '';
      return;
    }
    const list = document.getElementById('wcList');
    const max = terms[0].value;
    list.innerHTML = terms.slice(0,14).map(t=>`<div class="ov-topic-row is-triple" data-term="${WOS.esc(t.name)}" role="button" tabindex="0">
      <span class="ov-topic-name">${WOS.esc(t.name)}</span>
      <span class="ov-topic-bar"><i style="width:${Math.max(4,Math.round(t.value/max*100))}%;background:var(--oxford)"></i></span>
      <b>${t.value}</b></div>`).join('');
    const bg = document.getElementById('wcBigrams');
    bg.innerHTML = bigrams.length ? bigrams.map(b=>`<div class="ov-link-row" data-term="${WOS.esc(b.name)}" role="button" tabindex="0" title="${WOS.esc(b.name)}">
      <span class="ov-lg-dot" style="background:var(--ink-6)"></span>
      <span class="ov-link-name">${WOS.esc(b.name)}</span><b>${b.value}</b></div>`).join('')
      : '<div class="empty-state">no repeated phrases yet</div>';
    document.querySelectorAll('#wcList [data-term], #wcBigrams [data-term]').forEach(r=>
      r.addEventListener('click',()=>WOS.applyFilter({q:r.dataset.term})));
    WOS.Charts.onClick('wordCloud', (name)=>WOS.applyFilter({q:name}));
    WOS.Charts.wordCloud('chartWordCloud', terms);
  }
  return { render, afterRender };
})();
