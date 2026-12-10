/* ════════════════════════════════════════════════════════════
   MAD Record — CRUD, Editor, Viewer, List
   The list is an editorial table: one row per record, dates and
   counts visible without opening anything, and filters that
   compose instead of overwriting each other.
   ════════════════════════════════════════════════════════════ */
MAD.record = {
  filters: { q: '', type: '', domain: '', facet: '', from: '', to: '' },
  facetLabel: '',
  rangeLabel: '',
  sortKey: 'created_at',
  sortDir: 'desc',
  _editingId: null,
  _queryTimer: null
};

/* ── List ─────────────────────────────────────────────── */
MAD.record.esc = function(s) {
  if (s == null) return '';
  const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML;
};

MAD.record.hasFilters = function() {
  const f = this.filters;
  return !!(f.q || f.type || f.domain || f.facet || (f.from && f.to));
};

MAD.record.visible = function() {
  const f = this.filters;
  let rows = MAD.Store.getAll();
  if (f.q) {
    const q = f.q.toLowerCase();
    rows = rows.filter(r => [r.content, r.detail, r.subject, r.domain, r.record_type, r.id, (r.tags || []).join(' ')]
      .join(' ').toLowerCase().includes(q));
  }
  if (f.type) rows = rows.filter(r => r.record_type === f.type);
  if (f.domain) rows = rows.filter(r => (r.domain || 'General') === f.domain);
  if (f.facet === 'linked') rows = rows.filter(r => (r.links || []).length);
  if (f.facet === 'annotated') rows = rows.filter(r => (r.annotations || []).length);
  if (f.from && f.to) {
    const start = new Date(`${f.from}T00:00:00`).getTime();
    const end = new Date(`${f.to}T23:59:59.999`).getTime();
    rows = rows.filter(r => {
      const t = new Date(r.created_at).getTime();
      return t >= start && t <= end;
    });
  }
  return this.sortRows(rows);
};

MAD.record.sortRows = function(rows) {
  const dir = this.sortDir === 'asc' ? 1 : -1;
  const key = this.sortKey;
  const val = r => {
    if (key === 'created_at') return new Date(r.created_at || 0).getTime();
    if (key === 'notes') return (r.annotations || []).length;
    if (key === 'links') return (r.links || []).length;
    return String(r[key] == null ? '' : r[key]).toLowerCase();
  };
  return [...rows].sort((a, b) => {
    const x = val(a), y = val(b);
    if (x < y) return -1 * dir;
    if (x > y) return 1 * dir;
    return 0;
  });
};

MAD.record.renderList = function() {
  const f = this.filters;
  const stats = MAD.Store.getStats();
  const types = Object.keys(stats.byType).sort();
  const domains = Object.keys(stats.byDomain).sort();
  const opts = (list, cur) => list.map(v => `<option${v === cur ? ' selected' : ''}>${v}</option>`).join('');

  return `
    <div class="content-header">
      <div><span class="eyebrow">Archive</span><h1>Records</h1></div>
      <div class="actions">
        <button class="btn btn-secondary btn-sm" onclick="MAD.record.openEditor()"><mad-icon name="plus" size="15"></mad-icon> New Record</button>
      </div>
    </div>
    <div class="list-toolbar">
      <label class="sr-only" for="recFilterQ">Search records</label>
      <input type="search" id="recFilterQ" placeholder="Search records…" value="${this.esc(f.q)}"
             oninput="MAD.record.onQuery(this.value)">
      <select aria-label="Filter by type" onchange="MAD.record.setFilter('type', this.value)">
        <option value="">All Types</option>${opts(types, f.type)}
      </select>
      <select aria-label="Filter by domain" onchange="MAD.record.setFilter('domain', this.value)">
        <option value="">All Domains</option>${opts(domains, f.domain)}
      </select>
      <span id="facetSlot">${this.facetChipHTML()}</span>
      <button type="button" class="btn btn-ghost btn-sm" id="clearFilters"
              onclick="MAD.record.clearFilters()"${this.hasFilters() ? '' : ' hidden'}>Clear</button>
      <span class="list-count" id="listCount">${this.visible().length} records</span>
    </div>
    <div id="recordsBody">${this.tableHTML(this.visible())}</div>`;
};

MAD.record.facetChipHTML = function() {
  let html = '';
  if (this.filters.facet && this.facetLabel) {
    html += `<span class="filter-chip">${this.esc(this.facetLabel)}
      <button type="button" class="filter-chip-x" aria-label="Clear filter" onclick="MAD.record.setFilter('facet','')"><mad-icon name="x" size="11"></mad-icon></button>
    </span>`;
  }
  if (this.filters.from && this.filters.to && this.rangeLabel) {
    html += `<span class="filter-chip">${this.esc(this.rangeLabel)}
      <button type="button" class="filter-chip-x" aria-label="Clear date range" onclick="MAD.record.clearRange()"><mad-icon name="x" size="11"></mad-icon></button>
    </span>`;
  }
  return html;
};

MAD.record.tableHTML = function(rows) {
  if (!rows.length) {
    return `<div class="rec-empty">
      <p>No records match these filters.</p>
      <button class="btn btn-secondary btn-sm" onclick="MAD.record.clearFilters()">Clear filters</button>
    </div>`;
  }
  return `
    <div class="rec-table-wrap">
      <table class="rec-table">
        <colgroup>
          <col class="c-type"><col><col class="c-domain">
          <col class="c-num"><col class="c-num"><col class="c-date">
        </colgroup>
        <thead>
          <tr>
            ${this.th('record_type', 'Type', 'c-type')}
            ${this.th('content', 'Record')}
            ${this.th('domain', 'Domain', 'c-domain')}
            ${this.th('notes', 'Notes', 'c-num')}
            ${this.th('links', 'Links', 'c-num')}
            ${this.th('created_at', 'Recorded', 'c-date')}
          </tr>
        </thead>
        <tbody>
          ${rows.map(r => this.rowHTML(r)).join('')}
        </tbody>
      </table>
    </div>`;
};

MAD.record.th = function(key, label, cls) {
  const active = this.sortKey === key;
  const dir = active ? (this.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  return `<th${cls ? ` class="${cls}"` : ''} scope="col" aria-sort="${dir}">
    <button type="button" class="th-sort${active ? ' is-active' : ''}" onclick="MAD.record.setSort('${key}')">${label}${
      active ? `<span class="th-arrow" aria-hidden="true">${this.sortDir === 'asc' ? '↑' : '↓'}</span>` : ''}</button>
  </th>`;
};

MAD.record.rowHTML = function(r) {
  const notes = (r.annotations || []).length;
  const links = (r.links || []).length;
  const tagCount = (r.tags || []).length;
  const sub = [
    r.detail ? `<span class="rec-snippet" title="${this.esc(r.detail)}">${this.esc(r.detail)}</span>` : '<span class="rec-snippet"></span>',
    tagCount ? `<span class="rec-tagcount">${tagCount} tag${tagCount === 1 ? '' : 's'}</span>` : ''
  ].join('');
  return `<tr class="rec-row" onclick="MAD.record.rowClick(event, '${r.id}')">
    <td class="c-type"><span class="rec-type">${this.esc(r.record_type)}</span></td>
    <td class="c-record">
      <a class="rec-title" href="#record=${encodeURIComponent(r.id)}">${this.esc(r.content)}</a>
      <span class="rec-sub">${sub}</span>
    </td>
    <td class="c-domain">${this.esc(r.domain || '—')}</td>
    <td class="c-num" title="${notes} annotation${notes === 1 ? '' : 's'}">${notes || '—'}</td>
    <td class="c-num" title="${links} relationship${links === 1 ? '' : 's'}">${links || '—'}</td>
    <td class="c-date"><time datetime="${this.esc(r.created_at || '')}">${this.date(r.created_at)}</time></td>
  </tr>`;
};

MAD.record.rowClick = function(e, id) {
  if (e.target.closest('a')) return; // the title anchor owns the hash
  this.showDetail(id);
};

MAD.record.date = function(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return isNaN(d) ? '—' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
};

/* ── Filter state (all filters compose) ───────────────── */
MAD.record.setFilter = function(key, value) {
  this.filters[key] = value || '';
  if (key === 'facet' && !value) this.facetLabel = '';
  this.refreshList();
};

MAD.record.onQuery = function(value) {
  clearTimeout(this._queryTimer);
  this._queryTimer = setTimeout(() => {
    this.filters.q = value || '';
    this.refreshList();
  }, 150);
};

MAD.record.setSort = function(key) {
  if (this.sortKey === key) this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
  else { this.sortKey = key; this.sortDir = key === 'updated_at' ? 'desc' : 'asc'; }
  this.refreshList();
};

MAD.record.refreshList = function() {
  const body = document.getElementById('recordsBody');
  if (!body) return;
  body.innerHTML = this.tableHTML(this.visible());
  const count = document.getElementById('listCount');
  if (count) count.textContent = `${this.visible().length} records`;
  const slot = document.getElementById('facetSlot');
  if (slot) slot.innerHTML = this.facetChipHTML();
  const clear = document.getElementById('clearFilters');
  if (clear) clear.hidden = !this.hasFilters();
};

MAD.record.clearFilters = function() {
  this.filters = { q: '', type: '', domain: '', facet: '', from: '', to: '' };
  this.facetLabel = '';
  this.rangeLabel = '';
  MAD.navigate('records');
};

MAD.record.clearRange = function() {
  this.filters.from = '';
  this.filters.to = '';
  this.rangeLabel = '';
  this.refreshList();
};

MAD.record.filterByFacet = function(facet, label) {
  this.filters = { q: '', type: '', domain: '', facet: facet || '', from: '', to: '' };
  this.facetLabel = facet ? (label || '') : '';
  this.rangeLabel = '';
  MAD.navigate('records');
};

/* A period of the archive, handed over by the summary. */
MAD.record.filterByRange = function(label, from, to) {
  this.filters = { q: '', type: '', domain: '', facet: '', from: from || '', to: to || '' };
  this.facetLabel = '';
  this.rangeLabel = (from && to) ? (label || 'Date range') : '';
  MAD.navigate('records');
};

/* Browse the archive along one of its own axes (kind, domain):
   no filter is invented, the table is just ordered by it. */
MAD.record.browse = function(sortKey) {
  this.filters = { q: '', type: '', domain: '', facet: '', from: '', to: '' };
  this.facetLabel = '';
  this.rangeLabel = '';
  this.sortKey = sortKey;
  this.sortDir = 'asc';
  MAD.navigate('records');
};

// ── Record Editor Modal ────────────────────────────────
MAD.record.openEditor = function(id) {
  const rec = id ? MAD.Store.getById(id) : null;
  this._editingId = rec ? rec.id : null;
  document.getElementById('modalTitle').textContent = rec ? 'Edit Record' : 'New Record';
  document.getElementById('modalBody').innerHTML = this.editorForm(rec);
  const ov = document.getElementById('recordModal');
  ov.classList.remove('hidden');
  this._modal = AUTOREGIA.dialog(ov, { label: rec ? 'Edit record' : 'New record' });
  document.getElementById('edContent')?.focus();
};

MAD.record.closeModal = function() {
  document.getElementById('recordModal').classList.add('hidden');
  if (this._modal) { this._modal.close(); this._modal = null; }
  this._editingId = null;
};

MAD.record.editorForm = function(rec) {
  return `<div class="form-group"><label for="edContent">Content *</label>
    <textarea id="edContent" rows="2" placeholder="What do you want to record?">${rec?this.esc(rec.content):''}</textarea></div>
    <div class="form-error" id="edError" role="alert" hidden></div>
    <div class="form-group"><label for="edDetail">Detail / Notes</label>
      <textarea id="edDetail" rows="4" placeholder="Extended information...">${rec?this.esc(rec.detail):''}</textarea></div>
    <div class="meta-grid">
      <div class="form-group"><label for="edType">Type</label><select id="edType">
        ${['Idea','Goal','Decision','Task','Project','Event','Observation','Hypothesis','Question','Principle','Reference','Lesson','Meeting','Procedure','Commitment','Constraint','Resource','Opportunity'].map(t=>`<option${rec?.record_type===t?' selected':''}>${t}</option>`).join('')}
      </select></div>
      <div class="form-group"><label for="edDomain">Domain</label><input type="text" id="edDomain" value="${rec?this.esc(rec.domain||''):'Software Engineering'}"></div>
      <div class="form-group"><label for="edSubject">Subject</label><input type="text" id="edSubject" value="${rec?this.esc(rec.subject||''):''}"></div>
      <div class="form-group"><label for="edProject">Project</label><input type="text" id="edProject" value="${rec?this.esc(rec.project||''):'MAD Implementation'}"></div>
      <div class="form-group"><label for="edConfidence">Confidence</label><select id="edConfidence">
        ${['Very Low','Low','Medium','High','Very High'].map(c=>`<option${rec?.confidence===c?' selected':''}>${c}</option>`).join('')}
      </select></div>
      <div class="form-group"><label for="edDeadline">Deadline</label><input type="date" id="edDeadline" value="${rec?.deadline?rec.deadline.split('T')[0]:''}"></div>
    </div>
    <div class="meta-section open">
      <div class="meta-section-header" onclick="this.parentElement.classList.toggle('open')">
        <span class="chevron"><mad-icon name="chevron-right" size="14"></mad-icon></span> Tags
      </div>
      <div class="meta-section-body">
        <div class="tag-input-container" id="tagInputContainer" onclick="this.querySelector('input').focus()">
          ${(rec?.tags||[]).map(t=>this.tagChipHTML(t)).join('')}
          <input type="text" placeholder="Add tag + Enter" aria-label="Add tag" onkeydown="if(event.key==='Enter'){event.preventDefault();MAD.record.addTagFromInput(this);}">
        </div>
      </div>
    </div>`;
};

MAD.record.tagChipHTML = function(t) {
  return `<span class="tag-chip">${this.esc(t)}<button type="button" class="remove-tag" aria-label="Remove tag ${this.esc(t)}" onclick="event.stopPropagation();this.parentElement.remove()"><mad-icon name="x" size="11"></mad-icon></button></span>`;
};

MAD.record.addTagFromInput = function(input) {
  const v = input.value.trim();
  if (!v) return;
  input.insertAdjacentHTML('beforebegin', this.tagChipHTML(v));
  input.value = '';
};

// ── Save Record Handler ────────────────────────────────
document.addEventListener('click', (e) => {
  if (e.target.id === 'btnSaveRecord') { MAD.record.saveCurrent(); }
});

MAD.record.saveCurrent = async function() {
  const getTags = () => {
    const c = document.getElementById('tagInputContainer');
    if (!c) return [];
    return [...c.querySelectorAll('.tag-chip')]
      .map(el => (el.childNodes[0]?.textContent || '').trim())
      .filter(Boolean);
  };
  const data = {
    content: document.getElementById('edContent')?.value || '',
    detail: document.getElementById('edDetail')?.value || '',
    record_type: document.getElementById('edType')?.value || 'Idea',
    domain: document.getElementById('edDomain')?.value || '',
    subject: document.getElementById('edSubject')?.value || '',
    project: document.getElementById('edProject')?.value || '',
    confidence: document.getElementById('edConfidence')?.value || 'Medium',
    deadline: document.getElementById('edDeadline')?.value || null,
    tags: getTags(),
    state_class: getStateClass(document.getElementById('edType')?.value||'Idea')
  };
  const errEl = document.getElementById('edError');
  if (!data.content.trim()) {
    if (errEl) { errEl.textContent = 'Content is required.'; errEl.hidden = false; }
    document.getElementById('edContent')?.focus();
    return;
  }
  if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
  const editing = this._editingId;
  const rec = editing ? await MAD.Store.update(editing, data) : await MAD.Store.add(data);
  this.closeModal();
  MAD.navigate(MAD.currentView);
  MAD.toast(rec && rec._persisted === false
    ? 'Saved locally — CouchDB unreachable'
    : (editing ? 'Record updated' : 'Record saved'));
};

function getStateClass(type) {
  const m = {Goal:'Internal Cognitive',Decision:'Internal Cognitive',Task:'Task State',
    Project:'Task State',Event:'Environmental State',Observation:'Reflective State',
    Hypothesis:'Knowledge State',Question:'Reflective State',Principle:'Identity State',
    Reference:'Knowledge State',Lesson:'Reflective State',Idea:'Internal Cognitive',
    Meeting:'Social State',Procedure:'Knowledge State',Commitment:'Social State',
    Constraint:'Environmental State',Resource:'Environmental State',Opportunity:'Environmental State'};
  return m[type]||'Internal Cognitive';
}

// ── Detail Viewer ──────────────────────────────────────
MAD.record.showDetail = function(id) {
  const rec = MAD.Store.getById(id);
  if (!rec) return;
  document.getElementById('detailTitle').textContent = rec.record_type;
  document.getElementById('detailBody').innerHTML = this.detailHTML(rec);
  const ov = document.getElementById('detailModal');
  ov.classList.remove('hidden');
  this._detailModal = AUTOREGIA.dialog(ov, { label: rec.record_type + ' detail' });
};
MAD.record.closeDetail = function() {
  document.getElementById('detailModal').classList.add('hidden');
  if (this._detailModal) { this._detailModal.close(); this._detailModal = null; }
  // A row links to #record=<id>; without resetting the hash the
  // same row could not be opened twice.
  if (location.hash.startsWith('#record=')) {
    history.replaceState(null, '', '#' + (MAD.currentView || 'dashboard'));
  }
};

MAD.record.detailHTML = function(r) {
  return `<div class="record-detail">
    <div class="detail-header">
      <div>
        <div class="rc-type rc-type-plain" style="margin-bottom:var(--space-2)">${r.record_type}</div>
        <h1 class="detail-title">${this.esc(r.content)}</h1>
        <div class="detail-id">${r.id}</div>
      </div>
      <button class="btn btn-secondary btn-sm" onclick="MAD.record.closeDetail();MAD.record.openEditor('${r.id}')">Edit</button>
    </div>
    <div class="detail-meta-bar">
      ${r.domain?`<span class="rc-domain"><mad-icon name="folder" size="14"></mad-icon> ${this.esc(r.domain)}</span>`:''}
      ${r.created_at?`<span class="detail-when">recorded ${this.date(r.created_at)}</span>`:''}
      ${r.updated_at?`<span class="detail-when">updated ${this.date(r.updated_at)}</span>`:''}
    </div>
    ${r.detail?`<div class="detail-section"><h4>Detail</h4><div class="detail-content"><p>${this.esc(r.detail)}</p></div></div>`:''}
    ${r.tags?.length?`<div class="detail-section"><h4>Tags</h4>${r.tags.map(t=>`<span class="tag-chip" style="cursor:default">#${t}</span>`).join(' ')}</div>`:''}
    ${r.links?.length?`<div class="detail-section"><h4>Relationships (${r.links.length})</h4><ul class="link-list">${r.links.map(l=>`<li class="link-item" onclick="MAD.record.showDetail('${l.target}')"><span class="link-type">${l.type}</span> <mad-icon name="arrow-right" size="13"></mad-icon> ${l.target}</li>`).join('')}</ul></div>`:''}
    ${r.annotations?.length?`<div class="detail-section"><h4>Annotations (${r.annotations.length})</h4><ul class="annotation-list">${r.annotations.map(a=>`<li class="annotation-item"><div class="annotation-kind">${a.kind}</div><div class="annotation-text">${this.esc(a.text)}</div><div class="annotation-meta">${a.author} · ${new Date(a.created_at).toLocaleDateString()}</div></li>`).join('')}</ul></div>`:''}
    <div class="meta-section">
      <div class="meta-section-header" onclick="this.parentElement.classList.toggle('open')">
        <span class="chevron"><mad-icon name="chevron-right" size="14"></mad-icon></span> All Metadata
      </div>
      <div class="meta-section-body">
        <div class="meta-grid" style="font-size:var(--text-sm);color:var(--color-text-secondary);">
          <div><strong>State Class:</strong> ${r.state_class||'—'}</div><div><strong>Evidence:</strong> ${r.evidence_level||'—'}</div>
          <div><strong>Source:</strong> ${r.source_type||'—'}</div><div><strong>Horizon:</strong> ${r.horizon||'—'}</div>
          <div><strong>Relevance:</strong> ${r.relevance||'—'}</div>
          <div><strong>Recurrence:</strong> ${r.recurrence||'—'}</div><div><strong>Validity:</strong> ${r.validity||'—'}</div>
          <div><strong>Verification:</strong> ${r.verification_status||'—'}</div><div><strong>Owner:</strong> ${r.owner||'—'}</div>
          ${r.deadline?`<div><strong>Deadline:</strong> ${r.deadline.split('T')[0]}</div>`:''}
          <div><strong>Updated:</strong> ${r.updated_at?new Date(r.updated_at).toLocaleString():'—'}</div>
        </div>
      </div>
    </div>
  </div>`;
};
