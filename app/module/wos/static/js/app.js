/* ════════════════════════════════════════════════════════════
   WOS App — sidebar router, window selector, keyboard, chrome.
   The click→filter bus: any chart that wires WOS.Charts.onClick
   ends in WOS.applyFilter(), which updates Store state and sends
   the user to Search with the filter applied.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
const WOS = window.WOS;

WOS.VIEWS = [
  // Observation holds the stream and the ways it is read: the raw items, then
  // the eleven representations computed over them. Two groups, not three —
  // a group of one repeated its own label and read as broken layout.
  { id:'dashboard',      label:'Dashboard',      icon:'home',    group:'Observation', order:1, desc:'volume, spikes, what is hot now' },
  { id:'search',         label:'Observations',   icon:'radio',   group:'Observation', order:2, desc:'everything collected, newest first' },
  { id:'representation', label:'Representation', icon:'compass', group:'Observation', order:3, desc:'the stream read eleven ways, and clustered into topics' },

  // System is an operational group, ordered by the workflow, not by label
  // length: what is watched → how it is configured → the system checking
  // itself → the two reference pages.
  { id:'sources',         label:'Sources',         icon:'rss',       group:'System', order:1, desc:'health, cadence, last poll' },
  { id:'settings',        label:'Settings',        icon:'settings',  group:'System', order:2, desc:'what it watches, and how often' },
  { id:'self-monitoring', label:'Self Monitoring', icon:'gauge',     group:'System', order:3, desc:'the system observing itself' },
  { id:'documentation',   label:'Documentation',   icon:'book-open', group:'System', order:4, desc:'how to read the instruments' },
  { id:'about',           label:'About',           icon:'info',      group:'System', order:5, desc:'what this is, and what it does not do' },
];

// Pre-rename hashes, kept as aliases so old bookmarks keep working. Analysis
// was once two routes — Overview and Clustering Analysis — and bare tab names
// predate both; everything now lives under #representation/<tab>, with the
// cluster views behind cards inside one Clustering tab.
WOS._ALIASES = {
  pulse:'dashboard', reading:'search', topics:'sources',
  overview:'representation',
  landscape:'representation/wordcloud',
  'cluster-analysis':'representation/clustering',
};
['trends','emerging','anomalies','spatiotemporal','evolution','wordcloud',
 'recent','treemap','flow','geo','composition']
  .forEach(t => { WOS._ALIASES[t] = 'representation/'+t; });
// Cluster views: bare name, the pre-merge tab path, and the old cluster route.
['projection','profiles','cluster-trends','cluster-composition','cluster-similarity']
  .forEach(t => {
    WOS._ALIASES[t] = 'representation/clustering/'+t;
    WOS._ALIASES['representation/'+t] = 'representation/clustering/'+t;
  });
['projection','profiles','trends','composition','similarity']
  .forEach(t => { WOS._ALIASES['cluster-analysis/'+t] = 'representation/clustering/'+(
    (t==='projection'||t==='profiles') ? t : 'cluster-'+t); });
WOS._ALIASES['clusters'] = 'representation/clustering/profiles';
WOS._ALIASES['cluster-projection'] = 'representation/clustering/projection';

// Overview was renamed; its tab paths keep working without aliasing every tab.
WOS.resolveView = (view) => view.indexOf('overview/') === 0
  ? 'representation/' + view.slice('overview/'.length)
  : (WOS._ALIASES[view] || view);

// A view may declare `action` to trigger chrome instead of navigating. No
// view does today (Settings became a real view); the hook stays so a stray
// entry in VIEWS fails loudly instead of throwing inside the router.
WOS.runAction = function (name) {
  WOS.toast('Unknown action: ' + name);
};

WOS.init = async function () {
  try { await WOS.Store.load(); } catch(e){ console.error('load failed', e); }
  this.current = 'dashboard';
  this.renderSidebar();
  this.setupRouter();
  this.setupKeyboard();
  this.setupHeader();
  this.setupWindow();
  this.navigate(this.getHash() || 'dashboard');
};

WOS.renderSidebar = function () {
  const nav = document.getElementById('sidebarNav');
  const groups = [];
  WOS.VIEWS.forEach(v => {
    let g = groups[groups.length-1];
    if (!g || g.name !== v.group){ g = { name: v.group, sections: [] }; groups.push(g); }
    let s = g.sections[g.sections.length-1];
    if (!s || s.name !== (v.section||'')){ s = { name: v.section||'', views: [] }; g.sections.push(s); }
    s.views.push(v);
  });
  // Explicit `order` first (System is a workflow, not an alphabetical list);
  // otherwise shortest label first, ties alphabetical.
  groups.forEach(g=>g.sections.forEach(s=>s.views.sort((a,b)=>
    (a.order||0)-(b.order||0) ||
    a.label.length-b.label.length || a.label.localeCompare(b.label))));
  nav.innerHTML = groups.map(g =>
    `<div class="sidebar-label">${g.name}</div>` + g.sections.map(s =>
      (s.name ? `<div class="sidebar-sublabel">${s.name}</div>` : '') +
      s.views.map(v => {
        const inner = `<span class="nav-icon">${WOS.icon(v.icon,16)}</span><span>${v.label}</span>`;
        return v.action
          ? `<a href="#" data-action="${v.action}">${inner}</a>`
          : `<a href="#${v.id}" data-view="${v.id}">${inner}</a>`;
      }).join('')
    ).join('')
  ).join('');
  nav.querySelectorAll('a[data-action]').forEach(a =>
    a.addEventListener('click', (e)=>{ e.preventDefault(); WOS.runAction(a.dataset.action); }));
};

WOS.setupRouter = function () {
  window.addEventListener('hashchange', () => {
    const v = this.getHash();
    if (!v || WOS.resolveView(v) === this.current) return;   // already rendered
    this.navigate(v);
  });
};
WOS.getHash = () => location.hash.slice(1);

WOS.navigate = function (view) {
  view = WOS.resolveView(view);
  const slash = view.indexOf('/');
  const sub = slash >= 0 ? view.slice(slash+1) : '';
  const base = slash >= 0 ? view.slice(0, slash) : view;
  const def = WOS.VIEWS.find(v=>v.id===base);
  if (def && def.action){ WOS.runAction(def.action); return; }   // chrome, not a view
  this.current = view; this.currentSub = sub;
  // The stream is a fixed sheet: while it is mounted the shell is exactly
  // one viewport tall, so the pager cannot fall below the fold. Every other
  // view keeps the scrolling document.
  document.body.classList.toggle('wos-sheet-view', base === 'search');
  if (location.hash !== '#'+view) location.hash = '#'+view;   // no self-triggered re-render
  document.querySelectorAll('.sidebar-nav a').forEach(a=>a.classList.toggle('active', a.dataset.view===base));
  const c = document.getElementById('appContent');
  const cap = base.split('-').map(p=>p.charAt(0).toUpperCase()+p.slice(1)).join('');
  c.innerHTML = (WOS[cap] && WOS[cap].render) ? WOS[cap].render(sub) : `<div class="empty-state"><h3>Unknown view</h3></div>`;
  setTimeout(()=>{ if(WOS[cap]&&WOS[cap].afterRender) WOS[cap].afterRender(sub); this.setupWindow(); this.bindMeta(); this.updateFooter(); }, 40);
};

WOS.updateFooter = function () {
  const fw = document.getElementById('footerWindow');
  if (fw){ const w = WOS.Store.getWindow(); fw.textContent = w? (w>=168?(w/24)+'d':w+'h') : 'All'; }
  const fm = document.getElementById('footerFilter');
  if (fm){ const s = WOS.Store.filterSummary(); fm.textContent = s?('filter: '+s):'no filter'; }
};

// ── click→filter bus ──
WOS.applyFilter = async function (patch) {
  await WOS.Store.applyFilter(patch);
  this.renderSidebar();
  this.navigate('search');
};

WOS.setupKeyboard = function () {
  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    if ((e.metaKey||e.ctrlKey) && e.key==='k'){ e.preventDefault(); WOS.CommandPalette.open(''); }
    if ((e.metaKey||e.ctrlKey) && e.shiftKey && (e.key==='N'||e.key==='n')){ e.preventDefault(); WOS.scratchpad.open(); }
    if (e.key==='/' && !typing){
      e.preventDefault();
      // On the stream, / means this page's query; elsewhere it is the global one.
      const local = WOS.current === 'search' ? document.getElementById('obsQuery') : null;
      (local || document.getElementById('globalSearch'))?.focus();
    }
    if (e.key==='Escape'){ WOS.CommandPalette.close(); WOS.scratchpad.close(); }
  });
};

WOS.setupHeader = function () {
  const gs = document.getElementById('globalSearch');
  gs?.addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); WOS.Store.applyFilter({q: gs.value.trim()}); WOS.renderSidebar(); WOS.navigate('search'); } });
};

WOS.setupWindow = function () {
  const seg = document.getElementById('windowSeg');
  if (seg) seg.querySelectorAll('button').forEach(x=>x.classList.toggle('active', parseInt(x.dataset.h,10)===WOS.Store.getWindow()));
  if (WOS._windowBound) return; WOS._windowBound=true;
  document.body.addEventListener('click', (e)=>{
    const b = e.target.closest('#windowSeg button'); if(!b) return;
    WOS.Store.setWindow(parseInt(b.dataset.h,10));
    if (WOS.RepPreview) WOS.RepPreview.invalidate();
    // reload analytics for the new window, then re-render
    WOS.Store.loadAnalytics().then(()=>{ WOS.Store.loadObservations().then(()=>{ WOS.navigate(WOS.current); WOS.renderSidebar(); }).catch(()=>WOS.toast('Could not refresh observations')); }).catch(()=>WOS.toast('Could not refresh analytics'));
  });
};

// Documentation — a page (rendered in appContent), not a modal.
WOS.Documentation = {
  render() {
    return `<div class="animate-in">${WOS.view.header('Documentation')}${WOS.docsHTML()}</div>`;
  },
  afterRender() { WOS.bindDoc(); },
};

// About — what this is, for a reader (not an architecture note).
WOS.About = {
  render() {
    return `<div class="animate-in">${WOS.view.header('About')}${WOS.aboutHTML()}</div>`;
  },
  afterRender() { WOS.bindDoc(); },
};

// One shell for both reference pages: a sticky in-page index and a
// single reading column. Sections come from the array, so the index
// and the page can never disagree.
WOS.docPage = function (sections) {
  return `<div class="doc-page">
    <nav class="doc-toc" aria-label="On this page">
      <span class="doc-toc-label">On this page</span>
      ${sections.map(s => `<button type="button" class="doc-toc-link" data-goto="${s.id}">${s.title}</button>`).join('')}
    </nav>
    <article class="doc-body">
      ${sections.map(s => `<section class="doc-section" id="${s.id}" aria-labelledby="${s.id}-h">
        <h2 id="${s.id}-h">${s.title}</h2>
        ${s.body}
      </section>`).join('')}
    </article>
  </div>`;
};

WOS.bindDoc = function () {
  const links = [...document.querySelectorAll('.doc-toc-link')];
  if (!links.length) return;
  links.forEach(a => a.addEventListener('click', () => {
    document.getElementById(a.dataset.goto)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  if (WOS._docIO) WOS._docIO.disconnect();
  WOS._docIO = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      links.forEach(l => l.classList.toggle('active', l.dataset.goto === e.target.id));
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  links.forEach(l => { const el = document.getElementById(l.dataset.goto); if (el) WOS._docIO.observe(el); });
};

WOS.docsHTML = function () {
  const rows = (items) => `<div class="doc-rows">${items.map(([k, v]) =>
    `<div class="doc-row"><span class="doc-row-k">${k}</span><span class="doc-row-v">${v}</span></div>`).join('')}</div>`;
  const keys = (items) => `<div class="doc-keys">${items.map(([k, v]) =>
    `<div class="doc-key-row"><span>${k}</span><span class="doc-key-hint">${v.map(x => `<kbd class="kbd">${x}</kbd>`).join(' ')}</span></div>`).join('')}</div>`;

  return WOS.docPage([
    {
      id: 'doc-start', title: 'Start here',
      body: `<p class="doc-lede">This is a perception instrument: it reads what other people publish — posts, preprints, papers, feeds — and turns that stream into orientation.</p>
      <p>Three moves cover almost everything you will do here. <strong>See what changed</strong> on the Dashboard. <strong>Understand why</strong> in Representation, where the same corpus is read from different angles. <strong>Narrow to what matters</strong> in Observations, which holds every item behind every chart.</p>`,
    },
    {
      id: 'doc-surfaces', title: 'The five surfaces',
      body: rows([
        ['Dashboard', '<b>Is anything happening right now?</b> Volume, spikes, tone, and where in the world the stream is active.'],
        ['Representation', '<b>What is the stream about?</b> Eleven readings of one corpus — trends, emerging topics, geography, and the topics it falls into.'],
        ['Observations', '<b>What exactly was collected?</b> Every item, newest first, one screen at a time. The ground truth behind every chart.'],
        ['Sources', '<b>Is collection healthy?</b> What is watched, when it last arrived, and what is failing.'],
        ['Settings', '<b>What should it watch, and how often?</b> Add, pause, re-time or remove a source.'],
      ]),
    },
    {
      id: 'doc-filter', title: 'Filtering by clicking',
      body: `<p>Almost every chart is also a control. Click a wedge in a composition donut, a word in the cloud, a cluster card or a region on the map, and Observations opens filtered to exactly that.</p>
      <p>Filters stack. Each one appears as a chip above the stream, with an × to remove it and one control to clear them all — the unfiltered stream is never more than a click away.</p>
      <p>A page holds as many items as the window can show, so turning the page always moves you one screen. Opening an item shows its full text and the actions that belong to it: the original, its read state, its link.</p>`,
    },
    {
      id: 'doc-sources', title: 'Sources and cadence',
      body: `<p>Each source declares its own cadence and is read only when it is due. What is watched, and how often, is edited in <a href="#settings">Settings</a>; <a href="#sources">Sources</a> shows whether it is working.</p>
      ${rows([
        ['<i class="doc-dot ok"></i>Healthy', 'Read within the last day.'],
        ['<i class="doc-dot warn"></i>Degraded', 'A day or more since the last successful read.'],
        ['<i class="doc-dot bad"></i>Failing', 'The last attempt returned an error.'],
        ['<i class="doc-dot idle"></i>Pending', 'Configured, never read yet.'],
      ])}
      <p>Removing a source stops future reads. What it already collected stays in the archive.</p>`,
    },
    {
      id: 'doc-keys', title: 'Finding your way',
      body: `<p>The command palette reaches every surface without touching the sidebar. The stream search box filters by title, body and author.</p>
      ${keys([
        ['Command palette', ['Ctrl', 'K']],
        ['Quick capture', ['Ctrl', '⇧', 'N']],
        ['Jump to the stream search', ['/']],
        ['Move between items', ['J', 'K']],
        ['Open the focused item', ['↵']],
        ['Mark read / unread', ['M']],
        ['Turn the page', ['←', '→']],
        ['Close overlays', ['Esc']],
      ])}`,
    },
    {
      id: 'doc-limits', title: 'Limits',
      body: `<div class="doc-note">
        <p>Freshness means the last successful read, not the clock. Public feeds go quiet without warning, so a source can be Healthy and still return nothing.</p>
        <p>Tone is a rough lexicon score over short text — a hint, not a verdict. Self Monitoring is showing generated activity for now, while the executor it reports on is still being connected.</p>
      </div>`,
    },
  ]);
};

WOS.aboutHTML = function () {
  const rows = (items) => `<div class="doc-rows">${items.map(([k, v]) =>
    `<div class="doc-row"><span class="doc-row-k">${k}</span><span class="doc-row-v">${v}</span></div>`).join('')}</div>`;

  return WOS.docPage([
    {
      id: 'doc-what', title: 'What this is',
      body: `<p class="doc-lede">A perception instrument for one reader. It watches a chosen slice of what other people publish, and turns that stream into orientation: what changed, what it is about, and what deserves a closer look.</p>
      <p>It does not decide anything for you, rank the world for you, or send anything anywhere.</p>`,
    },
    {
      id: 'doc-where-from', title: 'Where the stream comes from',
      body: `<p>Six families of source: microblogs — a curated list of X accounts, read through private mirrors — RSS feeds, arXiv, bioRxiv, Crossref and OpenAlex. Most of the current set is X accounts, and each source is read on its own cadence.</p>
      <p>The same item served twice is stored once.</p>`,
    },
    {
      id: 'doc-not', title: 'What it deliberately does not do',
      body: rows([
        ['No topics at intake', 'Items are stored exactly as collected. Topics are computed afterwards, so they can be recomputed without touching the original.'],
        ['No popularity ranking', 'Newest first by default. A platform score is shown where one exists, but nothing is ordered by it unless you ask.'],
        ['No paywalled text', 'Only what a feed or an API actually returns — abstracts and metadata, not articles.'],
        ['Nothing leaves', 'No accounts, no telemetry, no public mirror. One machine, one reader.'],
      ]),
    },
    {
      id: 'doc-runs', title: 'Where it runs, and how fresh it is',
      body: `<p>One process on a private machine with a local archive. Freshness is the last successful read: <a href="#sources">Sources</a> reports it per source. What it watches is set in <a href="#settings">Settings</a>.</p>`,
    },
  ]);
};

WOS.bindMeta = function () {
  document.querySelectorAll('.meta-section-header').forEach(h=>{
    if(h.dataset.bound) return; h.dataset.bound='1';
    h.addEventListener('click', ()=>h.parentElement.classList.toggle('open'));
  });
};

WOS.esc = function(s){ if(s==null) return ''; const d=document.createElement('div'); d.textContent=String(s); return d.innerHTML; };
// Date-aware, never an ISO slice: "14:02" today, "9 Dec" before that.
WOS.fmtTime = (ms) => ms ? WOS.view.fmtRel(ms) : '';

document.addEventListener('DOMContentLoaded', ()=>{
  const seg = document.getElementById('windowSeg');
  if(seg) seg.querySelectorAll('button').forEach(b=>b.classList.toggle('active', parseInt(b.dataset.h,10)===168));
  WOS.init();
});
