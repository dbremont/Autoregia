/* ════════════════════════════════════════════════════════════
   MAD About — what the Memory Aid System is and how it records.
   Rendered in appContent as MAD's own #about view.
   ════════════════════════════════════════════════════════════ */
window.MAD = window.MAD || {};

MAD.About = {
  _docIO: null,

  sections: [
    ['about-what', 'What it is'],
    ['about-records', 'What it records'],
    ['about-capture', 'Capturing and retrieving'],
    ['about-role', 'Role in Autoregia'],
    ['about-storage', 'Storage'],
    ['about-reading', 'Further reading']
  ],

  render() {
    const toc = this.sections.map(([id, title]) =>
      `<button type="button" class="doc-toc-link" data-goto="${id}">${title}</button>`).join('');
    return `
    <div class="content-header">
      <div><span class="eyebrow">About</span><h1>Memory Aid System</h1>
        <p class="page-sub">What the Memory Aid System is, what it records, and why it persists.</p>
      </div>
    </div>
    <div class="doc-page">
      <nav class="doc-toc" aria-label="On this page">
        <span class="doc-toc-label">On this page</span>
        ${toc}
      </nav>
      <article class="doc-body animate-in">
        <section class="doc-section" id="about-what" tabindex="-1" aria-labelledby="about-what-h">
          <h2 id="about-what-h">What it is</h2>
          <p class="doc-lede">MAD is Autoregia’s memory substrate: a place to externalize states worth keeping so they remain available for discovery, retrieval, and action over time.</p>
          <p>It is not an exhaustive log. The objective is selective persistence: record what would reduce your ability to reason, decide, coordinate, or act if it disappeared. Everything else stays out.</p>
        </section>

        <section class="doc-section" id="about-records" tabindex="-1" aria-labelledby="about-records-h">
          <h2 id="about-records-h">What it records</h2>
          <p>Records hold internal cognitive state, external world state, social state, and identity — ideas, goals, decisions, tasks, observations, hypotheses, questions, lessons, commitments, constraints, resources, and more.</p>
          <p>Each record has a <strong>Type</strong>, a <strong>Title</strong> (its content), and optional <strong>Details</strong>. A record also carries provenance and context metadata — domain, confidence, evidence level, source type, tags — and can accumulate append-only annotations and relationships without rewriting its original content.</p>
        </section>

        <section class="doc-section" id="about-capture" tabindex="-1" aria-labelledby="about-capture-h">
          <h2 id="about-capture-h">Capturing and retrieving</h2>
          <p>Quick capture from the minimap asks for three fields: <strong>Title</strong>, <strong>Type</strong>, and <strong>Details</strong>. The full editor adds tags and metadata; <span class="text-mono text-xs">Ctrl/⌘ + N</span> opens it directly.</p>
          <p>Retrieval runs through search, the record table, annotations, and relationships. The <strong>Dashboard</strong> describes what the archive is made of; <strong>Representation</strong> plots the summary, continuity, record graph, topic evolution, time reference, recurrence map, and time line views.</p>
        </section>

        <section class="doc-section" id="about-role" tabindex="-1" aria-labelledby="about-role-h">
          <h2 id="about-role-h">Role in Autoregia</h2>
          <p>Within Autoregia, MAD is the <strong>Accounting System</strong> component (<strong>System 3 — Audit / Accounting</strong>): it maintains the persistent record of what was observed, decided, and committed. Records are memory, not work — AOOS organizes actions over MAD records; MAD keeps the evidence.</p>
        </section>

        <section class="doc-section" id="about-storage" tabindex="-1" aria-labelledby="about-storage-h">
          <h2 id="about-storage-h">Storage</h2>
          <p>Records persist as documents in CouchDB (database <code class="text-mono">mad</code>). The bundled seed applies only when the database is empty; every read comes from CouchDB and every write is stored there.</p>
        </section>

        <section class="doc-section" id="about-reading" tabindex="-1" aria-labelledby="about-reading-h">
          <h2 id="about-reading-h">Further reading</h2>
          <div class="doc-rows">
            <div class="doc-row"><span class="doc-row-k">Specification</span><span class="doc-row-v"><code class="text-mono text-xs">spec/mad/README.md</code></span></div>
            <div class="doc-row"><span class="doc-row-k">System map</span><span class="doc-row-v"><a href="/docs.html">Autoregia documentation</a></span></div>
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
