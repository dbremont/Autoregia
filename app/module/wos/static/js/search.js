/* ════════════════════════════════════════════════════════════
   WOS Observation — the stream as a sheet.

   One page is one screen. The list is measured after render, the
   page size becomes however many one-line rows fit, and the footer
   that says where you are is part of the sheet — never three
   screens below the fold. A row is a triage line, not a document:
   the body lives in the detail dialog, which is also where the
   actions (open original, read/unread, copy link) live.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Observation = (() => {
  const v = WOS.view;
  const ROW_MIN = 5, ROW_MAX = 40;
  const IVS_BANDS = [
    ['empty', 'Empty', 0, 10], ['minimal', 'Minimal', 11, 25],
    ['low', 'Low', 26, 40], ['moderate', 'Moderate', 41, 60],
    ['high', 'High', 61, 75], ['very_high', 'Very high', 76, 90],
    ['exceptional', 'Exceptional', 91, 100],
  ];
  const IVS_DIM_LABELS = {
    novelty: 'Novelty', specificity: 'Specificity',
    factual_density: 'Factual density', evidence: 'Evidence',
    explanatory_depth: 'Explanatory depth', predictive_content: 'Predictive content',
    surprise: 'Surprise', analytical_contribution: 'Analytical contribution',
    uniqueness: 'Uniqueness',
  };
  let hideRead = false, dedup = true;
  let _busy = false, _keysBound = false, _ro = null;
  // The rows as painted — the order the detail dialog walks with ← / →.
  let _visibleIds = [];

  const st = () => WOS.Store.getState();
  const root = () => document.getElementById('obsSheet');
  const listEl = () => document.getElementById('obsList');
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const when = (o) => v.when(o);

  // ── row ─────────────────────────────────────────────────────
  function head(o) {
    return (o.title || '').trim() || (o.body || '').trim().slice(0, 160) || '(untitled)';
  }

  // The gutter carries the day when the day changes, the clock otherwise —
  // day orientation without day rules eating rows out of the fit.
  function gutter(o, prev) {
    const ms = when(o);
    if (!ms) return '—';
    const d = new Date(ms);
    if (prev && when(prev) &&
        new Date(when(prev)).toDateString() === d.toDateString()) {
      return v.clock(ms);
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
    const ivs = o.ivs != null
      ? `<span class="obs-ivs" style="${ivsStyle(o.ivs)}" title="${WOS.esc(o.ivs_band || '')} information value · ${WOS.esc(o.ivs_class || '')}">IVS ${WOS.esc(o.ivs)}</span>`
      : '<span class="obs-ivs is-pending" title="The information-value projection has not run for this item yet">IVS —</span>';
    const flagged = !!o.highlighted;
    const flagLabel = flagged ? 'Remove highlight' : 'Highlight this observation';
    return `<article class="obs-row${read ? ' is-read' : ''}" data-id="${WOS.esc(o.id)}">
      <time class="obs-when">${gutter(o, prev)}</time>
      <span class="obs-src"><i style="background:${v.sourceColor(src)}" aria-hidden="true"></i><span class="obs-src-name">${WOS.esc(src)}</span></span>
      <h3 class="obs-title"><button type="button" class="obs-open">${WOS.Store.highlight(title)}</button></h3>
      <span class="obs-by">${WOS.esc(o.author || '')}${more}</span>
      ${ivs}
      <span class="obs-score">${score}</span>
      <button type="button" class="obs-flag${flagged ? ' is-on' : ''}" data-flag="${WOS.esc(o.id)}"
        aria-pressed="${flagged}" aria-label="${flagLabel}" title="${flagLabel}">${WOS.icon('flag', 12)}</button>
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
    if (s.cluster) parts.push(`<button type="button" class="obs-chip obs-chip-x" data-clear="cluster">cluster ${WOS.esc(s.cluster)} ${WOS.icon('x', 12)}</button>`);
    if (s.term) parts.push(`<button type="button" class="obs-chip obs-chip-x" data-clear="term">“${WOS.esc(s.term)}” ${WOS.icon('x', 12)}</button>`);
    if (s.ivsBand) {
      const b = (WOS.Store.ivs()?.bands || []).find(x => x.slug === s.ivsBand);
      parts.push(`<button type="button" class="obs-chip obs-chip-x" data-clear="ivsBand">IVS · ${WOS.esc(b ? b.label : s.ivsBand)} ${WOS.icon('x', 12)}</button>`);
    }
    return parts.join('');
  }

  function footHtml(shown) {
    const pg = WOS.Store.getPaging();
    const limit = pg.limit || shown || 1;
    const total = pg.total || 0;
    const totalLabel = total.toLocaleString() + (pg.capped ? '+' : '');
    const from = total ? pg.offset + 1 : 0;
    const to = Math.min(total, pg.offset + shown);
    const slice = Math.min(limit, Math.max(0, total - pg.offset));
    const hidden = slice > shown ? slice - shown : 0;
    return `<span class="obs-range">${from}–${to} of ${totalLabel}</span>
      ${hidden ? `<span class="obs-hidden">${hidden} hidden</span>` : ''}${pg.capped ? '<span class="obs-hidden">bounded search window</span>' : ''}
      <span class="obs-foot-spacer" aria-hidden="true"></span>
      <button type="button" class="btn btn-secondary btn-sm" id="obsPrev"${pg.page > 1 ? '' : ' disabled'}>
        ${WOS.icon('chevron-left', 12)} Previous</button>
      <button type="button" class="btn btn-secondary btn-sm" id="obsNext"${pg.has_more ? '' : ' disabled'}>
        Next ${WOS.icon('chevron-right', 12)}</button>`;
  }

  function emptyHtml() {
    const s = st();
    const filtered = !!(s.source || s.cluster || s.q || s.term || s.ivsBand || s.minIvs != null);
    return AUTOREGIA.stateHTML('empty', {
      title: filtered ? 'Nothing matches' : 'Nothing collected yet',
      description: filtered
        ? 'No observation in this window matches the current filters.'
        : 'Sources are read on a schedule; the first items appear after the next read. Check sources for their state, or Settings to add one.',
      actionHTML: filtered
        ? '<button type="button" class="btn btn-secondary btn-sm" id="obsClearAll">Clear filters</button>'
        : '<a class="btn btn-secondary btn-sm" href="#sources">Open sources</a>',
    }).replace('class="empty-state', 'class="empty-state obs-empty');
  }

  // ── painting ────────────────────────────────────────────────
  function visibleObs() {
    let obs = WOS.Store.observations().slice();
    if (dedup) obs = WOS.Store.dedupThreads(obs);
    if (hideRead) obs = obs.filter(o => !WOS.Store.isRead(o.id));
    return obs;
  }

  function paint() {
    const list = listEl();
    if (!list) return;
    const s = st();
    const page = WOS.Store.observations().slice();
    const obs = visibleObs();
    _visibleIds = obs.map(o => o.id);

    list.innerHTML = obs.length
      ? obs.map((o, i) => rowHtml(o, obs[i - 1])).join('')
      : emptyHtml();

    const bandSel = document.getElementById('obsIvsBand');
    if (bandSel) bandSel.value = s.ivsBand || '';
    const chips = document.getElementById('obsChips');
    if (chips) chips.innerHTML = chipsHtml();
    const foot = document.getElementById('obsFoot');
    if (foot) foot.innerHTML = page.length ? footHtml(obs.length) : '';

    const pg = WOS.Store.getPaging();
    const totalEl = document.getElementById('obsTotal');
    if (totalEl) totalEl.textContent = `${(pg.total || 0).toLocaleString()}${pg.capped ? '+' : ''}`;
    const windowEl = document.getElementById('obsWindow');
    if (windowEl) windowEl.textContent = `window · ${v.windowLabel(WOS.Store.getWindow())}`;
    const newestEl = document.getElementById('obsNewest');
    if (newestEl) newestEl.textContent = pg.newest_ms ? v.fmtRel(pg.newest_ms) : '—';
    const newestAtEl = document.getElementById('obsNewestAt');
    if (newestAtEl) newestAtEl.textContent = absWhen(pg.newest_ms);
    const pendingEl = document.getElementById('obsIvsPending');
    if (pendingEl) {
      const cov = WOS.Store.ivs ? WOS.Store.ivs() : null;
      const pending = cov ? Number(cov.pending) || 0 : 0;
      pendingEl.hidden = !pending;
      if (pending) {
        pendingEl.textContent = `IVS ${pending.toLocaleString()} pending`;
        pendingEl.title = `${(Number(cov.scored) || 0).toLocaleString()} scored of ${(Number(cov.observations) || 0).toLocaleString()} observations`;
      }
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
    } catch (e) {
      const list = listEl();
      if (list) {
        AUTOREGIA.renderState(list, 'error', {
          title: 'Observation unavailable',
          description: 'The archive could not be read. Sources and settings still work.',
          onRetry: function () { apply(patch); },
        });
      }
    } finally {
      _busy = false;
      listEl()?.classList.remove('is-busy');
    }
  }

  async function page(dir) {
    if (_busy) return false;
    _busy = true;
    listEl()?.classList.add('is-busy');
    try {
      if (dir > 0) await WOS.Store.nextPage(); else await WOS.Store.prevPage();
      paint();
      return true;
    } catch (e) { WOS.toast('Could not turn the page'); return false; }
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
  // Extracted URLs are data, not policy: `v.webUrl` admits http(s) only, so a
  // file:/// or javascript: URL in a body stays text instead of becoming a link.
  function richBody(o, body) {
    const links = (o.links || []).slice().sort((a, b) => (a.start || 0) - (b.start || 0));
    if (!links.length) return `<div class="obs-body-rich">${WOS.esc(body)}</div>`;
    let pos = 0, html = '';
    links.forEach(link => {
      const start = Number(link.start), end = Number(link.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || start < pos || end > body.length) return;
      html += WOS.esc(body.slice(pos, start));
      const href = v.webUrl(link.url);
      const text = WOS.esc(body.slice(start, end));
      html += href
        ? `<a href="${WOS.esc(href)}" target="_blank" rel="noopener">${text}</a>`
        : `<span class="obs-body-nolink">${text}</span>`;
      pos = end;
    });
    html += WOS.esc(body.slice(pos));
    return `<div class="obs-body-rich">${html}</div>`;
  }

  function linkBlock(o) {
    const first = (o.links || []).find(l => v.webUrl(l.url));
    if (!first) return '';
    return `<div class="obs-link-block">
      <span class="obs-link-label">Link</span>
      <a href="${WOS.esc(v.webUrl(first.url))}" target="_blank" rel="noopener">${WOS.esc(first.label || first.host)}</a>
      <span class="obs-link-host">${WOS.esc(first.host || '')}</span>
    </div>`;
  }

  function timeParts(ms) {
    return ms ? { time: v.clock(ms), date: v.date(ms) } : { time: '—', date: '' };
  }

  function elapsedLabel(o) {
    if (!o.captured_at_ms || !o.observed_at_ms) return '';
    const secs = Math.max(0, Math.round((o.captured_at_ms - o.observed_at_ms) / 1000));
    if (secs < 60) return `+${secs}S`;
    const mins = Math.floor(secs / 60), rest = secs % 60;
    return `+${mins}M${rest ? ` ${rest}S` : ''}`;
  }

  function timeline(o) {
    const published = timeParts(o.observed_at_ms);
    const collected = timeParts(o.captured_at_ms);
    return `<div class="obs-brief-time obs-brief-time-published">
        <span class="obs-brief-time-label">Published</span>
        <span class="obs-brief-time-value">${WOS.esc(published.time)}</span>
        <span class="obs-brief-time-date">${WOS.esc(published.date)}</span>
      </div>
      <div class="obs-brief-connector" aria-hidden="true">
        <span class="obs-brief-connector-line"></span>
        <span class="obs-brief-elapsed">${WOS.esc(elapsedLabel(o))}</span>
      </div>
      <div class="obs-brief-time obs-brief-time-collected">
        <span class="obs-brief-time-label">Collected</span>
        <span class="obs-brief-time-value">${WOS.esc(collected.time)}</span>
        <span class="obs-brief-time-date">${WOS.esc(collected.date)}</span>
      </div>
      <div class="obs-brief-spacer" aria-hidden="true"></div>`;
  }

  function ivsHue(value) {
    const score = Math.max(0, Math.min(100, Number(value) || 0));
    return Math.round(score * 1.2); // 0 = red, 120 = green
  }

  function ivsStyle(value) {
    const hue = ivsHue(value);
    return `--ivs-color:hsl(${hue} 70% 23%);--ivs-tint:hsl(${hue} 70% 95%)`;
  }

  function ivsPill(o) {
    if (o.ivs == null) {
      return `<div class="obs-brief-ivs-pill is-pending" aria-label="Information value pending">
        <span class="obs-brief-ivs-icon">I</span>
        <span class="obs-brief-ivs-acronym">IVS</span>
        <span class="obs-brief-ivs-score">—</span>
        <span class="obs-brief-ivs-label">Pending</span>
      </div>`;
    }
    const band = (o.ivs_band || '').replace(/_/g, ' ');
    const score = Math.max(0, Math.min(100, Number(o.ivs) || 0));
    return `<div class="obs-brief-ivs-pill" style="${ivsStyle(score)}" aria-label="Information value ${WOS.esc(score)}">
      <span class="obs-brief-ivs-icon">I</span>
      <span class="obs-brief-ivs-acronym">IVS</span>
      <span class="obs-brief-ivs-score">${WOS.esc(score)}</span>
      <span class="obs-brief-ivs-bar" role="img" aria-label="Information value ${WOS.esc(score)} out of 100"><i style="width:${score}%"></i></span>
      <span class="obs-brief-ivs-label">${WOS.esc(band || 'Scored')}</span>
      <button type="button" class="obs-brief-ivs-why" data-ivs-toggle
        aria-expanded="false" aria-controls="obsIvsExplain"
        aria-label="Why this IVS is ${WOS.esc(score)}">
        <span data-ivs-toggle-label>Why?</span>
      </button>
    </div>`;
  }

  function ivsExplanation(o) {
    if (o.ivs == null) return '';
    const score = Math.max(0, Math.min(100, Number(o.ivs) || 0));
    const cls = (o.ivs_class || '').replace(/_/g, ' ');
    const dims = o.ivs_dims || {};
    const rows = Object.keys(IVS_DIM_LABELS).map(k => {
      const val = dims[k] == null ? '—' : dims[k];
      return `<li><span>${IVS_DIM_LABELS[k]}</span><b>${WOS.esc(val)}</b></li>`;
    }).join('');
    const engine = o.ivs_engine || '—';
    const version = o.ivs_v || '—';
    const conf = o.ivs_conf == null ? '' : ` · confidence ${WOS.esc(o.ivs_conf)}`;
    return `<section class="obs-brief-explain" style="${ivsStyle(score)}" id="obsIvsExplain" hidden>
      <div class="obs-brief-explain-head">
        <span class="obs-brief-explain-title">Why this IVS = ${WOS.esc(score)}?</span>
        ${cls ? `<span class="obs-brief-explain-class">${WOS.esc(cls)}</span>` : ''}
      </div>
      <ul class="obs-ivs-dims">${rows}</ul>
      <p class="obs-ivs-note">Engine ${WOS.esc(engine)} · version ${WOS.esc(version)}${conf}</p>
    </section>`;
  }

  // A ref chip can name an observation the sheet has not loaded — another
  // page, another window, or the store while the sheet is still empty. Fetch
  // it by id and seed the dialog with it; the list's paging stays untouched.
  async function open(id, invoker) {
    const ids = _visibleIds.includes(id) ? _visibleIds.slice() : [id];
    let seed = null;
    if (!WOS.Store.observations().some(x => x.id === id)) {
      try {
        const r = await fetch('./api/observations/' + encodeURIComponent(id));
        if (r.ok) seed = await r.json();
      } catch { /* the dialog just won't open; the chip stays a label */ }
    }
    openAt(ids, Math.max(0, ids.indexOf(id)), invoker, seed);
  }

  // One dialog, many observations: ← / → walk the rows as the sheet painted
  // them (same filters, same order) without closing and reopening. ↑ / ↓ are
  // left alone so a long body still scrolls from the keyboard.
  function openAt(ids, start, invoker, seed) {
    let idx = Math.max(0, Math.min(ids.length - 1, start));
    let o = null, readBtn = null, flagBtn = null, dlg = null;
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    const current = () => (seed && seed.id === ids[idx] ? seed
      : WOS.Store.observations().find(x => x.id === ids[idx]));

    function syncRead() {
      if (readBtn) readBtn.textContent = WOS.Store.isRead(o.id) ? 'Mark unread' : 'Mark read';
    }
    function syncFlag() {
      if (!flagBtn) return;
      const on = !!o.highlighted;
      flagBtn.textContent = on ? 'Highlighted' : 'Highlight';
      flagBtn.classList.toggle('is-on', on);
    }

    function mount(nav) {
      const next = current();
      if (!next) return false;
      o = next;
      const title = head(o);
      const body = (o.clean_body != null ? o.clean_body : (o.body || '')).trim();
      const src = o.source || '';
      const author = (o.author || '').replace(/^@/, '');
      const mark = (src || '?').charAt(0).toUpperCase();
      const openUrl = v.webUrl(o.open_url || o.native_url || '');
      const inner = `
        <div class="modal-header obs-brief-head">
          <div class="obs-brief-source">
            <span class="obs-brief-mark" style="color:${v.sourceColor(src)}">${WOS.esc(mark)}</span>
            <span class="obs-brief-source-details">
              <span class="obs-brief-source-name">${WOS.esc(src)}</span>
              <span class="obs-brief-source-type">${author ? '@' + WOS.esc(author) : 'observation'}${o._more ? ` · +${o._more} in thread` : ''}</span>
            </span>
          </div>
          <div class="obs-brief-headright">
            <span class="obs-brief-status"><i></i>Collected</span>
            <button class="btn-icon" type="button" aria-label="Close" data-autofocus data-obs-close>${WOS.icon('x', 16)}</button>
          </div>
        </div>
        <div class="obs-brief-titleblock">
          <span class="obs-brief-eyebrow">Observation</span>
          <h2 class="obs-brief-title">${WOS.esc(title)}</h2>
        </div>
        <section class="obs-brief-meta-break" aria-label="Metadata and information value">
          ${timeline(o)}
          ${ivsPill(o)}
        </section>
        <div class="modal-body obs-brief-content">
          <div class="obs-brief-body">
            ${body ? richBody(o, body) : '<p class="obs-brief-empty">No body was captured for this item.</p>'}
            ${linkBlock(o)}
          </div>
        </div>
        ${ivsExplanation(o)}
        <div class="modal-footer obs-brief-foot">
          ${openUrl ? `<a class="btn btn-primary btn-sm" href="${WOS.esc(openUrl)}" target="_blank" rel="noopener">Open original</a>` : ''}
          <button type="button" class="btn btn-secondary btn-sm" data-obs-read></button>
          <button type="button" class="btn btn-secondary btn-sm" data-obs-flag></button>
        </div>`;

      // First paint builds the overlay surface; later paints swap its
      // contents so the dialog keeps the same element it captured at open.
      if (dlg) dlg.surface.innerHTML = inner;
      else ov.innerHTML = `<div class="modal obs-modal" role="dialog" aria-modal="true" aria-label="${WOS.esc(title)}" tabindex="-1">${inner}</div>`;

      readBtn = ov.querySelector('[data-obs-read]');
      flagBtn = ov.querySelector('[data-obs-flag]');
      syncRead();
      syncFlag();
      if (dlg) {
        dlg.surface.setAttribute('aria-label', title);
        dlg.surface.scrollTop = 0;
        if (nav) dlg.surface.focus({ preventScroll: true });
      }
      return true;
    }

    if (!mount(false)) return;

    // Walk the visible rows; at a page edge, turn the sheet's page and enter
    // from the far end. No wrap: the ends of the archive are the ends.
    let navBusy = false;
    async function step(dir) {
      if (navBusy) return;
      const target = idx + dir;
      if (target >= 0 && target < ids.length) { idx = target; mount(true); return; }
      const pg = WOS.Store.getPaging();
      if (dir > 0 ? !pg.has_more : pg.page <= 1) return;
      navBusy = true;
      try {
        // A page can come back visibly empty (all read with unread on, every
        // thread collapsed): keep turning until there is a row or the end.
        for (;;) {
          if (!(await page(dir))) return;
          const next = _visibleIds.slice();
          if (next.length) {
            ids = next;
            idx = dir > 0 ? 0 : next.length - 1;
            mount(true);
            return;
          }
          const p = WOS.Store.getPaging();
          if (dir > 0 ? !p.has_more : p.page <= 1) return;
        }
      } finally {
        navBusy = false;
      }
    }

    // Only the top-most dialog owns the arrows.
    const onNav = (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      if (AUTOREGIA._dialogStack[AUTOREGIA._dialogStack.length - 1] !== dlg) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;
      const el = document.activeElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      const dir = e.key === 'ArrowRight' ? 1 : -1;
      const target = idx + dir;
      const pg = WOS.Store.getPaging();
      const inList = target >= 0 && target < ids.length;
      const more = dir > 0 ? pg.has_more : pg.page > 1;
      if (!inList && !more) return;
      e.preventDefault();
      step(dir);
    };

    dlg = AUTOREGIA.dialog(ov, {
      label: head(o),
      invoker: invoker || document.activeElement,
      onClose: () => {
        const last = ids[idx];
        document.removeEventListener('keydown', onNav, true);
        ov.remove();
        // Hand focus back to the row you ended on, not the one you opened.
        const row = document.querySelector(`.obs-row[data-id="${CSS.escape(last)}"]`);
        if (row) row.focus({ preventScroll: true });
      },
    });
    document.addEventListener('keydown', onNav, true);

    ov.addEventListener('click', (e) => {
      if (e.target.closest('[data-obs-close]')) { dlg.close(); return; }
      if (e.target.closest('[data-ivs-toggle]')) {
        const btn = e.target.closest('[data-ivs-toggle]');
        const panel = ov.querySelector('#obsIvsExplain');
        if (!panel) return;
        const opening = panel.hidden;
        panel.hidden = !opening;
        btn.setAttribute('aria-expanded', String(opening));
        btn.classList.toggle('is-open', opening);
        const label = btn.querySelector('[data-ivs-toggle-label]');
        if (label) label.textContent = opening ? 'Hide' : 'Why?';
        if (opening) {
          requestAnimationFrame(() => panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
        }
        return;
      }
      if (e.target.closest('[data-obs-flag]')) {
        toggleFlag(o.id, flagBtn).then(syncFlag);
        return;
      }
      if (e.target.closest('[data-obs-read]')) {
        WOS.Store.toggleRead(o.id);
        syncRead();
        const row = document.querySelector(`.obs-row[data-id="${CSS.escape(o.id)}"]`);
        if (row) row.classList.toggle('is-read', WOS.Store.isRead(o.id));
        if (hideRead) paint();
        return;
      }
    });
  }

  // The flag is a single durable mark (no note, no tags): toggling it writes
  // the observation's `highlighted` field and keeps every visible control
  // (row flag, dialog flag) in sync.
  async function toggleFlag(id, btn) {
    const on = !WOS.Store.isHighlighted(id);
    if (btn) btn.disabled = true;
    try {
      await WOS.Store.setHighlighted(id, on);
      const rowBtn = document.querySelector(`.obs-flag[data-flag="${CSS.escape(id)}"]`);
      [btn, rowBtn].forEach(b => {
        if (!b) return;
        b.classList.toggle('is-on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        const label = on ? 'Remove highlight' : 'Highlight this observation';
        b.title = label;
        b.setAttribute('aria-label', label);
      });
      WOS.toast(on ? 'Highlighted' : 'Highlight removed');
    } catch (e) {
      WOS.toast('Could not update highlight');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  // ── events ──────────────────────────────────────────────────
  function onClick(e) {
    const flag = e.target.closest('[data-flag]');
    if (flag) { e.stopPropagation(); toggleFlag(flag.dataset.flag, flag); return; }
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
    if (e.target.closest('#obsIvs')) { apply({ sort: st().sort === 'ivs' ? 'recent' : 'ivs' }); return; }
    if (e.target.closest('#obsClearAll')) {
      WOS.Store.resetFilter();
      const q = document.getElementById('obsQuery');
      if (q) q.value = '';
      const band = document.getElementById('obsIvsBand');
      if (band) band.value = '';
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
    const i = document.getElementById('obsIvs');
    if (u) u.setAttribute('aria-pressed', hideRead ? 'true' : 'false');
    if (t) t.setAttribute('aria-pressed', dedup ? 'true' : 'false');
    if (i) i.setAttribute('aria-pressed', st().sort === 'ivs' ? 'true' : 'false');
  }

  // Keyboard belongs to the view: it only acts while Observations is on
  // screen, and never while a dialog is open or a field has focus.
  function onKey(e) {
    if (WOS.current !== 'observation') return;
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
      (row.querySelector('.obs-open') || row).focus();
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
    } else if (e.key === 'f' && i >= 0) {
      e.preventDefault();
      toggleFlag(rows[i].dataset.id, rows[i].querySelector('.obs-flag'));
    } else if (e.key === 'ArrowRight') { e.preventDefault(); page(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); page(-1); }
  }

  // ── view ────────────────────────────────────────────────────
  function skeleton(n) {
    return Array.from({ length: n }, () => '<div class="obs-skel" aria-hidden="true"></div>').join('');
  }

  function absWhen(ms) {
    if (!ms) return '—';
    const d = new Date(ms);
    try {
      const day = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(d);
      const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(d);
      return `${day} · ${time}`;
    } catch { return `${v.date(ms)} · ${v.clock(ms)}`; }
  }

  function render() {
    const s = st();
    return `<div class="obs-sheet" id="obsSheet">
      <div class="obs-top">
        ${v.masthead({
          eyebrow:'Observation · The archive',
          title:'Observation',
          sub:'Everything collected, newest first.',
          side: v.windowSeg(),
          compact:true,
        })}
        <div role="group" aria-label="Stream summary">
          ${v.statRow([
            { icon:'inbox', tint:'ink', value:'<span id="obsTotal">—</span>', label:'Observations',
              sub:`<span id="obsWindow">window · ${WOS.esc(v.windowLabel(WOS.Store.getWindow()))}</span>`,
              opts:{ text:false } },
            { icon:'clock', tint:'ink', value:'<span id="obsNewest">—</span>', label:'Newest',
              sub:'<span id="obsNewestAt">—</span>', opts:{ text:false } },
          ], { id:'obsSummary', className:'is-ledger obs-stats-sheet' })}
        </div>
        <div class="obs-controls">
          <form class="obs-query search-field" id="obsQueryForm" role="search">
            <span class="obs-query-ic search-icon">${WOS.icon('search', 16)}</span>
            <input type="search" id="obsQuery" placeholder="search titles, bodies, authors…" autocomplete="off"
                   value="${WOS.esc(s.q || '')}" aria-label="Search observations">
            <button type="button" class="obs-clear search-clear" id="obsQueryClear" aria-label="Clear query"${s.q ? '' : ' hidden'}>${WOS.icon('x', 12)}</button>
          </form>
          <select class="src-select obs-ivs-select" id="obsIvsBand" aria-label="Filter by information value band">
            <option value="">All IVS bands</option>
            ${(WOS.Store.ivs()?.bands || IVS_BANDS.map(([slug,label,min,max]) => ({slug,label,min,max}))).map(b => `<option value="${WOS.esc(b.slug)}"${st().ivsBand === b.slug ? ' selected' : ''}>${WOS.esc(b.label)} ${b.min}–${b.max}</option>`).join('')}
          </select>
          <span class="obs-ivs-pending" id="obsIvsPending" hidden></span>
          <div class="obs-modes">
            <button type="button" class="obs-mode" id="obsUnread" aria-pressed="${hideRead}" title="Hide items you have read">unread</button>
            <button type="button" class="obs-mode" id="obsThreads" aria-pressed="${dedup}" title="Collapse duplicate threads">threads</button>
            <button type="button" class="obs-mode" id="obsIvs" aria-pressed="${s.sort === 'ivs'}" title="Order by information value instead of arrival">IVS</button>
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
    document.getElementById('obsIvsBand')?.addEventListener('change', (e) => apply({ ivsBand: e.target.value || null }));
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


// Backwards-compatible module name for old callers.
WOS.Search = WOS.Observation;
