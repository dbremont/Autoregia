/* ════════════════════════════════════════════════════════════
   AOOS About — what the Operations System is and does.
   Rendered in appContent as AOOS's own #about view, using the
   shared .doc-* reference-page components (/ui/css/views.css).
   ════════════════════════════════════════════════════════════ */
window.AO = window.AO || {};

AO.About = {
  _docIO: null,

  sections: [
    ['about-what', 'What this is'],
    ['about-components', 'The operating components'],
    ['about-not', 'What it deliberately does not do'],
    ['about-data', 'Where the data lives'],
    ['about-reading', 'Further reading']
  ],

  render() {
    const toc = this.sections.map(([id, title]) =>
      `<button type="button" class="doc-toc-link" data-goto="${id}">${title}</button>`).join('');
    return `
    <div class="content-header">
      <div><span class="eyebrow">About</span><h1>Agent Operation Organization System</h1>
        <p class="page-sub">What AOOS is, what it does, and what it deliberately leaves to other systems.</p>
      </div>
    </div>
    <div class="doc-page">
      <nav class="doc-toc" aria-label="On this page">
        <span class="doc-toc-label">On this page</span>
        ${toc}
      </nav>
      <article class="doc-body animate-in">
        <section class="doc-section" id="about-what" tabindex="-1" aria-labelledby="about-what-h">
          <h2 id="about-what-h">What this is</h2>
          <p class="doc-lede">AOOS organizes the agent’s operative action. It lifts action-bearing records into a steerable, dependency-aware, capacity-aware and calendar-coordinated execution structure, keeps that structure synchronized with the platforms the agent actually operates through, and records what was actually done.</p>
          <p>Within the Autoregia <strong>Personal Viable System Model</strong>, AOOS is the <strong>Operations System</strong> (VSM System 1): the layer that <em>does things</em>. By making action explicit, ordered and accountable, it turns implicit, scattered work into an intelligible, navigable structure — and gives the higher regulatory systems (Control S3, Audit S3*, Policy S5) a concrete object to regulate.</p>
        </section>

        <section class="doc-section" id="about-components" tabindex="-1" aria-labelledby="about-components-h">
          <h2 id="about-components-h">The operating components</h2>
          <p>AOOS is one System 1 composite of five cooperating components. The conceptual separation is real; the deployment boundary is one project.</p>
          <div class="doc-rows">
            <div class="doc-row"><span class="doc-row-k">[A] Work organization</span><span class="doc-row-v"><b>What to do</b> Action constructs (Objective, Initiative, Project, Task, Routine, Commitment), the dependency graph, effort estimates, capacity profiles and scheduling state — over MAD records plus a thin operational extension.</span></div>
            <div class="doc-row"><span class="doc-row-k">[B] Calendarization</span><span class="doc-row-v"><b>When, against the real calendar</b> Concrete calendar blocks, recurrence expansion, deadline projection, conflict detection, workload against capacity, and the block lifecycle <code class="text-mono text-xs">tentative → confirmed → completed</code>.</span></div>
            <div class="doc-row"><span class="doc-row-k">[D] Execution &amp; actuals</span><span class="doc-row-v"><b>What really happened</b> Work sessions: one running timer at a time and manual entries, optionally linked to an action or block. Planned block versus actual session is the deviation signal that closes the loop.</span></div>
            <div class="doc-row"><span class="doc-row-k">[C] Platforms</span><span class="doc-row-v"><b>How it connects</b> Adapters normalize external systems into AOOS terms. Google Calendar is the primary platform — OAuth 2.0, calendar selection and two-way sync — and stays in mock mode without credentials.</span></div>
            <div class="doc-row"><span class="doc-row-k">[G] Goal tracking</span><span class="doc-row-v"><b>What I am committing to</b> Measurable objectives: a declared target against a measured present, decomposed into Key Results, with derived progress, status and momentum.</span></div>
          </div>
          <p>The sidebar is organized by system function: <strong>Main</strong> (Dashboard), <strong>Problematization</strong> (Intents, read-only from MAD), <strong>Action Organization</strong> (Actions, Action hierarchy, Goals, Calendar), <strong>Work Session Recording</strong> (Sessions), <strong>Representation</strong> (Analytics, read-only), and <strong>Toolbox</strong> (Google Calendar, Export).</p>
        </section>

        <section class="doc-section" id="about-not" tabindex="-1" aria-labelledby="about-not-h">
          <h2 id="about-not-h">What it deliberately does not do</h2>
          <div class="doc-rows">
            <div class="doc-row"><span class="doc-row-k">Record store</span><span class="doc-row-v">MAD is the single source of truth for records. AOOS holds only the thin operational extension — dependencies, estimates, scheduling state, blocks, sessions.</span></div>
            <div class="doc-row"><span class="doc-row-k">External calendar</span><span class="doc-row-v">The platform owns external commitments. Google Calendar is the baseline; AOOS mirrors it and reasons over the mirror.</span></div>
            <div class="doc-row"><span class="doc-row-k">Execution trace</span><span class="doc-row-v">The durable event stream stays MAD-backed. AOOS holds the operational session object the agent starts and stops.</span></div>
            <div class="doc-row"><span class="doc-row-k">Declared end</span><span class="doc-row-v">The identity and direction facet belongs to AGS. [G] operationalizes a measurable target, progress and momentum.</span></div>
            <div class="doc-row"><span class="doc-row-k">Intents and Analytics</span><span class="doc-row-v">Read-only views over MAD and the analytics dataset. Neither writes to actions, blocks or sessions.</span></div>
          </div>
        </section>

        <section class="doc-section" id="about-data" tabindex="-1" aria-labelledby="about-data-h">
          <h2 id="about-data-h">Where the data lives</h2>
          <p>Actions (<code class="text-mono text-xs">ACT-*</code>), calendar blocks (<code class="text-mono text-xs">BLK-*</code>) and sessions (<code class="text-mono text-xs">SES-*</code>) persist in the CouchDB database <code class="text-mono text-xs">aoos</code>, seeded from <code class="text-mono text-xs">data/mock_*.json</code> on first run against an empty store. If CouchDB is unreachable, the module falls back to the JSON fixtures.</p>
          <p>Analytics reads a separate read-only dataset (<code class="text-mono text-xs">data/mock_todoist.json</code>) — synthetic by default, never mixed into your action store. The Google OAuth client secret and token live outside version control (<code class="text-mono text-xs">AOOS_GC_CLIENT_SECRET</code> or <code class="text-mono text-xs">config/client_secret.json</code>); without them the Google Calendar view reports mock mode.</p>
        </section>

        <section class="doc-section" id="about-reading" tabindex="-1" aria-labelledby="about-reading-h">
          <h2 id="about-reading-h">Further reading</h2>
          <div class="doc-rows">
            <div class="doc-row"><span class="doc-row-k">User manual</span><span class="doc-row-v"><a href="/aoos/docs">AOOS documentation</a> — views, shortcuts, API, data model and Google Calendar setup.</span></div>
            <div class="doc-row"><span class="doc-row-k">Specification</span><span class="doc-row-v"><code class="text-mono text-xs">spec/aoos/spec.md</code> · <code class="text-mono text-xs">spec/aoos/schema.json</code></span></div>
            <div class="doc-row"><span class="doc-row-k">Autoregia</span><span class="doc-row-v"><a href="/about.html">About Autoregia</a> · <a href="/docs.html">Autoregia documentation</a></span></div>
          </div>
        </section>
      </article>
    </div>`;
  },

  afterRender() {
    const links = [...document.querySelectorAll('.doc-page .doc-toc-link')];
    if (!links.length) return;
    if (this._docIO) this._docIO.disconnect();
    const jump = (id) => {
      const el = document.getElementById(id);
      if (!el) return;
      const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (el.focus) el.focus({ preventScroll: true });
      el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    };
    links.forEach(a => a.addEventListener('click', () => jump(a.dataset.goto)));
    if (!('IntersectionObserver' in window)) return;
    this._docIO = new IntersectionObserver((entries) => {
      entries.forEach(e => {
        if (!e.isIntersecting) return;
        links.forEach(l => {
          const on = l.dataset.goto === e.target.id;
          l.classList.toggle('active', on);
          if (on) l.setAttribute('aria-current', 'location'); else l.removeAttribute('aria-current');
        });
      });
    }, { rootMargin: '-15% 0px -70% 0px' });
    links.forEach(l => { const el = document.getElementById(l.dataset.goto); if (el) this._docIO.observe(el); });
  },
};
