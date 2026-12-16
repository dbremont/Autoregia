/* ════════════════════════════════════════════════════════════
   WOS Dashboard — "Global Observation Overview", live data.

   Three readings, in order: what is happening now (a statement,
   the term field, the activity trace), the arrivals the reader
   can act on (newest, highlighted), and the slower instruments
   (topic flow, semantic space, insights, composition, volume).
   The card order is the reading order; the hierarchy is carried
   by type and treatment, not by another grid.

   Data: /api/sources/status, /api/analytics, /api/search,
   /api/highlights, /api/semantic. Refreshes every 60s while the
   view is mounted; every figure is as of the last materialised
   bucket, so the masthead says so instead of implying "now".
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Dashboard = (() => {
  const v = WOS.view;
  const FLOW_WINDOWS = [{ h: 24, label: '24h' }, { h: 168, label: '7d' }, { h: 720, label: '30d' }];
  const TERM_COLORS = ['#7A1A2A', '#8A6A2F', '#3F6092', '#5B574E'];
  const esc = (...a) => WOS.esc(...a);
  const charts = {};
  let flowH = 24, status = null, a = {}, flowVolume = null, recent = [], highlights = [], semantic = null;
  let loading = false, _loadPromise = null, lastLoadAt = 0, lastAnalyticsAt = 0, refreshTimer = null, freshnessTimer = null, paused = false;

  const reduced = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const cap = (s) => s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : '';
  const num = (n) => (Number.isFinite(+n) ? (+n).toLocaleString() : '—');

  const mk = (id) => {
    const el = document.getElementById(id);
    if (!el || !window.echarts) return null;
    if (charts[id]) { try { charts[id].dispose(); } catch {} }
    charts[id] = echarts.init(el, null, { renderer: 'canvas' });
    return charts[id];
  };
  const empty = (msg) => `<div class="empty-inline">${msg || 'nothing in this window yet.'}</div>`;
  const skeletonRows = (n) => Array.from({ length: n }).map(() =>
    `<div class="ov-skel-row" aria-hidden="true"></div>`).join('');
  const termColor = (i) => i < 5 ? TERM_COLORS[0] : i < 18 ? TERM_COLORS[1] : i < 34 ? TERM_COLORS[2] : TERM_COLORS[3];

  // ── tiny SVG traces ─────────────────────────────────────────
  function spark(values, w, h, color) {
    if (!values || values.length < 2) values = [0, 0];
    const max = Math.max(...values, 1), step = w / (values.length - 1);
    const pts = values.map((y, i) => `${(i * step).toFixed(1)},${(h - 2 - (y / max) * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.6"/></svg>`;
  }

  function sparkArea(values, w, h, color) {
    if (!values || values.length < 2) values = [0, 0];
    const max = Math.max(...values, 1), step = w / (values.length - 1);
    const pts = values.map((v, i) => [i * step, h - 3 - (v / max) * (h - 8)]);
    const line = pts.map(p => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
    const area = `M${pts[0][0]},${h - 3} L${line.replace(/ /g, ' L')} L${pts[pts.length - 1][0]},${h - 3} Z`;
    const last = pts[pts.length - 1];
    return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" class="ov-spark-svg" aria-hidden="true">
      <path d="${area}" fill="${color}" fill-opacity="0.10"/>
      <polyline points="${line}" fill="none" stroke="${color}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>
      <circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="2.4" fill="${color}" vector-effect="non-scaling-stroke"/>
    </svg>`;
  }

  // ── shell ───────────────────────────────────────────────────
  function phead(title, caption, extra = '') {
    return `<div class="ov-phead">
      <div class="ov-phead-top"><h2 class="ov-ptitle">${title}</h2>${extra ? `<div class="ov-pactions">${extra}</div>` : ''}</div>
      ${caption ? `<span class="ov-pcap">${caption}</span>` : ''}
    </div>`;
  }

  function render() {
    const seg = `<div class="seg" id="ovFlowSeg" role="group" aria-label="Flow window">${FLOW_WINDOWS.map(w =>
      `<button type="button" class="seg-btn${w.h === flowH ? ' active' : ''}" data-h="${w.h}" aria-pressed="${w.h === flowH ? 'true' : 'false'}">${w.label}</button>`).join('')}</div>`;
    return `<div class="ov-page animate-in">
      ${v.masthead({
        eyebrow:'Observation · Global stream',
        title:'Global observation overview',
        sub:'What the world is signaling, and what it means.<span class="ov-asof" id="ovAsOf"></span>',
        side:`<div class="ov-readstate">
          <span class="ov-live" id="ovLive" title="auto-refreshes every 60 seconds"><i class="ov-pulse" aria-hidden="true"></i><span id="ovLiveState">Live</span> · <span id="ovUpdated" role="status" aria-live="polite">reading</span></span>
          <button type="button" class="ov-refresh-toggle" id="ovPause" aria-pressed="false" title="Pause auto-refresh" aria-label="Pause auto-refresh">${WOS.icon('pause', 12)}<span id="ovPauseLabel">Pause</span></button>
        </div>`,
      })}

      <div class="ov-stats animate-in delay-1" id="ovKpis" role="group" aria-label="Observation health summary">${Array.from({ length: 6 }).map(() =>
        '<div class="ov-stat ov-skel-stat" aria-hidden="true"></div>').join('')}</div>

      <div class="ov-grid">
        <section class="panel ov-panel ov-c-hero animate-in delay-2" aria-label="What's happening now">
          <div class="ov-hero-head">
            <span class="ov-hero-eyebrow">${WOS.icon('sparkles', 12)} What's happening now?</span>
            <span class="ov-hero-live"><i class="ov-pulse"></i><span id="ovHeroLive">reading the stream</span></span>
          </div>
          <div class="ov-hero-grid">
            <div class="ov-hero-main">
              <h2 class="ov-hero-line" id="ovHeroLine">Reading the stream…</h2>
              <p class="ov-hero-sub" id="ovHeroSub">The record is being read; this page fills as data arrives.</p>
              <div class="ov-terms" id="ovTerms"></div>
              <div class="ov-hero-activity" id="ovHeroActivity"></div>
            </div>
            <aside class="ov-why" id="ovWhy"></aside>
          </div>
          <div class="ov-hero-cloud-wrap">
            <span class="ov-cloud-cap">Term field · sized by frequency</span>
            <div id="ovCloud" class="ov-chart ov-chart-cloud">${empty('reading the term field…')}</div>
          </div>
        </section>

        <section class="panel ov-panel ov-c-recent animate-in delay-3" aria-label="Newest arrival"><div class="ov-phead ov-phead-stack">
            <div class="ov-phead-top"><h2 class="ov-ptitle">Newest arrival</h2><a class="src-viewall" href="#observation">all →</a></div>
            <span class="ov-pcap">most recent, any age</span>
          </div>
          <div class="ov-pbody" id="ovRecent">${skeletonRows(4)}</div></section>

        <section class="panel ov-panel ov-c-highlight animate-in delay-3" aria-label="Highlighted observation"><div class="ov-phead ov-phead-stack">
            <div class="ov-phead-top"><h2 class="ov-ptitle">Highlighted observation</h2><a class="src-viewall" href="#observation">flag more →</a></div>
            <span class="ov-pcap" id="ovHighlightCap">flagged by you · newest first</span>
          </div>
          <div class="ov-pbody" id="ovHighlight">${skeletonRows(4)}</div></section>

        <section class="panel ov-panel ov-c-topicflow animate-in delay-3" aria-label="Topic flow">${phead('Topic flow', 'How topics evolve over time')}
          <div class="ov-pbody"><div id="ovTopicFlow" class="ov-chart ov-chart-flow">${empty('reading topic flow…')}</div><div class="ov-flow-legend" id="ovTopicLegend"></div></div></section>

        <section class="panel ov-panel ov-c-semantic animate-in delay-3" aria-label="Semantic space"><div class="ov-phead">
            <div class="ov-phead-top"><h2 class="ov-ptitle">Semantic space</h2><a class="src-viewall" href="#representation/semantic">open atlas →</a></div>
            <span class="ov-pcap" id="ovSemCap">representative sample</span>
          </div>
          <div class="ov-pbody"><div id="ovSemantic" class="ov-chart ov-chart-semantic">${empty('reading semantic space…')}</div><div class="ov-flow-legend" id="ovSemLegend"></div></div></section>

        <section class="panel ov-panel ov-c-insights animate-in delay-4" aria-label="Key insight">${phead('Key insight')}
          <div class="ov-pbody" id="ovInsights">${skeletonRows(3)}</div></section>

        <section class="panel ov-panel ov-c-comp animate-in delay-4" aria-label="Source share">${phead('Source share')}
          <div class="ov-pbody">
            <div class="ov-comp-total" id="ovCompTotal">—</div>
            <div class="ov-comp-list" id="ovCompList">${skeletonRows(3)}</div>
          </div></section>

        <section class="panel ov-panel ov-c-flow animate-in delay-4" aria-label="Volume over time">${phead('Observation flow', 'How volume moves over time', seg)}
          <div class="ov-pbody"><div id="ovFlow" class="ov-chart ov-chart-flow">${empty('reading observation flow…')}</div><div class="ov-flow-legend" id="ovFlowLegend"></div></div></section>

        <section class="panel ov-panel ov-c-attention animate-in delay-4" aria-label="Needs attention"><div class="ov-phead">
            <div class="ov-phead-top"><h2 class="ov-ptitle">Needs attention</h2><a class="src-viewall" href="#sources">sources →</a></div>
            <span class="ov-pcap" id="ovAttentionCap">checking sources…</span>
          </div>
          <div class="ov-pbody" id="ovAttention">${skeletonRows(2)}</div></section>
      </div>
    </div>`;
  }

  // ── data ────────────────────────────────────────────────────
  async function load(opts = {}) {
    // A route change during the 60s refresh must not strand the shell in a
    // loading state: join the in-flight read instead of dropping the request.
    if (_loadPromise) return _loadPromise;
    loading = true;
    const quiet = !!opts.quiet;
    _loadPromise = (async () => {
    try {
      let analyticsDown = false;
      const hadAnalytics = !!WOS.Store.analytics();
      if (!hadAnalytics || Date.now() - lastAnalyticsAt > 300000) {
        try { await WOS.Store.loadAnalytics(); lastAnalyticsAt = Date.now(); }
        catch (e) { if (!hadAnalytics) analyticsDown = true; }
      }
      a = WOS.Store.analytics() || {};
      let failures = 0;
      const fail = () => { failures++; return null; };
      const [st, fv, rc, hi, se] = await Promise.all([
        fetch('./api/sources/status').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(fail),
        fetch('./api/analytics?hours=' + flowH).then(r => { if (!r.ok) throw 0; return r.json(); }).catch(fail),
        fetch('./api/search?limit=8').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(fail),
        fetch('./api/highlights?limit=8').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(fail),
        fetch('./api/semantic?hours=720').then(r => { if (!r.ok) throw 0; return r.json(); }).catch(fail),
      ]);
      if (st) status = st;
      if (fv) flowVolume = fv.volume || null;
      if (rc) recent = (rc && rc.items) || [];
      if (hi) highlights = (hi && hi.items) || [];
      if (se) semantic = se;
      lastLoadAt = Date.now();
      if (failures === 5 && !quiet) WOS.toast('Dashboard data unavailable — server unreachable');

      drawAsOf();
      drawKpis();
      drawHero();
      if (analyticsDown) {
        drawAnalyticsDown();
      } else {
        drawCloud();
        drawInsights();
        drawTopicFlow();
      }
      drawFlow();
      drawComposition();
      drawRecent();
      drawHighlights();
      drawSemantic();
      drawAttention();
      updateFreshness();
    } finally {
      loading = false;
      _loadPromise = null;
      // A refresh that outlives the view must not mark the next view ready.
      if (WOS.current === 'dashboard') WOS.setUIState('ready');
    }
    })();
    return _loadPromise;
  }

  // explicit failure state for the analytics panels, with a retry link —
  // never mistake "could not load" for "no data yet"
  function drawAnalyticsDown() {
    const msg = `<div class="empty-inline">analytics unavailable — <a href="#" class="ov-retry">retry</a></div>`;
    ['ovCloud', 'ovInsights', 'ovTopicFlow'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.innerHTML = msg;
    });
    document.querySelectorAll('.ov-retry').forEach(x =>
      x.addEventListener('click', (e) => { e.preventDefault(); load(); }));
  }

  // ── masthead ────────────────────────────────────────────────
  function relFresh() {
    if (!lastLoadAt) return 'reading';
    const s = Math.max(0, Math.round((Date.now() - lastLoadAt) / 1000));
    return s < 10 ? 'just now' : s < 60 ? `${s}s ago` : `${Math.floor(s / 60)}m ago`;
  }

  function updateFreshness() {
    const el = document.getElementById('ovUpdated');
    if (!el) { clearInterval(freshnessTimer); return; }
    const live = document.getElementById('ovLive');
    const state = document.getElementById('ovLiveState');
    if (live) {
      live.classList.toggle('is-paused', paused);
      live.title = paused ? 'auto-refresh paused' : 'auto-refreshes every 60 seconds';
    }
    if (state) state.textContent = paused ? 'Paused' : 'Live';
    el.textContent = relFresh();
    // Freshness lives once, in the masthead; the hero only says it is reading
    // while the first load is in flight.
    const hero = document.getElementById('ovHeroLive');
    const heroWrap = hero && hero.closest('.ov-hero-live');
    if (hero) hero.textContent = lastLoadAt ? '' : 'reading the stream';
    if (heroWrap) heroWrap.hidden = !!lastLoadAt;
  }

  // The figures come from materialised buckets, so they are as of the last
  // write, not "now". Say so instead of implying a live total.
  function drawAsOf() {
    const el = document.getElementById('ovAsOf');
    if (!el) return;
    const c = (a && a.coverage) || {};
    if (!c.last_ms) { el.textContent = 'No materialised coverage yet.'; el.classList.remove('is-stale'); return; }
    const quiet = Date.now() - c.last_ms;
    el.textContent = `${num(c.docs)} observations over ${WOS.view.windowLabel()} · newest ${WOS.view.fmtRel(c.last_ms)}`;
    el.classList.toggle('is-stale', quiet > 24 * 3600000);
  }

  // ── KPI strip ───────────────────────────────────────────────
  function deltaPill(cur, prev) {
    if (!prev) return cur ? { dir: 'up', text: 'new' } : null;
    if (cur === prev) return null;
    const d = Math.round((cur - prev) / prev * 100);
    if (!d) return null;
    return { dir: d > 0 ? 'up' : 'down', text: `${d > 0 ? '↗' : '↘'} ${Math.abs(d)}%` };
  }

  function countUp(el) {
    const target = parseInt(el.dataset.count, 10);
    if (!Number.isFinite(target)) return;
    if (reduced() || target === 0) { el.textContent = num(target); return; }
    const start = performance.now(), dur = 650;
    const step = (now) => {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = num(Math.round(target * e));
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function kpiCard(icon, tint, value, label, sub, opts = {}) {
    return v.stat(icon, tint, value, label, sub, opts);
  }

  function drawKpis() {
    const host = document.getElementById('ovKpis');
    if (!host) return;
    const ready = !!status;
    const t = (ready && status.totals) || { specs: 0, enabled: 0, healthy: 0, degraded: 0, failing: 0, observations_24h: 0 };
    const pct = (n) => t.specs ? Math.round(n / t.specs * 100) : 0;
    const act = (ready && status.activity) || {};
    const dp = ready ? deltaPill(act.total || 0, act.previous_total || 0) : null;
    const bs = toneTotals();
    const tn = bs.pos + bs.neu + bs.neg;
    const p = (n) => tn ? Math.round(n / tn * 100) : 0;
    const lean = !tn ? '—' : (bs.pos > bs.neg ? 'Positive' : bs.neg > bs.pos ? 'Negative' : 'Neutral');
    const toneTone = !tn ? 'ink' : (bs.pos > bs.neg ? 'ok' : bs.neg > bs.pos ? 'bad' : 'ink');

    host.innerHTML =
      kpiCard('database', 'ink', ready ? t.specs : '—', 'Sources',
        ready ? `${num(t.enabled)} enabled` : 'status unavailable') +
      kpiCard('radio', 'ink', ready ? (t.observations_24h || 0) : '—', 'Observed (24h)',
        ready ? 'vs previous 24h' : 'status unavailable', { delta: dp }) +
      kpiCard('heart', 'ok', ready ? t.healthy : '—', 'Healthy',
        ready ? `${pct(t.healthy)}% of ${t.specs}` : 'status unavailable',
        ready ? { bar: { pct: pct(t.healthy), color: 'var(--color-success)' } } : {}) +
      kpiCard('clock', 'warn', ready ? t.degraded : '—', 'Degraded',
        ready ? 'stale beyond 24h' : 'status unavailable',
        ready ? { bar: { pct: pct(t.degraded), color: 'var(--color-warning)' } } : {}) +
      kpiCard('circle-x', 'bad', ready ? t.failing : '—', 'Failing',
        ready ? (t.failing ? 'needs attention' : 'all clear') : 'status unavailable',
        ready ? { bar: { pct: pct(t.failing), color: 'var(--color-danger)' } } : {}) +
      kpiCard('gauge', toneTone, lean, 'Sentiment',
        tn ? `${p(bs.pos)}% pos · ${p(bs.neg)}% neg` : 'no tone signal',
        { tone: { neg: p(bs.neg), neu: p(bs.neu), pos: p(bs.pos),
          title: `${p(bs.neg)}% negative · ${p(bs.neu)}% neutral · ${p(bs.pos)}% positive` } });
    host.querySelectorAll('[data-count]').forEach(countUp);
  }

  // ── hero: the sentence, the field, the trace, the reasons ───
  function heroData() {
    const t = (status && status.totals) || {};
    const tr = (a.trending || [])[0];
    const top = (a.top_terms || [])[0];
    const hot = (a.hot_now || [])[0];
    const bs = toneTotals();
    const tn = bs.pos + bs.neu + bs.neg;
    const p = (n) => tn ? Math.round(n / tn * 100) : 0;
    const lean = !tn ? 'neutral' : (bs.pos > bs.neg ? 'positive' : bs.neg > bs.pos ? 'negative' : 'neutral');
    return { t, tr, top, hot, bs, tn, p, lean };
  }

  function drawHero() {
    const { t, tr, top, hot, bs, tn, p, lean } = heroData();
    const obs24 = t.observations_24h || 0;
    const line = document.getElementById('ovHeroLine');
    const sub = document.getElementById('ovHeroSub');
    if (!line || !sub) return;

    if (!status && !tr && !top) {
      line.textContent = 'The stream is out of reach.';
      sub.textContent = 'The status call did not answer — the next refresh will try again.';
    } else {
      if (tr) line.innerHTML = `<span class="ov-hero-accent">${esc(cap(tr.name))}</span> is the rising thread.`;
      else if (top) line.innerHTML = `<span class="ov-hero-accent">${esc(cap(top.name))}</span> leads the term field.`;
      else if (obs24) line.innerHTML = `<span class="ov-hero-accent">${num(obs24)}</span> observations in the last day.`;
      else line.textContent = 'The stream is quiet.';

      const bits = [];
      if (tr) bits.push(`${num(tr.recent)} mentions in 24h against a baseline of ${num(tr.baseline)} in the prior week`);
      else if (top) bits.push(`${num(top.value)} mentions in the current window`);
      if (obs24) bits.push(`${num(obs24)} observations in the last day`);
      if (t.failing) bits.push(`${t.failing} source${t.failing === 1 ? '' : 's'} failing`);
      else if (t.specs) bits.push(`all ${t.specs} sources healthy`);
      if (tn) bits.push(`tone leans ${lean}`);
      sub.textContent = bits.slice(0, 3).join(' · ') + (bits.length ? '.' : '');
      if (!bits.length) sub.textContent = 'No observations in the last day; the record still holds earlier items.';
    }

    // chips: the terms the field is made of
    const termsHost = document.getElementById('ovTerms');
    if (termsHost) {
      const terms = (a.top_terms || []).slice(0, 6);
      termsHost.innerHTML = terms.length ? terms.map(x =>
        `<button type="button" class="ov-term" data-q="${esc(x.name)}" title="read in context"><span>${esc(x.name)}</span><b>${num(x.value)}</b></button>`).join('') : '';
    }

    // activity trace
    const act = (status && status.activity) || {};
    const vals = sumSeries(act.series);
    const dp = deltaPill(act.total || 0, act.previous_total || 0);
    const activity = document.getElementById('ovHeroActivity');
    if (activity) {
      activity.innerHTML = `<div class="ov-spark">${sparkArea(vals, 320, 48, '#7A1A2A')}</div>
        <div class="ov-spark-meta"><span class="ov-spark-label">Activity · last 24 hours</span>
          ${dp ? `<span class="ov-delta ${dp.dir}">${dp.text}</span>` : ''}
          <span class="ov-spark-n">${num(act.total || 0)} items</span></div>`;
    }

    // why this?
    const why = document.getElementById('ovWhy');
    if (!why) return;
    const reasons = [];
    if (t.failing) reasons.push({ icon: 'alert-triangle', tone: 'bad', text: `${t.failing} of ${t.specs} sources failing — open Sources.`, href: '#sources' });
    if (tr) reasons.push({ icon: 'trending-up', tone: 'ink', text: `${cap(tr.name)} is rising — ${num(tr.recent)} in 24h vs ${num(tr.baseline)} in the prior week.`, q: tr.name });
    if (hot && (!tr || hot.name !== tr.name)) reasons.push({ icon: 'zap', tone: 'ink', text: `${hot.name} is running hot — ${num(hot.value)} items, heat ×${hot.heat}.`, href: '#sources' });
    if (tn) reasons.push({ icon: 'gauge', tone: bs.pos > bs.neg ? 'ok' : bs.neg > bs.pos ? 'bad' : 'ink', text: `Tone leans ${lean} — ${p(bs.pos)}% positive, ${p(bs.neg)}% negative.`, href: '#search' });
    if (!t.failing && t.specs) reasons.push({ icon: 'circle-check', tone: 'ok', text: `All ${t.specs} configured sources healthy.`, href: '#sources' });

    const list = reasons.length
      ? reasons.slice(0, 3).map(r => {
        const body = `<span class="ov-why-ic t-${r.tone}">${WOS.icon(r.icon, 12)}</span><span>${esc(r.text)}</span>`;
        if (r.q) return `<li><a href="#observation" data-q="${esc(r.q)}">${body}</a></li>`;
        if (r.href) return `<li><a href="${r.href}">${body}</a></li>`;
        return `<li><span class="ov-why-plain">${body}</span></li>`;
      }).join('')
      : `<li><span class="ov-why-plain"><span class="ov-why-ic t-ink">${WOS.icon('circle-dot', 12)}</span><span>No surge, failure or tone shift in the current window.</span></span></li>`;
    why.innerHTML = `<h3 class="ov-why-head">Why this?</h3>
      <ul class="ov-why-list">${list}</ul>
      <a class="ov-why-link" href="#observation">Open observations ${WOS.icon('arrow-right', 12)}</a>`;
  }

  function sumSeries(series) {
    const out = [];
    (series || []).forEach(s => (s.data || []).forEach((v, i) => { out[i] = (out[i] || 0) + v; }));
    return out.length ? out : [0, 0];
  }

  // ── word cloud: the field as texture, ranked not random ─────
  function drawCloud() {
    const terms = (a.top_terms || []).slice(0, 50);
    const el = document.getElementById('ovCloud');
    if (!el) return;
    if (!terms.length) { el.innerHTML = empty('no terms yet — the next window will fill this'); return; }
    el.innerHTML = '';
    const ch = mk('ovCloud');
    if (!ch) return;
    ch.setOption({
      animation: false,
      textStyle: { fontFamily: 'Inter, sans-serif' },
      tooltip: { formatter: (p) => `${p.name}: <b>${p.value}</b>` },
      series: [{
        type: 'wordCloud', shape: 'circle', width: '98%', height: '98%',
        sizeRange: [12, 46], rotationRange: [-25, 25], rotationStep: 5,
        gridSize: 4, drawOutOfBound: false, layoutAnimation: false,
        textStyle: { fontFamily: 'Spectral, serif', fontWeight: 500 },
        emphasis: { textStyle: { color: '#7A1A2A' } },
        data: terms.map((t, i) => ({ name: t.name, value: t.value, textStyle: { color: termColor(i) } })),
      }],
    });
    ch.on('click', (p) => { if (p && p.name) WOS.applyFilter({ q: p.name }); });
  }

  // ── topic flow: theme volume over time ───────────────────────
  // Semantic clusters are the preferred reading; when they do not exist yet
  // the top terms per day are the honest fallback, so the card is never blank
  // just because clustering has not been run.
  function topicFlowData() {
    const cv = a.cluster_volume || {};
    const series = (cv.series || []).filter(s => (s.data || []).some(v => v > 0));
    if (series.length) {
      return {
        buckets: cv.buckets || [],
        series: series.map(s => ({ name: s.name, data: s.data, cluster_id: s.cluster_id })),
        kind: 'topics',
      };
    }
    const tv = a.term_volume || {};
    const terms = (tv.series || []).filter(s => (s.data || []).some(v => v > 0));
    if (terms.length) {
      return { buckets: tv.buckets || [], series: terms.map(s => ({ name: s.name, data: s.data })), kind: 'terms' };
    }
    return null;
  }

  function drawTopicFlow() {
    const el = document.getElementById('ovTopicFlow');
    const legend = document.getElementById('ovTopicLegend');
    if (!el) return;
    const data = topicFlowData();
    if (!data) {
      el.innerHTML = empty('no topics yet — run Recompute on Representation → Clusters');
      if (legend) legend.innerHTML = '';
      return;
    }
    el.innerHTML = '';
    const ch = mk('ovTopicFlow');
    if (!ch) return;
    const colors = data.series.map(s => WOS.view.clusterColor(s.cluster_id || s.name));
    const label = (b) => b.length > 10 && b.includes('T') ? b.slice(11, 16) : (b.length === 10 ? b.slice(5) : b);
    ch.setOption({
      textStyle: { fontFamily: 'Inter, sans-serif' },
      color: colors,
      animationDuration: 600,
      grid: { left: 40, right: 12, top: 14, bottom: 26 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#A8854A' } } },
      xAxis: { type: 'category', data: data.buckets.map(label), boundaryGap: false,
        axisTick: { show: false }, axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { hideOverlap: true, fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' } },
      yAxis: { type: 'value', axisLabel: { fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' },
        splitLine: { lineStyle: { color: '#EEEAE0' } } },
      series: data.series.map((s, i) => ({
        name: s.name, type: 'line', smooth: true, symbol: 'circle', showSymbol: false, symbolSize: 4,
        lineStyle: { width: 1.6, color: colors[i] },
        itemStyle: { color: colors[i] },
        areaStyle: { opacity: 0.06, color: colors[i] },
        emphasis: { focus: 'series' },
        data: s.data,
      })),
    });
    if (legend) {
      const note = data.kind === 'topics' ? 'semantic topics' : 'top terms (no clustering yet)';
      legend.innerHTML = data.series.slice(0, 8).map((s, i) => {
        const attr = s.cluster_id
          ? `data-cluster="${esc(s.cluster_id)}"`
          : `data-q="${esc(s.name)}"`;
        return `<button type="button" class="ov-leg" ${attr} title="filter this reading"><i class="ov-lg-dot" style="background:${colors[i]}"></i>${esc(s.name)}</button>`;
      }).join('') + `<span class="ov-flow-note">${note}</span>`;
    }
  }

  // ── key insights: a lead reading and its supports ────────────
  function drawInsights() {
    const host = document.getElementById('ovInsights');
    if (!host) return;
    const { tr, hot, bs, tn, p, lean } = heroData();
    const vol = (a.volume || {}).total || [];
    const last = vol[vol.length - 1] || 0, prev = vol[vol.length - 2] || 0;
    const vd = prev ? Math.round((last - prev) / prev * 100) : null;

    const lead = tr ? {
      icon: 'sparkles', tone: 'ink', kicker: 'Rising thread', title: cap(tr.name),
      text: `${num(tr.recent)} in the last 24h against a baseline of ${num(tr.baseline)} in the prior week.`,
      pill: tr.baseline ? `×${(tr.recent / Math.max(tr.baseline / 7, 1)).toFixed(1)}` : 'new', q: tr.name,
    } : hot ? {
      icon: 'zap', tone: 'ink', kicker: 'Running hot', title: hot.name || 'A source',
      text: `${num(hot.value)} items in 24h · heat ×${hot.heat}.`,
      pill: `×${hot.heat}`, href: '#sources',
    } : tn ? {
      icon: 'gauge', tone: bs.pos > bs.neg ? 'ok' : bs.neg > bs.pos ? 'bad' : 'ink', kicker: 'Tone', title: cap(lean),
      text: `${p(bs.pos)}% positive vs ${p(bs.neg)}% negative across ${num(tn)} items.`,
      pill: `${p(bs.pos)}% pos`,
    } : null;

    const support = [];
    if (hot && (!lead || lead.kicker !== 'Running hot')) support.push({
      icon: 'zap', tone: 'ink', title: `${cap(hot.name)} is running hot`,
      text: `${num(hot.value)} items in 24h · heat ×${hot.heat}.`, pill: `×${hot.heat}`, href: '#sources',
    });
    if (tn && (!lead || lead.kicker !== 'Tone')) support.push({
      icon: 'gauge', tone: bs.pos > bs.neg ? 'ok' : bs.neg > bs.pos ? 'bad' : 'ink', title: `${cap(lean)} tone`,
      text: `${p(bs.pos)}% positive vs ${p(bs.neg)}% negative across ${num(tn)} items.`, pill: `${p(bs.pos)}% pos`,
    });
    if (vd !== null) support.push({
      icon: 'activity', tone: 'ink', title: vd >= 0 ? `Volume up ${vd}%` : `Volume down ${Math.abs(vd)}%`,
      text: `${num(last)} observations in the latest bucket vs ${num(prev)} before.`, pill: `${vd >= 0 ? '↗' : '↘'} ${Math.abs(vd)}%`,
    });

    if (!lead && !support.length) { host.innerHTML = empty(); return; }
    host.innerHTML = (lead ? insightHtml(lead, true) : '') + support.slice(0, 3).map(s => insightHtml(s, false)).join('');
  }

  function insightHtml(c, lead) {
    const cls = lead ? 'ov-lead' : 'ov-insight';
    const iconCls = lead ? 'ov-lead-ic' : 'ov-insight-ic';
    const mainCls = lead ? 'ov-lead-main' : 'ov-insight-main';
    const titleCls = lead ? 'ov-lead-t' : 'ov-insight-t';
    const textCls = lead ? 'ov-lead-x' : 'ov-insight-x';
    const pillCls = lead ? 'ov-lead-pill' : 'ov-insight-pill';
    const inner = `<span class="${iconCls} t-${c.tone}">${WOS.icon(c.icon, lead ? 16 : 14)}</span>
      <span class="${mainCls}">
        ${lead && c.kicker ? `<span class="ov-lead-kicker">${esc(c.kicker)}</span>` : ''}
        <span class="${titleCls}">${esc(c.title)}</span>
        <span class="${textCls}">${esc(c.text)}</span>
      </span>
      <span class="${pillCls} ${c.tone === 'bad' ? 'is-bad' : c.tone === 'ok' ? 'is-ok' : ''}">${esc(c.pill)}</span>`;
    if (c.q) return `<a class="${cls}" href="#observation" data-q="${esc(c.q)}">${inner}</a>`;
    if (c.href) return `<a class="${cls}" href="${c.href}">${inner}</a>`;
    return `<div class="${cls}">${inner}</div>`;
  }

  // ── observation flow (stacked by source) ─────────────────────
  // Analytics already aggregates the full window (hour or day buckets), so
  // the chart never depends on a 1,000-row search page to look complete.
  function flowData() {
    const vol = flowVolume || {};
    const buckets = (vol.buckets || []).map(b =>
      b.includes('T') ? b.slice(11, 13) + ':00' : b.slice(5));
    const ranked = (vol.series || []).map(s => ({
      name: s.name || '?', data: s.data || [],
    })).sort((x, y) =>
      y.data.reduce((m, n) => m + n, 0) - x.data.reduce((m, n) => m + n, 0));
    const top = ranked.slice(0, 6);
    const rest = ranked.slice(6);
    const series = top.map(s => ({ name: s.name, data: s.data }));
    if (rest.length) {
      const data = new Array(buckets.length).fill(0);
      rest.forEach(s => s.data.forEach((v, i) => { data[i] += v; }));
      series.push({ name: 'other', data });
    }
    return { buckets, series };
  }

  function drawFlow() {
    const el = document.getElementById('ovFlow');
    if (!el) return;
    if (!flowVolume || !(flowVolume.series || []).length) { el.innerHTML = empty('no observations in this window'); return; }
    el.innerHTML = '';
    const ch = mk('ovFlow');
    if (!ch) return;
    const { buckets, series } = flowData();
    const colors = series.map(s => s.name === 'other' ? '#8C877B' : WOS.view.sourceColor(s.name));
    ch.setOption({
      textStyle: { fontFamily: 'Inter, sans-serif' },
      color: colors,
      animationDuration: 600,
      grid: { left: 40, right: 12, top: 14, bottom: 26 },
      tooltip: { trigger: 'axis', axisPointer: { type: 'cross', lineStyle: { color: '#A8854A' } } },
      xAxis: { type: 'category', data: buckets, boundaryGap: false,
        axisTick: { show: false }, axisLine: { lineStyle: { color: '#C9C4B8' } },
        axisLabel: { hideOverlap: true, fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' } },
      yAxis: { type: 'value', axisLabel: { fontFamily: 'DM Mono', fontSize: 11, color: '#6B665B' },
        splitLine: { lineStyle: { color: '#EEEAE0' } } },
      series: series.map((s, i) => ({
        name: s.name, type: 'line', stack: 'ov', smooth: true, symbol: 'none',
        areaStyle: { opacity: 0.38, color: colors[i] },
        lineStyle: { width: 1, color: colors[i] },
        emphasis: { focus: 'series' },
        data: s.data,
      })),
    });
    const legend = document.getElementById('ovFlowLegend');
    if (legend) {
      const totals = series.map(s => s.data.reduce((x, y) => x + y, 0));
      legend.innerHTML = series.map((s, i) => {
        const inner = `<i class="ov-lg-dot" style="background:${colors[i]}"></i>${esc(s.name)} <b>${num(totals[i])}</b>`;
        return s.name === 'other'
          ? `<span class="ov-leg is-static">${inner}</span>`
          : `<button type="button" class="ov-leg" data-source="${esc(s.name)}" title="filter this source">${inner}</button>`;
      }).join('');
    }
  }

  // ── source composition: a share list, not another donut ─────
  function drawComposition() {
    const totalEl = document.getElementById('ovCompTotal');
    const list = document.getElementById('ovCompList');
    if (!totalEl || !list) return;
    const types = (status && status.per_type) || [];
    const use24 = types.some(t => (t.observations_24h || 0) > 0);
    let rows = types.map(t => ({
      type: t.type,
      n: use24 ? (t.observations_24h || 0) : (t.observations || 0),
      specs: t.specs || 0,
    })).filter(r => r.n > 0).sort((x, y) => y.n - x.n);
    const total = rows.reduce((s, r) => s + r.n, 0);
    totalEl.innerHTML = `<b>${num(total)}</b> observations <span>· ${use24 ? 'last 24h' : 'all time'}</span>`;
    if (!total) { list.innerHTML = empty('no observations in this window'); return; }
    if (rows.length > 7) {
      const rest = rows.slice(7);
      rows = rows.slice(0, 7).concat([{
        type: 'other', n: rest.reduce((s, r) => s + r.n, 0), specs: rest.reduce((s, r) => s + r.specs, 0),
      }]);
    }
    list.innerHTML = rows.map(r => {
      const pct = Math.round(r.n / total * 100);
      const color = r.type === 'other' ? '#8C877B' : WOS.view.sourceColor(r.type);
      const inner = `<span class="ov-comp-top"><i class="ov-comp-dot" style="background:${color}"></i>
          <span class="ov-comp-name">${esc(r.type)}</span><b>${num(r.n)}</b><span class="ov-comp-pct">${pct}%</span></span>
        <span class="ov-comp-track"><i style="width:${pct}%;background:${color}"></i></span>`;
      return r.type === 'other'
        ? `<div class="ov-comp-row is-static" title="${r.specs} sources · ${num(r.n)} observations">${inner}</div>`
        : `<button type="button" class="ov-comp-row" data-source="${esc(r.type)}" title="${r.specs} sources · ${num(r.n)} observations · filter">${inner}</button>`;
    }).join('') + `<div class="ov-comp-note">Family is the adapter type. Click a family to filter the stream.</div>`;
  }

  // ── semantic space (compact view of the representative sample) ─
  function drawSemantic() {
    const host = document.getElementById('ovSemantic');
    if (!host) return;
    const s = semantic;
    if (!s || !(s.points || []).length) {
      host.innerHTML = empty('no semantic map yet — open the atlas');
      const cap = document.getElementById('ovSemCap');
      if (cap) cap.textContent = 'not computed';
      return;
    }
    const meta = s.meta || {};
    const cap = document.getElementById('ovSemCap');
    if (cap) {
      cap.textContent = meta.points_total
        ? `${meta.points_shown} of ${meta.points_total} observations`
        : 'representative sample';
    }
    host.innerHTML = '';
    const ch = mk('ovSemantic');
    if (!ch) return;
    const clusters = s.clusters || [];
    const idx = {};
    clusters.forEach((c, i) => { idx[c.cluster_id] = i; });
    const colors = clusters.map(c => WOS.view.clusterColor(c.cluster_id));
    const col = (i) => colors[i] || '#7A1A2A';
    const hulls = clusters.map(c => c.hull || []);
    ch.setOption({
      animation: false,
      textStyle: { fontFamily: 'Inter, sans-serif' },
      grid: { left: 8, right: 8, top: 8, bottom: 8 },
      tooltip: {
        trigger: 'item',
        formatter: (p) => p.seriesIndex === 1
          ? `<b>${esc(p.data.lbl || '')}</b><br>${esc(p.data.ttl || '')}` : '',
      },
      xAxis: { type: 'value', min: -1.05, max: 1.05, show: false },
      yAxis: { type: 'value', min: -1.05, max: 1.05, show: false },
      series: [
        {
          type: 'custom', silent: true, z: 0, coordinateSystem: 'cartesian2d',
          data: hulls.map((_h, i) => i),
          renderItem: (params, api) => {
            const hull = hulls[params.dataIndex] || [];
            if (hull.length < 3) return null;
            const pts = hull.map(([x, y]) => api.coord([x, y]));
            return {
              type: 'polygon', shape: { points: pts },
              style: { fill: col(params.dataIndex) + '20', stroke: col(params.dataIndex), lineWidth: 1, opacity: 1 },
            };
          },
        },
        {
          type: 'scatter', z: 2, symbolSize: 3,
          itemStyle: { opacity: 0.75 },
          data: s.points.map(p => ({
            value: [p.x, p.y], itemStyle: { color: col(idx[p.c] || 0) },
            lbl: (clusters[idx[p.c]] || {}).label || p.c, ttl: p.t || '', cid: p.c,
          })),
        },
      ],
    });
    ch.on('click', (p) => { if (p.seriesIndex === 1 && p.data && p.data.cid) WOS.applyFilter({ cluster: p.data.cid }); });
    const legend = document.getElementById('ovSemLegend');
    if (legend) {
      legend.innerHTML = clusters.slice(0, 6).map(c =>
        `<button type="button" class="ov-leg" data-cluster="${esc(c.cluster_id)}" title="filter this region">
          <i class="ov-lg-dot" style="background:${WOS.view.clusterColor(c.cluster_id)}"></i>${esc(c.label)}
          ${Number.isFinite(c.count) ? `<b>${num(c.count)}</b>` : ''}</button>`).join('')
        + `<span class="ov-flow-note">${meta.points_total ? `${num(meta.points_shown)} of ${num(meta.points_total)}` : 'sample'}</span>`;
    }
  }

  // ── tone lean (a header indicator, not a card) ───────────────
  function toneTotals() {
    return Object.values(((a.tone || {}).by_source) || {}).reduce(
      (s, b) => { s.pos += b.pos || 0; s.neu += b.neu || 0; s.neg += b.neg || 0; return s; },
      { pos: 0, neu: 0, neg: 0 });
  }

  // ── feeds: newest and highlighted ───────────────────────────
  // A tail, explicitly: the newest items regardless of the page window
  // (the header says so). One line each, with the author — a 300px column
  // has no room for a repeated source pill.
  function feedItem(o, withUnflag) {
    const title = (o.title || o.body || '').replace(/\s+/g, ' ').trim();
    const short = esc(title.length > 140 ? title.slice(0, 140) + '…' : title) || 'Untitled';
    const open = WOS.webUrl(o.open_url || o.native_url || '');
    const link = open
      ? `<a class="ov-feed-x" href="${esc(open)}" target="_blank" rel="noopener" title="${esc(title)}">${short}</a>`
      : `<span class="ov-feed-x" title="${esc(title)}">${short}</span>`;
    return `<div class="ov-feed-item">
      <span class="src-feed-dot" style="background:${WOS.view.sourceColor(o.source)}"></span>
      <div class="ov-feed-main">
        ${withUnflag
          ? `<div class="ov-feed-row">${link}<button type="button" class="ov-unflag" data-unflag="${esc(o.id)}" title="Remove highlight" aria-label="Remove highlight">${WOS.icon('flag', 12)}</button></div>`
          : link}
        <div class="ov-feed-meta">
          <span class="ov-feed-src">${esc(o.source || '?')}</span>
          ${o.author ? `<span class="ov-feed-author">${esc(o.author)}</span>` : ''}
          <span class="ov-feed-t">${WOS.view.fmtRel(WOS.view.when(o))}</span>
        </div>
      </div>
    </div>`;
  }

  function drawRecent() {
    const host = document.getElementById('ovRecent');
    if (!host) return;
    if (!recent.length) { host.innerHTML = empty('nothing collected yet'); return; }
    host.innerHTML = recent.map(o => feedItem(o, false)).join('');
  }

  function drawHighlights() {
    const host = document.getElementById('ovHighlight');
    const cap = document.getElementById('ovHighlightCap');
    if (cap) cap.textContent = `${highlights.length} flagged · newest first`;
    if (!host) return;
    if (!highlights.length) {
      host.innerHTML = '<div class="empty-inline">nothing flagged yet — open an observation and tap the flag.</div>';
      return;
    }
    host.innerHTML = highlights.map(o => feedItem(o, true)).join('');
  }

  // ── needs attention: the operational queue ──────────────────
  function drawAttention() {
    const host = document.getElementById('ovAttention');
    const capEl = document.getElementById('ovAttentionCap');
    if (!host) return;
    if (!status) {
      host.innerHTML = empty('source status unavailable');
      if (capEl) capEl.textContent = 'unavailable';
      return;
    }
    const rank = { failing: 0, degraded: 1, pending: 2 };
    const issues = (status.sources || [])
      .filter(s => s.health !== 'healthy')
      .sort((x, y) => (rank[x.health] ?? 9) - (rank[y.health] ?? 9)
        || (y.error_count || 0) - (x.error_count || 0));
    if (capEl) capEl.textContent = issues.length ? `${issues.length} flagged` : 'all clear';
    if (!issues.length) {
      host.innerHTML = `<div class="ov-clear"><span class="ov-clear-ic">${WOS.icon('circle-check', 16)}</span>
        <div><b>No source is failing or stale.</b><span>The poller has a clean record across ${status.totals.specs} sources.</span></div></div>`;
      return;
    }
    const items = issues.slice(0, 8).map(s => {
      const err = (s.last_error || '').replace(/\s+/g, ' ').trim();
      const detail = s.health === 'failing'
        ? `${err ? 'error: ' + err : 'last poll failed'}${s.error_count ? ` · ${s.error_count}×` : ''}`
        : s.health === 'pending'
          ? `never fetched${s.next_due_ms ? ` · due ${WOS.view.fmtIn(s.next_due_ms)}` : ''}`
          : `last read ${WOS.view.fmtRel(s.last_fetched_ms)}`;
      const icon = s.health === 'failing' ? 'circle-x' : s.health === 'degraded' ? 'clock' : 'radio';
      return `<a class="ov-issue q-${esc(s.health)}" href="#sources" title="${esc(err || detail)}">
        <span class="ov-issue-ic">${WOS.icon(icon, 16)}</span>
        <span class="ov-issue-body">
          <span class="ov-issue-title">${esc(s.source || '?')} <em>${esc(s.health)}</em></span>
          <span class="ov-issue-sub">${esc(s.query || s.id || 'no query')}</span>
          <span class="ov-issue-sub ov-issue-detail">${esc(detail)}</span>
        </span>
      </a>`;
    }).join('');
    host.innerHTML = `<div class="ov-issues">${items}</div>`
      + (issues.length > 8 ? `<div class="ov-issue-more">and ${issues.length - 8} more →</div>` : '');
  }

  // ── lifecycle ───────────────────────────────────────────────
  function startTimers() {
    clearInterval(refreshTimer);
    clearInterval(freshnessTimer);
    freshnessTimer = setInterval(updateFreshness, 10000);
    refreshTimer = setInterval(() => {
      if (!document.getElementById('ovKpis')) {
        clearInterval(refreshTimer);
        clearInterval(freshnessTimer);
        return;
      }
      if (!paused && !document.hidden) load({ quiet: true });
    }, 60000);
  }

  function afterRender() {
    const pauseBtn = document.getElementById('ovPause');
    if (pauseBtn) pauseBtn.addEventListener('click', () => {
      paused = !paused;
      pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
      const title = paused ? 'Resume auto-refresh' : 'Pause auto-refresh';
      pauseBtn.title = title;
      pauseBtn.setAttribute('aria-label', title);
      pauseBtn.innerHTML = `${WOS.icon(paused ? 'play' : 'pause', 12)}<span>${paused ? 'Resume' : 'Pause'}</span>`;
      updateFreshness();
      WOS.toast(paused ? 'Auto-refresh paused' : 'Auto-refresh resumed');
    });
    document.getElementById('ovFlowSeg')?.querySelectorAll('button').forEach(b =>
      b.addEventListener('click', () => {
        if (flowH === parseInt(b.dataset.h, 10)) return;
        flowH = parseInt(b.dataset.h, 10);
        document.querySelectorAll('#ovFlowSeg .seg-btn').forEach(x => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        fetch('./api/analytics?hours=' + flowH).then(r => { if (!r.ok) throw 0; return r.json(); })
          .then(j => { flowVolume = j.volume || null; drawFlow(); })
          .catch(() => { WOS.toast('Could not refresh flow data'); });
      }));

    document.getElementById('ovHighlight')?.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-unflag]');
      if (!b) return;
      e.preventDefault();
      try {
        await WOS.Store.setHighlighted(b.dataset.unflag, false);
        highlights = highlights.filter(o => o.id !== b.dataset.unflag);
        drawHighlights();
        WOS.toast('Highlight removed');
      } catch {
        WOS.toast('Could not update highlight');
      }
    });

    // one delegated filter bus for every clickable reading
    const page = document.querySelector('.ov-page');
    if (page) page.addEventListener('click', (e) => {
      const q = e.target.closest('[data-q]');
      if (q) { e.preventDefault(); WOS.applyFilter({ q: q.dataset.q }); return; }
      const cl = e.target.closest('[data-cluster]');
      if (cl) { e.preventDefault(); WOS.applyFilter({ cluster: cl.dataset.cluster }); return; }
      const src = e.target.closest('[data-source]');
      if (src) { e.preventDefault(); WOS.applyFilter({ source: src.dataset.source }); }
    });

    if (!WOS._ovResize) {
      WOS._ovResize = true;
      window.addEventListener('resize', () => Object.values(charts).forEach(c => { try { c.resize(); } catch {} }));
    }
    if (!WOS._ovVisBound) {
      WOS._ovVisBound = true;
      document.addEventListener('visibilitychange', () => {
        if (!paused && !document.hidden && document.getElementById('ovKpis') && Date.now() - lastLoadAt > 60000) load({ quiet: true });
      });
    }

    updateFreshness();
    startTimers();
    load();
  }

  // Called by the router when the chart library lands after the shell. Data
  // may not have arrived yet; in that case load() draws the charts itself.
  function chartsReady() {
    if (!lastLoadAt) return;
    drawCloud();
    drawTopicFlow();
    drawFlow();
    drawSemantic();
  }

  return { render, afterRender, chartsReady };
})();
