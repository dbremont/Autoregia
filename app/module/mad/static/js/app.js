/* MAD App — Main Application, Router, View Switching */
const MAD = window.MAD || {};

MAD.init = async function() {
  await MAD.Store.load();
  this.currentView = 'dashboard';
  this.normalizeHash();
  this.setupRouter();
  this.setupGlobalSearch();
  this.setupKeyboard();
  this.setupHeaderButtons();
  const rm = location.hash.match(/^#record=(.+)$/);
  this.navigate(rm ? 'records' : (this.getHashView() || 'dashboard'));
  if (rm) {
    history.replaceState(null, '', '#record=' + rm[1]);
    MAD.record.showDetail(decodeURIComponent(rm[1]));
  }
};

MAD.setupRouter = function() {
  window.addEventListener('hashchange', () => {
    const rm = location.hash.match(/^#record=(.+)$/);
    if (rm) { MAD.record.showDetail(decodeURIComponent(rm[1])); return; }
    this.normalizeHash();
    const v = this.getHashView();
    // Representation re-renders on a hash change even when the view is
    // already active: #representation=<card> opens a different card.
    if (v && (v !== this.currentView || v === 'representation')) this.navigate(v);
  });
};

/* #study, #heatmap and #graph were destinations before the
   representation page; keep old links working. */
MAD.normalizeHash = function() {
  const raw = location.hash.slice(1);
  const legacy = { study: 'time-reference', heatmap: 'activity-heat-map', graph: '' };
  if (Object.prototype.hasOwnProperty.call(legacy, raw)) {
    const card = legacy[raw];
    history.replaceState(null, '', '#representation' + (card ? '=' + card : ''));
  }
};

MAD.getHashView = function() {
  const [view] = location.hash.slice(1).split('=');
  return view || 'dashboard';
};

MAD.VIEWS = ['dashboard', 'records', 'summary', 'representation'];

MAD.navigate = function(view) {
  if (!this.VIEWS.includes(view)) view = 'dashboard';
  this.currentView = view;
  // Keep a card parameter (#representation=time-line) intact.
  if (location.hash.split('=')[0] !== '#' + view) location.hash = '#' + view;
  document.querySelectorAll('.sidebar-nav a').forEach(a => { a.classList.remove('active'); a.removeAttribute('aria-current'); });
  const active = document.querySelector(`.sidebar-nav a[data-view="${view}"]`);
  if (active) { active.classList.add('active'); active.setAttribute('aria-current', 'page'); }
  const c = document.getElementById('appContent');
  switch(view) {
    case 'dashboard':      c.innerHTML = MAD.Dashboard.render(); break;
    case 'records':        c.innerHTML = MAD.record.renderList(); break;
    case 'summary':        c.innerHTML = MAD.Summary.render(); break;
    case 'representation': c.innerHTML = MAD.Representation.render(); break;
    default:               c.innerHTML = MAD.Dashboard.render();
  }
  this.afterRender(view);
};

// The single post-render hook: views that draw into their own DOM once
// it exists register here instead of arming timers of their own.
MAD.afterRender = function(view) {
  if (view === 'representation') MAD.Representation.afterRender();
  if (view === 'summary') MAD.Summary.renderBody();
  if (view === 'dashboard' || view === undefined) MAD.Dashboard.afterRender();
};

MAD.setupGlobalSearch = function() {
  const input = document.getElementById('globalSearch'); let timer;
  input.addEventListener('input',(e)=>{ clearTimeout(timer); timer=setTimeout(()=>{
    const q=e.target.value.trim(); if(q.length>1){
      MAD.record.filters.q = q;
      if(this.currentView!=='records') this.navigate('records');
      else MAD.Search.applyFilter(q);
    }
  },250);});
  input.addEventListener('keydown',(e)=>{if(e.key==='Enter'){e.preventDefault();MAD.CommandPalette.open(input.value);input.blur();}});
};

MAD.setupKeyboard = function() {
  document.addEventListener('keydown',(e)=>{
    if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();MAD.CommandPalette.open('');}
    if(e.key==='n'&&!isInputFocused()&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.shiftKey){e.preventDefault();MAD.record.openEditor();}
    if((e.metaKey||e.ctrlKey)&&e.shiftKey&&e.key==='N'){e.preventDefault();MAD.scratchpad.open();}
    if(e.key==='/'&&!isInputFocused()&&!e.metaKey&&!e.ctrlKey&&!e.altKey){e.preventDefault();document.getElementById('globalSearch')?.focus();}
    if(e.key==='Escape'){MAD.CommandPalette.close();MAD.scratchpad.close();MAD.record.closeModal();MAD.record.closeDetail();MAD.Representation.closeModal();}
  });
};
function isInputFocused(){const t=document.activeElement?.tagName;return t==='INPUT'||t==='TEXTAREA'||t==='SELECT'||document.activeElement?.contentEditable==='true';}

MAD.toast = function(msg) { window.AUTOREGIA && AUTOREGIA.toast(msg, { id: 'toast' }); };

MAD.setupHeaderButtons=function(){
  document.getElementById('btnNewRecord')?.addEventListener('click',()=>MAD.record.openEditor());
  document.getElementById('btnScratchpad')?.addEventListener('click',()=>MAD.scratchpad.open());
};
