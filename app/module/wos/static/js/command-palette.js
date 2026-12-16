/* ════════════════════════════════════════════════════════════
   WOS Command Palette — Ctrl+K. Navigation + full-text search of
   the observation stream (chained into the click→filter bus).
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.CommandPalette = {
  _items: [], _active: -1, _invoker: null,
  open(initialQuery){
    this._invoker = document.activeElement;
    const overlay = document.getElementById('cmdPalette');
    const input = document.getElementById('cmdInput');
    overlay.classList.remove('hidden');
    try { input.setAttribute('aria-expanded','true'); } catch(e){}
    input.value=initialQuery||''; input.focus(); this.renderResults('');
  },
  close(){
    const overlay = document.getElementById('cmdPalette');
    const input = document.getElementById('cmdInput');
    if (!overlay || overlay.classList.contains('hidden')) return;
    overlay.classList.add('hidden');
    if (input) { input.setAttribute('aria-expanded','false'); input.removeAttribute('aria-activedescendant'); }
    this._active = -1;
    if (this._invoker && document.contains(this._invoker)) this._invoker.focus();
    this._invoker = null;
  },
  _setActive(i){
    const el = document.getElementById('cmdResults');
    const nodes = [...el.querySelectorAll('.cmd-result-item')];
    nodes.forEach((n, j) => {
      n.classList.toggle('active', j === i);
      n.setAttribute('aria-selected', j === i ? 'true' : 'false');
    });
    this._active = i;
    const input = document.getElementById('cmdInput');
    if (i >= 0 && nodes[i]) { input.setAttribute('aria-activedescendant', nodes[i].id); nodes[i].scrollIntoView({block:'nearest'}); }
    else input.removeAttribute('aria-activedescendant');
  },
  renderResults(query){
    const el=document.getElementById('cmdResults');
    const q=(query||'').toLowerCase();
    const navCmds=WOS.VIEWS.map(t=>({icon:t.icon,title:t.label,sub:`Go to ${t.label} — ${t.desc}`,action:()=>{this.close(); t.action?WOS.runAction(t.action):WOS.navigate(t.id);}}));
    const commands=[
      {icon:'refresh',title:'Recompute Topics',sub:'Queue a topic-clustering run in CTES',action:async()=>{this.close();try{const res=await WOS.Store.recomputeClusters();WOS.toast('Clustering queued in CTES');const done=await WOS.Store.watchJob((res.task||res).id);if(done.state!=='completed')throw new Error(done.error||done.state);await WOS.Store.loadClustersMeta();await WOS.Store.loadAnalytics();WOS.navigate(WOS.current);WOS.toast('Topics updated');}catch(e){WOS.toast('Topics could not be recomputed — '+(e.message||e));}}},
      {icon:'keyboard',title:'Keyboard shortcuts',sub:'Open the shortcut reference (F1 or ?)',action:()=>{this.close();WOS.Help.open();}},
      {icon:'book-open',title:'Documentation',sub:'About this dashboard',action:()=>{this.close();WOS.navigate('documentation');}},
      {icon:'search',title:'Focus Search',sub:'Filter the stream from the header',action:()=>{this.close();document.getElementById('globalSearch')?.focus();}},
      ...navCmds,
    ];
    const filtered=commands.filter(c=>!q||c.title.toLowerCase().includes(q)||c.sub.toLowerCase().includes(q));
    const actions=[];
    let html='<div class="cmd-group-label" role="presentation">Commands</div>';
    filtered.forEach((c, i)=>{
      const id = 'cmd-item-' + actions.length;
      actions.push(c.action);
      html+=`<div class="cmd-result-item" role="option" id="${id}" aria-selected="false"><span class="cmd-result-icon">${WOS.icon(c.icon, 16)}</span><div class="cmd-result-text"><div class="cmd-result-title">${WOS.esc(c.title)}</div><div class="cmd-result-subtitle">${WOS.esc(c.sub)}</div></div></div>`;
    });
    // stream search
    if(q.length>1){
      const obs=WOS.Store.observations().filter(o=>((o.title||'')+(o.body||'')+(o.author||'')).toLowerCase().includes(q)).slice(0,8);
      if(obs.length){
        html+='<div class="cmd-group-label" role="presentation">Observations</div>';
        obs.forEach(o=>{
          const id = 'cmd-item-' + actions.length;
          actions.push(()=>{ this.close(); WOS.applyFilter({q}); });
          html+=`<div class="cmd-result-item" role="option" id="${id}" aria-selected="false"><span class="cmd-result-icon" style="color:var(--oxford)">${WOS.icon('circle-dot', 16)}</span><div class="cmd-result-text"><div class="cmd-result-title">${WOS.esc(o.title||o.body||'(no title)')}</div><div class="cmd-result-subtitle">${WOS.esc(o.source)} · ${WOS.esc(WOS.fmtTime(WOS.view.when(o)))}</div></div></div>`;
        });
      }
    }
    el.innerHTML=html;
    this._items = actions;
    el.querySelectorAll('.cmd-result-item').forEach((item, i)=>{
      item.addEventListener('click',()=>this._items[i]?.());
      item.addEventListener('pointermove',()=>{ if (this._active !== i) this._setActive(i); });
    });
    if (actions.length) this._setActive(0); else this._setActive(-1);
  }
};

document.addEventListener('DOMContentLoaded', ()=>{
  const i=document.getElementById('cmdInput');
  const overlay=document.getElementById('cmdPalette');
  if(!i) return;
  i.addEventListener('input',(e)=>WOS.CommandPalette.renderResults(e.target.value));
  i.addEventListener('keydown',(e)=>{
    const P=WOS.CommandPalette;
    if(e.key==='Escape'){ e.preventDefault(); P.close(); }
    else if(e.key==='Enter'){ e.preventDefault(); if(P._active>=0) P._items[P._active]?.(); }
    else if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      const n=P._items.length; if(!n) return;
      const cur=P._active;
      const next=e.key==='ArrowDown'?Math.min(cur+1,n-1):Math.max(cur-1,0);
      P._setActive(next);
    }
  });
  if (overlay) overlay.addEventListener('click', (e)=>{ if (e.target === overlay) WOS.CommandPalette.close(); });
});
