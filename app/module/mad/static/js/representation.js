/* ════════════════════════════════════════════════════════════
   MAD Representation — WOS-style tabbed instruments over the live
   record, grounded in the documented derivative functionality:
   Continuity · Time Reference · Topic Landscape · Record Graph ·
   Recurrence Map · Time Line.
   ════════════════════════════════════════════════════════════ */
window.MAD = window.MAD || {};

MAD.Representation = {
  esc(s) { if (s == null) return ''; const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML; },
  active: 'summary',
  _tabNavBound: false,
  _briefEntry: undefined,
  _loopDlg: null,
  BRIEF_SECTIONS: [
    { id: 'new', question: "What's new?", gloss: 'Recent arrivals in this window.' },
    { id: 'changed', question: 'What changed?', gloss: 'Corrections, supersessions, contradictions, and fresh annotations.' },
    { id: 'continuity', question: 'Where did I leave off?', gloss: 'Latest entry, active thread, and most recent annotation.' },
    { id: 'carrying', question: 'What am I carrying?', gloss: 'Future commitments, decisions, obligations, and unresolved questions.' },
    { id: 'repeating', question: 'What keeps returning?', gloss: 'Themes, concerns, subjects, and cadences that resurface.' },
    { id: 'release', question: 'What can be let go?', gloss: 'Stale, expired, duplicated, superseded, or long-untouched memories.' }
  ],
  DEFAULT_BRIEF_PROMPT: `You are assisting a personal memory system. Below is a JSON export of memory records captured by the user. Read only those records and order the brief by answering these six questions: What's new? What changed? Where did I leave off? What am I carrying? What keeps returning? What can be let go? Answer in the exact JSON shape described below. Be concrete; cite record ids; prefer fewer, stronger claims.

Return ONLY a JSON object — no prose, no markdown fences — with exactly this shape:
{
  "schema": "mad.brief.v3",
  "headline": "<one sentence, <=240 chars>",
  "takeaway": "<the closing synthesis paragraph, <=600 chars>",
  "model": { "name": "<your name/version>", "notes": "<optional>" },
  "sections": [
    { "id": "new", "question": "What's new?", "gloss": "<=160 chars", "claims": [
      { "title": "<=120 chars", "detail": "<=400 chars",
        "refs": ["REC-..."], "certainty": 0.82,
        "certainty_basis": "<=160 chars — why you are this confident" } ] },
    { "id": "changed", "question": "What changed?", "claims": [] },
    { "id": "continuity", "question": "Where did I leave off?", "claims": [] },
    { "id": "carrying", "question": "What am I carrying?", "claims": [] },
    { "id": "repeating", "question": "What keeps returning?", "claims": [] },
    { "id": "release", "question": "What can be let go?", "claims": [] }
  ]
}

Rules: exactly these six section ids, in this order; at most 8 claims per section; "refs" are record "id" values from the payload below — if no record supports a claim, use an empty array and say why in "certainty_basis"; "certainty" is YOUR OWN confidence (0-1) that the sentence is correct given the payload — it is not a measured probability; plain text only, no markdown or HTML inside any field.`,


  FAMILIES: [
    { name: 'Memory', icon: 'book-open' },
    { name: 'Dynamics', icon: 'trending-up' },
    { name: 'Activity', icon: 'activity' }
  ],
  TABS: [
    { id: 'summary', label: 'Summary', family: 'Memory' },
    { id: 'continuity', label: 'Continuity', family: 'Memory' },
    { id: 'record-graph', label: 'Record Graph', family: 'Memory' },
    { id: 'topic-evolution', label: 'Topic Evolution', family: 'Dynamics' },
    { id: 'time-reference', label: 'Time Reference', family: 'Dynamics' },
    { id: 'recurrence', label: 'Recurrence Map', family: 'Dynamics' },
    { id: 'time-line', label: 'Time Line', family: 'Activity' }
  ],
  ALIASES: {
    study: 'time-reference',
    heatmap: 'time-line',
    'activity-heat-map': 'time-line',
    graph: 'record-graph',
    'topic-landscape': 'topic-evolution',
    'confidence-evidence': 'continuity',
    summary: 'summary'
  },

  short(s, n) { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n - 1) + '…' : s; },
  parse(iso) { const t = Date.parse(iso || ''); return isNaN(t) ? 0 : t; },
  monthKey(iso) { return String(iso || '').slice(0, 7); },
  monthLabel(m) {
    const [y, mo] = String(m || '').split('-').map(Number);
    if (!y || !mo) return m || '';
    return new Date(y, mo - 1, 1).toLocaleDateString('en-US', { month: 'short' });
  },
  fmtDate(iso) {
    const t = this.parse(iso); if (!t) return '—';
    return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  },
  age(iso) {
    const t = this.parse(iso); if (!t) return '';
    const days = Math.max(0, Math.round((Date.now() - t) / 86400000));
    if (days === 0) return 'today';
    if (days === 1) return '1d ago';
    if (days < 30) return days + 'd ago';
    const months = Math.round(days / 30);
    return months + 'mo ago';
  },
  plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; },

  windowLabel(h) { return MAD.Store.windowLabel(h); },
  windowRecords(records) { return MAD.Store.windowRecords(records); },
  setWindow(h) { MAD.Store.setWindow(h); MAD.navigate('representation'); },

  windowSegHTML() {
    const cur = MAD.Store.getWindow();
    return `<div class="seg" id="windowSeg" role="group" aria-label="Time window">
      ${MAD.Store.WINDOWS.map(w => `<button type="button" class="seg-btn${cur === w.h ? ' active' : ''}" data-ui-click="MAD.Representation.setWindow" data-ui-num1="${w.h}" aria-pressed="${cur === w.h}">${w.label}</button>`).join('')}
    </div>`;
  },

  resolveTab(raw) {
    const id = this.ALIASES[raw] || raw;
    return this.TABS.some(t => t.id === id) ? id : null;
  },
  tabFromHash() {
    const raw = location.hash.slice(1);
    let m = raw.match(/^representation\/([a-z0-9-]+)$/);
    if (!m) m = raw.match(/^representation=([a-z0-9-]+)$/);
    return m ? (this.resolveTab(m[1]) || this.active) : this.active;
  },

  byNewest(records) {
    return records.slice().sort((a, b) => this.parse(b.created_at) - this.parse(a.created_at));
  },
  visibleMonths(records, max = 10) {
    const months = [...new Set(records.map(r => this.monthKey(r.created_at)).filter(Boolean))].sort();
    return months.slice(-max);
  },
  countBy(records, fn) {
    const map = {};
    records.forEach(r => {
      const raw = fn(r); if (!raw) return;
      const key = String(raw).toLowerCase();
      if (!map[key]) map[key] = { name: String(raw), count: 0 };
      map[key].count++;
    });
    return Object.values(map).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  },
  topicCounts(records) {
    const map = {};
    const add = (raw, r) => {
      const name = String(raw || '').trim(); if (!name) return;
      const key = name.toLowerCase();
      const t = map[key] || (map[key] = { name, count: 0, months: {}, records: [] });
      if (t.records.includes(r.id)) return;
      t.records.push(r.id); t.count++;
      const m = this.monthKey(r.created_at);
      if (m) t.months[m] = (t.months[m] || 0) + 1;
    };
    records.forEach(r => {
      (r.tags || []).forEach(t => add(t, r));
      if (r.subject) add(r.subject, r);
    });
    return Object.values(map).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  },
  openThreads(records) {
    const open = { Commitment: 1, Question: 1, Hypothesis: 1, Task: 1 };
    const resolves = { resolves: 1, supersedes: 1, invalidates: 1, duplicates: 1 };
    return records.filter(r => open[r.record_type] && r.validity !== 'Expired' &&
      !(r.links || []).some(l => resolves[l.type]) &&
      !(r.annotations || []).some(a => a.state === 'resolved' || a.state === 'superseded'))
      .sort((a, b) => this.parse(a.created_at) - this.parse(b.created_at));
  },
  recentAnnotations(records) {
    const out = [];
    records.forEach(r => (r.annotations || []).forEach(a => out.push({ rec: r, ann: a })));
    return out.sort((a, b) => this.parse(b.ann.created_at) - this.parse(a.ann.created_at));
  },
  evolutionData(records) {
    const topics = this.topicCounts(records);
    const months = this.visibleMonths(records, 10);
    const remaining = topics.slice(6);
    const series = topics.slice(0, 6).map(t => ({
      name: t.name,
      total: t.count,
      values: months.map(m => t.months[m] || 0)
    }));
    const flowSeries = series.slice();
    if (remaining.length) {
      const values = months.map(m => remaining.reduce((n, t) => n + (t.months[m] || 0), 0));
      if (values.some(v => v > 0)) {
        flowSeries.push({
          name: 'Other',
          total: remaining.reduce((n, t) => n + t.count, 0),
          values,
          other: true
        });
      }
    }
    const half = Math.max(1, Math.floor(months.length / 2));
    const movers = topics.map(t => {
      const values = months.map(m => t.months[m] || 0);
      const first = values.slice(0, half).reduce((a, b) => a + b, 0);
      const second = values.slice(half).reduce((a, b) => a + b, 0);
      return { name: t.name, total: t.count, first, second, delta: second - first };
    }).filter(x => x.total >= 2)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || b.total - a.total || a.name.localeCompare(b.name))
      .slice(0, 6);
    return { topics, months, series, flowSeries, movers };
  },
  recurrenceData(records) {
    const topics = this.topicCounts(records);
    const recurring = topics.filter(t => t.count >= 2);
    const months = this.visibleMonths(records, 10);
    const cadence = records.filter(r => r.recurrence && r.recurrence !== 'None')
      .sort((a, b) => this.parse(b.created_at) - this.parse(a.created_at));
    const byId = {};
    records.forEach(r => { byId[r.id] = r; });
    const repeatLinks = [];
    const repeatTypes = { 'recurs-from': 1, duplicates: 1, 'version-of': 1, supersedes: 1 };
    records.forEach(r => (r.links || []).forEach(l => {
      if (repeatTypes[l.type] && byId[l.target]) repeatLinks.push({ from: r, to: byId[l.target], type: l.type });
    }));
    return { recurring, months, cadence, repeatLinks };
  },
  graphData(records) {
    const byId = {};
    records.forEach(r => { byId[r.id] = r; });
    const edges = [];
    let external = 0;
    const explicitPair = {};
    records.forEach(r => (r.links || []).forEach(l => {
      if (!byId[l.target] || l.target === r.id) { if (!byId[l.target]) external++; return; }
      const key = [r.id, l.target].sort().join('::');
      explicitPair[key] = 1;
      edges.push({ a: r.id, b: l.target, type: l.type || 'related-to', kind: 'link' });
    }));
    const tagMap = {};
    records.forEach(r => (r.tags || []).forEach(t => {
      const k = String(t || '').trim().toLowerCase(); if (!k) return;
      (tagMap[k] || (tagMap[k] = [])).push(r.id);
    }));
    const weights = {};
    Object.values(tagMap).forEach(ids => {
      const unique = [...new Set(ids)].slice(0, 24);
      for (let i = 0; i < unique.length; i++) for (let j = i + 1; j < unique.length; j++) {
        const key = [unique[i], unique[j]].sort().join('::');
        if (explicitPair[key]) continue;
        weights[key] = (weights[key] || 0) + 1;
      }
    });
    const simEdges = Object.entries(weights)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 70)
      .map(([key, w]) => { const [a, b] = key.split('::'); return { a, b, type: 'shared-tags ×' + w, kind: 'similar' }; });
    edges.push(...simEdges);
    const degree = {};
    records.forEach(r => { degree[r.id] = 0; });
    edges.forEach(e => { degree[e.a] = (degree[e.a] || 0) + 1; degree[e.b] = (degree[e.b] || 0) + 1; });
    const most = records.slice().sort((a, b) => (degree[b.id] || 0) - (degree[a.id] || 0) || this.parse(b.created_at) - this.parse(a.created_at));
    const isolated = records.filter(r => !degree[r.id]);
    return {
      byId, edges, degree, most, isolated,
      linkCount: edges.filter(e => e.kind === 'link').length,
      simCount: simEdges.length, external
    };
  },

  panel(title, note, body, foot) {
    return `<section class="rep-panel">
      <header class="rep-panel-head">
        <h3>${title}</h3>
        ${note ? `<p class="rep-panel-note">${note}</p>` : ''}
      </header>
      <div class="rep-panel-body">${body}</div>
      ${foot ? `<footer class="rep-panel-foot">${foot}</footer>` : ''}
    </section>`;
  },
  emptyHTML(text) {
    return `<div class="rep-empty"><p>${this.esc(text)}</p></div>`;
  },
  recordRow(r, meta) {
    return `<button type="button" class="rep-row" data-ui-click="MAD.record.showDetail" data-ui-arg1="${this.esc(r.id)}">
      <span class="rep-row-kind">${this.esc(r.record_type || 'Record')}</span>
      <span class="rep-row-title">${this.esc(this.short(r.content || '(untitled)', 88))}</span>
      <span class="rep-row-meta">${meta || ''}</span>
    </button>`;
  },

  tabStripHTML(active) {
    const activeFam = (this.TABS.find(t => t.id === active) || this.TABS[0]).family;
    return `<nav class="rep-tabstrip animate-in" id="repTabStrip" aria-label="Representation views">
      ${this.FAMILIES.map((fam, i) => {
        const tabs = this.TABS.filter(t => t.family === fam.name);
        return `${i ? '<span class="rep-nav-sep" role="presentation" aria-hidden="true"></span>' : ''}
        <div class="rep-nav-group${fam.name === activeFam ? ' is-active' : ''}" role="presentation" data-family="${fam.name}">
          <span class="rep-nav-icon" aria-hidden="true">${MAD.icon(fam.icon, 16)}</span>
          <div class="rep-nav-tabs" role="tablist" aria-label="${fam.name}">${tabs.map(t =>
            `<button class="rep-tabbtn${t.id === active ? ' active' : ''}" id="repTab-${t.id}" data-tab="${t.id}" role="tab" aria-selected="${t.id === active}" aria-controls="repHost" tabindex="${t.id === active ? 0 : -1}">${t.label}</button>`).join('')}</div>
        </div>`;
      }).join('')}
    </nav>`;
  },

  readingFor(id, records) {
    if (!records.length) return null;
    const total = records.length;
    if (id === 'summary') {
      const types = Object.keys(MAD.Store.getStats().byType).length;
      const domains = Object.keys(MAD.Store.getStats().byDomain).length;
      const open = this.openThreads(records).length;
      const anns = this.recentAnnotations(records).length;
      const top = this.countBy(records, r => r.record_type || 'Record')[0];
      return {
        lead: `${total} records across ${this.plural(domains, 'domain', 'domains')} — ${open} open thread${open === 1 ? '' : 's'}.`,
        sub: `${this.plural(types, 'type', 'types')} · ${top ? this.esc(top.name) + ' leads the mix' : 'no type yet'} · ${this.plural(anns, 'annotation', 'annotations')} · ${this.plural(records.reduce((n, r) => n + (r.links || []).length, 0), 'link', 'links')}.`
      };
    }
    if (id === 'continuity') {
      const latest = this.byNewest(records)[0];
      const open = this.openThreads(records);
      const anns = this.recentAnnotations(records);
      const links = records.reduce((n, r) => n + (r.links || []).length, 0);
      return {
        lead: `Last entry: ${this.esc(latest.record_type || 'record')} — ${this.esc(this.short(latest.content || '(untitled)', 58))}.`,
        sub: `${this.plural(total, 'record', 'records')} · ${open.length} open threads · ${this.plural(anns.length, 'annotation', 'annotations')} · ${this.plural(links, 'typed link', 'typed links')}.`
      };
    }
    if (id === 'time-reference') {
      const counts = this.countBy(records, r => r.horizon || 'Unknown');
      const top = counts[0]; const months = this.visibleMonths(records, 100).length;
      return {
        lead: `${this.esc(top.name)} is the archive’s dominant horizon.`,
        sub: `${top.count} of ${total} records · ${this.plural(months, 'month', 'months')} covered · ${counts.length} horizon${counts.length === 1 ? '' : 's'} in use.`
      };
    }
    if (id === 'topic-evolution') {
      const d = this.evolutionData(records);
      const top = d.series[0];
      if (!top) return {
        lead: 'No themes tagged yet.',
        sub: `${this.plural(records.length, 'record', 'records')} · add tags or subject to map themes.`
      };
      const riser = d.movers.filter(m => m.delta > 0).sort((a, b) => b.delta - a.delta)[0];
      const faller = d.movers.filter(m => m.delta < 0).sort((a, b) => a.delta - b.delta)[0];
      let lead = `${this.esc(top.name)} leads the theme mix.`;
      if (riser) lead = `${this.esc(riser.name)} is rising fastest — +${riser.delta} in the recent half.`;
      else if (faller) lead = `${this.esc(faller.name)} is fading — ${faller.delta} in the recent half.`;
      return {
        lead,
        sub: `${this.plural(d.series.length, 'theme', 'themes')} graphed · ${this.plural(d.months.length, 'month', 'months')} · tags + subject.`
      };
    }
    if (id === 'record-graph') {
      const g = this.graphData(records);
      const hub = g.most[0];
      const deg = hub ? (g.degree[hub.id] || 0) : 0;
      if (!deg) return {
        lead: 'The archive is a field of separate points.',
        sub: `${this.plural(total, 'record', 'records')} · no shared tags or typed links yet · ${g.external ? g.external + ' external targets' : 'no external targets'}.`
      };
      return {
        lead: `“${this.esc(this.short(hub.content || '(untitled)', 54))}” is the most connected record.`,
        sub: `${deg} connections · ${this.plural(g.edges.length, 'edge', 'edges')} total · ${g.isolated.length} island${g.isolated.length === 1 ? '' : 's'} · ${g.linkCount} typed links.`
      };
    }
    if (id === 'recurrence') {
      const d = this.recurrenceData(records);
      const top = d.recurring[0];
      if (!top) return {
        lead: 'Nothing repeats yet.',
        sub: `${this.plural(d.cadence.length, 'cadence record', 'cadence records')} · ${this.plural(d.repeatLinks.length, 'repeat link', 'repeat links')}.`
      };
      return {
        lead: `${this.esc(top.name)} keeps returning — ${this.plural(top.count, 'record', 'records')}.`,
        sub: `${this.plural(d.recurring.length, 'returning theme', 'returning themes')} · ${this.plural(d.cadence.length, 'cadence record', 'cadence records')} · ${this.plural(d.repeatLinks.length, 'repeat link', 'repeat links')}.`
      };
    }
    if (id === 'time-line') {
      const hours = Array(24).fill(0);
      const days = {};
      let min = Infinity, max = -Infinity;
      records.forEach(r => {
        const t = this.parse(r.created_at); if (!t) return;
        const d = new Date(t);
        hours[d.getHours()]++;
        const k = String(r.created_at).slice(0, 10); days[k] = (days[k] || 0) + 1;
        if (t < min) min = t; if (t > max) max = t;
      });
      const topHour = hours.indexOf(Math.max(...hours));
      const busiest = Object.entries(days).sort((a, b) => b[1] - a[1])[0];
      const span = (isFinite(min) && isFinite(max)) ? Math.max(1, Math.round((max - min) / 86400000)) : 1;
      return {
        lead: `Most captures land around ${String(topHour).padStart(2, '0')}:00.`,
        sub: `${this.plural(total, 'record', 'records')} · ${span} day${span === 1 ? '' : 's'} span · busiest ${this.esc(busiest ? busiest[0] : '—')} (${busiest ? busiest[1] : 0}).`
      };
    }
    return null;
  },

  summaryHTML(records) {
    if (!records.length) return this.panel('Summary', 'The archive at a glance', this.emptyHTML('The archive starts empty. Capture a record to build the summary.'));
    const stats = MAD.Store.getStats();
    const annotations = records.reduce((n, r) => n + (r.annotations || []).length, 0);
    const links = records.reduce((n, r) => n + (r.links || []).length, 0);
    const stat = (value, label, note) => `<div class="rep-summary-stat">
      <span class="rep-summary-stat-v">${value}</span>
      <span class="rep-summary-stat-l">${label}</span>
      <span class="rep-summary-stat-n">${note}</span>
    </div>`;
    const statHTML = `<div class="rep-summary-stats animate-in">
      ${stat(records.length, 'Records', this.windowLabel())}
      ${stat(Object.keys(stats.byType).length, 'Types', 'kinds of memory')}
      ${stat(Object.keys(stats.byDomain).length, 'Domains', 'areas of work and life')}
      ${stat(annotations, 'Annotations', 'appended commentary')}
      ${stat(links, 'Links', 'typed relationships')}
    </div>`;

    const months = this.visibleMonths(records, 10);
    const counts = months.map(m => records.filter(r => this.monthKey(r.created_at) === m).length);
    const max = Math.max(1, ...counts);
    const W = 520, H = 200, padL = 30, padR = 12, padT = 20, padB = 28;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    let volume = `<svg class="rep-summary-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records by creation month">`;
    for (let g = 0; g <= 3; g++) {
      const yy = padT + plotH * (g / 3);
      volume += `<line class="rep-summary-gridline" x1="${padL}" y1="${yy.toFixed(1)}" x2="${W - padR}" y2="${yy.toFixed(1)}"/>`;
    }
    const slot = plotW / Math.max(1, months.length);
    months.forEach((m, i) => {
      const c = counts[i];
      const bw = Math.max(8, slot * 0.56);
      const x = padL + slot * i + (slot - bw) / 2;
      const h = (c / max) * plotH;
      const y = padT + plotH - h;
      volume += `<rect class="rep-summary-bar" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${Math.max(1, h).toFixed(1)}" rx="2"><title>${this.esc(this.monthLabel(m))}: ${c} record${c === 1 ? '' : 's'}</title></rect>`;
      volume += `<text class="rep-summary-axis" x="${(x + bw / 2).toFixed(1)}" y="${H - 9}" text-anchor="middle">${this.esc(this.monthLabel(m))}</text>`;
      if (c) volume += `<text class="rep-summary-val" x="${(x + bw / 2).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle">${c}</text>`;
    });
    volume += '</svg>';

    const mixAll = this.countBy(records, r => r.record_type || 'Record');
    const topMix = mixAll.slice(0, 6);
    const restMix = mixAll.slice(6);
    const mix = topMix.slice();
    if (restMix.length) mix.push({ name: 'Other', count: restMix.reduce((n, x) => n + x.count, 0) });
    const colors = ['var(--oxford)', 'var(--gold)', 'var(--ink-3)', 'var(--ink-4)', 'var(--ink-5)', 'var(--ink-6)', 'var(--ink-5)'];
    const totalMix = Math.max(1, mix.reduce((n, x) => n + x.count, 0));
    let acc = 0;
    const stops = mix.map((x, i) => {
      const from = acc / totalMix * 100;
      acc += x.count;
      const to = acc / totalMix * 100;
      return `${colors[i] || 'var(--ink-5)'} ${from.toFixed(2)}% ${to.toFixed(2)}%`;
    }).join(', ');
    const mixHTML = `<div class="rep-mix">
      <div class="rep-mix-donut" style="background:conic-gradient(${stops})" role="img" aria-label="Record type mix">
        <span class="rep-mix-hole"><b>${records.length}</b><small>records</small></span>
      </div>
      <div class="rep-mix-legend">
        ${mix.map((x, i) => `<div class="rep-mix-row">
          <i class="rep-mix-dot c-${i}" aria-hidden="true"></i>
          <span class="rep-mix-name">${this.esc(x.name)}</span>
          <b>${x.count}</b>
          <em>${Math.round(x.count / totalMix * 100)}%</em>
        </div>`).join('')}
      </div>
    </div>`;

    return `${statHTML}
    <div class="rep-summary-grid">
      ${this.panel('Volume by Month', 'Records captured per creation month', volume)}
      ${this.panel('Type Mix', 'Share of the archive by record type', mixHTML)}
    </div>
    ${this.briefSectionHTML(records)}`;
  },

  getBrief() {
    if (this._briefEntry !== undefined) return this._briefEntry;
    try { this._briefEntry = JSON.parse(localStorage.getItem('mad.brief.v3') || 'null'); }
    catch (e) { this._briefEntry = null; }
    return this._briefEntry;
  },

  setBrief(entry) {
    this._briefEntry = entry || null;
    try {
      if (entry) localStorage.setItem('mad.brief.v3', JSON.stringify(entry));
      else localStorage.removeItem('mad.brief.v3');
    } catch (e) {}
  },

  briefStats(raw) {
    const claims = [];
    for (const s of raw.sections || []) for (const c of (s.claims || []).slice(0, 8)) claims.push(c);
    const withRefs = claims.filter(c => (c.refs || []).length);
    const certs = claims.map(c => c.certainty).filter(x => typeof x === 'number');
    return {
      claims: claims.length,
      withRefs: withRefs.length,
      mean: certs.length ? (certs.reduce((a, b) => a + b, 0) / certs.length) : null
    };
  },

  extractBriefJson(text) {
    let t = String(text || '').trim();
    if (!t) return { error: 'paste the model’s answer first' };
    if (t.startsWith('```')) t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const first = t.indexOf('{'), last = t.lastIndexOf('}');
    if (first < 0 || last <= first) return { error: 'no JSON object found in the pasted text' };
    t = t.slice(first, last + 1);
    try { return { value: JSON.parse(t) }; }
    catch (e) { return { error: 'not valid JSON — ' + e.message }; }
  },

  validateBrief(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'the answer must be a JSON object';
    if (raw.schema !== 'mad.brief.v3') return 'schema must be "mad.brief.v3"';
    const sections = raw.sections;
    if (!Array.isArray(sections)) return 'sections must be a list';
    const ids = sections.map(s => s && s.id);
    const expected = this.BRIEF_SECTIONS.map(s => s.id);
    const missing = expected.filter(id => !ids.includes(id));
    if (missing.length) return `sections: missing ${missing.join(', ')}`;
    const unknown = ids.filter(id => !expected.includes(id));
    if (unknown.length) return `sections: unknown ${unknown.join(', ')}`;
    if (!String(raw.headline || '').trim()) return 'headline must be a non-empty string';
    if (!String(raw.takeaway || '').trim()) return 'takeaway must be a non-empty string';
    for (const s of sections) {
      if (!Array.isArray(s.claims)) return `sections.${s.id}.claims must be a list`;
      for (let i = 0; i < Math.min(s.claims.length, 8); i++) {
        const c = s.claims[i], p = `sections.${s.id}.claims[${i}]`;
        if (!c || typeof c !== 'object') return `${p} must be an object`;
        if (!String(c.title || '').trim()) return `${p}.title must be a non-empty string`;
        if (!Array.isArray(c.refs || [])) return `${p}.refs must be a list of record ids`;
        const cert = c.certainty;
        if (cert != null && (typeof cert !== 'number' || Number.isNaN(cert) || cert < 0 || cert > 1)) {
          return `${p}.certainty must be a number 0-1 or null`;
        }
      }
    }
    return null;
  },

  briefRefChip(ref, record) {
    const short = String(ref).length > 14 ? String(ref).slice(0, 11) + '…' : String(ref);
    if (!record) {
      return `<button type="button" class="brief-ref is-missing" disabled title="Ref ${this.esc(ref)} — no such record in the archive. The model may have invented this id.">${this.esc(short)}</button>`;
    }
    return `<button type="button" class="brief-ref is-in" data-ui-click="MAD.record.showDetail" data-ui-arg1="${this.esc(ref)}" title="Ref ${this.esc(ref)} — open the record.">${this.esc(short)}</button>`;
  },

  briefCertainty(c) {
    if (c == null) return '<span class="brief-cert" title="The model did not state its confidence.">unstated</span>';
    const band = c >= 0.75 ? 'firm' : c >= 0.5 ? 'plausible' : 'tentative';
    const dots = Math.round(c * 4);
    const meter = '●'.repeat(dots) + '○'.repeat(4 - dots);
    return `<span class="brief-cert" title="The model’s own confidence that this sentence is correct: ${c}. Not a measured probability."><i>${meter}</i> ${band} ${c}</span>`;
  },

  briefClaimHTML(c, j, byId) {
    const refs = Array.isArray(c.refs) ? c.refs : [];
    return `<li class="brief-claim${typeof c.certainty === 'number' && c.certainty < 0.5 ? ' is-tentative' : ''}">
      <span class="brief-folio">${String(j + 1).padStart(2, '0')}</span>
      <div class="brief-claim-main">
        <span class="brief-claim-head">
          <span class="brief-claim-title">${this.esc(c.title || '')}</span>${this.briefCertainty(c.certainty)}
        </span>
        ${c.detail ? `<p class="brief-claim-detail">${this.esc(c.detail)}</p>` : ''}
        ${c.certainty_basis ? `<p class="brief-claim-basis">${this.esc(c.certainty_basis)}</p>` : ''}
        ${refs.length ? `<span class="brief-refs">${refs.map(r => this.briefRefChip(r, byId[r])).join('')}</span>` : ''}
      </div>
    </li>`;
  },

  briefCardHTML(section, entry, byId) {
    const tone = section.id === 'new' ? ' brief-card--focal' : section.id === 'release' ? ' brief-card--editorial' : '';
    const claims = Array.isArray(section.claims) ? section.claims : [];
    const withRefs = claims.filter(c => (c.refs || []).length).length;
    return `<article class="brief-card${tone}">
      <span class="brief-question">${this.esc(section.question || section.id)}</span>
      ${section.gloss ? `<p class="brief-gloss">${this.esc(section.gloss)}</p>` : ''}
      ${claims.length ? `<ol class="brief-claims">${claims.map((c, j) => this.briefClaimHTML(c, j, byId)).join('')}</ol>`
        : '<p class="brief-empty-claims">no claims</p>'}
      <span class="brief-card-foot">${claims.length} claim${claims.length === 1 ? '' : 's'} · ${withRefs} with record refs</span>
    </article>`;
  },

  briefSectionHTML(records) {
    if (!records.length) return '';
    const entry = this.getBrief();
    if (!entry || !entry.brief) {
      return `<section class="brief-section animate-in">
        <div class="brief-meta">
          <span class="brief-eyebrow">The model’s brief · current archive</span>
          <span class="brief-status">not generated</span>
        </div>
        <p class="brief-empty-note">No brief yet. Use <b>Generate brief</b> above — six questions, every claim traced to its records.</p>
        <div class="brief-grid">
          ${this.BRIEF_SECTIONS.map(s => `<article class="brief-card brief-card--empty">
            <span class="brief-question">${this.esc(s.question)}</span>
            <p class="brief-gloss">${this.esc(s.gloss)}</p>
            <div class="brief-ph" aria-hidden="true">
              <span class="brief-ph-bar"></span><span class="brief-ph-bar"></span><span class="brief-ph-bar"></span>
            </div>
            <span class="brief-card-foot">not generated</span>
          </article>`).join('')}
        </div>
      </section>`;
    }
    const b = entry.brief;
    const st = entry.stats || this.briefStats(b);
    const at = new Date(entry.at_ms || Date.now());
    const bits = [
      `saved ${at.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} ${at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}`,
      b.model && b.model.name ? `model ${this.esc(b.model.name)}` : 'model unstated',
      `window ${this.esc(entry.window || this.windowLabel())}`,
      `${st.claims} claims · ${st.withRefs} with record refs`,
      st.mean != null ? `mean model certainty ${st.mean.toFixed(2)}` : 'certainty unstated'
    ];
    const byId = {};
    MAD.Store.getAll().forEach(r => { byId[r.id] = r; });
    const sections = this.BRIEF_SECTIONS.map(tpl => {
      const found = (b.sections || []).find(x => x && x.id === tpl.id);
      return found || { id: tpl.id, question: tpl.question, gloss: tpl.gloss, claims: [] };
    });
    return `<section class="brief-section animate-in">
      <div class="brief-meta">
        <span class="brief-eyebrow">The model’s brief · current archive</span>
        <button type="button" class="brief-del" data-ui-click="MAD.Representation.deleteBrief">Delete</button>
      </div>
      <p class="brief-provenance">${bits.map(x => `<span>${x}</span>`).join('<i>·</i>')}</p>
      <p class="brief-head">${this.esc(b.headline || '')}</p>
      <div class="brief-grid">${sections.map(s => this.briefCardHTML(s, entry, byId)).join('')}</div>
      ${b.takeaway ? `<p class="brief-takeaway brief-closing">${this.esc(b.takeaway)}</p>` : ''}
      <p class="brief-cert-note">Certainty is the model’s own estimate that a sentence is correct given the archive export — not a measured probability. Record refs open the record; a ref the archive cannot find is flagged.</p>
    </section>`;
  },

  deleteBrief() {
    const done = () => {
      this.setBrief(null);
      const host = document.getElementById('repHost');
      if (host && this.active === 'summary') {
        host.innerHTML = this.hostHTML('summary', this.windowRecords());
        this.drawActive();
      }
    };
    if (window.AUTOREGIA && AUTOREGIA.confirmDialog) {
      AUTOREGIA.confirmDialog({
        title: 'Delete brief',
        message: 'The model’s brief is removed from this browser. This cannot be undone.',
        confirmText: 'Delete'
      }).then(ok => { if (ok) done(); });
    } else done();
  },

  buildBriefExport(records) {
    const out = [];
    let chars = 0, capped = '';
    const items = records.slice().sort((a, b) => this.parse(b.created_at) - this.parse(a.created_at));
    for (const r of items) {
      if (out.length >= 500) { capped = 'items'; break; }
      const proj = {
        id: r.id, record_type: r.record_type || null, content: r.content || '',
        detail: r.detail || '', domain: r.domain || null, subject: r.subject || null,
        tags: r.tags || [], created_at: r.created_at || null, updated_at: r.updated_at || null,
        horizon: r.horizon || null, relevance: r.relevance || null,
        recurrence: r.recurrence || null, validity: r.validity || null,
        confidence: r.confidence || null, evidence_level: r.evidence_level || null,
        source_type: r.source_type || null, verification_status: r.verification_status || null,
        annotations: (r.annotations || []).map(a => ({ kind: a.kind || 'note', text: a.text || '', created_at: a.created_at || null, state: a.state || null })),
        links: (r.links || []).map(l => ({ type: l.type || null, target: l.target || null, note: l.note || null }))
      };
      const size = (JSON.stringify(proj).length + 2) * 2;
      if (chars + size > 240000 && out.length) { capped = 'budget'; break; }
      chars += size;
      out.push(proj);
    }
    const payload = {
      system: 'mad', exported_at: new Date().toISOString(),
      count: out.length, total: records.length,
      capped: capped || undefined, records: out
    };
    return { payload, text: JSON.stringify(payload, null, 2) };
  },

  briefPromptText() {
    const ta = document.getElementById('madLoopPrompt');
    return (ta && ta.value.trim()) || localStorage.getItem('mad.briefPrompt.v3') || this.DEFAULT_BRIEF_PROMPT;
  },

  openModelLoop() {
    const records = this.windowRecords();
    if (!records.length) { MAD.toast('Nothing to export yet'); return; }
    const exp = this.buildBriefExport(records);
    const payloadText = exp.text;
    const payload = exp.payload;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal loop-modal" role="dialog" aria-labelledby="madLoopTitle">
      <div class="modal-header">
        <div>
          <span class="doc-kicker">Record · instruments</span>
          <h2 id="madLoopTitle">Model loop — MAD</h2>
        </div>
        <button class="btn-icon" type="button" aria-label="Close" data-mad-loop-close>${MAD.icon('x', 16)}</button>
      </div>
      <p class="loop-lede">Export the archive as JSON, take prompt and payload to any model, and bring the structured reading back. MAD sends nothing anywhere — the copy and the paste are yours.</p>
      <div class="modal-body loop-body">
        <section class="loop-step">
          <span class="loop-step-k">1 · Export</span>
          <span class="loop-export-meta" id="madLoopExportMeta"></span>
          <div class="loop-actions">
            <button type="button" class="btn btn-secondary btn-sm" data-mad-loop-copy="json">Copy JSON</button>
            <button type="button" class="btn btn-secondary btn-sm" data-mad-loop-copy="both">Copy prompt + JSON</button>
            <button type="button" class="btn btn-secondary btn-sm" data-mad-loop-download>Download</button>
          </div>
          <details class="loop-preview"><summary>preview</summary>
            <pre class="sum-json" id="madLoopJson" aria-label="JSON preview of the archive">${this.esc(payloadText.length > 8000 ? payloadText.slice(0, 8000) + '\n\n… preview truncated' : payloadText)}</pre>
          </details>
        </section>
        <section class="loop-step">
          <span class="loop-step-k">2 · Prompt</span>
          <span class="loop-export-meta">editable · remembered on this machine · the schema the model must answer with</span>
          <button type="button" class="btn btn-secondary btn-sm loop-reset" id="madLoopPromptReset">Reset</button>
          <textarea class="sum-prompt" id="madLoopPrompt" rows="7" spellcheck="false"></textarea>
        </section>
        <section class="loop-step">
          <span class="loop-step-k">3 · Bring it back</span>
          <span class="loop-export-meta">paste the model’s JSON answer — it is validated before it can be saved</span>
          <textarea class="sum-paste" id="madLoopPaste" rows="7" placeholder="Paste the model's mad.brief.v3 answer here."></textarea>
          <p class="loop-verdict" id="madLoopVerdict" role="status" aria-live="polite"></p>
        </section>
      </div>
      <div class="modal-footer">
        <span class="loop-foot-gap"></span>
        <button type="button" class="btn btn-secondary btn-sm" data-mad-loop-close>Cancel</button>
        <button type="button" class="btn btn-primary btn-sm" id="madLoopSave" disabled>Save brief</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    const q = (sel) => ov.querySelector(sel);
    const promptTa = q('#madLoopPrompt'), pasteTa = q('#madLoopPaste'), verdict = q('#madLoopVerdict'), saveBtn = q('#madLoopSave');
    promptTa.value = localStorage.getItem('mad.briefPrompt.v3') || this.DEFAULT_BRIEF_PROMPT;
    const meta = q('#madLoopExportMeta');
    if (meta) {
      const bytes = payloadText.length;
      const bits = [`${payload.count} records of ${payload.total}`, `${(bytes / 1024).toFixed(1)} kB`, `≈ ${Math.round(bytes / 4 / 1000)}k tokens`];
      if (payload.capped) bits.push(payload.capped === 'items' ? 'capped at 500 items' : 'byte budget reached');
      meta.textContent = bits.join(' · ');
    }
    promptTa.addEventListener('input', () => { try { localStorage.setItem('mad.briefPrompt.v3', promptTa.value); } catch (e) {} });
    q('#madLoopPromptReset').addEventListener('click', () => {
      promptTa.value = this.DEFAULT_BRIEF_PROMPT;
      try { localStorage.setItem('mad.briefPrompt.v3', this.DEFAULT_BRIEF_PROMPT); } catch (e) {}
      MAD.toast('Prompt reset');
    });
    const copy = (text, label) => {
      const done = () => MAD.toast(label + ' copied');
      const fallback = () => {
        const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { MAD.toast('Copy failed — select the text manually'); }
        ta.remove();
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback);
      else fallback();
    };
    ov.querySelectorAll('[data-mad-loop-copy]').forEach(btn => btn.addEventListener('click', () => {
      if (btn.dataset.madLoopCopy === 'both') copy(this.briefPromptText() + '\n\n' + payloadText, 'Prompt + JSON');
      else copy(payloadText, 'JSON');
    }));
    q('[data-mad-loop-download]').addEventListener('click', () => {
      const blob = new Blob([payloadText], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'mad-records.json'; a.click(); URL.revokeObjectURL(a.href);
      MAD.toast('Export downloaded');
    });
    let parsed = null;
    const onPaste = () => {
      const ex = this.extractBriefJson(pasteTa.value);
      if (ex.error) { parsed = null; saveBtn.disabled = true; verdict.textContent = ex.error; verdict.className = 'loop-verdict is-error'; return; }
      const err = this.validateBrief(ex.value);
      if (err) { parsed = null; saveBtn.disabled = true; verdict.textContent = err; verdict.className = 'loop-verdict is-error'; return; }
      parsed = ex.value;
      const st = this.briefStats(parsed);
      const bits = [`${st.claims} claims`, `${st.withRefs} with record refs`, st.mean != null ? `mean certainty ${st.mean.toFixed(2)}` : 'certainty unstated'];
      verdict.textContent = bits.join(' · ');
      verdict.className = 'loop-verdict is-ok';
      saveBtn.disabled = false;
    };
    pasteTa.addEventListener('input', onPaste);
    saveBtn.addEventListener('click', () => {
      if (!parsed) return;
      this.setBrief({ brief: parsed, stats: this.briefStats(parsed), at_ms: Date.now(), count: payload.count, window: this.windowLabel() });
      MAD.toast('Brief saved · ' + this.briefStats(parsed).claims + ' claims');
      close();
      const host = document.getElementById('repHost');
      if (host && this.active === 'summary') {
        host.innerHTML = this.hostHTML('summary', this.windowRecords());
        this.drawActive();
      }
    });
    this._loopDlg = AUTOREGIA.dialog(ov, {
      label: 'Model loop',
      invoker: document.activeElement,
      onClose: () => { this._loopDlg = null; ov.remove(); }
    });
    const close = () => { if (this._loopDlg) this._loopDlg.close(); else ov.remove(); };
    ov.addEventListener('click', (e) => { if (e.target.closest('[data-mad-loop-close]')) close(); });
  },

  continuityHTML(records) {
    if (!records.length) return this.panel('Continuity', 'Ship’s log', this.emptyHTML('The archive starts empty. Capture a record to begin the log.'));
    const recent = this.byNewest(records).slice(0, 8);
    const open = this.openThreads(records).slice(0, 8);
    const anns = this.recentAnnotations(records).slice(0, 5);
    return `<div class="rep-cols">
      ${this.panel('Latest Entries', `${this.plural(records.length, 'record', 'records')} in the log`,
        `<div class="rep-list">${recent.map(r => this.recordRow(r, this.esc(this.age(r.created_at) + ' · ' + (r.domain || 'General')))).join('')}</div>`)}
      ${this.panel('Open Threads', 'Commitments, questions, hypotheses, tasks still open',
        open.length
          ? `<div class="rep-list">${open.map(r => this.recordRow(r, this.esc(this.age(r.created_at) + ' · ' + (r.record_type || '')))).join('')}</div>`
          : this.emptyHTML('No open threads.'))}
    </div>
    ${this.panel('Recent Annotations', 'Commentary appended to the record',
      anns.length
        ? `<div class="rep-list">${anns.map(x => `<button type="button" class="rep-row" data-ui-click="MAD.record.showDetail" data-ui-arg1="${this.esc(x.rec.id)}">
            <span class="rep-row-kind">${this.esc(x.ann.kind || 'note')}</span>
            <span class="rep-row-title">${this.esc(this.short(x.ann.text || '', 92))}</span>
            <span class="rep-row-meta">${this.esc(this.short(x.rec.content || '', 38))} · ${this.esc(this.age(x.ann.created_at))}</span>
          </button>`).join('')}</div>`
        : this.emptyHTML('No annotations yet.'))}`;
  },

  chartPanel(title, note, vizId, caption) {
    return `<section class="rep-panel">
      <header class="rep-panel-head"><h3>${title}</h3><p class="rep-panel-note">${note}</p></header>
      <div class="rep-panel-body">
        <div class="rep-viz" id="${vizId}"></div>
        <p class="rep-caption">${caption}</p>
      </div>
    </section>`;
  },

  topicEvolutionHTML(records) {
    if (!records.length) return this.panel('Topic Evolution', 'Theme movement across months', this.emptyHTML('Capture records with tags or subjects to see topics move over time.'));
    const d = this.evolutionData(records);
    if (!d.topics.length) return this.panel('Topic Evolution', 'Theme movement across months', this.emptyHTML('Add tags or subjects to a few records to see themes emerge.'));
    const maxAbs = Math.max(1, ...d.movers.map(x => Math.abs(x.delta)));
    const moverHTML = d.movers.length
      ? d.movers.map(m => {
          const w = Math.max(6, Math.round(Math.abs(m.delta) / maxAbs * 100));
          const dir = m.delta > 0 ? 'up' : m.delta < 0 ? 'down' : 'flat';
          return `<div class="rep-mover rep-mover-${dir}">
            <span class="rep-mover-name" title="${this.esc(m.name)}">${this.esc(m.name)}</span>
            <span class="rep-mover-delta">${m.delta > 0 ? '+' : ''}${m.delta}</span>
            <span class="rep-mover-track" aria-hidden="true"><i style="width:${w}%"></i></span>
          </div>`;
        }).join('')
      : this.emptyHTML('Not enough repeat themes to rank movers yet.');
    const domains = this.countBy(records, r => r.domain || 'General').slice(0, 5);
    const maxDom = Math.max(1, ...domains.map(x => x.count));
    const domainBars = domains.map(x => `<div class="rep-bar-row">
      <span class="rep-bar-label" title="${this.esc(x.name)}">${this.esc(x.name)}</span>
      <span class="rep-bar-track" aria-hidden="true"><i style="width:${Math.max(2, Math.round(x.count / maxDom * 100))}%"></i></span>
      <span class="rep-bar-n">${x.count}</span>
    </div>`).join('');
    const legend = `<div class="rep-flow-legend" aria-label="Theme totals">
      ${d.flowSeries.map((s, i) => `<span class="rep-flow-leg${s.other ? ' is-static' : ''}"><i class="rep-flow-dot s-${i}" aria-hidden="true"></i>${this.esc(s.name)} <b>${s.total}</b></span>`).join('')}
      <span class="rep-flow-note">tags + subject</span>
    </div>`;
    return `<div class="rep-split">
      ${this.panel('Theme Evolution', 'Stacked theme volume across creation months — tags + subject',
        `<div class="rep-viz rep-flow" id="repVizTopicEvolution"></div>${legend}<p class="rep-caption">Top ${Math.min(6, d.topics.length)} themes${d.flowSeries.some(x => x.other) ? ' + Other' : ''} by monthly record mentions.</p>`)}
      <div class="rep-stack">
        ${this.panel('Top Movers', 'Recent half of the timeline vs the earlier half', `<div class="rep-movers">${moverHTML}</div>`)}
        ${this.panel('Domains', `${this.plural(domains.length, 'domain', 'domains')} shown`, `<div class="rep-bars">${domainBars}</div>`)}
      </div>
    </div>`;
  },

  recurrenceHTML(records) {
    if (!records.length) return this.panel('Recurrence Map', 'What keeps returning', this.emptyHTML('The archive starts empty. Capture a record to see recurrence.'));
    const d = this.recurrenceData(records);
    const rows = d.recurring.slice(0, 8).map(t => `<div class="rep-echo-row">
      <span class="rep-echo-name" title="${this.esc(t.name)}">${this.esc(t.name)}</span>
      <span class="rep-echo-count">${t.count}×</span>
      <span class="rep-echo-months" aria-label="${this.esc(t.name)} by month">
        ${d.months.map(m => `<i class="rep-echo-dot${t.months[m] ? ' is-on' : ''}" title="${this.esc(m)}: ${t.months[m] || 0}"></i>`).join('')}
      </span>
    </div>`).join('');
    const cadence = d.cadence.slice(0, 8).map(r => this.recordRow(r, this.esc((r.recurrence || '') + ' · ' + this.age(r.created_at)))).join('');
    const repeats = d.repeatLinks.slice(0, 8).map(x => `<button type="button" class="rep-row" data-ui-click="MAD.record.showDetail" data-ui-arg1="${this.esc(x.from.id)}">
      <span class="rep-row-kind">${this.esc(x.type)}</span>
      <span class="rep-row-title">${this.esc(this.short(x.from.content || '(untitled)', 48))} → ${this.esc(this.short(x.to.content || x.to.id, 38))}</span>
      <span class="rep-row-meta">${this.esc(x.to.record_type || 'Record')}</span>
    </button>`).join('');
    return `<div class="rep-split">
      ${this.panel('Returning Themes', 'Themes revisited across records — tags + subject',
        d.recurring.length ? `<div class="rep-echo-list">${rows}</div>` : this.emptyHTML('No theme repeats yet.'))}
      <div class="rep-stack">
        ${this.panel('Recurring Cadences', `${this.plural(d.cadence.length, 'record', 'records')} with a cadence`,
          cadence ? `<div class="rep-list">${cadence}</div>` : this.emptyHTML('No recurring cadences.'))}
        ${this.panel('Repeats & Versions', 'duplicates · version-of · supersedes · recurs-from',
          repeats ? `<div class="rep-list">${repeats}</div>` : this.emptyHTML('No repeat links yet.'))}
      </div>
    </div>`;
  },

  graphHTML(records) {
    if (!records.length) return this.panel('Record Graph', 'Typed links + shared tags', this.emptyHTML('The archive starts empty. Capture records to see the graph.'));
    const g = this.graphData(records);
    const top = g.most.slice(0, 6);
    const topRows = top.map(r => this.recordRow(r, this.esc((g.degree[r.id] || 0) + ' conn · ' + (r.annotations || []).length + ' notes'))).join('');
    const islands = g.isolated.slice(0, 6).map(r => this.recordRow(r, this.esc((r.record_type || 'Record') + ' · ' + this.age(r.created_at)))).join('');
    return `<div class="rep-split rep-split-graph">
      ${this.panel('Record Graph', 'Typed links (solid) + shared tags (dashed) · tension red · lineage gold',
        `<div class="rep-viz rep-graph" id="repVizGraph"></div>
         <p class="rep-caption">${g.linkCount} typed links · ${g.simCount} shared-tag overlaps${g.external ? ' · ' + g.external + ' external target' + (g.external === 1 ? '' : 's') : ''}. Click a node to open the record.</p>`)}
      <div class="rep-stack">
        ${this.panel('Most Connected', 'Ordered by links and shared tags', top.length ? `<div class="rep-list">${topRows}</div>` : this.emptyHTML('No connections yet.'))}
        ${this.panel('Islands', `${this.plural(g.isolated.length, 'record', 'records')} without a link or shared tag`,
          islands ? `<div class="rep-list">${islands}</div>` : this.emptyHTML('Every record shares a thread.'))}
      </div>
    </div>`;
  },

  tabBody(id, records) {
    if (id === 'summary') return this.summaryHTML(records);
    if (id === 'continuity') return this.continuityHTML(records);
    if (id === 'time-reference') return records.length
      ? this.chartPanel('Time Reference', 'Horizon of each capture, by creation month', 'repVizTimeReference',
          'Each record’s <code>horizon</code> field aggregated by its creation month. The stacked area shows how each month’s captures were oriented — immediate, short-term, medium-term, long-term.')
      : this.panel('Time Reference', 'Horizon by creation month', this.emptyHTML('Capture timestamped records to see horizon.'));
    if (id === 'topic-evolution') return this.topicEvolutionHTML(records);
    if (id === 'record-graph') return this.graphHTML(records);
    if (id === 'recurrence') return this.recurrenceHTML(records);
    if (id === 'time-line') return records.length
      ? this.chartPanel('Time Line', 'One point per record · day × hour', 'repVizTimeLine',
          'Every record plotted by its creation timestamp: the horizontal axis spans the recording period, the vertical axis is the hour of day. Hover a point for the record.')
      : this.panel('Time Line', 'Record day × hour', this.emptyHTML('Capture timestamped records to plot the line.'));
    return '';
  },

  hostHTML(id, records) {
    const reading = this.readingFor(id, records);
    const action = id === 'summary' && records.length
      ? `<div class="rep-reading-side"><button type="button" class="btn btn-secondary btn-sm" data-ui-click="MAD.Representation.openModelLoop"><mad-icon name="sparkles" size="12"></mad-icon> Generate brief</button></div>`
      : '';
    const chapter = reading ? `<div class="rep-chapter"><div class="rep-reading">
      <div class="rep-reading-main">
        <span class="rep-reading-eye">Reading</span>
        <p class="rep-reading-lead">${reading.lead}</p>
        <p class="rep-reading-sub">${reading.sub}</p>
      </div>${action}
    </div></div>` : '';
    return `${chapter}${this.tabBody(id, records)}`;
  },

  render() {
    const allRecords = MAD.Store.getAll();
    const records = this.windowRecords(allRecords);
    const active = this.tabFromHash();
    this.active = active;
    const total = records.length;
    return `<div class="rep-page animate-in">
      <header class="rep-masthead">
        <div class="rep-mast-main">
          <span class="rep-eyebrow">Record · instruments</span>
          <h1>Representation</h1>
          <p class="rep-sub">Derivative readings of the ongoing record — what was captured, how it connects, and how it returns.</p>
        </div>
        <div class="rep-mast-side">
          ${this.windowSegHTML()}
        </div>
      </header>
      ${this.tabStripHTML(active)}
      <div class="rep-host" id="repHost" role="tabpanel" aria-labelledby="repTab-${active}">
        ${this.hostHTML(active, records)}
      </div>
    </div>`;
  },

  afterRender() {
    if (location.hash === '#representation/topic-landscape') history.replaceState(null, '', '#representation/topic-evolution');
    if (location.hash === '#representation/activity-heat-map') history.replaceState(null, '', '#representation/time-line');
    const nav = document.getElementById('repTabStrip');
    if (nav) {
      nav.querySelectorAll('.rep-tabbtn').forEach(b => {
        b.addEventListener('click', () => { if (b.dataset.tab !== this.active) this.showTab(b.dataset.tab); });
      });
      if (!nav.dataset.keysBound) {
        nav.dataset.keysBound = '1';
        nav.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
          const btn = e.target.closest('.rep-tabbtn');
          if (!btn) return;
          const group = [...btn.parentElement.querySelectorAll('.rep-tabbtn')];
          const i = group.indexOf(btn);
          const next = group[(i + (e.key === 'ArrowRight' ? 1 : -1) + group.length) % group.length];
          e.preventDefault();
          this.showTab(next.dataset.tab);
          next.focus();
        });
      }
    }
    this.drawActive();
  },

  showTab(id) {
    if (!this.TABS.some(t => t.id === id)) return;
    this.active = id;
    history.replaceState(null, '', '#representation/' + id);
    document.querySelectorAll('#repTabStrip .rep-tabbtn').forEach(b => {
      const on = b.dataset.tab === id;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
      b.setAttribute('tabindex', on ? '0' : '-1');
    });
    const fam = (this.TABS.find(t => t.id === id) || this.TABS[0]).family;
    document.querySelectorAll('#repTabStrip .rep-nav-group').forEach(g => g.classList.toggle('is-active', g.dataset.family === fam));
    const host = document.getElementById('repHost');
    if (!host) return;
    host.setAttribute('aria-labelledby', `repTab-${id}`);
    host.innerHTML = this.hostHTML(id, this.windowRecords());
    this.drawActive();
    const act = document.querySelector('#repTabStrip .rep-tabbtn.active');
    if (act && act.scrollIntoView) act.scrollIntoView({ inline: 'center', block: 'nearest' });
  },

  drawActive() {
    const id = this.active;
    if (id === 'time-reference') this.drawTimeReference('repVizTimeReference', false);
    else if (id === 'topic-evolution') this.drawTopicEvolution('repVizTopicEvolution');
    else if (id === 'time-line') this.drawTimeLine('repVizTimeLine', false);
    else if (id === 'record-graph') this.drawGraph('repVizGraph');
  },

  drawTopicEvolution(id) {
    const el = document.getElementById(id); if (!el) return;
    const records = this.windowRecords();
    if (!records.length) { el.innerHTML = ''; return; }
    const d = this.evolutionData(records);
    if (!d.months.length || !d.flowSeries.length) {
      el.innerHTML = '<p class="rep-empty-inline">No themes to plot yet.</p>';
      return;
    }
    const series = d.flowSeries;
    const W = 760, H = 300, padL = 42, padR = 16, padB = 30, padT = 18;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const n = d.months.length;
    const totals = d.months.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] || 0), 0));
    const max = Math.max(1, ...totals);
    const x = i => n > 1 ? padL + (i / (n - 1)) * plotW : padL + plotW / 2;
    const y = v => padT + plotH - (v / max) * plotH;
    const smooth = (pts) => {
      if (!pts.length) return '';
      let path = `M ${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
      for (let i = 0; i < pts.length - 1; i++) {
        const p0 = pts[i - 1] || pts[i];
        const p1 = pts[i];
        const p2 = pts[i + 1];
        const p3 = pts[i + 2] || p2;
        const c1x = p1[0] + (p2[0] - p0[0]) / 6;
        const c1y = p1[1] + (p2[1] - p0[1]) / 6;
        const c2x = p2[0] - (p3[0] - p1[0]) / 6;
        const c2y = p2[1] - (p3[1] - p1[1]) / 6;
        path += ` C ${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
      }
      return path;
    };
    let svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Topic evolution stacked area by month">`;
    for (let g = 0; g <= 4; g++) {
      const yy = padT + plotH * (g / 4);
      const val = Math.ceil(max * (4 - g) / 4);
      svg += `<line class="rep-flow-grid" x1="${padL}" y1="${yy.toFixed(1)}" x2="${W - padR}" y2="${yy.toFixed(1)}"/>`;
      svg += `<text class="rep-flow-axis" x="${padL - 8}" y="${(yy + 4).toFixed(1)}" text-anchor="end">${val}</text>`;
    }
    d.months.forEach((m, i) => {
      svg += `<text class="rep-flow-axis" x="${x(i).toFixed(1)}" y="${H - 10}" text-anchor="middle">${this.esc(this.monthLabel(m))}</text>`;
    });
    if (n === 1) {
      let lower = 0;
      series.forEach((s, si) => {
        const v = s.values[0] || 0; if (!v) return;
        const topY = y(lower + v), bottomY = y(lower);
        svg += `<rect class="rep-flow-area s-${si}" x="${(W / 2 - 70).toFixed(1)}" y="${topY.toFixed(1)}" width="140" height="${Math.max(1, bottomY - topY).toFixed(1)}"><title>${this.esc(s.name)} · ${this.esc(d.months[0])}: ${v} record${v === 1 ? '' : 's'}</title></rect>`;
        lower += v;
      });
    } else {
      let lower = new Array(n).fill(0);
      series.forEach((s, si) => {
        const upper = lower.map((v, i) => v + (s.values[i] || 0));
        const upperPts = upper.map((v, i) => [x(i), y(v)]);
        const lowerPts = lower.map((v, i) => [x(i), y(v)]);
        const area = `${smooth(upperPts)} ${smooth(lowerPts.slice().reverse()).replace(/^M/, 'L')} Z`;
        svg += `<path class="rep-flow-area s-${si}" d="${area}"><title>${this.esc(s.name)}</title></path>`;
        svg += `<path class="rep-flow-line s-${si}" d="${smooth(upperPts)}"/>`;
        upperPts.forEach((p, i) => {
          const v = s.values[i] || 0;
          if (!v) return;
          svg += `<circle class="rep-flow-hit" cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="8"><title>${this.esc(s.name)} · ${this.esc(d.months[i])}: ${v} record${v === 1 ? '' : 's'}</title></circle>`;
        });
        lower = upper;
      });
    }
    svg += '</svg>';
    el.innerHTML = svg;
  },

  drawGraph(id) {
    const el = document.getElementById(id); if (!el) return;
    const records = this.windowRecords();
    if (!records.length) { el.innerHTML = ''; return; }
    const g = this.graphData(records);
    const W = 860, H = 440;
    const domains = [...new Set(records.map(r => r.domain || 'General'))].sort();
    const clusters = {};
    domains.forEach(d => { clusters[d] = []; });
    records.forEach(r => { clusters[r.domain || 'General'].push(r); });
    const pos = {}, centers = {};
    domains.forEach((d, i) => {
      const angle = domains.length > 1 ? (-Math.PI / 2 + i * (2 * Math.PI / domains.length)) : 0;
      const cx = domains.length > 1 ? W / 2 + Math.cos(angle) * W * 0.30 : W / 2;
      const cy = domains.length > 1 ? H / 2 + Math.sin(angle) * H * 0.28 : H / 2;
      centers[d] = { cx, cy };
      const members = clusters[d];
      const R = members.length === 1 ? 0 : Math.min(58, 16 + members.length * 10);
      members.forEach((r, j) => {
        const a = (j / Math.max(1, members.length)) * Math.PI * 2;
        pos[r.id] = { x: cx + Math.cos(a) * R, y: cy + Math.sin(a) * R };
      });
    });
    const tension = { contradicts: 1, disputes: 1, violates: 1 };
    const lineage = { supersedes: 1, duplicates: 1, 'version-of': 1, 'derived-from': 1, 'recurs-from': 1 };
    const edgeHTML = g.edges.map(e => {
      const a = pos[e.a], b = pos[e.b]; if (!a || !b) return '';
      const cls = e.kind === 'similar' ? 'is-similar' : (tension[e.type] ? 'is-tension' : (lineage[e.type] ? 'is-lineage' : ''));
      return `<line class="rep-edge ${cls}" x1="${a.x.toFixed(1)}" y1="${a.y.toFixed(1)}" x2="${b.x.toFixed(1)}" y2="${b.y.toFixed(1)}"><title>${this.esc(e.type)}</title></line>`;
    }).join('');
    const hubs = g.most.slice(0, 6).map(r => r.id);
    const nodeHTML = records.map(r => {
      const p = pos[r.id]; if (!p) return '';
      const deg = g.degree[r.id] || 0;
      const rad = 4 + Math.min(7, deg * 1.1);
      const cls = deg === 0 ? 'is-island' : (deg >= 3 ? 'is-hub' : '');
      const title = `${r.record_type || 'Record'} · ${this.short(r.content || '(untitled)', 70)} · ${(r.domain || 'General')}`;
      const label = hubs.includes(r.id) && deg > 0
        ? `<text class="rep-node-label" x="${(p.x + rad + 5).toFixed(1)}" y="${(p.y + 3).toFixed(1)}">${this.esc(this.short(r.content || '', 22))}</text>`
        : '';
      return `<a class="rep-node-link" href="#record=${encodeURIComponent(r.id)}" aria-label="Open ${this.esc(title)}">
        <title>${this.esc(title)}</title>
        <circle class="rep-node ${cls}" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${rad.toFixed(1)}"></circle>
        ${label}
      </a>`;
    }).join('');
    const clusterLabels = domains.length <= 8 ? domains.map(d => {
      const c = centers[d];
      return `<text class="rep-cluster-label" x="${c.cx.toFixed(1)}" y="${(c.cy - 74).toFixed(1)}">${this.esc(this.short(d, 22))}</text>`;
    }).join('') : '';
    el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Record association graph">${edgeHTML}${nodeHTML}${clusterLabels}</svg>`;
  },

  /* ── 1. Time Reference ──────────────────────────────── */
  drawTimeReference(id, compact) {
    const el = document.getElementById(id); if (!el) return;
    const records = this.windowRecords();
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
    const W = el.clientWidth || (compact ? 380 : 700);
    const H = compact ? 150 : 300;
    const padL = compact ? 2 : 40, padB = compact ? 2 : 28, padT = compact ? 4 : 16, padR = compact ? 2 : 120;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const x = i => padL + (months.length > 1 ? (i / (months.length - 1)) * plotW : plotW / 2);
    const monthTotals = months.map(m => stacks.reduce((s, c) => s + (counts[c]?.[m] || 0), 0));
    const peak = Math.max(...monthTotals, 1);
    const cum = months.map(() => 0);

    let svg = `<svg class="rep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records by horizon and creation month">`;
    if (!compact) {
      for (let i = 0; i <= 4; i++) {
        const y = padT + plotH - (i / 4) * plotH;
        svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
      }
      months.forEach((m, i) => {
        svg += `<text x="${x(i)}" y="${H - 10}" font-size="12" fill="var(--color-text-muted)" text-anchor="middle">${m}</text>`;
      });
    }
    stacks.forEach((cat, si) => {
      const pts = [];
      months.forEach((m, i) => { cum[i] += counts[cat]?.[m] || 0; pts.push([x(i), padT + plotH - (cum[i] / peak) * plotH]); });
      let path = `M ${pts[0][0]},${padT + plotH}`;
      pts.forEach(p => path += ` L ${p[0]},${p[1]}`);
      path += ` L ${pts[pts.length - 1][0]},${padT + plotH} Z`;
      svg += `<path class="rep-series" data-c="${si}" d="${path}"><title>${cat}</title></path>`;
    });
    if (!compact) {
      stacks.forEach((c, si) => {
        const lx = W - padR + 8, ly = padT + si * 18;
        svg += `<rect class="rep-swatch" data-c="${si}" x="${lx}" y="${ly}" width="11" height="11"/>`;
        svg += `<text x="${lx + 16}" y="${ly + 9}" font-size="12" fill="var(--color-text-muted)">${c}</text>`;
      });
    }
    svg += '</svg>';
    el.innerHTML = svg;
  },

  /* ── 2. Time Line (scatter: day × hour) ─────────────── */
  drawTimeLine(id, compact) {
    const el = document.getElementById(id); if (!el) return;
    const records = this.windowRecords().filter(r => r.created_at);
    const times = records.map(r => new Date(r.created_at).getTime()).filter(t => !isNaN(t));
    if (!times.length) { el.innerHTML = '<p class="text-xs text-muted">No timestamped records.</p>'; return; }
    const minT = Math.min(...times), maxT = Math.max(...times);
    const span = Math.max(maxT - minT, 1);
    const W = el.clientWidth || (compact ? 380 : 700);
    const H = compact ? 150 : 300;
    const padL = compact ? 4 : 44, padB = compact ? 4 : 34, padT = compact ? 6 : 12, padR = compact ? 4 : 12;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const xT = t => padL + ((t - minT) / span) * plotW;
    let svg = `<svg class="rep-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Records plotted by creation date and hour">`;
    if (!compact) {
      for (let h = 0; h <= 24; h += 4) {
        const y = padT + (h / 24) * plotH;
        svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="var(--color-border-light)"/>`;
        svg += `<text x="${padL - 6}" y="${y + 3}" font-size="12" fill="var(--color-text-muted)" text-anchor="end">${String(h).padStart(2, '0')}:00</text>`;
      }
      const fmt = t => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      [minT, (minT + maxT) / 2, maxT].forEach((t, i) => {
        svg += `<text x="${xT(t)}" y="${H - 14}" font-size="12" fill="var(--color-text-muted)" text-anchor="${i === 0 ? 'start' : i === 2 ? 'end' : 'middle'}">${fmt(t)}</text>`;
      });
    }
    records.forEach(r => {
      const t = new Date(r.created_at).getTime(); if (isNaN(t)) return;
      const d = new Date(r.created_at);
      const hour = d.getHours() + d.getMinutes() / 60;
      const x = xT(t);
      const y = padT + (hour / 24) * plotH;
      svg += `<circle class="rep-dot" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${compact ? 3 : 4}" data-ui-click="MAD.record.showDetail" data-ui-arg1="${r.id}"><title>${this.esc((r.content || '').slice(0, 50))} · ${this.esc(r.record_type)} · ${d.toISOString().slice(0, 16)}</title></circle>`;
    });
    svg += '</svg>';
    el.innerHTML = svg;
  },


};
