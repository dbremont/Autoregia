/* ════════════════════════════════════════════════════════════
   WOS Observations — the stream as a sheet.

   One page is one screen. The list is measured after render, the
   page size becomes however many one-line rows fit, and the footer
   that says where you are is part of the sheet — never three
   screens below the fold. A row is a triage line, not a document:
   the body lives in the detail dialog, which is also where the
   actions (open original, read/unread, copy link) live.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Search = (() => {
  const v = WOS.view;
  const ROW_MIN = 5, ROW_MAX = 40;
  let hideRead = false, dedup = true;
  let _busy = false, _keysBound = false, _ro = null;

  const st = () => WOS.Store.getState();
  const root = () => document.getElementById('obsSheet');
  const listEl = () => document.getElementById('obsList');
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // ── row ─────────────────────────────────────────────────────
  function head(o) {
    return (o.title || '').trim() || (o.body || '').trim().slice(0, 160) || '(untitled)';
  }

  // The gutter carries the day when the day changes, the clock otherwise —
  // day orientation without day rules eating rows out of the fit.
  function gutter(o, prev) {
    if (!o.observed_at_ms) return '—';
    const d = new Date(o.observed_at_ms);
    if (prev && prev.observed_at_ms &&
        new Date(prev.observed_at_ms).toDateString() === d.toDateString()) {
      return v.clock(o.observed_at_ms);
    }
    return DAYS[d.getDay()].toUpperCase() + ' ' + d.getDate();
  }

  // A row is five fields in fixed columns, so the eye can read down any one
  // of them: when it arrived, where it came from, what it says, who said it,
  // and its score when the source publishes one. The source is *named* next
  // to its colour — a bare dot is a legend nobody was given — quietly, so
  // the column explains the dot without competing with the title.
  function rowHtml(o, prev) {
    const read = WOS.Store.isRead(o.id);
    const title = head(o);
    const src = o.source || '';
    const more = o._more ? `<b class="obs-more" title="${o._more} more in this thread">+${o._more}</b>` : '';
    const score = o.score != null ? `${o.score}` : '';
    return `<article class="obs-row${read ? ' is-read' : ''}" data-id="${WOS.esc(o.id)}"
        tabindex="0" role="button" aria-label="${WOS.esc(src + ': ' + title)}">
      <time class="obs-when">${gutter(o, prev)}</time>
      <span class="obs-src"><i style="background:${v.sourceColor(src)}" aria-hidden="true"></i><span class="obs-src-name">${WOS.esc(src)}</span></span>
      <h3 class="obs-title">${WOS.Store.highlight(title)}</h3>
      <span class="obs-by">${WOS.esc(o.author || '')}${more}</span>
      <span class="obs-score">${score}</span>
    </article>`;
  }

  // ── facets, footer, subtitle ────────────────────────────────
  function chipsHtml() {
    const s = st();
    const f = WOS.Store.facets() || {};
    const counts = Object.entries(f.source || {}).sort((a, b) => b[1] - a[1]);
    const total = counts.reduce((n, [, c]) => n + c, 0);
    const parts = [`<button type="button" class="obs-chip${s.source ? '' : ' on'}" data-src="">All <b>${total}</b></button>`];
    counts.forEach(([name, n]) => {
      parts.push(`<button type="button" class="obs-chip${s.source === name ? ' on' : ''}" data-src="${WOS.esc(name)}">
        <i style="background:${v.sourceColor(name)}"></i>${WOS.esc(name)} <b>${n}</b></button>`);
    });
    if (s.cluster) parts.push(`<button type="button" class="obs-chip obs-chip-x" data-clear="cluster">cluster ${WOS.esc(s.cluster)} ${WOS.icon('x', 10)}</button>`);
    if (s.term) parts.push(`<button type="button" class="obs-chip obs-chip-x" data-clear="term">“${WOS.esc(s.term)}” ${WOS.icon('x', 10)}</button>`);
    return parts.join('');
  }

  function footHtml(shown) {
    const pg = WOS.Store.getPaging();
    const limit = pg.limit || shown || 1;
    const total = pg.total || 0;
    const pages = Math.max(1, Math.ceil(total / limit));
    const from = total ? pg.offset + 1 : 0;
    const to = Math.min(total, pg.offset + shown);
    const slice = Math.min(limit, Math.max(0, total - pg.offset));
    const hidden = slice > shown ? slice - shown : 0;
    return `<button type="button" class="btn btn-secondary btn-sm" id="obsPrev"${pg.page > 1 ? '' : ' disabled'}>
        ${WOS.icon('chevron-left', 14)} prev</button>
      <span class="obs-range">${from}–${to} of ${total.toLocaleString()}</span>
      <span class="obs-pagen">p${pg.page}/${pages}</span>
      <button type="button" class="btn btn-secondary btn-sm" id="obsNext"${pg.has_more ? '' : ' disabled'}>
        next ${WOS.icon('chevron-right', 14)}</button>
      <span class="obs-keys">j k move · ↵ open · m read · ← → page</span>
      ${hidden ? `<span class="obs-hidden">${hidden} hidden</span>` : ''}`;
  }

  function emptyHtml() {
    const s = st();
    const filtered = !!(s.source || s.cluster || s.q || s.term);
    return `<div class="empty-state obs-empty">
      <h3>${filtered ? 'Nothing matches' : 'Nothing collected yet'}</h3>
      <p>${filtered
        ? 'No observation in this window matches the current filters.'
        : 'Sources are read on a schedule; the first items appear after the next read. Check Sources for their state, or Settings to add one.'}</p>
      ${filtered
        ? '<button type="button" class="btn btn-secondary btn-sm" id="obsClearAll">clear filters</button>'
        : '<a class="btn btn-secondary btn-sm" href="#sources">Open Sources</a>'}
    </div>`;
  }

  // ── painting ────────────────────────────────────────────────
  function paint() {
    const list = listEl();
    if (!list) return;
    const s = st();
    const page = WOS.Store.observations().slice();
    let obs = page;
    if (dedup) obs = WOS.Store.dedupThreads(obs);
    if (hideRead) obs = obs.filter(o => !WOS.Store.isRead(o.id));

    list.innerHTML = obs.length
      ? obs.map((o, i) => rowHtml(o, obs[i - 1])).join('')
      : emptyHtml();

    const chips = document.getElementById('obsChips');
    if (chips) chips.innerHTML = chipsHtml();
    const foot = document.getElementById('obsFoot');
    if (foot) foot.innerHTML = page.length ? footHtml(obs.length) : '';

    const pg = WOS.Store.getPaging();
    const unread = page.filter(o => !WOS.Store.isRead(o.id)).length;
    const newest = page[0];
    const sub = document.getElementById('obsSub');
    if (sub) {
      sub.textContent = [
        `${(pg.total || 0).toLocaleString()} in ${v.windowLabel()}`,
        unread ? `${unread} unread here` : '',
        newest ? `newest ${v.fmtRel(newest.observed_at_ms)}` : '',
        (hideRead && obs.length < page.length) ? `${page.length - obs.length} hidden as read` : '',
      ].filter(Boolean).join(' · ');
    }
  }

  // ── data ────────────────────────────────────────────────────
  async function apply(patch) {
    if (_busy) return;
    _busy = true;
    listEl()?.classList.add('is-busy');
    try {
      await WOS.Store.applyFilter(patch);
      paint();
      WOS.renderSidebar();
      WOS.updateFooter();
    } catch (e) {
      const list = listEl();
      if (list) list.innerHTML = `<div class="empty-state"><h3>Observations unavailable</h3>
        <p>The archive could not be read. Sources and Settings still work.</p></div>`;
    } finally {
      _busy = false;
      listEl()?.classList.remove('is-busy');
    }
  }

  async function page(dir) {
    if (_busy) return;
    _busy = true;
    listEl()?.classList.add('is-busy');
    try {
      if (dir > 0) await WOS.Store.nextPage(); else await WOS.Store.prevPage();
      paint();
    } catch (e) { WOS.toast('Could not turn the page'); }
    finally { _busy = false; listEl()?.classList.remove('is-busy'); }
  }

  // ── the fit: one page is one screen ─────────────────────────
  function rowHeight() {
    const sheet = root();
    const px = sheet ? parseFloat(getComputedStyle(sheet).getPropertyValue('--obs-row-h')) : 0;
    return px > 10 ? px : 34;
  }

  // Returns true when the page size changed (the caller then refetches).
  function fit() {
    const list = listEl();
    if (!list) return false;
    const h = list.clientHeight;
    if (h < 10) return false;
    const rows = Math.max(ROW_MIN, Math.min(ROW_MAX, Math.floor(h / rowHeight())));
    return WOS.Store.setPageSize(rows);
  }

  // ── detail dialog ───────────────────────────────────────────
  function open(id, invoker) {
    const o = WOS.Store.observations().find(x => x.id === id);
    if (!o) return;
    const title = head(o);
    const body = (o.body || '').trim();
    const src = o.source || '';
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `<div class="modal obs-modal" role="dialog" aria-modal="true">
      <div class="modal-header obs-modal-head">
        <div class="obs-modal-titles">
          <span class="obs-kicker"><i style="background:${v.sourceColor(src)}"></i>${WOS.esc(src)}
            ${o.author ? `<span class="obs-kicker-sep">·</span> ${WOS.esc(o.author)}` : ''}</span>
          <h2>${WOS.esc(title)}</h2>
          <span class="obs-modal-when">${o.observed_at_ms ? v.date(o.observed_at_ms) + ' · ' + v.clock(o.observed_at_ms) : '—'}${o.score != null ? ' · score ' + o.score : ''}${o._more ? ' · +' + o._more + ' in thread' : ''}</span>
        </div>
        <button class="btn-icon" type="button" aria-label="Close" data-autofocus data-obs-close>${WOS.icon('x', 17)}</button>
      </div>
      <div class="modal-body obs-modal-body">
        ${body ? `<p>${WOS.esc(body)}</p>` : '<p class="obs-modal-empty">No body was captured for this item.</p>'}
      </div>
      <div class="modal-footer obs-modal-foot">
        ${o.native_url ? `<a class="btn btn-primary btn-sm" href="${WOS.esc(o.native_url)}" target="_blank" rel="noopener">Open original</a>` : ''}
        <button type="button" class="btn btn-secondary btn-sm" data-obs-read></button>
        ${o.native_url ? '<button type="button" class="btn btn-ghost btn-sm" data-obs-copy>Copy link</button>' : ''}
        ${src ? `<button type="button" class="btn btn-ghost btn-sm" data-obs-source>More from ${WOS.esc(src)}</button>` : ''}
      </div>
    </div>`;

    const dlg = AUTOREGIA.dialog(ov, {
      label: title,
      invoker: invoker || document.activeElement,
      onClose: () => ov.remove(),
    });
    const readBtn = ov.querySelector('[data-obs-read]');
    const syncRead = () => {
      readBtn.textContent = WOS.Store.isRead(o.id) ? 'Mark unread' : 'Mark read';
    };
    syncRead();

    ov.addEventListener('click', (e) => {
      if (e.target.closest('[data-obs-close]')) { dlg.close(); return; }
      if (e.target.closest('[data-obs-read]')) {
        WOS.Store.toggleRead(o.id);
        syncRead();
        const row = document.querySelector(`.obs-row[data-id="${CSS.escape(o.id)}"]`);
        if (row) row.classList.toggle('is-read', WOS.Store.isRead(o.id));
        if (hideRead) paint();
        return;
      }
      if (e.target.closest('[data-obs-copy]')) {
        navigator.clipboard?.writeText(o.native_url).then(
          () => WOS.toast('Link copied'),
          () => WOS.toast('Could not copy'));
        return;
      }
      if (e.target.closest('[data-obs-source]')) {
        dlg.close();
        apply({ source: src });
      }
    });
  }

  // ── events ──────────────────────────────────────────────────
  function onClick(e) {
    const chip = e.target.closest('[data-src]');
    if (chip) {
      const src = chip.dataset.src;
      apply({ source: src && src !== st().source ? src : null });
      return;
    }
    const clear = e.target.closest('[data-clear]');
    if (clear) { apply({ [clear.dataset.clear]: null }); return; }
    if (e.target.closest('#obsPrev')) { page(-1); return; }
    if (e.target.closest('#obsNext')) { page(1); return; }
    if (e.target.closest('#obsUnread')) { hideRead = !hideRead; syncModes(); paint(); return; }
    if (e.target.closest('#obsThreads')) { dedup = !dedup; syncModes(); paint(); return; }
    if (e.target.closest('#obsClearAll')) {
      WOS.Store.resetFilter();
      const q = document.getElementById('obsQuery');
      if (q) q.value = '';
      apply({});
      return;
    }
    if (e.target.closest('#obsQueryClear')) {
      const q = document.getElementById('obsQuery');
      if (q) { q.value = ''; q.focus(); }
      apply({ q: null });
      return;
    }
    const row = e.target.closest('.obs-row');
    if (row) open(row.dataset.id, row);
  }

  function syncModes() {
    const u = document.getElementById('obsUnread');
    const t = document.getElementById('obsThreads');
    if (u) u.setAttribute('aria-pressed', hideRead ? 'true' : 'false');
    if (t) t.setAttribute('aria-pressed', dedup ? 'true' : 'false');
  }

  // Keyboard belongs to the view: it only acts while Observations is on
  // screen, and never while a dialog is open or a field has focus.
  function onKey(e) {
    if (WOS.current !== 'search') return;
    if (window.AUTOREGIA && AUTOREGIA._dialogStack && AUTOREGIA._dialogStack.length) return;
    const el = document.activeElement;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
      if (e.key === 'Escape') el.blur();
      return;
    }
    const rows = Array.from(document.querySelectorAll('#obsList .obs-row'));
    if (!rows.length) return;
    let i = rows.findIndex(r => r.classList.contains('is-cursor'));
    const move = (j) => {
      rows.forEach(r => r.classList.remove('is-cursor'));
      const row = rows[Math.max(0, Math.min(rows.length - 1, j))];
      row.classList.add('is-cursor');
      row.focus();
      return row;
    };
    if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(i < 0 ? 0 : i + 1); }
    else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(i < 0 ? 0 : i - 1); }
    else if ((e.key === 'Enter' || e.key === ' ') && i >= 0) {
      e.preventDefault();
      open(rows[i].dataset.id, rows[i]);
    } else if (e.key === 'm' && i >= 0) {
      e.preventDefault();
      const id = rows[i].dataset.id;
      WOS.Store.toggleRead(id);
      rows[i].classList.toggle('is-read', WOS.Store.isRead(id));
      if (hideRead) paint();
    } else if (e.key === 'ArrowRight') { e.preventDefault(); page(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); page(-1); }
  }

  // ── view ────────────────────────────────────────────────────
  function skeleton(n) {
    return Array.from({ length: n }, () => '<div class="obs-skel" aria-hidden="true"></div>').join('');
  }

  function render() {
    const s = st();
    return `<div class="obs-sheet" id="obsSheet">
      <div class="obs-top">
        ${v.header('Observations', '', '<span id="obsSub">reading the stream…</span>')}
        <div class="obs-controls">
          <form class="obs-query" id="obsQueryForm" role="search">
            <span class="obs-query-ic">${WOS.icon('search', 15)}</span>
            <input type="search" id="obsQuery" placeholder="search titles, bodies, authors — ↵" autocomplete="off"
                   value="${WOS.esc(s.q || '')}" aria-label="Search observations">
            <button type="button" class="obs-clear" id="obsQueryClear" aria-label="Clear query"${s.q ? '' : ' hidden'}>${WOS.icon('x', 12)}</button>
          </form>
          ${v.windowSeg()}
          <div class="obs-modes">
            <button type="button" class="obs-mode" id="obsUnread" aria-pressed="${hideRead}" title="Hide items you have read">unread</button>
            <button type="button" class="obs-mode" id="obsThreads" aria-pressed="${dedup}" title="Collapse duplicate threads">threads</button>
          </div>
        </div>
        <div class="obs-chips" id="obsChips"></div>
      </div>
      <div class="obs-list" id="obsList">${skeleton(8)}</div>
      <div class="obs-foot" id="obsFoot"></div>
    </div>`;
  }

  function afterRender() {
    const sheet = root();
    if (sheet && !sheet.dataset.bound) {
      sheet.dataset.bound = '1';
      sheet.addEventListener('click', onClick);
      sheet.addEventListener('submit', (e) => {
        if (e.target.id !== 'obsQueryForm') return;
        e.preventDefault();
        const val = (document.getElementById('obsQuery')?.value || '').trim();
        apply({ q: val || null });
      });
    }
    const input = document.getElementById('obsQuery');
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && input.value) {
        e.preventDefault();
        input.value = '';
        apply({ q: null });
      }
    });
    input?.addEventListener('input', () => {
      const clear = document.getElementById('obsQueryClear');
      if (clear) clear.hidden = !input.value;
    });

    syncModes();
    if (!_keysBound) { document.addEventListener('keydown', onKey); _keysBound = true; }

    fit();            // measure before fetching, so page 1 is already the right size
    apply({});        // page 1, fresh
    if (_ro) _ro.disconnect();
    if (window.ResizeObserver) {
      _ro = new ResizeObserver(() => { if (fit()) apply({}); });
      const list = listEl();
      if (list) _ro.observe(list);
    }
  }

  return { render, afterRender, open, _fit: fit };
})();
