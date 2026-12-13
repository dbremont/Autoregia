/* ════════════════════════════════════════════════════════════
   WOS Topic — the union of the semantic atlas and the cluster
   reading. One view answers one question: what is the corpus
   about, and how does it group?

   Left: the whole-corpus atlas (a batch projection, never computed
   here). Right: the regions it recovers. Selecting a region opens
   the topic profile — characteristic terms, samples and source
   share — and centroid similarity closes the page. Structure only:
   how topics change over time belongs to the Dynamics family.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Topic = (() => {
  const v = WOS.view;
  const RANGES = [
    { h: 168, label: '7d' }, { h: 720, label: '30d' },
    { h: 2160, label: '90d' }, { h: 8760, label: '1y' },
  ];
  const esc = (s) => WOS.esc(s);
  const color = (key) => WOS.view.clusterColor(key);
  let hours = 720, data = null, selected = null, _charts = {}, _busy = false;

  const el = (id) => document.getElementById(id);
  const empty = (msg) => `<div class="empty-state sem-empty"><h3>No semantic map yet</h3><p>${esc(msg)}</p>
    <button type="button" class="btn btn-primary btn-sm sem-recompute-empty">${WOS.icon('refresh', 14)} Compute topics</button></div>`;

  const byCount = (a) => ((a.clusters && a.clusters.clusters) || [])
    .slice().sort((x, y) => (y.count || 0) - (x.count || 0));

  function chart(id, option) {
    const host = el(id);
    if (!host || !window.echarts) return;
    if (_charts[id]) { try { _charts[id].dispose(); } catch {} delete _charts[id]; }
    _charts[id] = echarts.init(host, null, { renderer: 'canvas' });
    _charts[id].setOption(option);
  }

  const growthHtml = (g) => {
    if (!hours) return '';
    if (!g) return '<small>flat</small>';
    const up = g > 0;
    return `<small class="${up ? 'up' : 'down'}">${up ? '↑' : '↓'} ${Math.abs(g)}%</small>`;
  };

  // ── shell ────────────────────────────────────────────────────
  function render() {
    const seg = `<div class="seg" id="semRange">${RANGES.map(r =>
      `<button class="seg-btn${r.h === hours ? ' active' : ''}" data-h="${r.h}">${r.label}</button>`).join('')}</div>`;
    return `<div class="sem-page animate-in">
      ${v.quote('<strong>What is the corpus about, and how does it group?</strong> The atlas is a projection of the whole corpus, not a search result; the regions are the topics it recovers.')}
      ${v.toolbar(`${seg}
        <button type="button" class="btn btn-primary btn-sm" id="semRecompute">${WOS.icon('refresh', 14)} Recompute</button>`)}
      <div class="ov-provenance" id="semProvenance"></div>
      <div class="ov-stats is-ledger animate-in" id="topicStats"></div>
      <div class="sem-grid">
        <section class="panel ov-panel sem-space">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Semantic Space</span></div>
            <span class="ov-pcap" id="semMapCap">2-D projection of observation embeddings</span></div>
          <div class="ov-pbody"><div id="semMap" class="sem-map"></div></div>
        </section>
        <section class="panel ov-panel sem-regions">
          <div class="ov-phead"><div class="ov-phead-top"><span class="ov-ptitle">Topics</span></div>
            <span class="ov-pcap" id="semRegionCap">regions in the map</span></div>
          <div class="ov-pbody"><div id="semRegions">${empty('compute the atlas to see the topics')}</div></div>
        </section>
      </div>
      ${v.panel({
        title: '<span id="topicProfileTitle">—</span>',
        cap: '<span id="topicProfileCap">select a topic in the map or the list</span>',
        actions: '<button class="btn btn-secondary btn-sm" id="topicRead" hidden>Read</button>',
        body: '<div id="topicProfileBody" class="cluster-detail"></div>',
        foot: '<span id="topicProfileFoot"></span>',
      })}
      ${v.panel({
        title: 'Similarity', cap: 'centroid cosine · closest pairs',
        body: `<div class="cluster-sim-grid">
          <div id="chartSimilarity" class="ov-chart ov-chart--md"></div>
          <div id="simPairs" style="min-height:120px"></div>
        </div>`,
      })}
    </div>`;
  }

  // ── map ──────────────────────────────────────────────────────
  function clusterIndex() {
    const idx = {};
    ((data && data.clusters) || []).forEach((c, i) => { idx[c.cluster_id] = i; });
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

  // ── topic list — selecting stays here and opens the profile ──
  function drawRegions() {
    const host = el('semRegions');
    if (!host) return;
    if (!(data.clusters || []).length) { host.innerHTML = empty('nothing in this range'); return; }
    host.innerHTML = data.clusters.map((c) => `
      <button type="button" class="sem-region${c.cluster_id === selected ? ' is-active' : ''}" data-cluster="${esc(c.cluster_id)}">
        <i class="sem-dot" style="background:${color(c.cluster_id)}"></i>
        <span class="sem-region-main"><b>${esc(c.label)}</b><small>${esc(c.description)}</small></span>
        <span class="sem-region-n"><b>${c.count}</b>${growthHtml(c.growth)}</span>
      </button>`).join('');
    host.querySelectorAll('[data-cluster]').forEach(b =>
      b.addEventListener('click', () => select(b.dataset.cluster)));
  }

  function syncRegionSelection() {
    document.querySelectorAll('#semRegions .sem-region').forEach(b =>
      b.classList.toggle('is-active', b.dataset.cluster === selected));
  }

  // ── topic profile — evidence for the selected region ─────────
  function select(clusterId) {
    selected = clusterId;
    syncRegionSelection();
    const a = WOS.Store.analytics() || {};
    const cl = byCount(a);
    const sc = cl.find(x => x.cluster_id === clusterId);
    const atlas = (data && data.clusters || []).find(x => x.cluster_id === clusterId) || {};
    const title = el('topicProfileTitle'), cap = el('topicProfileCap');
    const body = el('topicProfileBody'), foot = el('topicProfileFoot');
    const read = el('topicRead');
    if (!title || !body) return;
    title.textContent = sc ? sc.label : (atlas.label || clusterId);
    if (cap) {
      const share = sc && cl.length
        ? ` · ${sc.count || 0} items · ${Math.round((sc.count || 0) / ((cl.reduce((s, x) => s + (x.count || 0), 0)) || 1) * 100)}% of grouped`
        : '';
      cap.textContent = `${clusterId}${share}`;
    }
    const terms = ((sc && sc.top_terms) || []).slice(0, 8).map(t => `<span class="pill gold">${esc(t)}</span>`).join(' ');
    const samples = ((sc && sc.sample) || []).slice(0, 4).map(s => {
      // Old cluster aggregates only carry the canonical URL. A Nitter sample
      // without a resolved open_url is safer with no arrow than a Twitter link.
      const open = WOS.webUrl(s.open_url || ((s.source || '') === 'nitter' ? '' : s.url) || '');
      return `<div class="cluster-detail-sample">
        <span>${esc(s.title || '(no title)')}</span>
        ${open ? `<a class="text-xs" href="${esc(open)}" target="_blank" rel="noopener" aria-label="Open in new tab">↗</a>` : ''}
      </div>`;
    }).join('');
    const sourceRows = Object.entries((sc && sc.sources) || {}).sort((x, y) => y[1] - x[1]).map(([src, n]) =>
      `<div class="cluster-detail-source">
        <span class="src-lg-dot" style="background:${v.sourceColor(src)}"></span>
        <span>${esc(src)}</span><b>${n}</b>
      </div>`).join('');
    body.innerHTML = `
      <div class="cluster-detail-terms">${terms || '<span class="text-xs text-muted">no characteristic terms yet</span>'}</div>
      <div class="cluster-detail-samples">${samples || '<div class="empty-state">no samples captured</div>'}</div>
      <div class="cluster-detail-sources"><span class="eyebrow">sources</span>${sourceRows || '<div class="empty-inline">no source assignments yet</div>'}</div>`;
    if (foot) foot.textContent = atlas.description ? esc(atlas.description) : `${clusterId} · top terms, samples and source share`;
    if (read) { read.hidden = false; read.dataset.cluster = clusterId; }
  }

  // ── similarity — centroid reading for the recovered topics ──
  function drawSimilarity(a) {
    const host = el('chartSimilarity');
    const pairsHost = el('simPairs');
    if (!host || !pairsHost) return;
    fetch('./api/clusters').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(cd => {
      const be = el('clBackend');
      if (be && cd.meta && cd.meta.backend) be.textContent = cd.meta.backend.split(':')[0];
      const cents = cd.centroids || {};
      const assigns = cd.assignments || {};
      const cids = Object.keys(cents).sort((x, y) => parseInt(x.slice(1)) - parseInt(y.slice(1)));
      if (cids.length < 2) {
        host.className = 'ov-chart is-empty';
        host.style.minHeight = '0';
        const grid = host.parentElement;
        if (grid) grid.style.gridTemplateColumns = '1fr';
        pairsHost.style.display = 'none';
        host.innerHTML = '<div class="empty-state"><h3>Not enough topics yet</h3><p>Similarity needs at least two topics — run Recompute.</p></div>';
        pairsHost.innerHTML = '';
        return;
      }
      const labelFor = {};
      ((a.clusters && a.clusters.clusters) || []).forEach(c => { labelFor[c.cluster_id] = c.label || c.cluster_id; });
      Object.values(assigns).forEach(x => { labelFor[x.cluster_id] = labelFor[x.cluster_id] || x.label || x.cluster_id; });
      const cosine = (u, v2) => {
        let dot = 0, nu = 0, nv = 0;
        for (let i = 0; i < u.length; i++) { dot += u[i] * v2[i]; nu += u[i] * u[i]; nv += v2[i] * v2[i]; }
        return dot / (Math.sqrt(nu) * Math.sqrt(nv) || 1);
      };
      const M = cids.map(x => cids.map(y => +cosine(cents[x], cents[y]).toFixed(3)));
      const labels = cids.map(c => labelFor[c] || c);
      const pairs = [];
      for (let i = 0; i < cids.length; i++) for (let j = i + 1; j < cids.length; j++)
        pairs.push({ a: labels[i], b: labels[j], s: M[i][j] });
      pairs.sort((x, y) => y.s - x.s);
      pairsHost.innerHTML = pairs.slice(0, 8).map(p =>
        `<div class="ov-link-row"><span class="ov-lg-dot" style="background:${v.clusterColor(p.a)}"></span>
          <span class="ov-link-name">${esc(p.a)} ↔ ${esc(p.b)}</span><b>${p.s.toFixed(2)}</b></div>`).join('')
        || '<div class="empty-state">only one pair to compare</div>';
      if (!window.echarts) return;
      if (window.echarts.getInstanceByDom(host)) window.echarts.getInstanceByDom(host).dispose();
      host.innerHTML = '';
      const ch = echarts.init(host, null, { renderer: 'canvas' });
      ch.setOption({
        textStyle: { fontFamily: 'Inter, sans-serif' },
        tooltip: { position: 'top', formatter: (p) => `${labels[p.data[0]]} ↔ ${labels[p.data[1]]}: ${p.data[2]}` },
        grid: { left: 150, right: 40, top: 16, bottom: 90 },
        xAxis: { type: 'category', data: labels, axisLabel: { rotate: 35, fontFamily: 'IBM Plex Mono', fontSize: 9, color: '#8C877B' }, axisTick: { show: false } },
        yAxis: { type: 'category', data: labels, axisLabel: { fontFamily: 'IBM Plex Mono', fontSize: 9, color: '#8C877B' } },
        visualMap: { min: 0, max: 1, calculable: true, orient: 'horizontal', left: 'center', bottom: 0,
          inRange: { color: ['#F6EFE1', '#7A1A2A'] }, textStyle: { color: '#8C877B', fontSize: 9 } },
        series: [{ type: 'heatmap',
          data: M.flatMap((row, i) => row.map((val, j) => [j, i, val])),
          label: { show: true, formatter: (p) => p.data[2].toFixed(2), fontSize: 9, color: '#44413B' },
          itemStyle: { borderColor: '#FFFFFF', borderWidth: 2, borderRadius: 2 } }],
      });
    }).catch(() => {
      host.innerHTML = '<div class="empty-state">could not reach the store</div>';
      pairsHost.innerHTML = '';
    });
  }

  // ── ledger + provenance ──────────────────────────────────────
  function drawLedger() {
    const a = WOS.Store.analytics() || {};
    const cl = byCount(a);
    const meta = a.clusters || {};
    const stats = el('topicStats');
    if (stats) stats.innerHTML =
      v.stat('layers', 'ink', meta.k || cl.length || 0, 'topics') +
      v.stat('star', 'ink', cl.length ? cl[0].label : '—', 'largest topic') +
      v.stat('circle-dot', 'ink', meta.unassigned || 0, 'unassigned') +
      v.stat('radio', 'ink', cl.reduce((s, c) => s + (c.count || 0), 0), 'items grouped');
  }

  function drawProvenance(meta, coverage) {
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
    drawProvenance(meta, data.coverage || {});

    if (!data.points.length) {
      if (regionHost) regionHost.innerHTML = empty(meta.reason || 'compute the atlas, or widen the range');
      const map = el('semMap'); if (map) map.innerHTML = empty(meta.reason || 'no embeddings yet');
      bindEmptyButton();
      return;
    }
    if (!selected && data.clusters.length) selected = data.clusters[0].cluster_id;
    drawMap(); drawRegions();
    if (selected) select(selected);
    bindEmptyButton();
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
      if (!j.task) throw new Error('the execution service did not return a task');
      WOS.toast('Semantic atlas queued');
      const done = await WOS.Store.watchJob(j.task.id, t => {
        if (btn) btn.textContent = t.state === 'running' ? 'Running…' : 'Queued…';
      });
      if (done.state !== 'completed') throw new Error(done.error || done.state);
      // Re-cluster over the fresh embeddings, then refresh the aggregates.
      const c = await WOS.Store.recomputeClusters();
      const task = c.task || c;
      WOS.toast('Clustering queued');
      await WOS.Store.watchJob(task.id, t => {
        if (btn) btn.textContent = t.state === 'running' ? 'Clustering…' : 'Queued…';
      });
      await WOS.Store.loadClustersMeta();
      await WOS.Store.loadAnalytics();
      drawLedger();
      drawSimilarity(WOS.Store.analytics() || {});
      data = null;
      await load();
      WOS.toast('Topics updated');
    } catch (e) {
      WOS.toast('Recompute failed: ' + e.message);
    } finally {
      _busy = false;
      if (btn) { btn.disabled = false; btn.innerHTML = WOS.icon('refresh', 14) + ' Recompute'; }
    }
  }

  // ── lifecycle ────────────────────────────────────────────────
  function afterRender() {
    drawLedger();
    el('semRange')?.querySelectorAll('button').forEach(b =>
      b.addEventListener('click', () => {
        const h = parseInt(b.dataset.h, 10);
        if (h === hours) return;
        hours = h;
        el('semRange').querySelectorAll('.seg-btn').forEach(x => x.classList.toggle('active', x === b));
        load();
      }));
    el('semRecompute')?.addEventListener('click', recompute);
    el('topicRead')?.addEventListener('click', (e) => {
      const id = e.currentTarget.dataset.cluster;
      if (id) WOS.applyFilter({ cluster: id, topic: null, source: null });
    });
    if (!WOS._semResize) {
      WOS._semResize = true;
      window.addEventListener('resize', () => Object.values(_charts).forEach(c => { try { c.resize(); } catch {} }));
    }
    drawSimilarity(WOS.Store.analytics() || {});
    load();
  }

  return { render, afterRender };
})();
