/* MAD App — Main Application, Router, View Switching */
const MAD = window.MAD || {};

MAD.init = async function() {
  await MAD.Store.load();
  this.currentView = 'dashboard';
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
    const v = this.getHashView();
    // navigate() writes the hash itself; ignore the echo it causes.
    if (v && v !== this.currentView) this.navigate(v);
  });
};
MAD.getHashView = function() { return location.hash.slice(1) || 'dashboard'; };

MAD.VIEWS = ['dashboard', 'records', 'heatmap', 'graph', 'study', 'summary'];

MAD.navigate = function(view) {
  if (!this.VIEWS.includes(view)) view = 'dashboard';
  this.currentView = view;
  if (location.hash !== '#' + view) location.hash = '#' + view;
  document.querySelectorAll('.sidebar-nav a').forEach(a => a.classList.remove('active'));
  const active = document.querySelector(`.sidebar-nav a[data-view="${view}"]`);
  if (active) active.classList.add('active');
  const c = document.getElementById('appContent');
  switch(view) {
    case 'dashboard':   c.innerHTML = MAD.Dashboard.render(); break;
    case 'records':     c.innerHTML = MAD.record.renderList(); break;
    case 'heatmap':     c.innerHTML = MAD.Heatmap.render(); break;
    case 'graph':       c.innerHTML = MAD.Graph.render(); break;
    case 'study':       c.innerHTML = MAD.Study.render(); break;
    case 'summary':     c.innerHTML = MAD.Summary.render(); break;
    default:            c.innerHTML = MAD.Dashboard.render();
  }
  this.afterRender(view);
};

// The single post-render hook: views that draw into their own DOM once
// it exists register here instead of arming timers of their own.
MAD.afterRender = function(view) {
  if (view === 'heatmap') MAD.Heatmap.renderSVG();
  if (view === 'graph') MAD.Graph.renderSVG();
  if (view === 'study') MAD.Study.renderBody();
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
    if(e.key==='Escape'){MAD.CommandPalette.close();MAD.scratchpad.close();MAD.record.closeModal();MAD.record.closeDetail();}
  });
};
function isInputFocused(){const t=document.activeElement?.tagName;return t==='INPUT'||t==='TEXTAREA'||t==='SELECT'||document.activeElement?.contentEditable==='true';}

MAD.toast = function(msg) { window.AUTOREGIA && AUTOREGIA.toast(msg, { id: 'toast' }); };

MAD.setupHeaderButtons=function(){
  document.getElementById('btnNewRecord')?.addEventListener('click',()=>MAD.record.openEditor());
  document.getElementById('btnScratchpad')?.addEventListener('click',()=>MAD.scratchpad.open());
};
