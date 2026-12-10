/* ════════════════════════════════════════════════════════════
   MAD Study — Record Study (Representation)
   Time Reference · Time Line · Activity Heat Map · Recurrence
   Every panel is computed from fields that exist in the records;
   nothing here is projected, simulated, or invented.
   ════════════════════════════════════════════════════════════ */
MAD.Study = {
  // Active sub-analysis tab
  tab: 'time-reference',
  esc(s){if(!s)return'';const d=document.createElement('div');d.textContent=s;return d.innerHTML;},

  tabs: [
    ['time-reference', 'Time Reference', 'clock'],
    ['time-line',      'Time Line', 'list'],
    ['heat-map',       'Activity Heat Map', 'layout-grid'],
    ['recurrence',     'Recurrence', 'refresh-cw'],
  ],

  render() {
    const bar = this.tabs.map(([k,label,ic]) =>
      `<button class="study-tab ${k===this.tab?'active':''}" data-tab="${k}" onclick="MAD.Study.switch('${k}')">${MAD.icon(ic,14)} ${label}</button>`
    ).join('');
    return `
    <div class="content-header"><div><span class="eyebrow">Representation</span><h1>Record Study</h1></div>
      <div class="actions"><span class="text-sm text-muted">Derived from ${MAD.Store.getAll().length} records</span></div>
    </div>
    <div class="study-tabs">${bar}</div>
    <div id="studyBody" class="animate-in"></div>`;
  },

  switch(tab) {
    this.tab = tab;
    document.querySelectorAll('.study-tab').forEach(b=>{
      b.classList.toggle('active', b.getAttribute('data-tab')===tab);
    });
    this.renderBody();
  },

  renderBody() {
    const el = document.getElementById('studyBody');
    if (!el) return;
    const map = {
      'time-reference': () => this.renderTimeReference(),
      'time-line':      () => this.renderTimeLine(),
      'heat-map':       () => this.renderHeatMap(),
      'recurrence':     () => this.renderRecurrence(),
    };
    el.innerHTML = (map[this.tab] || map['time-reference'])();
    const draw = {
      'time-reference': 'drawTimeReference',
      'time-line':      'drawTimeLine',
      'heat-map':       'drawHeatMap',
      'recurrence':     'drawRecurrence',
    }[this.tab];
    if (draw) setTimeout(()=>this[draw](), 30);
  },

  /* ── 1. Time Reference ──────────────────────────────── */
  renderTimeReference() {
    return `
    <div class="card animate-in"><div class="card-header"><h3>Time Reference</h3>
      <span class="text-xs text-muted">Horizon of each capture, by creation month</span></div>
      <div class="card-body"><div class="study-viz" id="studyTR"></div></div></div>
    <div class="card animate-in delay-1"><div class="card-body">
      <p class="text-sm text-muted">Each record's <code>horizon</code> field is aggregated by creation month.
      The stacked area shows how each month's captures were oriented — immediate, short-term, medium-term, long-term.</p></div></div>`;
  },
  drawTimeReference() {
    const el = document.getElementById('studyTR'); if (!el) return;
    const records = MAD.Store.getAll();
    const months = [...new Set(records.map(r=>(r.created_at||'').slice(0,7)).filter(Boolean))].sort();
    if (!months.length) { el.innerHTML='<p class="text-xs text-muted">No timestamped records.</p>'; return; }
    const counts = {};
    records.forEach(r=>{
      const m=(r.created_at||'').slice(0,7); if(!m) return;
      const v = r.horizon || 'Unknown';
      counts[v] = counts[v] || {};
      counts[v][m] = (counts[v][m] || 0) + 1;
    });
    const stacks = ['Immediate','Short-term','Medium-term','Long-term'];
    const W = el.clientWidth||700, H=300, padL=40, padB=28, padT=16, padR=120;
    const plotW=W-padL-padR, plotH=H-padT-padB;
    const x = i => padL + (months.length>1 ? (i/(months.length-1))*plotW : plotW/2);
    const monthTotals = months.map(m => stacks.reduce((s,c)=>s+(counts[c]?.[m]||0),0));
    const peak = Math.max(...monthTotals, 1);
    const cum = months.map(()=>0);

    let svg=`<svg class="study-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records by horizon and creation month">`;
    for (let i=0;i<=4;i++){
      const y=padT+plotH-(i/4)*plotH;
      svg+=`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
    }
    months.forEach((m,i)=>{
      svg+=`<text x="${x(i)}" y="${H-10}" font-size="9" fill="var(--color-text-muted)" text-anchor="middle">${m}</text>`;
    });
    stacks.forEach((cat,si)=>{
      const pts=[];
      months.forEach((m,i)=>{ cum[i]+=counts[cat]?.[m]||0; pts.push([x(i), padT+plotH-(cum[i]/peak)*plotH]); });
      let path=`M ${pts[0][0]},${padT+plotH}`;
      pts.forEach(p=>path+=` L ${p[0]},${p[1]}`);
      path+=` L ${pts[pts.length-1][0]},${padT+plotH} Z`;
      svg+=`<path class="study-series" data-c="${si}" d="${path}"><title>${cat}</title></path>`;
    });
    stacks.forEach((c,si)=>{
      const lx=W-padR+8, ly=padT+si*18;
      svg+=`<rect class="study-swatch" data-c="${si}" x="${lx}" y="${ly}" width="11" height="11"/>`;
      svg+=`<text x="${lx+16}" y="${ly+9}" font-size="10" fill="var(--color-text-muted)">${c}</text>`;
    });
    svg+=`</svg>`;
    el.innerHTML=svg;
  },

  /* ── 2. Record Time Line (scatter: day × hour) ─────── */
  renderTimeLine() {
    return `
    <div class="card animate-in"><div class="card-header"><h3>Record Time Line</h3>
      <span class="text-xs text-muted">Each point is a record · x = day · y = hour of day</span></div>
      <div class="card-body"><div class="study-viz" id="studyTL"></div></div></div>
    <div class="card animate-in delay-1"><div class="card-body">
      <p class="text-sm text-muted">Every record is plotted by its creation timestamp: the horizontal axis spans the
      recording period and the vertical axis is the hour of day. Hover a point for the record.</p></div></div>`;
  },
  drawTimeLine() {
    const el = document.getElementById('studyTL'); if (!el) return;
    const records = MAD.Store.getAll().filter(r=>r.created_at);
    const times = records.map(r=>new Date(r.created_at).getTime()).filter(t=>!isNaN(t));
    if (!times.length) { el.innerHTML='<p class="text-xs text-muted">No timestamped records.</p>'; return; }
    const minT = Math.min(...times), maxT = Math.max(...times);
    const span = Math.max(maxT-minT, 1);
    const W=el.clientWidth||700, H=300, padL=44, padB=34, padT=12, padR=12;
    const plotW=W-padL-padR, plotH=H-padT-padB;
    const xT = t => padL + ((t-minT)/span)*plotW;
    let svg=`<svg class="study-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records plotted by creation date and hour">`;
    for (let h=0; h<=24; h+=4){
      const y = padT + (h/24)*plotH;
      svg+=`<line x1="${padL}" y1="${y}" x2="${W-padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
      svg+=`<text x="${padL-6}" y="${y+3}" font-size="9" fill="var(--color-text-muted)" text-anchor="end">${String(h).padStart(2,'0')}:00</text>`;
    }
    const fmt = t => new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric'});
    [minT,(minT+maxT)/2,maxT].forEach((t,i)=>{
      svg+=`<text x="${xT(t)}" y="${H-14}" font-size="9" fill="var(--color-text-muted)" text-anchor="${i===0?'start':i===2?'end':'middle'}">${fmt(t)}</text>`;
    });
    records.forEach(r=>{
      const t=new Date(r.created_at).getTime(); if(isNaN(t)) return;
      const d=new Date(r.created_at);
      const hour = d.getHours() + d.getMinutes()/60;
      const x=xT(t);
      const y=padT+(hour/24)*plotH;
      svg+=`<circle class="graph-node study-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" onclick="MAD.record.showDetail('${r.id}')"><title>${this.esc((r.content||'').slice(0,50))} · ${this.esc(r.record_type)} · ${d.toISOString().slice(0,16)}</title></circle>`;
    });
    svg+=`</svg>`;
    el.innerHTML=svg;
  },

  /* ── 3. Activity Heat Map ───────────────────────────── */
  renderHeatMap() {
    return `
    <div class="card animate-in"><div class="card-header"><h3>Activity Heat Map</h3>
      <span class="text-xs text-muted">One cell per day (last 180 days)</span></div>
      <div class="card-body"><div class="heatmap-container" id="studyHM"></div></div></div>`;
  },
  drawHeatMap() {
    const el = document.getElementById('studyHM'); if (!el) return;
    const records = MAD.Store.getAll();
    const now = new Date(); const daysAgo = 180; const dayCounts = {};
    for (let i = daysAgo; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate()-i); dayCounts[d.toISOString().split('T')[0]] = 0; }
    records.forEach(r => { if (r.created_at) { const d = r.created_at.split('T')[0]; if (dayCounts[d]!==undefined) dayCounts[d]++; } });
    const entries = Object.entries(dayCounts);
    const maxCount = Math.max(...entries.map(e=>e[1]),1);
    const weeks = Math.ceil(entries.length/7); const cellSize=12, cellGap=3;
    const w=weeks*(cellSize+cellGap)+30, h=7*(cellSize+cellGap)+20;
    let svg=`<svg class="heatmap-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Records created per day over the last 180 days">`;
    ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].forEach((day,i)=>{svg+=`<text x="0" y="${i*(cellSize+cellGap)+cellSize+2}" class="heatmap-label">${day}</text>`;});
    entries.forEach(([date,count],i)=>{
      const week=Math.floor(i/7), dow=i%7;
      const x=28+week*(cellSize+cellGap), y=dow*(cellSize+cellGap);
      const level=count===0?0:Math.ceil((count/maxCount)*4);
      svg+=`<rect class="heatmap-cell" data-level="${level}" x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2"><title>${date}: ${count}</title></rect>`;
    });
    svg+=`</svg>`;
    el.innerHTML=svg;
  },

  /* ── 4. Recurrence Map ──────────────────────────────── */
  renderRecurrence() {
    return `
    <div class="card animate-in"><div class="card-header"><h3>Recurrence</h3>
      <span class="text-xs text-muted">Records by cadence (Daily / Weekly / Monthly / Yearly)</span></div>
      <div class="card-body"><div class="study-viz" id="studyREC"></div></div></div>
    <div class="card animate-in delay-1"><div class="card-body">
      <p class="text-sm text-muted">Records with a non-<code>None</code> <code>recurrence</code> field are grouped by
      cadence. Each ring is a cadence and each spoke is one record.</p></div></div>`;
  },
  drawRecurrence() {
    const el = document.getElementById('studyREC'); if (!el) return;
    const records = MAD.Store.getAll();
    const cadences = ['Daily','Weekly','Monthly','Yearly','Custom'];
    const groups = {}; cadences.forEach(c=>groups[c]=records.filter(r=>(r.recurrence||'None')===c));
    const W=el.clientWidth||700, H=320, cx=W/2, cy=H/2;
    const maxR=Math.min(W,H)/2-40;
    let svg=`<svg class="study-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records grouped by recurrence cadence">`;
    cadences.forEach((c,i)=>{
      const r=maxR*((i+1)/cadences.length);
      svg+=`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--color-border-light)"/>`;
      svg+=`<text x="${cx}" y="${cy-r+14}" text-anchor="middle" font-size="10" fill="var(--color-text-muted)">${c}</text>`;
    });
    cadences.forEach((c,ci)=>{
      const r=maxR*((ci+1)/cadences.length);
      groups[c].forEach((it,idx)=>{
        const a=(idx/Math.max(groups[c].length,1))*2*Math.PI + ci*0.5;
        const x=cx+r*Math.cos(a), y=cy+r*Math.sin(a);
        svg+=`<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" class="study-spoke" data-c="${ci}"/>`;
        svg+=`<circle class="graph-node study-dot" data-c="${ci}" cx="${x}" cy="${y}" r="5" onclick="MAD.record.showDetail('${it.id}')"><title>${this.esc((it.content||'').slice(0,40))} (${c})</title></circle>`;
      });
    });
    svg+=`<circle cx="${cx}" cy="${cy}" r="4" fill="var(--ink-2)"/>`;
    svg+=`</svg>`;
    el.innerHTML=svg;
  }
};
