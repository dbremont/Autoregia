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
  // the representations computed over them. Two groups, not three — a group of
  // one repeated its own label and read as broken layout.
  { id:'dashboard',      label:'Dashboard',      icon:'home',    group:'Observation', order:1, desc:'volume, tone, what is hot now' },
  { id:'observation',    label:'Observation',    icon:'radio',   group:'Observation', order:2, desc:'everything collected, newest first' },
  { id:'representation', label:'Representation', icon:'compass', group:'Observation', order:3, desc:'the stream read many ways, clustered into topics, and mapped semantically' },

  // System is an operational group, ordered by the workflow, not by label
  // length: what is watched → how it is configured → the system checking
  // itself → the two reference pages.
  { id:'sources',         label:'Sources',         icon:'rss',       group:'System', order:1, desc:'health, cadence, last poll' },
  { id:'settings',        label:'Settings',        icon:'settings',  group:'System', order:2, desc:'what it watches, and how often' },
  { id:'self-monitoring', label:'Self Monitoring', icon:'gauge',     group:'System', order:3, desc:'the system observing itself' },
  { id:'documentation',   label:'Documentation',   icon:'book-open', group:'System', order:4, desc:'how to read the instruments' },
  { id:'about',           label:'About',           icon:'info',      group:'System', order:5, desc:'what this is, and what it does not do' },
];

// Pre-rename hashes, kept as aliases so old bookmarks keep working. The
// Overview was folded into the Dashboard; Anomalies was retired; the four
// cluster sub-views were folded into Clusters, Emerging and Composition.
WOS._ALIASES = {
  pulse:'dashboard', search:'observation', reading:'observation', topics:'sources',
  overview:'dashboard',
  landscape:'representation/wordcloud',
  'cluster-analysis':'representation/clusters',
};
['trends','emerging','evolution','wordcloud','flow','composition','clusters','semantic']
  .forEach(t => { WOS._ALIASES[t] = 'representation/'+t; });
// Removed tabs keep their old links alive: land on Trends instead of a blank.
['spatiotemporal','recent','geo','anomalies','representation/anomalies','representation/overview']
  .forEach(t => { WOS._ALIASES[t] = 'representation/trends'; });
// Treemap merged into Composition — the source share lives there now.
WOS._ALIASES['treemap'] = 'representation/composition';
// Cluster sub-views: profiles and similarity live in Clusters; growth lives in
// Emerging; the per-cluster source reading lives in Composition.
['profiles','cluster-similarity'].forEach(t => {
  WOS._ALIASES[t] = 'representation/clusters';
  WOS._ALIASES['representation/'+t] = 'representation/clusters';
});
WOS._ALIASES['cluster-trends'] = 'representation/emerging';
WOS._ALIASES['representation/cluster-trends'] = 'representation/emerging';
WOS._ALIASES['representation/clustering/cluster-trends'] = 'representation/emerging';
WOS._ALIASES['cluster-composition'] = 'representation/composition';
WOS._ALIASES['representation/cluster-composition'] = 'representation/composition';
WOS._ALIASES['representation/clustering/cluster-composition'] = 'representation/composition';
WOS._ALIASES['representation/clustering'] = 'representation/clusters';
WOS._ALIASES['representation/clustering/profiles'] = 'representation/clusters';
WOS._ALIASES['representation/clustering/cluster-similarity'] = 'representation/clusters';
['profiles','similarity'].forEach(t => { WOS._ALIASES['cluster-analysis/'+t] = 'representation/clusters'; });
WOS._ALIASES['cluster-analysis/trends'] = 'representation/emerging';
WOS._ALIASES['cluster-analysis/composition'] = 'representation/composition';
WOS._ALIASES['semantic-embedding'] = 'representation/semantic';
// Projection was folded into the Semantic map: old links land on the atlas.
['projection','cluster-projection','cluster-analysis/projection','representation/projection']
  .forEach(t => { WOS._ALIASES[t] = 'representation/semantic'; });

// Overview was folded into the Dashboard; its old tab paths still resolve to
// the matching Representation tab (and then through the alias table).
WOS.resolveView = (view) => {
  const mapped = view.indexOf('overview/') === 0
    ? 'representation/' + view.slice('overview/'.length)
    : view;
  return WOS._ALIASES[mapped] || mapped;
};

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
  document.body.classList.toggle('wos-sheet-view', base === 'observation');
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
  this.navigate('observation');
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
      const local = WOS.current === 'observation' ? document.getElementById('obsQuery') : null;
      (local || document.getElementById('globalSearch'))?.focus();
    }
    if (e.key==='Escape'){ WOS.CommandPalette.close(); WOS.scratchpad.close(); }
  });
};

WOS.setupHeader = function () {
  const gs = document.getElementById('globalSearch');
  gs?.addEventListener('keydown', (e)=>{ if(e.key==='Enter'){ e.preventDefault(); WOS.Store.applyFilter({q: gs.value.trim()}); WOS.renderSidebar(); WOS.navigate('observation'); } });
};

WOS.setupWindow = function () {
  const seg = document.getElementById('windowSeg');
  if (seg) seg.querySelectorAll('button').forEach(x=>x.classList.toggle('active', parseInt(x.dataset.h,10)===WOS.Store.getWindow()));
  if (WOS._windowBound) return; WOS._windowBound=true;
  document.body.addEventListener('click', (e)=>{
    const b = e.target.closest('#windowSeg button'); if(!b) return;
    WOS.Store.setWindow(parseInt(b.dataset.h,10));
    // reload analytics for the new window, then re-render
    WOS.Store.loadAnalytics().then(()=>{ WOS.Store.loadObservations().then(()=>{ WOS.navigate(WOS.current); WOS.renderSidebar(); }).catch(()=>WOS.toast('Could not refresh observations')); }).catch(()=>WOS.toast('Could not refresh analytics'));
  });
};

// Documentation — a page (rendered in appContent), not a modal.
WOS.Documentation = {
  render() {
    return `<div class="ov-page animate-in">
      ${WOS.view.masthead({
        eyebrow:'Reference · How to read',
        title:'Documentation',
        sub:'The instruments, the controls, and how to read the stream without guessing.',
      })}
      ${WOS.docsHTML()}
    </div>`;
  },
  afterRender() { WOS.bindDoc(); },
};

// About — what this is, for a reader (not an architecture note).
WOS.About = {
  render() {
    return `<div class="ov-page animate-in">
      ${WOS.view.masthead({
        eyebrow:'Reference · Context',
        title:'About',
        sub:'What this is, what it watches, and what it does not do.',
      })}
      ${WOS.aboutHTML()}
    </div>`;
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
      <p>Three moves cover almost everything you will do here. <strong>See what changed</strong> on the Dashboard. <strong>Understand why</strong> in Representation, where the same corpus is read from different angles. <strong>Narrow to what matters</strong> in Observation, which holds every item behind every chart.</p>`,
    },
    {
      id: 'doc-surfaces', title: 'The five surfaces',
      body: rows([
        ['Dashboard', '<b>Is anything happening right now?</b> Volume, tone, and where in the world the stream is active.'],
        ['Representation', '<b>What is the stream about?</b> Many readings of one corpus — trends, emerging words, flow, composition, semantic clusters, and the embedding map.'],
        ['Observation', '<b>What exactly was collected?</b> Every item, newest first, one screen at a time. The ground truth behind every chart.'],
        ['Sources', '<b>Is collection healthy?</b> What is watched, when it last arrived, and what is failing.'],
        ['Settings', '<b>What should it watch, and how often?</b> Add, pause, re-time or remove a source.'],
      ]),
    },
    {
      id: 'doc-ivs', title: 'Information value',
      body: `<p>Every observation carries an <strong>Information Value Score</strong> — a 0–100 reading of how much new, specific, supported and analytically useful information it contains. It is a projection, not a field in the raw record; a missing score means the projection has not run yet, not that the item is worthless.</p>
      ${rows([
        ['Novelty · 15', 'How much of the item is new to the corpus.'],
        ['Specificity · 10', 'Numbers, dates, entities and quantities.'],
        ['Factual density · 15', 'How many independently meaningful claims it contains.'],
        ['Evidence · 15', 'Links, documents, named sources and attribution.'],
        ['Explanatory depth · 10', 'Mechanisms and causal explanations.'],
        ['Predictive content · 10', 'Forecasts, probabilities and conditional expectations.'],
        ['Surprise · 10', 'Deviation from the expected or the consensus.'],
        ['Analytical contribution · 10', 'Inference, comparison, decomposition and new interpretations.'],
        ['Uniqueness · 5', 'How little it repeats what is already known.'],
      ])}
      <div class="src-table-wrap"><table class="src-table">
        <thead><tr><th>Band</th><th>Score</th><th>Meaning</th></tr></thead>
        <tbody>
          <tr><td><b>Empty</b></td><td>0–10</td><td>Reaction, noise, or no substantive information.</td></tr>
          <tr><td><b>Minimal</b></td><td>11–25</td><td>Very little new or useful content.</td></tr>
          <tr><td><b>Low</b></td><td>26–40</td><td>Some signal, mostly generic.</td></tr>
          <tr><td><b>Moderate</b></td><td>41–60</td><td>Useful, but not exceptional.</td></tr>
          <tr><td><b>High</b></td><td>61–75</td><td>Strong evidence, explanation, or novelty.</td></tr>
          <tr><td><b>Very high</b></td><td>76–90</td><td>Dense, original, or highly explanatory.</td></tr>
          <tr><td><b>Exceptional</b></td><td>91–100</td><td>Outstanding information value.</td></tr>
        </tbody>
      </table></div>
      <p>The composite adds a strong-signal bonus and applies caps: a pure reaction is capped at 10, a generic assertion at 25, quantity without evidence or analysis at 35, and specific but already-known information at 60.</p>
      <p>The score is computed in the execution service by <code>WosIvs</code> and stored in <code>IVS-current</code>. Ingest sends the exact observation IDs to the task. The CSS <code>WosIvs</code> feeder supplies missing IDs in bounded chunks, one active projection at a time; it does not recompute the archive. The row shows <code>IVS 72</code> when scored and <code>IVS —</code> while pending; the detail decomposition stays out of the observation modal. Use the <b>IVS</b> control in the stream to order by information value instead of arrival. <code>POST /api/ivs/recompute</code> is the explicit full-rebuild path.</p>`,
    },
    {
      id: 'doc-enrich', title: 'Observation massage',
      body: `<p>Raw observations are immutable. The scheduler sends observation IDs in bounded batches to the execution service, which massages whitespace and extracts links into one small sidecar per observation. A metadata-only index tracks coverage. The modal reads the sidecar; it does not clean or parse text itself.</p>
      ${rows([
        ['Whitespace', 'Trim, collapse repeated blank lines, preserve paragraphs.'],
        ['Links', 'Extract URLs into proper link elements with host and label.'],
        ['Original', 'Never modified; every derived field is separate.'],
        ['Fallback', 'Until a batch runs, the modal shows the raw body.'],
      ])}`,
    },
    {
      id: 'doc-ctes', title: 'Delegated computations',
      body: `<p>Several jobs leave WOS and run as tasks in the execution service; they are durable and visible in both systems.</p>
      ${rows([
        ['Topic clusters', '<b>Clusters → Recompute</b> · <code>POST /api/cluster</code><br>Reads all observations, writes <code>CLUSTERS-current</code>.'],
        ['Semantic atlas', '<b>Semantic → Recompute</b> · <code>POST /api/semantic/recompute</code><br>Reads all observations, writes <code>SEMANTIC-current</code>.'],
        ['Rollup rebuild', '<b>Automatic when buckets are missing or versioned</b> · <code>POST /api/rollups/recompute</code><br>Reads all observations, rewrites <code>ROLL-*</code> buckets.'],
        ['Information value', '<b>WosIvs</b> · ingest IDs + CSS chunk feeder<br>Scores only the new or missing observations into <code>IVS-current</code>; <code>POST /api/ivs/recompute</code> is the explicit rebuild.'],
        ['Observation massage', '<b>WosEnrich</b> · CSS chunk feeder<br>Massages pending bodies and extracts links into per-observation <code>ENRICH-&lt;OBS-id&gt;</code> sidecars; the raw observation is untouched.'],
        ['Source poll', '<b>CSS sweep</b> · one task per due source<br>Fetches and parses one feed, then writes observations back to WOS.'],
      ])}
      <p>They run with emitter <code>wos</code>. <a href="#self-monitoring">Self Monitoring</a> shows their handle projection and derived-data readiness; raw task history lives in the <a href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">Execution Queue</a>. The recompute always reads the full corpus; the 24h / 7d / 30d controls only clip what is displayed from the stored result.</p>
      <p>Source polling is scheduled by CSS but executed as a task in the execution service. Word clouds and trends remain cheap reads over rollup buckets in WOS.</p>` ,
    },
    {
      id: 'doc-filter', title: 'Filtering by clicking',
      body: `<p>Almost every chart is also a control. Click a wedge in a composition donut, a word in the cloud, a cluster card or a region on the map, and Observation opens filtered to exactly that.</p>
      <p>Filters stack. Each one appears as a chip above the stream, with an × to remove it and one control to clear them all — the unfiltered stream is never more than a click away.</p>
      <p>A page holds as many items as the window can show, so turning the page always moves you one screen. Opening an item shows its full text and the actions that belong to it: the original, its read state, its link.</p>`,
    },
    {
      id: 'doc-sources', title: 'Sources and cadence',
      body: `<p>Each source declares its own cadence and is read only when it is due. What is watched, and how often, is edited in <a href="#settings">Settings</a>; <a href="#sources">Sources</a> shows whether it is working. Reddit is read through a local Redlib container, so the browser never talks to Reddit directly.</p>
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
        ['Highlight / unhighlight', ['F']],
        ['Turn the page', ['←', '→']],
        ['Close overlays', ['Esc']],
      ])}`,
    },
    {
      id: 'doc-limits', title: 'Limits',
      body: `<div class="doc-note">
        <p>Freshness means the last successful read, not the clock. Public feeds go quiet without warning, so a source can be Healthy and still return nothing.</p>
        <p>Tone is a rough lexicon score over short text — a hint, not a verdict. Information value is a heuristic reading too: it is corpus-relative, English-lexicon biased, and a pending score is not a zero. Self Monitoring projects the execution-service handles that do WOS work and the readiness of their derived data; the raw task journal stays in the Execution Queue.</p>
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
      id: 'doc-ivs', title: 'What each reading is worth',
      body: `<p>Every observation can carry an <b>Information Value Score</b> — a compact 0–100 reading of novelty, specificity, factual density, evidence, explanation, prediction, surprise, analysis and uniqueness. It is shown in the stream and broken down in the detail dialog.</p>
      <p>The score is a projection computed by the execution service, not a judgement written into the archive. A missing score means the projection has not reached that item yet; a high score is an invitation to read, not a verdict.</p>`,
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
