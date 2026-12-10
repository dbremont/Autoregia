/* ════════════════════════════════════════════════════════════
   MAD Representation — one page, a set of expandable cards.
   Time Reference · Time Line · Activity Heat Map ·
   Confidence × Evidence
   Every panel is computed from fields that exist in the records;
   nothing here is projected, simulated, or invented.
   ════════════════════════════════════════════════════════════ */
MAD.Representation = {
  /* One card open at a time; the first opens on a fresh visit. */
  open: ['time-reference'],

  esc(s) { if (s == null) return ''; const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; },

  cards: [
    {
      key: 'time-reference',
      title: 'Time Reference',
      icon: 'clock',
      note: 'Horizon of each capture, by creation month',
      caption: 'Each record’s <code>horizon</code> field aggregated by its creation month. The stacked area shows how each month’s captures were oriented — immediate, short-term, medium-term, long-term.'
    },
    {
      key: 'time-line',
      title: 'Time Line',
      icon: 'list',
      note: 'One point per record · day × hour',
      caption: 'Every record plotted by its creation timestamp: the horizontal axis spans the recording period, the vertical axis is the hour of day. Hover a point for the record.'
    },
    {
      key: 'activity-heat-map',
      title: 'Activity Heat Map',
      icon: 'layout-grid',
      note: 'One cell per day · last 180 days',
      caption: 'Captures per day over the last 180 days. Empty days stay visible, so dormancy reads as part of the pattern rather than as a gap.'
    },
    {
      key: 'confidence-evidence',
      title: 'Confidence × Evidence',
      icon: 'scale',
      note: 'What a record claims against what backs it',
      caption: 'Rows are declared confidence, columns the evidence level; a darker cell holds more records. The table describes calibration — it does not grade it.'
    }
  ],

  render() {
    const m = location.hash.match(/^#representation=([a-z-]+)$/);
    if (m && this.cards.some(c => c.key === m[1])) this.open = [m[1]];
    const total = MAD.Store.getAll().length;
    return `
    <div class="content-header">
      <div><span class="eyebrow">Instruments</span><h1>Representation</h1></div>
      <div class="actions"><span class="text-sm text-muted">${this.cards.length} views · derived from ${total} records</span></div>
    </div>
    <div class="rep-list">
      ${this.cards.map((c, i) => {
        const isOpen = this.open.includes(c.key);
        return `<section class="card rep-card animate-in ${isOpen ? 'is-open' : ''}" data-card="${c.key}">
          <button type="button" class="rep-card-head" aria-expanded="${isOpen}" aria-controls="rep-body-${c.key}" onclick="MAD.Representation.toggle('${c.key}')">
            <span class="rep-card-icon">${MAD.icon(c.icon, 18)}</span>
            <span class="rep-card-titles">
              <span class="rep-card-title">${c.title}</span>
              <span class="rep-card-note">${c.note}</span>
            </span>
            <span class="rep-card-chevron">${MAD.icon('chevron-right', 16)}</span>
          </button>
          <div class="rep-card-body" id="rep-body-${c.key}"${isOpen ? '' : ' hidden'}>
            <div class="rep-viz" id="rep-viz-${c.key}"></div>
            <p class="rep-caption">${c.caption}</p>
          </div>
        </section>`;
      }).join('')}
    </div>`;
  },

  toggle(key) {
    this.open = this.open.includes(key) ? [] : [key];
    this.syncCards();
    if (this.open.length) this.draw(key);
    const hash = this.open.length ? `#representation=${this.open[0]}` : '#representation';
    if (location.hash !== hash) history.replaceState(null, '', hash);
  },

  syncCards() {
    this.cards.forEach(c => {
      const card = document.querySelector(`.rep-card[data-card="${c.key}"]`);
      if (!card) return;
      const isOpen = this.open.includes(c.key);
      card.classList.toggle('is-open', isOpen);
      const head = card.querySelector('.rep-card-head');
      if (head) head.setAttribute('aria-expanded', String(isOpen));
      const body = document.getElementById('rep-body-' + c.key);
      if (body) body.hidden = !isOpen;
    });
  },

  afterRender() {
    this.open.forEach(key => this.draw(key));
  },

  draw(key) {
    const map = {
      'time-reference': () => this.drawTimeReference(),
      'time-line': () => this.drawTimeLine(),
      'activity-heat-map': () => this.drawHeatMap(),
      'confidence-evidence': () => this.drawEvidence()
    };
    if (map[key]) map[key]();
  },

  /* ── 1. Time Reference ──────────────────────────────── */
  drawTimeReference() {
    const el = document.getElementById('rep-viz-time-reference'); if (!el) return;
    const records = MAD.Store.getAll();
    const months = [...new Set(records.map(r => (r.created_at || '').slice(0, 7)).filter(Boolean))].sort();
    if (!months.length) { el.innerHTML = '<p class="text-xs text-muted">No timestamped records.</p>'; return; }
    const counts = {};
    records.forEach(r => {
      const m = (r.created_at || '').slice(0, 7); if (!m) return;
      const v = r.horizon || 'Unknown';
      counts[v] = counts[v] || {};
      counts[v][m] = (counts[v][m] || 0) + 1;
    });
    const stacks = ['Immediate', 'Short-term', 'Medium-term', 'Long-term'];
    const W = el.clientWidth || 700, H = 300, padL = 40, padB = 28, padT = 16, padR = 120;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const x = i => padL + (months.length > 1 ? (i / (months.length - 1)) * plotW : plotW / 2);
    const monthTotals = months.map(m => stacks.reduce((s, c) => s + (counts[c]?.[m] || 0), 0));
    const peak = Math.max(...monthTotals, 1);
    const cum = months.map(() => 0);

    let svg = `<svg class="rep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records by horizon and creation month">`;
    for (let i = 0; i <= 4; i++) {
      const y = padT + plotH - (i / 4) * plotH;
      svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
    }
    months.forEach((m, i) => {
      svg += `<text x="${x(i)}" y="${H - 10}" font-size="9" fill="var(--color-text-muted)" text-anchor="middle">${m}</text>`;
    });
    stacks.forEach((cat, si) => {
      const pts = [];
      months.forEach((m, i) => { cum[i] += counts[cat]?.[m] || 0; pts.push([x(i), padT + plotH - (cum[i] / peak) * plotH]); });
      let path = `M ${pts[0][0]},${padT + plotH}`;
      pts.forEach(p => path += ` L ${p[0]},${p[1]}`);
      path += ` L ${pts[pts.length - 1][0]},${padT + plotH} Z`;
      svg += `<path class="rep-series" data-c="${si}" d="${path}"><title>${cat}</title></path>`;
    });
    stacks.forEach((c, si) => {
      const lx = W - padR + 8, ly = padT + si * 18;
      svg += `<rect class="rep-swatch" data-c="${si}" x="${lx}" y="${ly}" width="11" height="11"/>`;
      svg += `<text x="${lx + 16}" y="${ly + 9}" font-size="10" fill="var(--color-text-muted)">${c}</text>`;
    });
    svg += '</svg>';
    el.innerHTML = svg;
  },

  /* ── 2. Time Line (scatter: day × hour) ─────────────── */
  drawTimeLine() {
    const el = document.getElementById('rep-viz-time-line'); if (!el) return;
    const records = MAD.Store.getAll().filter(r => r.created_at);
    const times = records.map(r => new Date(r.created_at).getTime()).filter(t => !isNaN(t));
    if (!times.length) { el.innerHTML = '<p class="text-xs text-muted">No timestamped records.</p>'; return; }
    const minT = Math.min(...times), maxT = Math.max(...times);
    const span = Math.max(maxT - minT, 1);
    const W = el.clientWidth || 700, H = 300, padL = 44, padB = 34, padT = 12, padR = 12;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xT = t => padL + ((t - minT) / span) * plotW;
    let svg = `<svg class="rep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records plotted by creation date and hour">`;
    for (let h = 0; h <= 24; h += 4) {
      const y = padT + (h / 24) * plotH;
      svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
      svg += `<text x="${padL - 6}" y="${y + 3}" font-size="9" fill="var(--color-text-muted)" text-anchor="end">${String(h).padStart(2, '0')}:00</text>`;
    }
    const fmt = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    [minT, (minT + maxT) / 2, maxT].forEach((t, i) => {
      svg += `<text x="${xT(t)}" y="${H - 14}" font-size="9" fill="var(--color-text-muted)" text-anchor="${i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}">${fmt(t)}</text>`;
    });
    records.forEach(r => {
      const t = new Date(r.created_at).getTime(); if (isNaN(t)) return;
      const d = new Date(r.created_at);
      const hour = d.getHours() + d.getMinutes() / 60;
      const x = xT(t);
      const y = padT + (hour / 24) * plotH;
      svg += `<circle class="rep-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" onclick="MAD.record.showDetail('${r.id}')"><title>${this.esc((r.content || '').slice(0, 50))} · ${this.esc(r.record_type)} · ${d.toISOString().slice(0, 16)}</title></circle>`;
    });
    svg += '</svg>';
    el.innerHTML = svg;
  },

  /* ── 3. Activity Heat Map ───────────────────────────── */
  drawHeatMap() {
    const el = document.getElementById('rep-viz-activity-heat-map'); if (!el) return;
    const records = MAD.Store.getAll();
    const now = new Date(); const daysAgo = 180; const dayCounts = {};
    for (let i = daysAgo; i >= 0; i--) { const d = new Date(now); d.setDate(d.getDate() - i); dayCounts[d.toISOString().split('T')[0]] = 0; }
    records.forEach(r => { if (r.created_at) { const d = r.created_at.split('T')[0]; if (dayCounts[d] !== undefined) dayCounts[d]++; } });
    const entries = Object.entries(dayCounts);
    const maxCount = Math.max(...entries.map(e => e[1]), 1);
    const weeks = Math.ceil(entries.length / 7); const cellSize = 12, cellGap = 3;
    const w = weeks * (cellSize + cellGap) + 30, h = 7 * (cellSize + cellGap) + 20;
    let svg = `<svg class="heatmap-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="Records created per day over the last 180 days">`;
    ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].forEach((day, i) => { svg += `<text x="0" y="${i * (cellSize + cellGap) + cellSize + 2}" class="heatmap-label">${day}</text>`; });
    entries.forEach(([date, count], i) => {
      const week = Math.floor(i / 7), dow = i % 7;
      const x = 28 + week * (cellSize + cellGap), y = dow * (cellSize + cellGap);
      const level = count === 0 ? 0 : Math.ceil((count / maxCount) * 4);
      svg += `<rect class="heatmap-cell" data-level="${level}" x="${x}" y="${y}" width="${cellSize}" height="${cellSize}" rx="2"><title>${date}: ${count} record${count !== 1 ? 's' : ''}</title></rect>`;
    });
    const lx = 28; const ly = h - 5;
    svg += `<text x="${lx}" y="${ly}" font-size="10" fill="var(--color-text-muted)">Less</text>`;
    [0, 1, 2, 3, 4].forEach(i => {
      svg += `<rect class="heatmap-cell" data-level="${i}" x="${lx + 25 + i * 16}" y="${ly - 10}" width="12" height="12" rx="2"/>`;
    });
    svg += `<text x="${lx + 105}" y="${ly}" font-size="10" fill="var(--color-text-muted)">More</text>`;
    svg += '</svg>';
    el.innerHTML = svg;
  },

  /* ── 4. Confidence × Evidence ───────────────────────── */
  drawEvidence() {
    const el = document.getElementById('rep-viz-confidence-evidence'); if (!el) return;
    const records = MAD.Store.getAll();
    const baseConf = ['Very High', 'High', 'Medium', 'Low', 'Very Low'];
    const baseEv = ['Formal Proof', 'Experimental', 'Observational', 'Document', 'Anecdotal'];
    const confSeen = [...new Set(records.map(r => r.confidence || '—'))];
    const evSeen = [...new Set(records.map(r => r.evidence_level || '—'))];
    const rows = [...baseConf, ...confSeen.filter(v => !baseConf.includes(v))];
    const cols = [...baseEv, ...evSeen.filter(v => !baseEv.includes(v))];
    const cells = {};
    let max = 0;
    records.forEach(r => {
      const k = `${r.confidence || '—'}|${r.evidence_level || '—'}`;
      cells[k] = (cells[k] || 0) + 1;
      if (cells[k] > max) max = cells[k];
    });
    const total = records.length;
    const level = n => (n === 0 ? 0 : Math.max(1, Math.ceil((n / Math.max(max, 1)) * 4)));
    const sumRow = r => cols.reduce((s, c) => s + (cells[`${r}|${c}`] || 0), 0);
    const sumCol = c => rows.reduce((s, r) => s + (cells[`${r}|${c}`] || 0), 0);

    const head = cols.map(c => `<th scope="col">${this.esc(c)}</th>`).join('');
    const body = rows.map(r => {
      const sum = sumRow(r);
      const tds = cols.map(c => {
        const n = cells[`${r}|${c}`] || 0;
        return `<td class="ev-cell" data-level="${level(n)}" title="${this.esc(r)} confidence, ${this.esc(c)} evidence: ${n} record${n === 1 ? '' : 's'}">${n || '·'}</td>`;
      }).join('');
      return `<tr><th scope="row">${this.esc(r)}</th>${tds}<td class="ev-total">${sum}</td></tr>`;
    }).join('');
    const foot = cols.map(c => {
      const sum = sumCol(c);
      return `<td class="ev-total">${sum || '·'}</td>`;
    }).join('');

    el.innerHTML = `<div class="ev-scroll"><table class="ev-matrix">
      <caption class="sr-only">Records by declared confidence and evidence level</caption>
      <thead><tr><th scope="col"></th>${head}<th scope="col">Total</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><th scope="row">Total</th>${foot}<td class="ev-total">${total}</td></tr></tfoot>
    </table></div>`;
  }
};
