/* ════════════════════════════════════════════════════════════
   WOS Clusters — semantic topics from the local embedding model.
   One tab holds the whole topic reading: a cluster index with an
   inline profile, membership over time, and centroid similarity.
   No drill-down modal; everything is on the page.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Clusters = (() => {
  const v = WOS.view;
  let selected = null;

  const byCount = (a) => ((a.clusters && a.clusters.clusters) || [])
    .slice().sort((x,y)=>(y.count||0)-(x.count||0));

  function render(){
    const a = WOS.Store.analytics()||{};
    const cl = byCount(a);
    const grouped = cl.reduce((s,c)=>s+(c.count||0),0) || 1;
    const rows = cl.map(c=>`<button type="button" class="cluster-index-row" data-cluster="${c.cluster_id}">
      <span class="src-lg-dot" style="background:${WOS.view.clusterColor(c.cluster_id)}"></span>
      <span class="cluster-index-main">
        <b>${WOS.esc(c.label)}</b>
        <small>${(c.top_terms||[]).slice(0,4).map(WOS.esc).join(' · ')}</small>
      </span>
      <span class="cluster-index-n"><b>${c.count||0}</b><small>${Math.round((c.count||0)/grouped*100)}%</small></span>
    </button>`).join('');
    return `<div class="rep-tab">
      ${v.quote('<strong>What topics does the corpus fall into?</strong> Grouped by a local embedding model — nothing leaves the machine. Read one topic at a time, then follow the topics over time and against one another.')}
      ${v.toolbar(`<button class="btn btn-primary btn-sm" id="btnRecluster">${WOS.icon('refresh',15)} Recompute</button>`)}
      <div class="ov-provenance" id="clProvenance"></div>
      <div class="ov-stats is-ledger animate-in" id="clStats"></div>
      <div class="cluster-browser animate-in">
        ${v.panel({
          title:'Cluster index', cap:`${cl.length} topics · largest first`,
          body:`<div class="cluster-index" id="clusterIndex">${rows || '<div class="empty-state"><h3>No clusters yet</h3><p>Run Recompute to group the stream into semantic topics.</p></div>'}</div>`,
          foot:'select a topic to read its evidence',
        })}
        ${v.panel({
          title:'<span id="clusterDetailTitle">—</span>',
          cap:'<span id="clusterDetailCap">select a topic</span>',
          actions:'<button class="btn btn-secondary btn-sm" id="clusterRead" hidden>Read</button>',
          body:'<div id="clusterDetailBody" class="cluster-detail"></div>',
          foot:'<span id="clusterDetailFoot"></span>',
        })}
      </div>
      ${v.panel({
        title:'Cluster membership over time', cap:'per topic · per bucket',
        body:'<div id="chartClusterTrends" class="ov-chart ov-chart--lg"></div>',
      })}
      ${v.panel({
        title:'Similarity', cap:'centroid cosine · closest pairs',
        body:`<div class="cluster-sim-grid">
          <div id="chartSimilarity" class="ov-chart ov-chart--lg"></div>
          <div id="simPairs" style="min-height:120px"></div>
        </div>`,
      })}
    </div>`;
  }

  function detail(c){
    const title = document.getElementById('clusterDetailTitle');
    const cap = document.getElementById('clusterDetailCap');
    const body = document.getElementById('clusterDetailBody');
    const foot = document.getElementById('clusterDetailFoot');
    const read = document.getElementById('clusterRead');
    if (!title || !body) return;
    selected = c.cluster_id;
    const a = WOS.Store.analytics()||{};
    const cl = byCount(a);
    const grouped = cl.reduce((s,x)=>s+(x.count||0),0) || 1;
    title.textContent = c.label;
    if (cap) cap.textContent = `${c.cluster_id} · ${c.count||0} items · ${Math.round((c.count||0)/grouped*100)}% of grouped`;
    const terms = (c.top_terms||[]).slice(0,8).map(t=>`<span class="pill gold">${WOS.esc(t)}</span>`).join(' ');
    const samples = (c.sample||[]).slice(0,4).map(s=>{
      // Old cluster aggregates only carry the canonical URL. A Nitter sample
      // without a resolved open_url is safer with no arrow than a Twitter link.
      const open = s.open_url || ((s.source||'') === 'nitter' ? '' : s.url) || '';
      return `<div class="cluster-detail-sample">
        <span>${WOS.esc(s.title||'(no title)')}</span>
        ${open ? `<a class="text-xs" href="${WOS.esc(open)}" target="_blank" rel="noopener" aria-label="Open in new tab">↗</a>` : ''}
      </div>`;
    }).join('');
    const sourceRows = Object.entries(c.sources||{}).sort((x,y)=>y[1]-x[1]).map(([src,n])=>
      `<div class="cluster-detail-source">
        <span class="src-lg-dot" style="background:${WOS.view.sourceColor(src)}"></span>
        <span>${WOS.esc(src)}</span><b>${n}</b>
      </div>`).join('');
    body.innerHTML = `
      <div class="cluster-detail-terms">${terms || '<span class="text-xs text-muted">no characteristic terms yet</span>'}</div>
      <div class="cluster-detail-samples">${samples || '<div class="empty-state">no samples captured</div>'}</div>
      <div class="cluster-detail-sources"><span class="eyebrow">sources</span>${sourceRows}</div>`;
    if (foot) foot.textContent = `${c.cluster_id} · top terms, samples and source share`;
    if (read){ read.hidden = false; read.dataset.cluster = c.cluster_id; }
    document.querySelectorAll('#clusterIndex .cluster-index-row').forEach(r=>
      r.classList.toggle('is-active', r.dataset.cluster === c.cluster_id));
  }

  function afterRender(){
    const a = WOS.Store.analytics()||{};
    const cl = byCount(a);
    const meta = a.clusters || {};
    const backend = WOS.Store.clustersMeta().backend || meta.backend || '—';
    const backendShort = backend === '—' ? backend : backend.split(':')[0];
    const stats = document.getElementById('clStats');
    if (stats) stats.innerHTML =
      v.stat('layers', 'ink', meta.k || cl.length || 0, 'clusters') +
      v.stat('circle-dot', 'ink', meta.unassigned || 0, 'unassigned') +
      v.stat('cpu', 'ink', 'local', 'backend', `<span id="clBackend">${WOS.esc(backendShort)}</span>`) +
      v.stat('radio', 'ink', cl.reduce((s,c)=>s+(c.count||0),0), 'items grouped');
    drawProvenance(WOS.Store.clustersMeta());
    WOS.Store.loadClustersMeta().then(drawProvenance).catch(()=>{});

    document.querySelectorAll('#clusterIndex .cluster-index-row').forEach(row=>{
      row.addEventListener('click', ()=>{
        const c = cl.find(x=>x.cluster_id === row.dataset.cluster);
        if (c) detail(c);
      });
    });
    if (cl.length) detail(cl[0]);

    document.getElementById('clusterRead')?.addEventListener('click', (e)=>{
      const id = e.currentTarget.dataset.cluster;
      if (id) WOS.applyFilter({cluster:id, topic:null, source:null});
    });
    document.getElementById('btnRecluster')?.addEventListener('click', async (e)=>{
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Queueing…';
      try{
        const res = await WOS.Store.recomputeClusters();
        const task = res.task || res;
        WOS.toast('Clustering queued in CTES');
        const done = await WOS.Store.watchJob(task.id, t => {
          btn.textContent = t.state === 'running' ? 'Running in CTES…' : 'Queued in CTES…';
        });
        if (done.state !== 'completed') throw new Error(done.error || done.state);
        await WOS.Store.loadClustersMeta();
        await WOS.Store.loadAnalytics();
        WOS.navigate('representation/clusters'); WOS.renderSidebar();
        WOS.toast('Clusters updated');
      }catch(err){
        WOS.toast('Clustering failed: ' + (err.message || err));
      } finally {
        btn.disabled = false;
        btn.innerHTML = WOS.icon('refresh',15) + ' Recompute';
      }
    });

    drawMembership(a);
    drawSimilarity(a);
  }

  function drawProvenance(meta){
    const host = document.getElementById('clProvenance');
    if (!host) return;
    const m = meta || {};
    const n = m.n != null ? Number(m.n).toLocaleString() : null;
    const updated = m.updated_at_ms ? WOS.view.fmtRel(m.updated_at_ms) : null;
    const backend = m.backend ? String(m.backend).split(':')[0] : null;
    const bits = ['computed from all observations'];
    if (n) bits.push(`${n} observations`);
    if (updated) bits.push(`updated ${updated}`);
    if (backend) bits.push(backend);
    if (m.k) bits.push(`${m.k} topics`);
    host.innerHTML = `<span>${bits.map(WOS.esc).join(' · ')}</span>
      <a href="/ate/tool/ctes/#queue" target="_blank" rel="noopener">CTES journal →</a>`;
  }

  function drawMembership(a){
    const host = document.getElementById('chartClusterTrends');
    if (!host) return;
    const cv = a.cluster_volume||{};
    if (!(cv.series||[]).length){
      host.innerHTML = '<div class="empty-state"><h3>No cluster history yet</h3><p>Run Recompute, then wait for new arrivals to accumulate.</p></div>';
      return;
    }
    WOS.Charts.stackedArea('chartClusterTrends', cv.buckets,
      cv.series.map(s=>({ name:s.name, data:s.data,
        color:WOS.view.clusterColor(s.cluster_id || s.name) })), { yName:'items' });
  }

  function drawSimilarity(a){
    const host = document.getElementById('chartSimilarity');
    const pairsHost = document.getElementById('simPairs');
    if (!host || !pairsHost) return;
    fetch('./api/clusters').then(r=>{ if(!r.ok) throw new Error(r.status); return r.json(); }).then(cd=>{
      const be = document.getElementById('clBackend');
      if (be && cd.meta && cd.meta.backend) be.textContent = cd.meta.backend.split(':')[0];
      const cents = cd.centroids||{};
      const assigns = cd.assignments||{};
      const cids = Object.keys(cents).sort((x,y)=>parseInt(x.slice(1))-parseInt(y.slice(1)));
      if(cids.length < 2){
        host.className = 'ov-chart is-empty';
        host.style.minHeight = '0';
        const grid = host.parentElement;
        if (grid) grid.style.gridTemplateColumns = '1fr';
        pairsHost.style.display = 'none';
        host.innerHTML = '<div class="empty-state"><h3>Not enough clusters yet</h3><p>Similarity needs at least two clusters — run Recompute.</p></div>';
        pairsHost.innerHTML = '';
        return;
      }
      const labelFor = {};
      ((a.clusters&&a.clusters.clusters)||[]).forEach(c=>{ labelFor[c.cluster_id] = c.label || c.cluster_id; });
      Object.values(assigns).forEach(x=>{ labelFor[x.cluster_id] = labelFor[x.cluster_id] || x.label || x.cluster_id; });
      const cosine = (u,v)=>{
        let dot=0, nu=0, nv=0;
        for(let i=0;i<u.length;i++){ dot+=u[i]*v[i]; nu+=u[i]*u[i]; nv+=v[i]*v[i]; }
        return dot/(Math.sqrt(nu)*Math.sqrt(nv)||1);
      };
      const M = cids.map(x=>cids.map(y=>+cosine(cents[x], cents[y]).toFixed(3)));
      const labels = cids.map(c=>labelFor[c]||c);
      const pairs = [];
      for(let i=0;i<cids.length;i++) for(let j=i+1;j<cids.length;j++)
        pairs.push({ a:labels[i], b:labels[j], s:M[i][j] });
      pairs.sort((x,y)=>y.s-x.s);
      pairsHost.innerHTML = pairs.slice(0,8).map(p=>
        `<div class="ov-link-row"><span class="ov-lg-dot" style="background:${WOS.view.clusterColor(p.a)}"></span>
          <span class="ov-link-name">${WOS.esc(p.a)} ↔ ${WOS.esc(p.b)}</span><b>${p.s.toFixed(2)}</b></div>`).join('')
        || '<div class="empty-state">only one pair to compare</div>';
      if(!window.echarts) return;
      if (window.echarts.getInstanceByDom(host)) window.echarts.getInstanceByDom(host).dispose();
      host.innerHTML = '';
      const ch = echarts.init(host, null, { renderer:'canvas' });
      ch.setOption({
        textStyle: { fontFamily:'Inter, sans-serif' },
        tooltip: { position:'top', formatter:(p)=>`${labels[p.data[0]]} ↔ ${labels[p.data[1]]}: ${p.data[2]}` },
        grid: { left: 150, right: 40, top: 16, bottom: 90 },
        xAxis: { type:'category', data: labels, axisLabel:{ rotate:35, fontFamily:'IBM Plex Mono', fontSize:9, color:'#8C877B' }, axisTick:{show:false} },
        yAxis: { type:'category', data: labels, axisLabel:{ fontFamily:'IBM Plex Mono', fontSize:9, color:'#8C877B' } },
        visualMap: { min:0, max:1, calculable:true, orient:'horizontal', left:'center', bottom:0,
          inRange:{ color:['#F6EFE1', '#7A1A2A'] }, textStyle:{ color:'#8C877B', fontSize:9 } },
        series: [{ type:'heatmap',
          data: M.flatMap((row,i)=>row.map((val,j)=>[j,i,val])),
          label:{ show:true, formatter:(p)=>p.data[2].toFixed(2), fontSize:9, color:'#44413B' },
          itemStyle:{ borderColor:'#FFFFFF', borderWidth:2, borderRadius:2 } }],
      });
    }).catch(()=>{
      host.innerHTML = '<div class="empty-state">could not reach the store</div>';
      pairsHost.innerHTML = '';
    });
  }

  return { render, afterRender };
})();
