/* ════════════════════════════════════════════════════════════
   MAD Charts — Simple SVG Bar & Donut Charts
   ════════════════════════════════════════════════════════════ */
MAD.Charts = {
  bar(containerId, data) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const entries = Object.entries(data).sort((a,b)=>b[1]-a[1]).slice(0,8);
    const max = Math.max(...entries.map(e=>e[1]),1);
    const w = el.clientWidth || 280;
    const barH = 12; const gap = 12;
    const labelW = 110, valueW = 30, pad = 8;
    const h = entries.length * (barH + gap) + 10;
    const colors = ['#5B574E','#A8854A','#5C4E78','#8C877B','#7A1A2A','#3F6092','#C7A972','#44413B'];
    let svg = `<svg role="img" aria-label="Data chart" width="100%" height="${h}" viewBox="0 0 ${w} ${h}">`;
    entries.forEach((e,i) => {
      // Bars start after a fixed label gutter so the longest bar never
      // covers its own label.
      const track = Math.max(24, w - labelW - valueW - pad);
      const bw = (e[1]/max)*track;
      const label = e[0].length > 16 ? e[0].slice(0, 15) + '\u2026' : e[0];
      const y = i * (barH + gap);
      svg += `<text x="0" y="${y + barH - 1}" font-size="11" fill="#5B574E" text-anchor="start">${label}</text>`;
      svg += `<rect x="${labelW}" y="${y}" width="${bw}" height="${barH}" rx="2" fill="${colors[i%colors.length]}"/>`;
      svg += `<text x="${w-2}" y="${y + barH - 1}" font-size="11" fill="#5B574E" text-anchor="end">${e[1]}</text>`;
    });
    svg += `</svg>`;
    el.innerHTML = svg;
  },
  donut(containerId, data) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const entries = Object.entries(data).filter(e=>e[1]>0);
    const total = entries.reduce((s,e)=>s+e[1],0)||1;
    const size = 140; const cx=size/2, cy=size/2, r=50, ir=30;
    const colors = {'Active':'#2D6A4F','Draft':'#999','Pending':'#B4742A','Blocked':'#A33434',
      'Completed':'#3F6092','Archived':'#888','Scheduled':'#3F6092','Cancelled':'#A33434'};
    let svg = `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`;
    let startAngle = -Math.PI/2;
    entries.forEach(e => {
      const slice = (e[1]/total)*2*Math.PI;
      const x1 = cx + r*Math.cos(startAngle), y1 = cy + r*Math.sin(startAngle);
      const x2 = cx + r*Math.cos(startAngle+slice), y2 = cy + r*Math.sin(startAngle+slice);
      const ix1 = cx + ir*Math.cos(startAngle), iy1 = cy + ir*Math.sin(startAngle);
      const ix2 = cx + ir*Math.cos(startAngle+slice), iy2 = cy + ir*Math.sin(startAngle+slice);
      const large = slice > Math.PI ? 1 : 0;
      const color = colors[e[0]]||'#888';
      svg += `<path d="M${x1},${y1} A${r},${r} 0 ${large},1 ${x2},${y2} L${ix2},${iy2} A${ir},${ir} 0 ${large},0 ${ix1},${iy1} Z" fill="${color}" opacity="0.85"/>`;
      // Label at midpoint
      const mid = startAngle+slice/2;
      const lx = cx+(r+12)*Math.cos(mid), ly = cy+(r+12)*Math.sin(mid);
      if (e[1]/total>0.06) {
        svg += `<text x="${lx}" y="${ly}" font-size="9" fill="#5B574E" text-anchor="middle">${e[0]} (${e[1]})</text>`;
      }
      startAngle += slice;
    });
    svg += `<text x="${cx}" y="${cy}" font-size="14" fill="#333" text-anchor="middle" dominant-baseline="middle">${total}</text>`;
    svg += `</svg>`;
    el.innerHTML = svg;
  }
};