/* ════════════════════════════════════════════════════════════
   CTES App — sidebar router, window selector, keyboard, chrome.
   The click→filter bus: any chart or table that wires a filter
   action ends in CTES.applyFilter(), which updates Store state
   and sends the user to Runs with the filter applied.
   ════════════════════════════════════════════════════════════ */
window.CTES = window.CTES || {};
const CTES = window.CTES;

CTES.VIEWS = [
  { id: 'dashboard', label: 'Dashboard', icon: 'home', group: 'Overview', order: 1, desc: 'outcomes, queue, activity' },

  { id: 'handlers', label: 'Handler', icon: 'box', group: 'System', order: 1, desc: 'the register of runnable packages' },
  { id: 'self-monitoring', label: 'Self monitoring', icon: 'gauge', group: 'System', order: 2, desc: 'CTES observing itself' },
  { id: 'settings', label: 'Setting', icon: 'sliders-horizontal', group: 'System', order: 3, desc: 'defaults and environment' },

  { id: 'queue', label: 'Execution queue', icon: 'activity', group: 'Execution', order: 1, desc: 'tasks and their journals' },

  { id: 'documentation', label: 'Documentation', icon: 'book-open', group: 'Help', order: 1, desc: 'how the shell works' },
  { id: 'about', label: 'About', icon: 'info', group: 'Help', order: 2, desc: 'what CTES is' },
];

// Pre-shell hashes, kept as aliases so old bookmarks keep working.
CTES._ALIASES = {
  catalog: 'handlers', register: 'handlers', history: 'queue', log: 'queue',
  runs: 'queue', audit: 'queue',
  specs: 'handlers', task: 'handlers', tasks: 'handlers',
  monitor: 'self-monitoring', docs: 'documentation',
};

// Sidebar items that trigger chrome instead of navigating to a view.
CTES.runAction = function (name) {
  if (name === 'export') CTES.exportData();
};

CTES.toast = function (msg) { AUTOREGIA.toast(msg, { id: 'toast' }); };
CTES.confirm = (opts) => AUTOREGIA.confirmDialog(opts);

CTES.setUIState = function (state) {
  const c = document.getElementById('appContent');
  if (!c) return;
  c.dataset.uiState = state;
  c.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
};

CTES.init = function () {
  this.current = 'dashboard';
  this.renderSidebar();
  this.setupRouter();
  this.setupKeyboard();
  this.setupHeader();
  this.setupWindow();
  this.navigate(this.getHash() || 'dashboard');
  // Data follows the first paint; refill non-dashboard views once it lands.
  CTES.Store.load().then(() => {
    this.renderSidebar();
    if (this.current !== 'dashboard') this.navigate(this.current);
  }).catch((e) => console.error('load failed', e));
};

CTES.renderSidebar = function () {
  const nav = document.getElementById('sidebarNav');
  const groups = [];
  CTES.VIEWS.forEach(v => {
    let g = groups[groups.length - 1];
    if (!g || g.name !== v.group) { g = { name: v.group, sections: [] }; groups.push(g); }
    let s = g.sections[g.sections.length - 1];
    if (!s || s.name !== (v.section || '')) { s = { name: v.section || '', views: [] }; g.sections.push(s); }
    s.views.push(v);
  });
  // entries by label length, shortest first (ties alphabetical)
  groups.forEach(g => g.sections.forEach(s => s.views.sort((a, b) =>
    (a.order || 0) - (b.order || 0) ||
    a.label.length - b.label.length || a.label.localeCompare(b.label))));
  nav.innerHTML = groups.map(g =>
    `<div class="sidebar-label">${g.name}</div>` + g.sections.map(s =>
      (s.name ? `<div class="sidebar-sublabel">${s.name}</div>` : '') +
      s.views.map(v => {
        const inner = `<span class="nav-icon">${CTES.icon(v.icon, 16)}</span><span>${v.label}</span>`;
        return v.action
          ? `<a href="#" data-action="${v.action}">${inner}</a>`
          : `<a href="#${v.id}" data-view="${v.id}">${inner}</a>`;
      }).join('')
    ).join('')
  ).join('');
  nav.querySelectorAll('a[data-action]').forEach(a =>
    a.addEventListener('click', (e) => { e.preventDefault(); CTES.runAction(a.dataset.action); }));
};

CTES.setupRouter = function () {
  window.addEventListener('hashchange', () => { const v = this.getHash(); if (v !== undefined && v !== '') this.navigate(v); });
};
CTES.getHash = () => location.hash.slice(1);

CTES.navigate = function (view) {
  view = CTES._ALIASES[view] || view;
  const slash = view.indexOf('/');
  const sub = slash >= 0 ? decodeURIComponent(view.slice(slash + 1)) : '';
  const base = slash >= 0 ? view.slice(0, slash) : view;
  const def = CTES.VIEWS.find(v => v.id === base);
  if (def && def.action) { CTES.runAction(def.action); return; }   // chrome, not a view
  this.current = view; this.currentSub = sub; location.hash = '#' + view;
  document.querySelectorAll('.sidebar-nav a').forEach(a => {
    const active = a.dataset.view === base;
    a.classList.toggle('active', active);
    if (active) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const c = document.getElementById('appContent');
  const cap = base.split('-').map(p => p.charAt(0).toUpperCase() + p.slice(1)).join('');
  this.setUIState('loading');
  c.innerHTML = (CTES[cap] && CTES[cap].render) ? CTES[cap].render(sub) : `<div class="empty-state"><h3>Unknown view</h3></div>`;
  setTimeout(() => {
    if (CTES.current !== view) return;
    if (CTES[cap] && CTES[cap].afterRender) CTES[cap].afterRender(sub);
    this.setupWindow();
    // The dashboard marks itself ready once its data settles; the other
    // views are complete when their render hook returns.
    if (base !== 'dashboard') CTES.setUIState('ready');
  }, 40);
};


// ── click→filter bus ──
CTES.applyFilter = async function (patch) {
  await CTES.Store.applyFilter(patch);
  if (CTES.Queue && CTES.Queue.setFilter) {
    const state = patch.status === 'timed_out' ? 'failed' : patch.status;
    CTES.Queue.setFilter({ state, handle: patch.handle, q: patch.q });
  }
  this.renderSidebar();
  this.navigate('queue');
};

CTES.setupKeyboard = function () {
  document.addEventListener('keydown', (e) => {
    const el = document.activeElement;
    const typing = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
    if ((e.metaKey || e.ctrlKey) && e.key === 'k') { e.preventDefault(); CTES.CommandPalette.open(''); }
    if (e.key === '/' && !typing) { e.preventDefault(); document.getElementById('globalSearch')?.focus(); }
    if (e.key === 'Escape') { CTES.CommandPalette.close(); }
  });
};

CTES.setupHeader = function () {
  const gs = document.getElementById('globalSearch');
  gs?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = gs.value.trim() || null;
      CTES.Store.applyFilter({ q });
      if (CTES.Queue && CTES.Queue.setFilter) CTES.Queue.setFilter({ state: '', handle: '', q });
      CTES.renderSidebar(); CTES.navigate('queue');
    }
  });
};

CTES.setupWindow = function () {
  const seg = document.getElementById('windowSeg');
  if (seg) seg.querySelectorAll('button').forEach(x => x.classList.toggle('active', parseInt(x.dataset.h, 10) === CTES.Store.getWindow()));
  if (CTES._windowBound) return; CTES._windowBound = true;
  document.body.addEventListener('click', (e) => {
    const b = e.target.closest('#windowSeg button'); if (!b) return;
    CTES.Store.setWindow(parseInt(b.dataset.h, 10));
    CTES.Store.loadRuns().then(() => { CTES.navigate(CTES.current); }).catch(() => CTES.toast('Could not refresh runs'));
  });
};

CTES.exportData = async function () {
  try {
    const data = await fetch('api/export').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = 'ctes_export.json'; a.click();
    CTES.toast('export downloaded');
  } catch (e) { CTES.toast('export failed: ' + e.message); }
};

// Documentation — a page (rendered in appContent), not a modal.
CTES.Documentation = {
  render() {
    return `<div class="ov-page q-page animate-in">
      ${CTES.view.masthead({
        eyebrow: 'Reference · How to use',
        title: 'Documentation',
        sub: 'The objects, the execution path, and the controls that keep CTES legible.',
      })}
      ${CTES.docsHTML()}
    </div>`;
  },
  afterRender() { CTES.bindDoc(); },
};

// About — what CTES is and where its boundaries are.
CTES.About = {
  render() {
    return `<div class="ov-page q-page animate-in">
      ${CTES.view.masthead({
        eyebrow: 'Reference · Context',
        title: 'About',
        sub: 'What CTES is, what it guarantees, and what it deliberately does not do.',
      })}
      ${CTES.aboutHTML()}
    </div>`;
  },
  afterRender() { CTES.bindDoc(); },
};

CTES.docPage = function (sections) {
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

CTES.bindDoc = function () {
  const links = [...document.querySelectorAll('.doc-toc-link')];
  if (!links.length) return;
  links.forEach(a => a.addEventListener('click', () => {
    document.getElementById(a.dataset.goto)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
  if (CTES._docIO) CTES._docIO.disconnect();
  CTES._docIO = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if (!e.isIntersecting) return;
      links.forEach(l => l.classList.toggle('active', l.dataset.goto === e.target.id));
    });
  }, { rootMargin: '-15% 0px -70% 0px' });
  links.forEach(l => { const el = document.getElementById(l.dataset.goto); if (el) CTES._docIO.observe(el); });
};

CTES.aboutHTML = function () {
  const rows = (items) => `<div class="doc-rows">${items.map(([k, v]) =>
    `<div class="doc-row"><span class="doc-row-k">${k}</span><span class="doc-row-v">${v}</span></div>`).join('')}</div>`;
  return CTES.docPage([
    {
      id: 'doc-what', title: 'What this is',
      body: `<p class="doc-lede">A register of runnable code, an execution queue, and one journal of what actually ran.</p>
      <p>CTES — the <strong>Computation Task Execution System</strong> — is the execution discipline inside Autoregia's Agent Toolbox Ecosystem. It makes the work durable, inspectable and attributable.</p>`,
    },
    {
      id: 'doc-model', title: 'Execution model',
      body: rows([
        ['Handler', 'A package with an entry function. It is the code, not the request.'],
        ['Task', 'The primary object. Every dispatch creates one; it owns lifecycle, run and audit.'],
        ['Run', 'The outcome inside a task: input, result, logs, exit code, duration, code hash.'],
        ['Audit', 'Register changes, task transitions and settings updates, recorded in CouchDB.'],
      ]) + '<p>Synchronous dispatches create terminal tasks before the request returns. Queued tasks are claimed by the worker, executed through the same runner, and linked to their run.</p>',
    },
    {
      id: 'doc-place', title: 'Where it sits',
      body: `<p>CTES is VSM system 1 execution. WOS delegates clustering and semantic jobs here and observes the tasks in its self monitoring view. PKTS/PWTS raw drops and workers are the older, domain-specific version of the same pattern.</p>`,
    },
    {
      id: 'doc-not', title: 'What it deliberately does not do',
      body: rows([
        ['No scheduler', 'There is no future execution, cron or deadline-driven dispatch yet.'],
        ['No automatic retries', 'A failed task is visible, not silently re-run.'],
        ['No dead-letter queue', 'Failures stay in the execution history for inspection.'],
        ['No per-handle venv', 'Dependencies belong to the shared environment or the handle image.'],
        ['No network by default', 'The container backend is isolated unless a handle opts in.'],
        ['No task-spec screen', 'The task-spec API remains for emitters; the UI has no Templates surface.'],
      ]),
    },
    {
      id: 'doc-dependability', title: 'Dependability',
      body: `<p>The register, tasks, runs, audit and settings persist in CouchDB. Every run carries a SHA-256 snapshot of the exact code that ran. Deleting a handle removes its package and register document but preserves past tasks and runs as history. Execution retention prunes runs and their terminal tasks together.</p>`,
    },
    {
      id: 'doc-reading', title: 'Further reading',
      body: rows([
        ['Specification', '<code>spec/ctes/spec.md</code>'],
        ['Decision log', '<code>log.md</code> — CTES entries'],
        ['Implementation', '<code>app/module/ate/tool/ctes/</code>'],
        ['Execution queue', '<a href="#queue">#queue</a>'],
      ]),
    },
  ]);
};

CTES.docsHTML = function () {
  const rows = (items) => `<div class="doc-rows">${items.map(([k, v]) =>
    `<div class="doc-row"><span class="doc-row-k">${k}</span><span class="doc-row-v">${v}</span></div>`).join('')}</div>`;
  const keys = (items) => `<div class="doc-keys">${items.map(([k, v]) =>
    `<div class="doc-key-row"><span>${k}</span><span class="doc-key-hint">${v.map(x => `<kbd class="kbd">${x}</kbd>`).join(' ')}</span></div>`).join('')}</div>`;
  return CTES.docPage([
    {
      id: 'doc-start', title: 'Start here',
      body: `<p class="doc-lede">CTES registers code, dispatches work, and keeps one journal of what actually ran. The execution queue is the daily surface.</p>
      <p><strong>Run code</strong> from a <a href="#handlers">Handler</a>. <strong>Watch work</strong> in the <a href="#queue">Execution queue</a>. <strong>Inspect a task</strong> from the queue or from a link in another tool. Every execution is a task; an empty queue means idle, not broken.</p>`,
    },
    {
      id: 'doc-surfaces', title: 'The surfaces',
      body: rows([
        ['Dashboard', '<b>What is happening now?</b> Live queue, outcome rates, attention and the environment.'],
        ['Handler', '<b>What code can run?</b> The register: packages, contracts, dependencies and lifecycle.'],
        ['Execution queue', '<b>What is pending, running or finished?</b> Tasks, their journals and task-scoped audit.'],
        ['Self monitoring', '<b>Is CTES itself sound?</b> Store integrity, register health and backend availability.'],
        ['Setting', '<b>What are the defaults?</b> Timeout, backend, log limit, retention and isolation.'],
      ]),
    },
    {
      id: 'doc-lifecycle', title: 'Task lifecycle',
      body: `<p>Tasks move through <code>pending</code> → <code>running</code> → <code>completed</code> or <code>failed</code>. A synchronous dispatch still creates a task; it moves to terminal before the request returns.</p>
      ${rows([
        ['pending', 'submitted, waiting for a worker claim'],
        ['running', 'claimed under a lease; a run is executing or about to'],
        ['completed', 'the run finished; result and duration are attached'],
        ['failed', 'the run or handler failed; <code>error</code> explains why'],
      ])}
      <p>The task journal contains lifecycle events, the linked run, stdout/stderr, result and task-scoped audit.</p>`,
    },
    {
      id: 'doc-contract', title: 'Handler contract',
      body: `<p>A handle is a package under <code>packages/&lt;id&gt;/</code> with a <code>manifest.json</code> and one entry function:</p>
      <pre class="code-view">run(payload: dict | list) -&gt; dict | list</pre>
      <p>The return value is the result. Anything printed becomes the run log. The package is mounted read-only; do not write outside it. Network access is off by default.</p>
      ${rows([
        ['entry point', '<code>module:function</code>'],
        ['timeout', 'per handle, per task, or the setting default'],
        ['dependencies', 'declared in the manifest; installed by the environment/image, never at run time'],
        ['inactive', 'the register keeps the handle but refuses new tasks'],
      ])}`,
    },
    {
      id: 'doc-execution', title: 'Execution and isolation',
      body: `<p><strong>docker</strong> is preferred when available: disposable container, no network, read-only package mount. <strong>subprocess</strong> is the development fallback using the shared Autoregia Python environment. The backend is selected per run, per handle, or in <a href="#settings">Setting</a>.</p>
      <p>Every run stores a SHA-256 snapshot of the code that ran, so a past result can be tied to the exact files.</p>`,
    },
    {
      id: 'doc-queue', title: 'Queue operations',
      body: `<p>A queued task is durable in CouchDB. A worker claims it with a lease, executes it through the same runner, then links the run. An expired lease returns the task to <code>pending</code>.</p>
      ${rows([
        ['idempotency', '<code>idempotency_key</code> collapses duplicate active submissions'],
        ['priority', 'high → normal → low'],
        ['history', 'completed and failed tasks remain visible in the queue'],
        ['retention', 'Setting caps execution history; 0 means unlimited'],
      ])}
      <p>When the queue is empty the masthead says <strong>Idle</strong> and the Now panel shows the last completion. That is the normal steady state.</p>`,
    },
    {
      id: 'doc-callbacks', title: 'Callbacks and results',
      body: `<p>A queued task can carry an optional <code>callback</code> URL. CTES signs terminal notifications with HMAC when <code>CTES_CALLBACK_SECRET</code> is set, retries failed deliveries, and records attempts on the task.</p>
      ${rows([
        ['Task snapshot', '<code>GET /api/queue/&lt;id&gt;</code> — task, events, run, audit'],
        ['Events', '<code>GET /api/queue/&lt;id&gt;/events?after_seq=N</code> — incremental lifecycle'],
        ['Result', '<code>GET /api/queue/&lt;id&gt;/result</code> — result, error, run link'],
        ['Result + logs', '<code>GET /api/queue/&lt;id&gt;/result?include_logs=1</code>'],
      ])}
      <p>Callbacks and polling are independent: a task may use both.</p>`,
    },
    {
      id: 'doc-wos', title: 'WOS as an emitter',
      body: `<p>WOS submits corpus-wide tasks: <code>wos-cluster</code> for topic clusters, <code>wos-semantic</code> for the semantic atlas, <code>wos-rollup</code> when analytics buckets need rebuilding, and <code>wos-poll</code> for every source read. All carry emitter <code>wos</code>; their journals identify the computation and the observations read.</p>
      <p>WOS's <code>WosPollGen</code> schedule generates a <code>wos-poll</code> CTES task for every due source; manual Poll buttons enqueue the same task, also with emitter <code>wos</code>. CTES fetches, parses and posts observations back to WOS; there is no inline WOS fetch path. Tasks can notify the emitter through a signed callback or be followed through the task, event and result APIs. WOS remains the source and the interactive reader.</p>`,
    },
    {
      id: 'doc-audit', title: 'Audit and retention',
      body: `<p>Register changes, task transitions and settings updates are audited. The task journal shows only the audit records scoped to that task and run; there is no separate audit page.</p>
      <p>Deleting a handle removes its register doc and package, but past tasks and runs keep the handle id as history. Execution retention prunes runs and their terminal tasks together.</p>`,
    },
    {
      id: 'doc-keys', title: 'Finding your way',
      body: keys([
        ['Command palette', ['Ctrl', 'K']],
        ['Focus search', ['/']],
        ['Close overlays', ['Esc']],
        ['Open attached item', ['↵']],
      ]),
    },
    {
      id: 'doc-limits', title: 'Limits',
      body: `<div class="doc-note"><p>CTES does not schedule future work, retry failed tasks automatically, or provide a dead-letter queue yet. It does not install per-handle dependencies at run time. The task-spec API remains for emitters but has no dedicated screen.</p></div>`,
    },
  ]);
};

document.addEventListener('DOMContentLoaded', () => {
  CTES.init();
});
