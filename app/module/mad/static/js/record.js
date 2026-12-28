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
  page: 1,
  pageSize: 25,
  _queryTimer: null
};

/* ── List ─────────────────────────────────────────────── */
MAD.record.esc = function(s) {
  if (s == null) return '';
  const d = document.createElement('div'); d.textContent = String(s); return d.innerHTML;
};

MAD.record.countLabel = function(n) {
  return `${n} ${n === 1 ? 'record' : 'records'}`;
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
      <div><span class="eyebrow">Archive</span><h1>Records</h1>
        <p class="page-sub">Every capture in the archive — search, filter, and open a record.</p>
      </div>
    </div>
    <div class="list-toolbar">
      <label class="sr-only" for="recFilterQ">Search records</label>
      <input type="search" id="recFilterQ" class="search-input" placeholder="Search records…" value="${this.esc(f.q)}"
             data-ui-input="MAD.record.onQuery">
      <select aria-label="Filter by type" data-ui-change="MAD.record.onFilterChange" data-filter="type">
        <option value="">All types</option>${opts(types, f.type)}
      </select>
      <select aria-label="Filter by domain" data-ui-change="MAD.record.onFilterChange" data-filter="domain">
        <option value="">All domains</option>${opts(domains, f.domain)}
      </select>
      <span id="facetSlot">${this.facetChipHTML()}</span>
      <button type="button" class="btn btn-ghost btn-sm" id="clearFilters"
              data-ui-click="MAD.record.clearFilters"${this.hasFilters() ? '' : ' hidden'}>Clear</button>
      <span class="list-count" id="listCount">${this.countLabel(this.visible().length)}</span>
    </div>
    <div id="recordsBody">${this.recordsHTML()}</div>`;
};

MAD.record.facetChipHTML = function() {
  let html = '';
  if (this.filters.facet && this.facetLabel) {
    html += `<span class="filter-chip">${this.esc(this.facetLabel)}
      <button type="button" class="filter-chip-x" aria-label="Clear filter" data-ui-click="MAD.record.setFilter" data-ui-arg1="facet" data-ui-arg2=""><mad-icon name="x" size="12"></mad-icon></button>
    </span>`;
  }
  if (this.filters.from && this.filters.to && this.rangeLabel) {
    html += `<span class="filter-chip">${this.esc(this.rangeLabel)}
      <button type="button" class="filter-chip-x" aria-label="Clear date range" data-ui-click="MAD.record.clearRange"><mad-icon name="x" size="12"></mad-icon></button>
    </span>`;
  }
  return html;
};

MAD.record.tableHTML = function(rows) {
  if (!rows.length) {
    if (!MAD.Store.getAll().length) {
      return `<div class="rec-empty">
        <p>No records yet. The archive starts empty.</p>
      </div>`;
    }
    return `<div class="rec-empty">
      <p>No records match these filters.</p>
      <button class="btn btn-secondary btn-sm" data-ui-click="MAD.record.clearFilters">Clear filters</button>
    </div>`;
  }
  return `
    <div class="rec-table-wrap">
      <table class="rec-table">
        <colgroup>
          <col><col class="c-type"><col class="c-domain">
          <col class="c-num"><col class="c-num"><col class="c-date">
        </colgroup>
        <thead>
          <tr>
            ${this.th('content', 'Record')}
            ${this.th('record_type', 'Type', 'c-type')}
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

MAD.record.recordsHTML = function() {
  const rows = this.visible();
  const pages = Math.max(1, Math.ceil(rows.length / this.pageSize));
  this.page = Math.min(Math.max(1, this.page), pages);
  const start = (this.page - 1) * this.pageSize;
  const slice = rows.slice(start, start + this.pageSize);
  return this.tableHTML(slice) + this.pagerHTML(rows.length, pages, start, slice.length);
};

MAD.record.pagerHTML = function(total, pages, start, shown) {
  if (total <= this.pageSize) return '';
  const from = total ? start + 1 : 0;
  const to = start + shown;
  return `<nav class="rec-pager" aria-label="Record pages">
    <span class="rec-pager-status" aria-live="polite">${from}–${to} of ${total}</span>
    <div class="rec-pager-buttons">
      <button type="button" class="btn btn-secondary btn-sm" data-ui-click="MAD.record.setPage" data-ui-num1="${this.page - 1}"${this.page <= 1 ? ' disabled' : ''}>Previous</button>
      <button type="button" class="btn btn-secondary btn-sm" data-ui-click="MAD.record.setPage" data-ui-num1="${this.page + 1}"${this.page >= pages ? ' disabled' : ''}>Next</button>
    </div>
  </nav>`;
};

MAD.record.setPage = function(page) {
  const total = this.visible().length;
  const pages = Math.max(1, Math.ceil(total / this.pageSize));
  this.page = Math.min(Math.max(1, Number(page) || 1), pages);
  this.refreshList();
};

MAD.record.th = function(key, label, cls) {
  const active = this.sortKey === key;
  const dir = active ? (this.sortDir === 'asc' ? 'ascending' : 'descending') : 'none';
  return `<th${cls ? ` class="${cls}"` : ''} scope="col" aria-sort="${dir}">
    <button type="button" class="th-sort${active ? ' is-active' : ''}" data-ui-click="MAD.record.setSort" data-ui-arg1="${key}">${label}${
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
  return `<tr class="rec-row" data-ui-click="MAD.record.rowClick" data-ui-arg1="${r.id}" data-ui-event>
    <td class="c-record">
      <a class="rec-title" href="#record=${encodeURIComponent(r.id)}">${this.esc(r.content)}</a>
      <span class="rec-sub">${sub}</span>
    </td>
    <td class="c-type"><span class="rec-type">${this.esc(r.record_type)}</span></td>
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
  this.page = 1;
  this.refreshList();
};

MAD.record.onQuery = function(value) {
  if (value && typeof value === 'object') value = value.value;
  clearTimeout(this._queryTimer);
  this._queryTimer = setTimeout(() => {
    this.filters.q = value || '';
    this.page = 1;
    this.refreshList();
  }, 150);
};

MAD.record.onFilterChange = function(input) {
  this.setFilter(input.dataset.filter || '', input.value);
};

MAD.record.setSort = function(key) {
  if (this.sortKey === key) this.sortDir = this.sortDir === 'asc' ? 'desc' : 'asc';
  else { this.sortKey = key; this.sortDir = key === 'updated_at' ? 'desc' : 'asc'; }
  this.page = 1;
  this.refreshList();
};

MAD.record.refreshList = function() {
  const body = document.getElementById('recordsBody');
  if (!body) return;
  body.innerHTML = this.recordsHTML();
  const count = document.getElementById('listCount');
  if (count) count.textContent = this.countLabel(this.visible().length);
  const slot = document.getElementById('facetSlot');
  if (slot) slot.innerHTML = this.facetChipHTML();
  const clear = document.getElementById('clearFilters');
  if (clear) clear.hidden = !this.hasFilters();
};

MAD.record.clearFilters = function() {
  this.page = 1;
  this.filters = { q: '', type: '', domain: '', facet: '', from: '', to: '' };
  this.facetLabel = '';
  this.rangeLabel = '';
  MAD.navigate('records');
};

MAD.record.clearRange = function() {
  this.filters.from = '';
  this.filters.to = '';
  this.rangeLabel = '';
  this.page = 1;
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

// ── Record Editor Modal (creation only) ────────────────
MAD.record.openEditor = function() {
  document.getElementById('modalTitle').textContent = 'New record';
  document.getElementById('modalBody').innerHTML = this.editorForm(null);
  const ov = document.getElementById('recordModal');
  ov.classList.remove('hidden');
  this._modal = AUTOREGIA.dialog(ov, { label: 'New record' });
  document.getElementById('edContent')?.focus();
};

MAD.record.closeModal = function() {
  document.getElementById('recordModal').classList.add('hidden');
  if (this._modal) { this._modal.close(); this._modal = null; }
};

MAD.record.editorForm = function(rec) {
  return `<div class="form-group"><label for="edContent">Content *</label>
    <textarea id="edContent" rows="2" placeholder="What do you want to record?">${rec?this.esc(rec.content):''}</textarea></div>
    <div class="form-error" id="edError" role="alert" hidden></div>
    <div class="form-group"><label for="edDetail">Details</label>
      <textarea id="edDetail" rows="4" placeholder="Extended information...">${rec?this.esc(rec.detail):''}</textarea></div>
    <div class="meta-grid">
      <div class="form-group"><label for="edType">Type</label><select id="edType">
        ${['Idea','Goal','Decision','Task','Project','Event','Observation','Hypothesis','Question','Principle','Reference','Lesson','Meeting','Procedure','Commitment','Constraint','Resource','Opportunity','Action','Reading','Writing','Listening','Watching','Learning','None'].map(t=>`<option${rec?.record_type===t?' selected':''}>${t}</option>`).join('')}
      </select></div>
      <div class="form-group"><label for="edDomain">Domain</label>
        <div class="domain-input-container">
          <input type="text" id="edDomain" value="${rec?this.esc(rec.domain||''):'Software Engineering'}" autocomplete="off"
                 role="combobox" aria-autocomplete="list" aria-controls="domainSuggestions" aria-expanded="false"
                 data-ui-input="MAD.record.domainQuery" data-ui-focus="MAD.record.domainQuery"
                 data-ui-keydown="MAD.record.domainKey" data-ui-blur="MAD.record.domainBlur">
          <ul class="tag-suggestions domain-suggestions" id="domainSuggestions" role="listbox" aria-label="Existing domains" hidden></ul>
        </div>
      </div>
      <div class="form-group"><label for="edConfidence">Confidence</label><select id="edConfidence">
        ${['Very Low','Low','Medium','High','Very High'].map(c=>`<option${rec?.confidence===c?' selected':''}>${c}</option>`).join('')}
      </select></div>
    </div>
    <div class="meta-section open">
      <div class="meta-section-header" data-ui-toggle-parent="open">
        <span class="chevron"><mad-icon name="chevron-right" size="12"></mad-icon></span> Tags
      </div>
      <div class="meta-section-body">
        <div class="tag-input-container" id="tagInputContainer" data-ui-focus-input>
          ${(rec?.tags||[]).map(t=>this.tagChipHTML(t)).join('')}
          <input type="text" id="edTagInput" placeholder="Add @tag…" aria-label="Add tag" role="combobox" aria-expanded="false"
                 data-ui-input="MAD.record.tagQuery" data-ui-focus="MAD.record.tagQuery"
                 data-ui-keydown="MAD.record.tagKey" data-ui-blur="MAD.record.tagBlur">
          <ul class="tag-suggestions" role="listbox" aria-label="Existing tags" hidden></ul>
        </div>
      </div>
    </div>`;
};

MAD.record.tagChipHTML = function(t) {
  return `<span class="tag-chip" data-tag="${this.esc(t)}">@${this.esc(t)}<button type="button" class="remove-tag" aria-label="Remove tag ${this.esc(t)}" data-ui-remove-parent><mad-icon name="x" size="12"></mad-icon></button></span>`;
};

/* ── Domain autocomplete ───────────────────────────────
   Free text stays the source of truth — existing domains are
   offered as suggestions while typing, never forced. */
MAD.record.domainRegistry = function() {
  const counts = {};
  MAD.Store.getAll().forEach(r => {
    const v = String(r.domain || '').trim();
    if (v) counts[v] = (counts[v] || 0) + 1;
  });
  return counts;
};

MAD.record.domainSuggestions = function(query) {
  const counts = this.domainRegistry();
  const q = String(query || '').trim().toLowerCase();
  return Object.entries(counts)
    .filter(([d]) => !q || d.toLowerCase().includes(q))
    .sort((a, b) => {
      if (q) {
        const ap = a[0].toLowerCase().startsWith(q) ? 0 : 1;
        const bp = b[0].toLowerCase().startsWith(q) ? 0 : 1;
        if (ap !== bp) return ap - bp;
      }
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    })
    .slice(0, 8);
};

MAD.record.domainList = function(input) {
  return input.parentElement ? input.parentElement.querySelector('.domain-suggestions') : null;
};

MAD.record.domainQuery = function(input) {
  const list = this.domainList(input);
  if (!list) return;
  const rows = this.domainSuggestions(input.value);
  this._domainRows = rows;
  if (!rows.length) { this.domainClose(input); return; }
  list.innerHTML = rows.map(([d, n], i) => `
    <li class="tag-suggestion domain-suggestion" role="option" id="domainOpt${i}" aria-selected="false" data-domain="${this.esc(d)}"
        data-ui-mousedown="MAD.record.domainPickOption">
      <span class="domain-name">${this.esc(d)}</span>
      <span class="tag-count">${n} record${n === 1 ? '' : 's'}</span>
    </li>`).join('');
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  list.classList.remove('opens-up');
  const rect = input.getBoundingClientRect();
  if (window.innerHeight - rect.bottom < Math.min(220, rows.length * 34) + 12) list.classList.add('opens-up');
  this.domainSetActive(input, -1);
};

MAD.record.domainSetActive = function(input, i) {
  const list = this.domainList(input);
  if (!list) return;
  const opts = [...list.querySelectorAll('.domain-suggestion')];
  if (!opts.length) { this._domainActive = -1; return; }
  this._domainActive = Math.max(-1, Math.min(i, opts.length - 1));
  opts.forEach((o, idx) => {
    const on = idx === this._domainActive;
    o.classList.toggle('active', on);
    o.setAttribute('aria-selected', String(on));
  });
  if (this._domainActive >= 0) {
    input.setAttribute('aria-activedescendant', opts[this._domainActive].id);
    opts[this._domainActive].scrollIntoView({ block: 'nearest' });
  } else {
    input.removeAttribute('aria-activedescendant');
  }
};

MAD.record.domainKey = function(event, input) {
  const list = this.domainList(input);
  const open = list && !list.hidden;
  const rows = this._domainRows || [];
  if (open) {
    if (event.key === 'ArrowDown') { event.preventDefault(); this.domainSetActive(input, this._domainActive < 0 ? 0 : this._domainActive + 1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); this.domainSetActive(input, this._domainActive <= 0 ? rows.length - 1 : this._domainActive - 1); return; }
    if (event.key === 'Escape') { event.preventDefault(); this.domainClose(input); return; }
    if ((event.key === 'Enter' || event.key === 'Tab') && this._domainActive >= 0 && rows[this._domainActive]) {
      event.preventDefault();
      this.domainPick(input, rows[this._domainActive][0]);
      return;
    }
  }
};

MAD.record.domainPick = function(input, domain) {
  input.value = domain;
  this.domainClose(input);
  input.focus();
};

MAD.record.domainPickOption = function(event, option) {
  event.preventDefault();
  const input = option.closest('.domain-input-container')?.querySelector('input');
  if (input) this.domainPick(input, option.dataset.domain);
};

MAD.record.domainBlur = function(input) {
  setTimeout(() => this.domainClose(input), 120);
};

MAD.record.domainClose = function(input) {
  const list = this.domainList(input);
  if (list) list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  this._domainActive = -1;
  this._domainRows = [];
};

/* ── Tag mentions (@) and autocomplete ─────────────────
   Typing @ opens the archive's existing tags; storage stays
   plain, the chip only displays the mention form. */
MAD.record.tagRegistry = function() {
  const counts = {};
  MAD.Store.getAll().forEach(r => (r.tags || []).forEach(t => {
    const v = String(t || '').trim().replace(/^@/, '');
    if (v) counts[v] = (counts[v] || 0) + 1;
  }));
  return counts;
};

MAD.record.tagSuggestions = function(query) {
  const counts = this.tagRegistry();
  const q = String(query || '').toLowerCase().replace(/^@/, '');
  return Object.entries(counts)
    .filter(([t]) => !q || t.toLowerCase().includes(q))
    .sort((a, b) => {
      if (q) {
        const ap = a[0].toLowerCase().startsWith(q) ? 0 : 1;
        const bp = b[0].toLowerCase().startsWith(q) ? 0 : 1;
        if (ap !== bp) return ap - bp;
      }
      return b[1] - a[1] || a[0].localeCompare(b[0]);
    })
    .slice(0, 8);
};

MAD.record.tagList = function(input) {
  return input.parentElement ? input.parentElement.querySelector('.tag-suggestions') : null;
};

MAD.record.tagQuery = function(input) {
  const list = this.tagList(input);
  if (!list) return;
  if (!input.value.startsWith('@')) { this.tagClose(input); return; }
  const rows = this.tagSuggestions(input.value.slice(1));
  this._tagRows = rows;
  if (!rows.length) { this.tagClose(input); return; }
  list.innerHTML = rows.map(([t, n], i) => `
    <li class="tag-suggestion${i === 0 ? ' active' : ''}" role="option" id="tagOpt${i}" aria-selected="${i === 0}" data-tag="${this.esc(t)}"
        data-ui-mousedown="MAD.record.tagPickOption">
      <span class="tag-name">@${this.esc(t)}</span>
      <span class="tag-count">${n} record${n === 1 ? '' : 's'}</span>
    </li>`).join('');
  list.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  list.classList.remove('opens-up');
  const rect = input.getBoundingClientRect();
  if (window.innerHeight - rect.bottom < Math.min(220, rows.length * 34) + 12) list.classList.add('opens-up');
  this.tagSetActive(input, 0);
};

MAD.record.tagSetActive = function(input, i) {
  const list = this.tagList(input);
  if (!list) return;
  const opts = [...list.querySelectorAll('.tag-suggestion')];
  if (!opts.length) { this._tagActive = -1; return; }
  this._tagActive = Math.max(0, Math.min(i, opts.length - 1));
  opts.forEach((o, idx) => {
    const on = idx === this._tagActive;
    o.classList.toggle('active', on);
    o.setAttribute('aria-selected', String(on));
  });
  input.setAttribute('aria-activedescendant', opts[this._tagActive].id);
  opts[this._tagActive].scrollIntoView({ block: 'nearest' });
};

MAD.record.tagKey = function(event, input) {
  const list = this.tagList(input);
  const open = list && !list.hidden;
  if (open) {
    if (event.key === 'ArrowDown') { event.preventDefault(); this.tagSetActive(input, this._tagActive + 1); return; }
    if (event.key === 'ArrowUp') { event.preventDefault(); this.tagSetActive(input, this._tagActive - 1); return; }
    if (event.key === 'Escape') { event.preventDefault(); this.tagClose(input); return; }
    if (event.key === 'Enter') {
      event.preventDefault();
      const rows = this._tagRows || [];
      if (this._tagActive >= 0 && rows[this._tagActive]) {
        this.tagPick(input, rows[this._tagActive][0]);
      } else {
        this.addTagFromInput(input);
      }
      return;
    }
  }
  if (event.key === 'Enter' || event.key === ',') {
    event.preventDefault();
    this.addTagFromInput(input);
  }
};

MAD.record.tagPick = function(input, tag) {
  const container = input.parentElement;
  const exists = [...container.querySelectorAll('.tag-chip')]
    .some(el => String(el.dataset.tag || '').toLowerCase() === tag.toLowerCase());
  if (!exists) input.insertAdjacentHTML('beforebegin', this.tagChipHTML(tag));
  input.value = '';
  this.tagClose(input);
  input.focus();
};

MAD.record.addTagFromInput = function(input) {
  const v = String(input.value || '').trim().replace(/^@/, '').trim();
  if (!v) { input.value = ''; return; }
  this.tagPick(input, v);
};

MAD.record.tagPickOption = function(event, option) {
  event.preventDefault();
  const input = option.closest('.tag-input-container')?.querySelector('input');
  if (input) this.tagPick(input, option.dataset.tag);
};

MAD.record.tagBlur = function(input) {
  setTimeout(() => this.tagClose(input), 120);
};

MAD.record.tagClose = function(input) {
  const list = this.tagList(input);
  if (list) list.hidden = true;
  input.setAttribute('aria-expanded', 'false');
  input.removeAttribute('aria-activedescendant');
  this._tagActive = -1;
  this._tagRows = [];
};

// ── Save record Handler ────────────────────────────────
document.addEventListener('click', (e) => {
  if (e.target.id === 'btnSaveRecord') { MAD.record.saveCurrent(); }
});

MAD.record.saveCurrent = async function() {
  const getTags = () => {
    const c = document.getElementById('tagInputContainer');
    if (!c) return [];
    return [...c.querySelectorAll('.tag-chip')]
      .map(el => String(el.dataset.tag || el.childNodes[0]?.textContent || '').trim().replace(/^@/, ''))
      .filter(Boolean);
  };
  const data = {
    content: document.getElementById('edContent')?.value || '',
    detail: document.getElementById('edDetail')?.value || '',
    record_type: document.getElementById('edType')?.value || 'Idea',
    domain: document.getElementById('edDomain')?.value || '',
    confidence: document.getElementById('edConfidence')?.value || 'Medium',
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
  const rec = await MAD.Store.add(data);
  this.closeModal();
  MAD.navigate(MAD.currentView);
  MAD.toast(rec && rec._persisted === false
    ? 'Saved locally — CouchDB unreachable'
    : 'Record saved');
};

function getStateClass(type) {
  const m = {Goal:'Internal Cognitive',Decision:'Internal Cognitive',Task:'Task State',
    Project:'Task State',Event:'Environmental State',Observation:'Reflective State',
    Hypothesis:'Knowledge State',Question:'Reflective State',Principle:'Identity State',
    Reference:'Knowledge State',Lesson:'Reflective State',Idea:'Internal Cognitive',
    Meeting:'Social State',Procedure:'Knowledge State',Commitment:'Social State',
    Constraint:'Environmental State',Resource:'Environmental State',Opportunity:'Environmental State',
    Action:'Task State',Reading:'Knowledge State',Writing:'Reflective State',
    Listening:'Knowledge State',Watching:'Knowledge State',Learning:'Knowledge State',
    None:'Internal Cognitive'};
  return m[type]||'Internal Cognitive';
}

// ── Detail Viewer ──────────────────────────────────────
MAD.record.showDetail = function(id) {
  const rec = MAD.Store.getById(id);
  if (!rec) return;
  if (this._detailModal) { this._detailModal.close(); this._detailModal = null; }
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
  const notes = r.annotations || [];
  const links = r.links || [];
  return `<div class="record-detail">
    <div class="detail-header">
      <div>
        <div class="rc-type rc-type-plain mb-2">${r.record_type}</div>
        <h1 class="detail-title">${this.esc(r.content)}</h1>
        <div class="detail-id">${r.id}</div>
      </div>
    </div>
    <div class="detail-meta-bar">
      ${r.domain?`<span class="rc-domain"><mad-icon name="folder" size="12"></mad-icon> ${this.esc(r.domain)}</span>`:''}
      ${r.created_at?`<span class="detail-when">recorded ${this.date(r.created_at)}</span>`:''}
      ${r.updated_at?`<span class="detail-when">last entry ${this.date(r.updated_at)}</span>`:''}
    </div>
    ${r.detail?`<div class="detail-section"><h4>Details</h4><div class="detail-content"><p>${this.esc(r.detail)}</p></div></div>`:''}
    ${r.tags?.length?`<div class="detail-section"><h4>Tags</h4>${r.tags.map(t=>`<span class="tag-chip cursor-default">#${t}</span>`).join(' ')}</div>`:''}

    <div class="detail-section">
      <h4>Notes${notes.length ? ` (${notes.length})` : ''}</h4>
      ${notes.length ? `<ul class="annotation-list">${notes.map(a=>`<li class="annotation-item">
        <div class="annotation-kind">${this.esc(a.kind || 'note')}</div>
        <div class="annotation-text">${this.esc(a.text)}</div>
        <div class="annotation-meta">${this.esc(a.author || 'Self')} · ${new Date(a.created_at).toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'})}</div>
      </li>`).join('')}</ul>` : `<p class="text-xs text-muted">No notes yet.</p>`}
      <div class="note-composer">
        <label class="sr-only" for="noteText">Add a note</label>
        <textarea id="noteText" rows="2" placeholder="Add a note — appended, never an edit of the record…"></textarea>
        <div class="note-composer-row">
          <select id="noteKind" aria-label="Note kind">
            <option value="note">Note</option>
            <option value="reflection">Reflection</option>
            <option value="review">Review</option>
            <option value="lifecycle">Lifecycle (Selected / Committed / Fulfilled / Dropped)</option>
          </select>
          <button type="button" class="btn btn-secondary btn-sm" data-ui-click="MAD.record.addNote" data-ui-arg1="${r.id}">Add note</button>
        </div>
      </div>
    </div>

    <div class="detail-section">
      <h4>Relations${links.length ? ` (${links.length})` : ''}</h4>
      ${links.length ? `<ul class="link-list">${links.map(l=>{
        const target = MAD.Store.getById(l.target);
        const title = target ? target.content : l.target;
        const when = l.created_at ? new Date(l.created_at).toLocaleDateString('en-US',{month:'short',day:'numeric'}) : '';
        return `<li class="link-item" data-ui-click="MAD.record.showDetail" data-ui-arg1="${l.target}">
          <span class="link-type">${this.esc(l.type)}</span>
          <mad-icon name="arrow-right" size="12"></mad-icon>
          <span class="link-target">${this.esc(title)}</span>
          ${when ? `<span class="link-when">${when}</span>` : ''}
        </li>`;
      }).join('')}</ul>` : `<p class="text-xs text-muted">No relations yet.</p>`}
      <div class="rel-composer">
        <div class="rel-picker" id="relPicker" data-self="${r.id}">
          <span class="rel-search-icon" aria-hidden="true"><mad-icon name="search" size="12"></mad-icon></span>
          <input type="text" id="relTargetSearch" role="combobox" aria-expanded="false"
                 aria-controls="relTargetList" aria-autocomplete="list" aria-label="Target record"
                 placeholder="Search a record…" autocomplete="off"
                 data-ui-input="MAD.record.relSearch" data-ui-focus="MAD.record.relSearch"
                 data-ui-keydown="MAD.record.relKey" data-ui-blur="MAD.record.relBlur">
          <input type="hidden" id="relTarget" value="">
          <button type="button" class="rel-picker-clear" id="relClear" hidden
                  aria-label="Clear target" data-ui-click="MAD.record.relClear">×</button>
          <ul class="rel-target-list" id="relTargetList" role="listbox" aria-label="Records" hidden></ul>
        </div>
        <select id="relType" aria-label="Relation type">${this.LINK_TYPES.map(t=>`<option>${t}</option>`).join('')}</select>
        <button type="button" class="btn btn-secondary btn-sm" data-ui-click="MAD.record.addRelation" data-ui-arg1="${r.id}">Add relation</button>
      </div>
    </div>

    <div class="meta-section">
      <div class="meta-section-header" data-ui-toggle-parent="open">
        <span class="chevron"><mad-icon name="chevron-right" size="12"></mad-icon></span> All metadata
      </div>
      <div class="meta-section-body">
        <div class="meta-grid text-sm text-secondary">
          <div><strong>State class:</strong> ${r.state_class||'—'}</div><div><strong>Evidence:</strong> ${r.evidence_level||'—'}</div>
          <div><strong>Source:</strong> ${r.source_type||'—'}</div><div><strong>Horizon:</strong> ${r.horizon||'—'}</div>
          <div><strong>Relevance:</strong> ${r.relevance||'—'}</div>
          <div><strong>Recurrence:</strong> ${r.recurrence||'—'}</div><div><strong>Validity:</strong> ${r.validity||'—'}</div>
          <div><strong>Verification:</strong> ${r.verification_status||'—'}</div><div><strong>Owner:</strong> ${r.owner||'—'}</div>
          <div><strong>Last entry:</strong> ${r.updated_at?new Date(r.updated_at).toLocaleString():'—'}</div>
        </div>
      </div>
    </div>
  </div>`;
};

MAD.record.LINK_TYPES = ['relates-to', 'based-on', 'part-of', 'contains', 'depends-on',
  'supersedes', 'superseded-by', 'implements', 'advances', 'requires',
  'constrains', 'motivates', 'aligned-with', 'committed-to', 'fulfilled-by'];

MAD.record.addNote = async function(id) {
  const input = document.getElementById('noteText');
  const text = (input?.value || '').trim();
  if (!text) { input?.focus(); return; }
  const kind = document.getElementById('noteKind')?.value || 'note';
  const saved = await MAD.Store.addAnnotation(id, { text, kind, author: 'Self' });
  if (!saved) { MAD.toast('Note not saved — CouchDB unreachable'); return; }
  this.showDetail(id);
  if (document.getElementById('recordsBody')) this.refreshList();
  MAD.toast('Note added');
};

MAD.record.addRelation = async function(id) {
  const target = document.getElementById('relTarget')?.value;
  const type = document.getElementById('relType')?.value || 'relates-to';
  if (!target) {
    document.getElementById('relTargetSearch')?.focus();
    MAD.toast('Search and choose a record first');
    return;
  }
  const saved = await MAD.Store.addRelation(id, target, type);
  if (!saved) { MAD.toast('Relation not added — it may already exist'); return; }
  this.showDetail(id);
  if (document.getElementById('recordsBody')) this.refreshList();
  MAD.toast('Relation added');
};

/* ── Relation target autocomplete ──────────────────────
   A search field, not a select: the archive may hold far more
   records than a list can show. Empty query offers the newest
   captures; typing ranks title matches before domain/type/id. */
MAD.record.relCandidates = function(query, selfId) {
  const q = (query || '').trim().toLowerCase();
  const all = MAD.Store.getAll().filter(r => r.id !== selfId);
  if (!q) {
    return [...all]
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0))
      .slice(0, 8);
  }
  const rank = r => {
    const content = (r.content || '').toLowerCase();
    if (content.startsWith(q)) return 0;
    if (content.includes(q)) return 1;
    if ((r.domain || '').toLowerCase().includes(q)) return 2;
    if ((r.record_type || '').toLowerCase().includes(q)) return 2;
    if ((r.id || '').toLowerCase().includes(q)) return 3;
    if ((r.detail || '').toLowerCase().includes(q)) return 4;
    return 99;
  };
  return all.map(r => ({ r, rank: rank(r) }))
    .filter(x => x.rank < 99)
    .sort((a, b) => a.rank - b.rank || new Date(b.r.created_at || 0) - new Date(a.r.created_at || 0))
    .slice(0, 8)
    .map(x => x.r);
};

MAD.record.relSearch = function(value, fromFocus) {
  if (value && typeof value === 'object') {
    if (fromFocus && fromFocus.type) fromFocus = fromFocus.type === 'focusin';
    value = value.value;
  }
  const picker = document.getElementById('relPicker');
  const input = document.getElementById('relTargetSearch');
  if (!picker || !input) return;
  clearTimeout(this._relTimer);
  this._relTimer = setTimeout(() => {
    const search = document.getElementById('relTargetSearch');
    const list = document.getElementById('relTargetList');
    const hidden = document.getElementById('relTarget');
    if (!search || !list) return;
    if (fromFocus && hidden && hidden.value) return;
    const rows = this.relCandidates(search.value, picker.dataset.self);
    const actionId = /^ACT-/i.test(search.value.trim()) ? search.value.trim().toUpperCase() : '';
    this._relResults = actionId ? [...rows, { id: actionId }] : rows;
    if (hidden) hidden.value = '';
    const clear = document.getElementById('relClear');
    if (clear) clear.hidden = true;
    const action = /^ACT-/i.test(search.value.trim()) ? search.value.trim().toUpperCase() : '';
    const optionHTML = rows.map((r, i) => `
      <li class="rel-target-option" role="option" id="relOpt${i}" aria-selected="false" data-id="${r.id}"
          data-ui-mousedown="MAD.record.relPickOption">
        <span class="rel-opt-type">${this.esc(r.record_type)}</span>
        <span class="rel-opt-title">${this.esc(r.content || '')}</span>
        <span class="rel-opt-domain">${this.esc(r.domain || '')}</span>
      </li>`).join('');
    const actionHTML = action ? `
      <li class="rel-target-option" role="option" aria-selected="false" data-id="${this.esc(action)}"
          data-ui-mousedown="MAD.record.relPickOption">
        <span class="rel-opt-type">Action</span>
        <span class="rel-opt-title">${this.esc(action)}</span>
        <span class="rel-opt-domain">AOOS</span>
      </li>` : '';
    list.innerHTML = optionHTML + actionHTML ||
      `<li class="rel-target-empty" role="option" aria-selected="false">No record matches — type an ACT-… id to link an action</li>`;
    list.hidden = false;
    search.setAttribute('aria-expanded', 'true');
    // Open upward when the field sits near the bottom of the viewport,
    // so the suggestions are not clipped by the modal.
    list.classList.remove('opens-up');
    const rect = search.getBoundingClientRect();
    const needed = Math.min(260, Math.max(1, rows.length) * 58);
    if (window.innerHeight - rect.bottom < needed + 12) list.classList.add('opens-up');
    this.relSetActive(rows.length ? 0 : -1);
  }, 120);
};

MAD.record.relSetActive = function(i) {
  const list = document.getElementById('relTargetList');
  const input = document.getElementById('relTargetSearch');
  if (!list || !input) return;
  const opts = [...list.querySelectorAll('.rel-target-option')];
  if (!opts.length) { this._relActive = -1; input.removeAttribute('aria-activedescendant'); return; }
  this._relActive = Math.max(0, Math.min(i, opts.length - 1));
  opts.forEach((o, idx) => {
    const on = idx === this._relActive;
    o.classList.toggle('active', on);
    o.setAttribute('aria-selected', String(on));
  });
  input.setAttribute('aria-activedescendant', opts[this._relActive].id);
  opts[this._relActive].scrollIntoView({ block: 'nearest' });
};

MAD.record.relKey = function(e) {
  const list = document.getElementById('relTargetList');
  if (!list || list.hidden) {
    if (e.key === 'ArrowDown') { e.preventDefault(); this.relSearch(); }
    return;
  }
  if (e.key === 'ArrowDown') { e.preventDefault(); this.relSetActive(this._relActive + 1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); this.relSetActive(this._relActive - 1); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const rows = this._relResults || [];
    if (this._relActive >= 0 && rows[this._relActive]) this.relPick(rows[this._relActive].id);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    this.relClose();
  } else if (e.key === 'Tab') {
    this.relClose();
  }
};

MAD.record.relPickOption = function(event, option) {
  event.preventDefault();
  this.relPick(option.dataset.id);
};

MAD.record.relPick = function(id) {
  const r = MAD.Store.getById(id);
  const input = document.getElementById('relTargetSearch');
  const hidden = document.getElementById('relTarget');
  if (!input || !hidden) return;
  if (!r) {
    // An AOOS action is not a MAD record; intent links may point at one.
    if (!/^ACT-/i.test(id)) return;
    input.value = 'Action · ' + id;
    hidden.value = id;
    const clear = document.getElementById('relClear');
    if (clear) clear.hidden = false;
    this.relClose();
    return;
  }
  const label = `${r.record_type} · ${r.content || ''}`;
  input.value = label.length > 90 ? label.slice(0, 89) + '…' : label;
  hidden.value = r.id;
  const clear = document.getElementById('relClear');
  if (clear) clear.hidden = false;
  this.relClose();
};

MAD.record.relClear = function() {
  const input = document.getElementById('relTargetSearch');
  const hidden = document.getElementById('relTarget');
  const clear = document.getElementById('relClear');
  if (input) input.value = '';
  if (hidden) hidden.value = '';
  if (clear) clear.hidden = true;
  this.relClose();
  this.relSearch();
};

MAD.record.relBlur = function() {
  setTimeout(() => this.relClose(), 120);
};

MAD.record.relClose = function() {
  const list = document.getElementById('relTargetList');
  const input = document.getElementById('relTargetSearch');
  if (list) list.hidden = true;
  if (input) {
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  this._relActive = -1;
};
