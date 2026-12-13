/* ════════════════════════════════════════════════════════════
   WOS Summary — the window's reading, and the loop that keeps it
   honest. When a structured model brief (wos.brief.v1) exists for
   the selected window, the page presents it: four question cards,
   every claim carrying its observation refs (traceability) and the
   model's own certainty. When it does not, the measured picture
   stands alone and one Generate brief action in the reading bar
   opens the loop (model-loop.js). Nothing is sent anywhere by WOS.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Summary = (() => {
  const v = WOS.view;
  const esc = (s) => WOS.esc(s);
  const n = (x) => Number(x || 0).toLocaleString();

  const el = (id) => document.getElementById(id);
  const windowHours = () => WOS.Store.getWindow();

  // ── shell ────────────────────────────────────────────────────
  function render() {
    return `<div class="rep-tab animate-in">
      ${v.quote('<strong>What should I know right now?</strong> The window\'s reading — four questions answered by a model you chose, every claim traced to its observations.')}
      ${v.toolbar(`<button type="button" class="btn btn-secondary btn-sm" id="sumLoopBtn">${WOS.icon('sparkles', 14)} Generate brief</button>`)}
      <div class="ov-stats is-ledger animate-in" id="sumStats"></div>
      <div class="duo-grid animate-in">
        ${v.panel({ title: 'Volume by day', cap: 'the window, day by day',
          body: '<div id="sumVolume" class="ov-chart ov-chart--sm"></div>' })}
        ${v.panel({ title: 'Topic mix', cap: 'grouped observations',
          body: '<div id="sumMix" class="ov-chart ov-chart--sm"></div>' })}
      </div>
      <section class="brief-section animate-in" id="sumBrief" hidden></section>
    </div>`;
  }

  // ── measured ledger (ours, below the reading) ────────────────
  function meta_k(a) { return (a.clusters && a.clusters.k) || ((a.clusters && a.clusters.clusters) || []).length; }

  function drawLedger() {
    const a = WOS.Store.analytics() || {};
    const total = ((a.volume || {}).total || []).reduce((s, x) => s + (x || 0), 0);
    const srcs = Object.keys(a.sources || {}).length;
    const stats = el('sumStats');
    if (stats) stats.innerHTML =
      v.stat('radio', 'ink', total, 'items in window') +
      v.stat('layers', 'ink', meta_k(a), 'topics') +
      v.stat('rss', 'ink', srcs, 'active sources') +
      v.stat('trending-up', 'ink', (a.trending || []).length, 'terms rising');
  }

  function drawFigures() {
    const a = WOS.Store.analytics() || {};
    const vol = a.volume || {};
    const vHost = el('sumVolume'), mHost = el('sumMix');
    if (vHost && window.echarts) {
      if (!(vol.total || []).length) vHost.innerHTML = '<div class="empty-state">no observations in this window</div>';
      else {
        vHost.innerHTML = '';
        WOS.Charts.bar('sumVolume', (vol.buckets || []), (vol.total || []).map(x => x || 0));
      }
    }
    if (mHost && window.echarts) {
      const cl = ((a.clusters && a.clusters.clusters) || []).slice(0, 8);
      if (!cl.length) mHost.innerHTML = '<div class="empty-state">no clustered topics yet</div>';
      else {
        mHost.innerHTML = '';
        WOS.Charts.donut('sumMix', cl.map(c => ({ name: c.label || c.cluster_id, value: c.count || 0,
          color: v.clusterColor(c.cluster_id) })));
      }
    }
  }

  // ── the reading ──────────────────────────────────────────────
  const FOLIO = ['I', 'II', 'III', 'IV'];
  // The deliverable's shape, shown before a brief exists: the same four
  // questions in the same order, so the page says "generate this" instead
  // of hiding it. Wording mirrors brief.py and the loop prompt.
  const SECTION_TEMPLATE = [
    { id: 'new',          question: "What's new?",                 gloss: "The window's arrivals." },
    { id: 'changed',      question: 'What changed?',               gloss: 'What moved against the previous window.' },
    { id: 'implications', question: 'What are the implications?', gloss: 'Why it matters.' },
    { id: 'takeaways',    question: 'What are the key takeaways?', gloss: 'What to carry forward.' },
  ];
  let briefsCache = null;   // { entries, by_window } for this page's lifetime

  async function fetchBriefs(force) {
    if (briefsCache && !force) return briefsCache;
    try {
      const r = await fetch('./api/briefs');
      briefsCache = r.ok ? await r.json() : { entries: [], by_window: {} };
    } catch (e) {
      briefsCache = { entries: [], by_window: {} };
    }
    return briefsCache;
  }

  function currentBrief(briefs) {
    const hours = windowHours() || null;
    const entries = briefs.entries || [];
    return entries.find(e => (e.window_hours || null) === hours) || null;
  }

  function drawReading(briefs) {
    const host = el('sumBrief');
    if (!host) return;
    const entry = currentBrief(briefs);
    if (!entry) {
      drawBriefEmpty(host);
      return;
    }
    const b = entry.brief || {}, st = entry.stats || {};
    const bits = [
      `saved ${esc(v.date(entry.at_ms))} ${esc(v.clock(entry.at_ms))} (UTC)`,
      b.model && b.model.name ? `model ${esc(b.model.name)}` : 'model unstated',
      `${n(st.claims || 0)} claims · ${n(st.with_refs || 0)} with observation refs`,
      st.mean_certainty != null ? `mean model certainty ${st.mean_certainty}` : 'certainty unstated',
    ];
    if (st.missing_refs) bits.push(`${n(st.missing_refs)} ref${st.missing_refs > 1 ? 's' : ''} not found`);
    host.hidden = false;
    host.innerHTML = `
      <div class="brief-meta">
        <span class="brief-eyebrow">The model's brief · ${esc(entry.window_hours ? v.windowLabel(entry.window_hours) : 'all time')}</span>
        <button type="button" class="brief-del" id="sumDeleteBtn">Delete</button>
      </div>
      <p class="brief-provenance">${bits.map(x => `<span>${x}</span>`).join('<i>·</i>')}</p>
      <p class="brief-head">${esc(b.headline || '')}</p>
      <div class="brief-grid">
        ${(b.sections || []).map((s, i) => drawSection(s, i, entry)).join('')}
      </div>
      <p class="brief-cert-note">Certainty is the model's own estimate that a sentence is correct given the window's export — not a measured probability. Observation refs open the observation; a ref the store cannot find is flagged.</p>`;
    el('sumDeleteBtn').addEventListener('click', () => deleteBrief(entry));
    bindRefs(host);
  }

  // No brief yet: the four cards are drawn empty and inert, so the page shows
  // the shape of the deliverable and says who has to fill it.
  function drawBriefEmpty(host) {
    host.hidden = false;
    host.innerHTML = `
      <div class="brief-meta">
        <span class="brief-eyebrow">The model's brief · ${esc(v.windowLabel(windowHours()))}</span>
        <span class="brief-status">not generated</span>
      </div>
      <p class="brief-empty-note">No brief for this window yet. Use <b>Generate brief</b> in the reading above — four questions, every claim traced to its observations.</p>
      <div class="brief-grid">
        ${SECTION_TEMPLATE.map((s, i) => `
          <article class="brief-card brief-card--empty">
            <span class="brief-eyebrow">${FOLIO[i] || i + 1} · ${esc(s.question)}</span>
            <p class="brief-gloss">${esc(s.gloss)}</p>
            <div class="brief-ph" aria-hidden="true">
              <span class="brief-ph-bar" style="width:92%"></span>
              <span class="brief-ph-bar" style="width:78%"></span>
              <span class="brief-ph-bar" style="width:64%"></span>
            </div>
            <p class="brief-ph-cap">awaiting the model</p>
            <span class="brief-card-foot">not generated</span>
          </article>`).join('')}
      </div>`;
  }

  function drawSection(s, i, entry) {
    const tone = s.id === 'new' ? ' brief-card--focal' : s.id === 'takeaways' ? ' brief-card--editorial' : '';
    const classes = s.id === 'new' ? ' brief-eyebrow--focal' : s.id === 'takeaways' ? ' brief-eyebrow--editorial' : '';
    const claims = (s.claims || []);
    const withRefs = claims.filter(c => (c.refs || []).length).length;
    const refClasses = entry.ref_classes || {};
    return `<article class="brief-card${tone}">
      <span class="brief-eyebrow${classes}">${FOLIO[i] || i + 1} · ${esc(s.question || s.id)}</span>
      ${s.gloss ? `<p class="brief-gloss">${esc(s.gloss)}</p>` : ''}
      ${s.id === 'takeaways' ? `<p class="brief-takeaway">${esc((entry.brief || {}).takeaway || '')}</p>` : ''}
      ${claims.length ? `<ol class="brief-claims">${claims.map((c, j) => drawClaim(c, j, refClasses)).join('')}</ol>`
        : '<p class="brief-empty-claims">no claims</p>'}
      <span class="brief-card-foot">${n(claims.length)} claim${claims.length === 1 ? '' : 's'} · ${n(withRefs)} with observation refs</span>
    </article>`;
  }

  function drawClaim(c, j, refClasses) {
    const refs = (c.refs || []);
    const cert = certaintyChip(c.certainty);
    return `<li class="brief-claim${c.certainty != null && c.certainty < 0.5 ? ' is-tentative' : ''}">
      <span class="brief-folio">${String(j + 1).padStart(2, '0')}</span>
      <div class="brief-claim-main">
        <span class="brief-claim-head">
          <span class="brief-claim-title">${esc(c.title)}</span>${cert}
        </span>
        ${c.detail ? `<p class="brief-claim-detail">${esc(c.detail)}</p>` : ''}
        ${c.certainty_basis ? `<p class="brief-claim-basis">${esc(c.certainty_basis)}</p>` : ''}
        ${refs.length ? `<span class="brief-refs">${refs.map(r => refChip(r, refClasses[r])).join('')}</span>` : ''}
      </div>
    </li>`;
  }

  function certaintyChip(certainty) {
    if (certainty == null) return '<span class="brief-cert" title="The model did not state its confidence.">unstated</span>';
    const band = certainty >= 0.75 ? 'firm' : certainty >= 0.5 ? 'plausible' : 'tentative';
    const dots = Math.round(certainty * 4);
    const meter = '●'.repeat(dots) + '○'.repeat(4 - dots);
    return `<span class="brief-cert" title="The model's own confidence that this sentence is correct: ${certainty}. Not a measured probability."><i>${meter}</i> ${band} ${certainty}</span>`;
  }

  function refChip(ref, cls) {
    const known = cls === 'in_window' || cls === 'outside_window';
    const short = ref.length > 14 ? ref.slice(0, 11) + '…' : ref;
    if (cls === 'missing' || !cls)
      return `<button type="button" class="brief-ref is-missing" disabled
        title="Ref ${esc(ref)} — no such observation in the store. The model may have invented this id.">${esc(short)}</button>`;
    if (cls === 'outside_window')
      return `<button type="button" class="brief-ref is-out" data-obs="${esc(ref)}"
        title="Ref ${esc(ref)} — the observation exists, but outside this window.">${esc(short)}</button>`;
    return `<button type="button" class="brief-ref is-in" data-obs="${esc(ref)}"
      title="Ref ${esc(ref)} — open the observation.">${esc(short)}</button>`;
  }

  function bindRefs(host) {
    host.querySelectorAll('.brief-ref[data-obs]').forEach(chip =>
      chip.addEventListener('click', () => {
        if (WOS.Search && WOS.Search.open) WOS.Search.open(chip.dataset.obs, chip);
      }));
  }

  // ── lifecycle ────────────────────────────────────────────────
  function openLoop(invoker) {
    WOS.ModelLoop.open(invoker, () => refresh(true));
  }

  async function deleteBrief(entry) {
    const ok = await AUTOREGIA.confirmDialog({
      title: 'Delete reading',
      message: `The ${entry.window_hours ? v.windowLabel(entry.window_hours) : 'all-time'} reading is removed from the archive. This cannot be undone.`,
      confirmText: 'Delete',
    });
    if (!ok) return;
    try {
      const r = await fetch('./api/briefs/' + encodeURIComponent(entry.id), { method: 'DELETE' });
      if (!r.ok) throw new Error(r.status);
      WOS.toast('Reading deleted');
      refresh(true);
    } catch { WOS.toast('Delete failed'); }
  }

  async function refresh(forceBriefs) {
    drawLedger(); drawFigures();
    drawReading(await fetchBriefs(forceBriefs));
  }

  function afterRender() {
    refresh();
    el('sumLoopBtn')?.addEventListener('click', (e) => openLoop(e.currentTarget));
  }

  return { render, afterRender };
})();
