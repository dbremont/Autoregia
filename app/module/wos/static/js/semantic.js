/* ════════════════════════════════════════════════════════════
   WOS Semantic Embedding — the whole-corpus atlas.

   One snapshot (``/api/semantic``) holds every observation projected
   into a shared 2-D plane by the batch job. This view never computes
   embeddings: it clips the snapshot to 7d/30d/90d/1y, draws the map,
   ranks the regions, and shows composition over time.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Semantic = (() => {
  const v = WOS.view;
  const RANGES = [
    { h: 168, label: '7d' }, { h: 720, label: '30d' },
    { h: 2160, label: '90d' }, { h: 8760, label: '1y' },
  ];
  const esc = (s) => WOS.esc(s);
  const color = (key) => WOS.view.clusterColor(key);
  let hours = 720, data = null, _charts = {}, _busy = false;

  const el = (id) => document.getElementById(id);
  const empty = (msg) => `<div class="empty-state sem-empty"><h3>No semantic map yet</h3><p>${esc(msg)}</p>
    <button type="button" class="btn btn-primary btn-sm sem-recompute-empty">${WOS.icon('refresh', 14)} Compute embeddings</button></div>`;

  function spark(values, c) {
    if (!values || values.length < 2) values = [0, 0];
    const w = 64, h = 20, max = Math.max(...values, 1), step = w / (values.length - 1);
    const pts = values.map((y, i) => `${(i * step).toFixed(1)},${(h - 2 - (y / max) * (h - 4)).toFixed(1)}`).join(' ');
    return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="1.5"/></svg>`;
  }

  const growthHtml = (g) => {
    if (!hours) return '';
    if (!g) return '<small>flat</small>';
    const up = g > 0;
    return `<small class="${up ? 'up' : 'down'}">${up ? '↑' : '↓'} ${Math.abs(g)}%</small>`;
  };

  function chart(id, option) {
    const host = el(id);
    if (!host || !window.echarts) return;
    if (_charts[id]) { try { _charts[id].dispose(); } catch {} delete _charts[id]; }
    _charts[id] = echarts.init(host, null, { renderer: 'canvas' });
    _charts[id].setOption(option);
  }

  // ── shell ────────────────────────────────────────────────────
  function render() {
    const seg = `<div class="seg" id="semRange">${RANGES.map(r =>
      `<button class="seg-btn${r.h === hours ? ' active' : ''}" data-h="${r.h}">${r.label}</button>`).join('')}</div>`;
    return `<div class="sem-page animate-in">
      ${v.quote('<strong>What shape does the corpus take?</strong> Explore the semantic structure and evolution of observed information. The atlas is a projection of the whole corpus, not a search result.')}
      ${v.toolbar(`${seg}
        <button type="button" class="btn btn-primary btn-sm" id="semRecompute">${WOS.icon('refresh', 14)} Recompute</button>`)}
      <div class="ov-provenance" id="semProvenance"></div>
      <div class="sem-grid">
        <section class="panel ov-panel sem-space">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Semantic Space</span></div>
            <span class="ov-pcap" id="semMapCap">2-D projection of observation embeddings</span></div>
          <div class="ov-pbody"><div id="semMap" class="sem-map"></div></div>
        </section>
        <section class="panel ov-panel sem-regions">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Topic Clusters</span></div>
            <span class="ov-pcap" id="semRegionCap">regions in the map</span></div>
          <div class="ov-pbody"><div id="semRegions">${empty('compute the atlas to see the regions')}</div></div>
        </section>
        <section class="panel ov-panel sem-evo">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Topic Evolution</span></div>
            <span class="ov-pcap">semantic composition over time</span></div>
          <div class="ov-pbody"><div id="semEvolution" class="sem-evo-chart"></div></div>
        </section>
        <section class="panel ov-panel sem-insights">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Insights</span></div></div>
          <div class="ov-pbody"><div id="semInsights" class="sem-insight-list"></div></div>
          <div class="ov-pfoot" id="semInsightFoot">atlas reading</div>
        </section>
      </div>
    </div>`;
  }

  // ── map ──────────────────────────────────────────────────────
  function clusterIndex() {
    const idx = {};
    (data.clusters || []).forEach((c, i) => { idx[c.cluster_id] = i; });
    return idx;
  }

  function drawMap() {
    const host = el('semMap');
    if (!host) return;
    if (!data.points.length) { host.innerHTML = empty('nothing in this range'); return; }
    host.innerHTML = '';
    const idx = clusterIndex();
    const hulls = (data.clusters || []).map(c => c.hull || []);
    chart('semMap', {
      animation: false,
      textStyle: { fontFamily: 'Inter, sans-serif' },
      grid: { left: 16, right: 16, top: 16, bottom: 16 },
      tooltip: {
        trigger: 'item',
        formatter: (p) => {
          if (p.seriesIndex === 1) {
            const d = p.data || {};
            return `<b>${esc(d.lbl || '')}</b><br>${esc(d.ttl || '')}<br>${esc(d.src || '')}`;
          }
          if (p.seriesIndex === 2) return `<b>${esc(p.data.lbl || '')}</b><br>${p.data.count} observations`;
          return '';
        },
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
            const c = (data.clusters || [])[params.dataIndex] || {};
            return {
              type: 'polygon', shape: { points: pts },
              style: { fill: color(c.cluster_id) + '24', stroke: color(c.cluster_id),
                lineWidth: 1.2, opacity: 1 },
            };
          },
        },
        {
          type: 'scatter', z: 2, symbolSize: 4,
          itemStyle: { opacity: 0.75 },
          data: data.points.map(p => ({
            value: [p.x, p.y], itemStyle: { color: color(p.c) },
            lbl: (data.clusters[idx[p.c]] || {}).label || p.c,
            ttl: p.t || '(untitled)', src: p.s || '',
          })),
        },
        {
          type: 'scatter', z: 3, symbolSize: 0, labelLayout: { hideOverlap: true },
          data: (data.clusters || []).map((c) => ({
            value: c.centroid || [0, 0], lbl: c.label, count: c.count,
            itemStyle: { color: color(c.cluster_id) },
            label: { show: false },
            emphasis: { label: { show: true, position: 'top', formatter: c.label,
              color: color(c.cluster_id), fontFamily: 'Inter, sans-serif', fontSize: 11, fontWeight: 600 } },
          })),
        },
      ],
    });
  }

  // ── region ranking ───────────────────────────────────────────
  function drawRegions() {
    const host = el('semRegions');
    if (!host) return;
    if (!(data.clusters || []).length) { host.innerHTML = empty('nothing in this range'); return; }
    host.innerHTML = data.clusters.map((c) => `
      <button type="button" class="sem-region" data-cluster="${esc(c.cluster_id)}">
        <i class="sem-dot" style="background:${color(c.cluster_id)}"></i>
        <span class="sem-region-main"><b>${esc(c.label)}</b><small>${esc(c.description)}</small></span>
        <span class="sem-region-n"><b>${c.count}</b>${growthHtml(c.growth)}</span>
      </button>`).join('');
    host.querySelectorAll('[data-cluster]').forEach(b =>
      b.addEventListener('click', () => WOS.applyFilter({ cluster: b.dataset.cluster })));
  }

  // ── evolution + insights ─────────────────────────────────────
  function drawEvolution() {
    const host = el('semEvolution');
    if (!host) return;
    const evo = data.evolution || { buckets: [], series: [] };
    if (!(evo.series || []).length) { host.innerHTML = empty('nothing in this range'); return; }
    host.innerHTML = '';
    WOS.Charts.stackedArea('semEvolution', evo.buckets,
      evo.series.map((s, i) => ({ ...s, color: color(s.cluster_id || s.name || i) })),
      { yName: '%', zoomStart: 0, zoomEnd: 100 });
  }

  function drawInsights() {
    const host = el('semInsights');
    if (!host) return;
    const rows = data.insights || [];
    host.innerHTML = rows.length ? rows.map(r =>
      `<div class="sem-insight">
        <span class="sem-insight-ic">${WOS.icon(r.icon || 'circle-dot', 16)}</span>
        <div><div class="sem-insight-t">${esc(r.title)}</div><div class="sem-insight-x">${esc(r.text)}</div></div>
      </div>`).join('') : '<div class="empty-inline">no insights yet</div>';
  }

  // ── data ─────────────────────────────────────────────────────
  async function load() {
    const regionHost = el('semRegions');
    if (regionHost && !data) regionHost.innerHTML = '<div class="empty-inline">reading the atlas…</div>';
    try {
      const r = await fetch(`./api/semantic?hours=${hours}`);
      if (!r.ok) throw new Error(r.status);
      data = await r.json();
      data.points = data.points || [];
      data.clusters = data.clusters || [];
    } catch (e) {
      data = null;
      if (regionHost) regionHost.innerHTML = empty('the atlas could not be read — server unreachable');
      return;
    }
    const meta = data.meta || {};
    const cap = el('semMapCap');
    if (cap) {
      cap.textContent = meta.k
        ? `representative sample · ${(meta.points_shown || data.points.length).toLocaleString()} of ${(meta.points_total || (data.coverage && data.coverage.docs) || 0).toLocaleString()} observations · ${meta.projection} · ${meta.k} regions`
        : '2-D projection of observation embeddings';
    }
    const rc = el('semRegionCap');
    if (rc) rc.textContent = meta.k ? `${meta.k} regions · ${meta.backend}` : 'regions in the map';
    const foot = el('semInsightFoot');
    if (foot) foot.textContent = meta.k
      ? `${meta.k} regions · ${(meta.points_shown || data.points.length).toLocaleString()} of ${(meta.points_total || 0).toLocaleString()} observations`
      : 'atlas reading';
    drawProvenance(meta, data.coverage || {});

    if (!data.points.length) {
      if (regionHost) regionHost.innerHTML = empty(meta.reason || 'compute the atlas, or widen the range');
      const map = el('semMap'); if (map) map.innerHTML = empty(meta.reason || 'no embeddings yet');
      const evo = el('semEvolution'); if (evo) evo.innerHTML = '';
      drawInsights();
      bindEmptyButton();
      return;
    }
    drawMap(); drawRegions(); drawEvolution(); drawInsights();
  }

  function drawProvenance(meta, coverage){
    const host = el('semProvenance');
    if (!host) return;
    const n = meta.n != null ? Number(meta.n) : (coverage.docs != null ? Number(coverage.docs) : null);
    const updated = meta.updated_at_ms ? WOS.view.fmtRel(meta.updated_at_ms) : null;
    const range = RANGES.find(r => r.h === hours)?.label || 'all';
    const shown = meta.points_shown != null ? Number(meta.points_shown).toLocaleString() : null;
    const inView = meta.points_total != null ? Number(meta.points_total).toLocaleString() : null;
    const bits = ['computed from all observations'];
    if (n != null) bits.push(`${n.toLocaleString()} observations`);
    if (updated) bits.push(`atlas updated ${updated}`);
    bits.push(`view ${range}`);
    if (shown && inView) bits.push(`${shown} of ${inView} points shown`);
    if (meta.backend) bits.push(meta.backend);
    host.innerHTML = `<span>${bits.map(esc).join(' · ')}</span>
      <a href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">CTES journal →</a>`;
  }

  function bindEmptyButton() {
    document.querySelectorAll('.sem-recompute-empty').forEach(b =>
      b.addEventListener('click', recompute));
  }

  async function recompute() {
    if (_busy) return;
    _busy = true;
    const btn = el('semRecompute');
    if (btn) { btn.disabled = true; btn.textContent = 'Queueing…'; }
    try {
      const r = await fetch('./api/semantic/recompute', { method: 'POST' });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || r.status);
      if (!j.task) throw new Error('CTES did not return a task');
      WOS.toast('Semantic atlas queued in CTES');
      const done = await WOS.Store.watchJob(j.task.id, t => {
        if (btn) btn.textContent = t.state === 'running' ? 'Running in CTES…' : 'Queued in CTES…';
      });
      if (done.state !== 'completed') throw new Error(done.error || done.state);
      WOS.toast('Atlas updated');
      data = null;
      await load();
    } catch (e) {
      WOS.toast('Embedding failed: ' + e.message);
    } finally {
      _busy = false;
      if (btn) { btn.disabled = false; btn.innerHTML = WOS.icon('refresh', 14) + ' Recompute'; }
    }
  }

  // ── lifecycle ────────────────────────────────────────────────
  function afterRender() {
    el('semRange')?.querySelectorAll('button').forEach(b =>
      b.addEventListener('click', () => {
        const h = parseInt(b.dataset.h, 10);
        if (h === hours) return;
        hours = h;
        el('semRange').querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('active', x === b));
        load();
      }));
    el('semRecompute')?.addEventListener('click', recompute);
    if (!WOS._semResize) {
      WOS._semResize = true;
      window.addEventListener('resize', () => Object.values(_charts).forEach(c => { try { c.resize(); } catch {} }));
    }
    load();
  }

  return { render, afterRender };
})();
