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
  { id:'representation', label:'Representation', icon:'compass', group:'Observation', order:3, desc:'the brief, what the corpus is about, and how it changes' },

  // System is an operational group, ordered by the workflow, not by label
  // length: what is watched → how it is configured → the system checking
  // itself → the two reference pages.
  { id:'sources',         label:'Sources',         icon:'rss',       group:'System', order:1, desc:'health, cadence, last poll' },
  { id:'settings',        label:'Settings',        icon:'settings',  group:'System', order:2, desc:'what it watches, and how often' },
  { id:'self-monitoring', label:'Self monitoring', icon:'gauge',     group:'System', order:3, desc:'the system observing itself' },
  { id:'documentation',   label:'Documentation',   icon:'book-open', group:'System', order:4, desc:'how to read the instruments' },
  { id:'about',           label:'About',           icon:'info',      group:'System', order:5, desc:'what this is, and what it does not do' },
];

// Pre-rename hashes, kept as aliases so old bookmarks keep working. The
// Overview was folded into the Dashboard; Anomalies was retired; the four
// cluster sub-views were folded into Topic, Emerging and Source.
WOS._ALIASES = {
  pulse:'dashboard', search:'observation', reading:'observation', topics:'sources',
  overview:'dashboard',
  landscape:'representation/wordcloud',
  'cluster-analysis':'representation/clusters',
};
// Two families, seven views. Flow was removed; its volume reading lives in
// Summary. Semantic and Clusters merged into Topic; Composition became Source.
['trends','emerging','evolution','wordcloud']
  .forEach(t => { WOS._ALIASES[t] = 'representation/'+t; });
WOS._ALIASES['flow'] = WOS._ALIASES['representation/flow'] = 'representation/summary';
WOS._ALIASES['composition'] = WOS._ALIASES['representation/composition'] = 'representation/source';
WOS._ALIASES['clusters'] = WOS._ALIASES['representation/clusters'] = 'representation/topic';
WOS._ALIASES['semantic'] = WOS._ALIASES['representation/semantic'] = 'representation/topic';
// Removed tabs keep their old links alive: land on Trends instead of a blank.
['spatiotemporal','recent','geo','anomalies','representation/anomalies','representation/overview']
  .forEach(t => { WOS._ALIASES[t] = 'representation/trends'; });
// Treemap merged into Source — the share reading lives there now.
WOS._ALIASES['treemap'] = 'representation/source';
// Cluster sub-views: profiles and similarity live in Clusters; growth lives in
// Emerging; the per-topic source reading lives in Source.
['profiles','cluster-similarity'].forEach(t => {
  WOS._ALIASES[t] = 'representation/topic';
  WOS._ALIASES['representation/'+t] = 'representation/topic';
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
WOS._ALIASES['cluster-analysis/composition'] = 'representation/source';
WOS._ALIASES['semantic-embedding'] = 'representation/topic';
// Projection was folded into the Semantic map: old links land on the atlas.
['projection','cluster-projection','cluster-analysis/projection','representation/projection']
  .forEach(t => { WOS._ALIASES[t] = 'representation/topic'; });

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

// The shell paints first; data is allowed to arrive afterwards. Audits and
// assistive technology read this one state instead of guessing from skeletons.
WOS.setUIState = function (state) {
  const c = document.getElementById('appContent');
  if (!c) return;
  c.dataset.uiState = state;
  c.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
};

WOS.init = function () {
  this.current = 'dashboard';
  this.renderSidebar();
  this.setupRouter();
  this.setupKeyboard();
  this.setupHeader();
  this.setupWindow();
  this.navigate(this.getHash() || 'dashboard');
  // Never hold the first paint behind the corpus load. When it lands, refill
  // the view the reader is actually on (the Dashboard owns its own fetch).
  WOS.Store.load().then(() => {
    this.renderSidebar();
    if (this.current !== 'dashboard') this.navigate(this.current);
  }).catch((e) => console.error('load failed', e));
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
        const inner = `<span class="nav-icon">${WOS.icon(v.icon, 16)}</span><span>${v.label}</span>`;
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

/* Chrome loads 1 MB of ECharts only when a chart view is opened. */
WOS._CHART_VIEWS = { dashboard: 1, sources: 1, representation: 1 };
WOS.ensureCharts = function () {
  if (window.echarts && window.echarts.__a11yPatched) return Promise.resolve();
  if (WOS._chartsPromise) return WOS._chartsPromise;
  const load = (src) => new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = false;
    s.onload = resolve; s.onerror = () => reject(new Error('load ' + src));
    document.head.appendChild(s);
  });
  const bridge = (document.body && document.body.dataset.chartsBridge) || '/ui/js/charts.js';
  WOS._chartsPromise = load('js/vendor/echarts.min.js?v=20260917')
    .then(() => load(bridge))
    .then(() => load('js/vendor/echarts-wordcloud.min.js?v=20260917').catch(() => null))
    .catch((e) => { console.warn('WOS charts unavailable:', e); });
  return WOS._chartsPromise;
};

WOS.navigate = async function (view) {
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
  document.querySelectorAll('.sidebar-nav a').forEach(a=>{
    const on = a.dataset.view===base;
    a.classList.toggle('active', on);
    if (on) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current');
    if (WOS._CHART_VIEWS[a.dataset.view] && !a.dataset.chartPrefetch) {
      a.dataset.chartPrefetch = '1';
      const prefetch = () => WOS.ensureCharts();
      a.addEventListener('pointerenter', prefetch, { once: true });
      a.addEventListener('focus', prefetch, { once: true });
    }
  });
  this.setUIState('loading');
  // Start the chart library load, but do not await it: the view's literal
  // shell and data panels belong on screen before the 1 MB chart payload.
  const chartsReady = WOS._CHART_VIEWS[base] ? WOS.ensureCharts() : Promise.resolve();
  const c = document.getElementById('appContent');
  const cap = base.split('-').map(p=>p.charAt(0).toUpperCase()+p.slice(1)).join('');
  c.innerHTML = (WOS[cap] && WOS[cap].render) ? WOS[cap].render(sub) : `<div class="empty-state"><h3>Unknown view</h3></div>`;
  setTimeout(()=>{
    if (WOS.current !== view) return;
    if (WOS[cap] && WOS[cap].afterRender) WOS[cap].afterRender(sub);
    this.setupWindow();
    this.bindMeta();
    // Dashboard.load() marks itself ready when its data settles; all other
    // views are complete once their render hook has run.
    if (base !== 'dashboard') WOS.setUIState('ready');
  }, 40);
  chartsReady.then(() => {
    if (WOS.current !== view) return;
    const mod = WOS[cap];
    if (mod && typeof mod.chartsReady === 'function') mod.chartsReady();
  });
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
    if (e.key==='F1' || (e.key==='?' && !typing)){ e.preventDefault(); WOS.Help.toggle(); return; }
    if ((e.metaKey||e.ctrlKey) && e.key==='k'){ e.preventDefault(); WOS.CommandPalette.open(''); }
    if ((e.metaKey||e.ctrlKey) && e.shiftKey && (e.key==='N'||e.key==='n')){ e.preventDefault(); WOS.scratchpad.open(); }
    if (e.key==='/' && !typing){
      e.preventDefault();
      // On the stream, / means this page's query; elsewhere it is the global one.
      const local = WOS.current === 'observation' ? document.getElementById('obsQuery') : null;
      (local || document.getElementById('globalSearch'))?.focus();
    }
    if (e.key==='Escape'){ WOS.CommandPalette.close(); WOS.scratchpad.close(); WOS.Help.close(); }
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

// ── reference pages (Documentation, About) ─────────────────────
// One shell: a two-level in-page index and a single reading column
// grouped into chapters. Sections come from the array, so the index
// and the page cannot disagree. Chapter labels are spans, not
// headings: these pages stay h1 → h2 only.

// The nine IVS dimensions, mirrored from the scorer (wos/ivs.py).
// `test_wos_content` fails if this literal and the scorer disagree.
const IVS_WEIGHTS = {"novelty": 15, "specificity": 10, "factual_density": 15, "evidence": 15, "explanatory_depth": 10, "predictive_content": 10, "surprise": 10, "analytical_contribution": 10, "uniqueness": 5};
const IVS_DIMENSIONS = [
  ["Novelty", "novelty", "How much of the item is new to the corpus."],
  ["Specificity", "specificity", "Numbers, dates, entities and quantities."],
  ["Factual density", "factual_density", "How many independently meaningful claims it contains."],
  ["Evidence", "evidence", "Links, documents, named sources and attribution."],
  ["Explanatory depth", "explanatory_depth", "Mechanisms and causal explanations."],
  ["Predictive content", "predictive_content", "Forecasts, probabilities and conditional expectations."],
  ["Surprise", "surprise", "Deviation from the expected or the consensus."],
  ["Analytical contribution", "analytical_contribution", "Inference, comparison, decomposition and new interpretations."],
  ["Uniqueness", "uniqueness", "How little it repeats what is already known."],
];
// Band edges, mirrored from wos/ivs_const.py (and served live by /api/ivs).
const IVS_BANDS = [[0, 10, "Empty", "empty"], [11, 25, "Minimal", "minimal"], [26, 40, "Low", "low"], [41, 60, "Moderate", "moderate"], [61, 75, "High", "high"], [76, 90, "Very high", "very_high"], [91, 100, "Exceptional", "exceptional"]];

function ivsBands() {
  const live = WOS.Store && WOS.Store.ivs ? WOS.Store.ivs() : null;
  if (live && Array.isArray(live.bands) && live.bands.length) return live.bands;
  return IVS_BANDS.map(([min, max, label, slug]) => ({ min, max, label, slug }));
}

const docDefs = (items) => `<dl class="doc-defs">${items.map(([k, v]) =>
  `<div class="doc-def"><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;

const docKeys = (items) => `<div class="doc-keys">${items.map(([k, v]) =>
  `<div class="doc-key-row"><span>${k}</span><span class="doc-key-hint">${v.map(x => `<kbd class="kbd">${x}</kbd>`).join(' ')}</span></div>`).join('')}</div>`;

const docKicker = (text) => `<span class="doc-kicker">${text}</span>`;

const docTable = (head, rows) => `<figure class="doc-figure"><div class="doc-table-wrap" tabindex="0" role="region" aria-label="Table">
  <table class="doc-table">
    <thead><tr>${head.map(h => `<th scope="col">${h}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>
  </table>
</div></figure>`;

// The score anatomy: weights are proportions, so they are drawn as
// lengths. The nine definitions stay readable at 13px; the table that
// used to carry them spelled the weight in 10px caps and wrapped.
function ivsAnatomy() {
  const total = Object.values(IVS_WEIGHTS).reduce((n, w) => n + w, 0);
  const max = Math.max(...Object.values(IVS_WEIGHTS));
  return `<figure class="doc-figure doc-anatomy">
    <div class="doc-metrics">
      ${IVS_DIMENSIONS.map(([label, key, definition]) => {
        const weight = IVS_WEIGHTS[key] || 0;
        return `<div class="doc-metric">
          <span class="doc-metric-name">${label}</span>
          <span class="doc-metric-def">${definition}</span>
          <span class="doc-metric-bar" aria-hidden="true"><i style="width:${Math.round(weight / max * 100)}%"></i></span>
          <b class="doc-metric-n">${weight}</b>
        </div>`;
      }).join('')}
      <div class="doc-metric is-total">
        <span class="doc-metric-name">Total</span>
        <span class="doc-metric-def"></span>
        <span class="doc-metric-bar" aria-hidden="true"></span>
        <b class="doc-metric-n">${total}</b>
      </div>
    </div>
    <figcaption>Weighted to ${total}. Proportions, not gates: a single strong signal can still lift the composite.</figcaption>
  </figure>`;
}

// The bands are intervals on one 0–100 scale, not seven separate facts.
function ivsScale() {
  const bands = ivsBands();
  const label = bands.map(b => `${b.label} ${b.min}–${b.max}`).join(', ');
  return `<figure class="doc-figure doc-scale">
    <div class="doc-scale-bar" role="img" aria-label="Information value bands from 0 to 100: ${label}.">
      ${bands.map(b => `<span class="doc-scale-seg ivs-band-${b.slug}" style="flex-grow:${b.max - b.min + 1}"></span>`).join('')}
    </div>
    <ul class="doc-scale-legend">
      ${bands.map(b => `<li><i class="ivs-band-${b.slug}" aria-hidden="true"></i><b>${b.label}</b><span>${b.min}–${b.max}</span></li>`).join('')}
    </ul>
    <figcaption>Bands label the score for reading. Nothing is hidden, ranked or gated by its band.</figcaption>
  </figure>`;
}

function ivsCaps() {
  const rules = [
    ['Pure reaction', 'capped at 10'],
    ['Opinion without support', 'capped at 15'],
    ['Generic assertion', 'capped at 25'],
    ['Quantity without evidence or analysis', 'capped at 35'],
    ['Specific but already known', 'capped at 60'],
  ];
  return `<ul class="doc-rules">${rules.map(([what, cap]) =>
    `<li><span>${what}</span><b>${cap}</b></li>`).join('')}</ul>`;
}

WOS.docPage = function (sections) {
  const groups = [];
  sections.forEach(s => {
    const last = groups[groups.length - 1];
    if (!s.chapter) { groups.push({ flat: true, sections: [s] }); return; }
    if (!last || last.flat || last.title !== s.chapter) {
      groups.push({ title: s.chapter, sections: [s] });
    } else {
      last.sections.push(s);
    }
  });
  const section = (s) => `<section class="doc-section" id="${s.id}" tabindex="-1" aria-labelledby="${s.id}-h">
    <h2 id="${s.id}-h">${s.title}</h2>
    ${s.body}
  </section>`;
  const tocBtn = (s) => `<button type="button" class="doc-toc-link" data-goto="${s.id}">${s.title}</button>`;
  const toc = groups.map(g => g.flat
    ? g.sections.map(tocBtn).join('')
    : `<div class="doc-toc-chapter">
        <span class="doc-toc-chapter-k">${g.title}</span>
        ${g.sections.map(tocBtn).join('')}
      </div>`).join('');
  let chapterN = 0;
  const body = groups.map(g => {
    if (g.flat) return g.sections.map(section).join('');
    chapterN += 1;
    const id = `doc-ch-${chapterN}`;
    return `<section class="doc-chapter" aria-labelledby="${id}">
      <div class="doc-chapter-head">
        <span class="doc-chapter-title" id="${id}">${WOS.esc(g.title)}</span>
      </div>
      ${g.sections.map(section).join('')}
    </section>`;
  }).join('');
  return `<div class="doc-page">
    <nav class="doc-toc" aria-label="On this page">
      <span class="doc-toc-label">On this page</span>
      ${toc}
    </nav>
    <article class="doc-body">${body}</article>
  </div>`;
};

WOS.bindDoc = function () {
  const links = [...document.querySelectorAll('.doc-toc-link')];
  if (!links.length) return;
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const jump = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.focus) el.focus({ preventScroll: true });
    el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'start' });
  };
  links.forEach(a => a.addEventListener('click', () => jump(a.dataset.goto)));
  document.querySelectorAll('.doc-link[data-goto]').forEach(b =>
    b.addEventListener('click', () => jump(b.dataset.goto)));
  if (WOS._docIO) WOS._docIO.disconnect();
  WOS._docIO = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      links.forEach(l => {
        const on = l.dataset.goto === e.target.id;
        l.classList.toggle('active', on);
        if (on) l.setAttribute('aria-current', 'location'); else l.removeAttribute('aria-current');
      });
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  links.forEach(l => { const el = document.getElementById(l.dataset.goto); if (el) WOS._docIO.observe(el); });
};

// Single source for the keyboard reference: rendered by Documentation
// (Finding your way) and by the F1 / ? shortcuts dialog.
WOS.SHORTCUTS = {
  stream: [
    ['Command palette', ['Ctrl', 'K']],
    ['Quick capture', ['Ctrl', '⇧', 'N']],
    ['Jump to the stream search', ['/']],
    ['Move between items', ['J', 'K']],
    ['Open the focused item', ['↵']],
    ['Mark read / unread', ['M']],
    ['Highlight / unhighlight', ['F']],
    ['Turn the page', ['←', '→']],
    ['Close overlays and dialogs', ['Esc']],
  ],
  item: [
    ['Next / previous item — turns the page at the ends', ['←', '→']],
  ],
  help: [
    ['This shortcuts dialog', ['F1', '?']],
  ],
};

WOS.Help = {
  _ov: null,
  _dlg: null,
  open() {
    if (this._dlg) return;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal wos-help-modal" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
      <div class="modal-header">
        <h2>Keyboard shortcuts</h2>
        <button type="button" class="btn-icon" data-help-close aria-label="Close keyboard shortcuts">${WOS.icon('x', 16)}</button>
      </div>
      <div class="modal-body wos-help-body">
        <p class="wos-help-lede">Every shortcut in the stream, and in an open item.</p>
        <span class="wos-help-kicker">In the stream</span>
        ${docKeys(WOS.SHORTCUTS.stream)}
        <span class="wos-help-kicker">In an open item</span>
        ${docKeys(WOS.SHORTCUTS.item)}
        <span class="wos-help-kicker">Anywhere</span>
        ${docKeys(WOS.SHORTCUTS.help)}
      </div>
      <div class="modal-footer">
        <a class="wos-help-doc" href="#documentation" data-help-docs>Documentation → Finding your way</a>
        <button type="button" class="btn btn-secondary btn-sm" data-help-close>Close</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    this._ov = ov;
    this._dlg = AUTOREGIA.dialog(ov, {
      label: 'Keyboard shortcuts',
      onClose: () => { ov.remove(); this._ov = null; this._dlg = null; },
    });
    ov.querySelectorAll('[data-help-close]').forEach(b => b.addEventListener('click', () => this.close()));
    ov.querySelector('[data-help-docs]')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.close();
      WOS.navigate('documentation');
      setTimeout(() => {
        const el = document.getElementById('doc-keys');
        if (el) el.scrollIntoView({ block: 'start' });
      }, 60);
    });
  },
  close() { if (this._dlg) this._dlg.close(); },
  toggle() { if (this._dlg) this.close(); else this.open(); },
};

WOS.docsHTML = function () {
  return WOS.docPage([
    {
      id: 'doc-start', title: 'Start here',
      chapter: 'Orientation',
      body: `<p class="doc-lede">This is a perception instrument: it reads what other people publish — posts, preprints, papers, feeds — and turns that stream into orientation.</p>
      <p>Three moves cover almost everything you will do here. <strong>See what changed</strong> on the Dashboard. <strong>Understand why</strong> in Representation, where the same corpus is read from different angles. <strong>Narrow to what matters</strong> in Observation, which holds every item behind every chart.</p>`,
    },
    {
      id: 'doc-surfaces', title: 'The five surfaces',
      chapter: 'Orientation',
      body: docDefs([
        ['Dashboard', 'What changed right now: volume, tone, geography.'],
        ['Representation', 'What the stream is about: trends, emerging terms, clusters, the semantic atlas.'],
        ['Observation', 'What exactly was collected: every item, newest first, one screen at a time.'],
        ['Sources', 'Whether collection is healthy, and when each source last arrived.'],
        ['Settings', 'What should be watched, and how often.'],
      ]),
    },
    {
      id: 'doc-ivs', title: 'Information value',
      chapter: 'Reading the stream',
      body: `<p class="doc-lede">Every observation carries an <strong>Information value score</strong> — a 0–100 reading of how much new, specific, supported and analytically useful information it contains. It is a projection computed after ingest, not a field in the raw record.</p>
      <div class="doc-note"><p>A missing score means the projection has not reached that item yet — not a zero, not a verdict.</p></div>
      ${ivsAnatomy()}
      <p>The composite is not a plain weighted average: the two strongest dimensions also earn a bonus, and caps keep quantity from impersonating understanding.</p>
      ${docKicker('Caps')}
      ${ivsCaps()}
      <p class="doc-fine">These are the rule families; the scorer ships the full set.</p>
      ${ivsScale()}
      ${docKicker('Where you see it')}
      <p>In the stream a scored item reads <code>IVS 72</code>; an unscored one reads <code>IVS —</code>. The <b>IVS</b> control orders by value instead of arrival, and the band filter narrows the stream to one band. The detail dialog stays a brief and does not repeat the decomposition. <button type="button" class="doc-link" data-goto="doc-ctes">How the projection runs →</button></p>`,
    },
    {
      id: 'doc-tone', title: 'Tone',
      chapter: 'Reading the stream',
      body: `<p>Tone is a rough lexicon score over the title and body — positive, neutral or negative, read per item rather than per source. It is a hint about language, not a judgement about the claim, and it is never used to filter or rank the stream.</p>`,
    },
    {
      id: 'doc-filter', title: 'Filtering by clicking',
      chapter: 'Reading the stream',
      body: `<p>Almost every chart is also a control. Click a wedge in a composition donut, a word in the cloud, a cluster card or a region on the map, and Observation opens filtered to exactly that.</p>
      <p>Filters stack. Each one appears as a chip above the stream, with an × to remove it and one control to clear them all — the unfiltered stream is never more than a click away.</p>
      <p>A page holds as many items as the window can show, so turning the page always moves you one screen. Opening an item shows its full text and the actions that belong to it: the original, its read state, its link.</p>`,
    },
    {
      id: 'doc-enrich', title: 'Observation massage',
      chapter: 'Under the hood',
      body: `<p>Raw observations are immutable. The scheduler sends observation IDs in bounded batches to the execution service, which massages whitespace and extracts links into one small sidecar per observation. A metadata-only index tracks coverage. The reader view reads the sidecar; it does not clean or parse text itself.</p>
      ${docDefs([
        ['Whitespace', 'Trim, collapse repeated blank lines, preserve paragraphs.'],
        ['Links', 'Extract URLs into proper link elements with host and label.'],
        ['Original', 'Never modified; every derived field is separate.'],
        ['Fallback', 'Until a batch runs, the reader view shows the raw body.'],
      ])}`,
    },
    {
      id: 'doc-ctes', title: 'Delegated computations',
      chapter: 'Under the hood',
      body: `<p>Several jobs leave WOS and run as tasks in the execution service; they are durable and visible in both systems.</p>
      ${docTable(['Job', 'Trigger', 'Writes'], [
        ['<span class="doc-table-job">Topic cluster</span>', '<b>Clusters → Recompute</b><br><code>POST /api/cluster</code>', 'All observations → <code>CLUSTERS-current</code>'],
        ['<span class="doc-table-job">Semantic atlas</span>', '<b>Semantic → Recompute</b><br><code>POST /api/semantic/recompute</code>', 'All observations → <code>SEMANTIC-current</code>'],
        ['<span class="doc-table-job">Rollup rebuild</span>', '<b>Automatic</b> when buckets are missing or versioned<br><code>POST /api/rollups/recompute</code>', '<code>ROLL-*</code> buckets, rewritten'],
        ['<span class="doc-table-job">Information value</span>', '<b>WosIvs</b> · ingest IDs + chunk feeder', 'New or missing observations → <code>IVS-current</code>'],
        ['<span class="doc-table-job">Observation massage</span>', '<b>WosEnrich</b> · chunk feeder', 'One sidecar per observation → <code>ENRICH-&lt;OBS-id&gt;</code>'],
        ['<span class="doc-table-job">Source poll</span>', '<b>CSS sweep</b> · one task per due source', 'Fetched items → observations'],
      ])}
      ${docKicker('Information value projection')}
      <p>The scorer runs in the execution service because it needs a corpus baseline. Ingest sends the exact observation IDs; the feeder supplies the missing ones in bounded chunks, one active projection at a time, and the archive is never recomputed. <code>POST /api/ivs/recompute</code> is the explicit full rebuild.</p>
      <p>Every task runs with emitter <code>wos</code>. <a href="#self-monitoring">Self monitoring</a> shows the handle projection and derived-data readiness; raw task history lives in the <a href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">Execution queue</a>. A recompute always reads the full corpus; the 24h / 7d / 30d controls only clip what is displayed from the stored result.</p>
      <p>Source polling is scheduled by CSS but executed as a task in the execution service. Word clouds and trends remain cheap reads over rollup buckets in WOS.</p>`,
    },
    {
      id: 'doc-sources', title: 'Sources and cadence',
      chapter: 'Working with it',
      body: `<p>Each source declares its own cadence and is read only when it is due. What is watched, and how often, is edited in <a href="#settings">Settings</a>; <a href="#sources">Sources</a> shows whether it is working. Reddit is read through a local Redlib container, so the browser never talks to Reddit directly.</p>
      ${docDefs([
        ['<i class="doc-dot ok"></i>Healthy', 'Read within the last day.'],
        ['<i class="doc-dot warn"></i>Degraded', 'A day or more since the last successful read.'],
        ['<i class="doc-dot bad"></i>Failing', 'The last attempt returned an error.'],
        ['<i class="doc-dot idle"></i>Pending', 'Configured, never read yet.'],
      ])}
      <p>Removing a source stops future reads. What it already collected stays in the archive.</p>`,
    },
    {
      id: 'doc-keys', title: 'Finding your way',
      chapter: 'Working with it',
      body: `<p>The command palette reaches every surface without touching the sidebar. The stream search box filters by title, body and author.</p>
      ${docKicker('In the stream')}
      ${docKeys(WOS.SHORTCUTS.stream)}
      ${docKicker('In an open item')}
      ${docKeys(WOS.SHORTCUTS.item)}
      ${docKicker('Anywhere')}
      ${docKeys(WOS.SHORTCUTS.help)}`,
    },
    {
      id: 'doc-limits', title: 'Limits',
      chapter: 'Limits',
      body: `<div class="doc-note">
        <p>Freshness means the last successful read, not the clock. Public feeds go quiet without warning, so a source can be Healthy and still return nothing.</p>
      </div>`,
    },
    {
      id: 'doc-appendix', title: 'Appendix · Reading the charts',
      chapter: 'Appendix',
      body: `<p>The dashboard hero pairs two readings: an activity trace and a term field (word cloud). The term field sizes each word by its frequency over the active window, so larger terms appeared more often; clicking a term opens Observation filtered to it.</p>
      <p>The activity trace shows the shape of the last 24 hours. Its total and change are carried by the <strong>Observed (24h)</strong> indicator above the hero.</p>`,
    },
  ]);
};

WOS.aboutHTML = function () {
  return WOS.docPage([
    {
      id: 'doc-what', title: 'What this is',
      body: `<p class="doc-lede">A perception instrument for one reader. It watches a chosen slice of what other people publish, and turns that stream into orientation: what changed, what it is about, and what deserves a closer look.</p>
      <p>It does not decide anything for you, rank the world for you, or send anything anywhere.</p>`,
    },
    {
      id: 'doc-ivs', title: 'What each reading is worth',
      body: `<p>Every observation can carry an <b>Information value score</b> — a compact 0–100 reading of novelty, specificity, evidence, explanation and surprise. It is a projection, not a judgement written into the archive.</p>
      <p>The score, its nine dimensions and its bands are documented once, in <a href="#documentation">Documentation → Information value</a>.</p>`,
    },
    {
      id: 'doc-where-from', title: 'Where the stream comes from',
      body: `<p>Six families of source: microblogs — a curated list of X accounts, read through private mirrors — RSS feeds, arXiv, bioRxiv, Crossref and OpenAlex. Most of the current set is X accounts, and each source is read on its own cadence.</p>
      <p>The same item served twice is stored once.</p>`,
    },
    {
      id: 'doc-not', title: 'What it deliberately does not do',
      body: docDefs([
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
