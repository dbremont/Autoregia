/* ════════════════════════════════════════════════════════════
   WOS Settings — the writable configuration surface.

   Two layers, one rule: the seed file (config/seed.json) is a
   fixture, the CouchDB override docs are the runtime truth.
   Precedence reads seed < env < db, and nothing here ever writes
   the seed file (a container rebuild must not resurrect a source
   someone removed, nor drop one they added).

     · adapter settings  → PATCH /api/settings   (Nitter instances)
     · poll specs        → POST/PATCH/DELETE /api/sources[/<id>]
     · on-demand poll    → POST /api/sources/<id>/poll

   The instance list matters because it is the only way to point
   the nitter adapter at the private instance in ops/nitter/
   (http://127.0.0.1:8095) without editing .env and restarting.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Settings = (() => {
  const v = WOS.view;
  const ORIGIN = { seed: 'seed file', env: 'env', db: 'settings' };
  const A = AUTOREGIA;

  let specs = [], settings = null, editing = null, types = [];
  const PAGE = 12;
  const view = { q: '', type: 'all', status: 'all', page: 0 };

  const esc = (s) => WOS.esc(s);
  const originLabel = (o) => `<span class="set-origin set-origin-${esc(o)}">${esc(ORIGIN[o] || o || 'seed')}</span>`;

  const fmtDur = (s) => {
    if (!s) return '—';
    if (s < 60) return s + 's';
    if (s < 3600) return Math.round(s / 60) + ' min';
    return Math.round(s / 360) / 10 + ' h';
  };

  function render() {
    return `<div class="ov-page set-view animate-in">
      ${v.masthead({
        eyebrow:'System · Configuration',
        title:'Settings',
        sub:'Configuration for collection. The seed file is a fixture; changes here survive restarts. Resolution order: seed file → environment → settings.',
      })}

      <div class="duo-grid animate-in">
        ${v.panel({
          title:'Nitter instances',
          actions:'<span id="setInstOrigin"></span>',
          cap:'adapters · tried in order',
          body:`<p class="set-note">Tried in order for every <code>nitter</code> spec; a failing instance is skipped. A private instance on loopback needs its scheme: <code>http://127.0.0.1:8095</code>.</p>
            <div id="setInstances" class="set-list"><div class="sm-loading">loading…</div></div>
            <div class="set-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="setInstAdd">${WOS.icon('plus', 12)} Add instance</button>
              <button type="button" class="btn btn-primary btn-sm" id="setInstSave">Save instances</button>
            </div>`,
        })}

        ${v.panel({
          title:'Where a value comes from',
          cap:'precedence',
          body:`<ol class="set-steps">
            <li><b>seed file</b><span>config/seed.json — the shipped default; read-only here.</span></li>
            <li><b>environment</b><span>WOS_NITTER_INSTANCES, WOS_SOURCES_FILE — set by the operator.</span></li>
            <li><b>settings</b><span>this page — the stored override, highest precedence.</span></li>
          </ol>
          <p class="set-note">Removing a spec shipped in the seed file writes a tombstone, so it stays removed across restarts. Deleting a spec added here removes it outright.</p>`,
        })}
      </div>

      ${v.panel({
        title:'Poll specs',
        cap:'collection',
        className:'animate-in',
        body:`<div class="src-filterbar set-spec-filter">
            <div class="src-filter-top">
              <div class="set-search search-field">
                <span class="search-icon" aria-hidden="true">${WOS.icon('search', 16)}</span>
                <input type="search" id="setFilter" placeholder="Search poll specs by source, id or query…"
                       aria-label="Filter poll specs" autocomplete="off">
              </div>
              <div class="src-filter-selects">
                <select class="src-select" id="setTypeFilter" aria-label="Filter by type">
                  <option value="all">Type</option>
                </select>
                <select class="src-select" id="setStatusFilter" aria-label="Filter by state">
                  <option value="all">All states</option>
                  <option value="on">On</option>
                  <option value="off">Off</option>
                </select>
              </div>
            </div>
            <div class="src-filter-row src-filter-bottom">
              <div class="src-filter-meta">
                <span class="src-result-count" id="setSpecCount"></span>
                <button type="button" class="src-clear" id="setSpecClear" hidden>Clear filters</button>
              </div>
            </div>
          </div>
          <div id="setSpecs"><div class="sm-loading">loading…</div></div>`,
      })}

      ${v.panel({
        title:'<span id="setFormTitle">Add a source</span>',
        cap:'Attach a feed, a search query or an account.',
        className:'animate-in',
        actions:'<button type="button" class="btn btn-secondary btn-sm" id="setFormCancel" hidden>Cancel</button>',
        body:`<form class="set-form" id="setForm" novalidate>
          <div class="set-form-row">
            <label class="set-field">Type
              <select class="src-select" id="setType" name="source"></select>
            </label>
            <label class="set-field set-field-grow">Query
              <input class="set-input" id="setQuery" name="query" placeholder="handle, feed URL, or search terms" required>
            </label>
            <label class="set-field">Interval (s)
              <input class="set-input set-input-num" id="setInterval" name="interval_s" inputmode="numeric" placeholder="0 = default">
            </label>
            <label class="set-field set-field-check" title="Show this source in the World Observation inbox">
              <span>Notify</span>
              <span class="set-check"><input type="checkbox" id="setNotify" name="notify" checked><span>World Observation</span></span>
            </label>
            <button type="submit" class="btn btn-primary btn-sm" id="setSubmit">Add source</button>
          </div>
          <p class="set-form-msg" id="setFormMsg" role="status" aria-live="polite"></p>
        </form>`,
      })}
    </div>`;
  }

  /* ── adapters ─────────────────────────────────────────────── */
  function drawInstances() {
    const host = document.getElementById('setInstances');
    const list = (settings && settings.nitter_instances) || [];
    host.innerHTML = list.length ? list.map((inst, i) => `<div class="set-inst">
        <input class="set-input set-inst-input" value="${esc(inst)}" spellcheck="false"
               aria-label="Nitter instance ${i + 1}" data-inst>
        <button type="button" class="btn-icon set-remove" data-del aria-label="Remove ${esc(inst)}">${WOS.icon('x', 12)}</button>
      </div>`).join('') : '<p class="set-empty">no instances configured</p>';
    host.querySelectorAll('[data-del]').forEach(btn => btn.addEventListener('click', () => {
      btn.closest('.set-inst').remove();
      if (!host.querySelector('.set-inst')) drawInstances();
    }));
    const origin = document.getElementById('setInstOrigin');
    if (origin) origin.innerHTML = originLabel((settings && settings.origin || {}).nitter_instances);
  }

  function addInstance(value = '') {
    const host = document.getElementById('setInstances');
    host.querySelector('.set-empty')?.remove();
    const row = document.createElement('div');
    row.className = 'set-inst';
    row.innerHTML = `<input class="set-input set-inst-input" value="${esc(value)}" spellcheck="false" data-inst>
      <button type="button" class="btn-icon set-remove" data-del aria-label="Remove">${WOS.icon('x', 12)}</button>`;
    row.querySelector('[data-del]').addEventListener('click', () => {
      row.remove();
      if (!host.querySelector('.set-inst')) drawInstances();
    });
    host.appendChild(row);
    row.querySelector('input').focus();
  }

  async function saveInstances() {
    const values = [...document.querySelectorAll('#setInstances [data-inst]')]
      .map(i => i.value.trim()).filter(Boolean);
    if (!values.length) { WOS.toast('At least one instance is required'); return; }
    const btn = document.getElementById('setInstSave');
    btn.disabled = true;
    try {
      const res = await A.api('./api/settings', { method: 'PATCH', body: { nitter_instances: values } });
      settings = { ...settings, ...res };
      drawInstances();
      WOS.toast('Instances saved');
    } catch (e) {
      WOS.toast('Could not save: ' + e.message);
    } finally { btn.disabled = false; }
  }

  /* ── poll specs ───────────────────────────────────────────── */
  function typeDefaults() {
    const map = {};
    (types || []).forEach(t => { map[t.name] = t.default_interval_s; });
    return map;
  }

  function visibleSpecs() {
    const q = view.q.trim().toLowerCase();
    return specs.filter(s => {
      if (view.type !== 'all' && s.source !== view.type) return false;
      if (view.status === 'on' && s.enabled === false) return false;
      if (view.status === 'off' && s.enabled !== false) return false;
      if (!q) return true;
      return [s.source, s.id, s.query]
        .some(f => String(f || '').toLowerCase().includes(q));
    });
  }

  function drawSpecs() {
    const host = document.getElementById('setSpecs');
    const count = document.getElementById('setSpecCount');
    const rows0 = visibleSpecs();
    const pages = Math.max(1, Math.ceil(rows0.length / PAGE));
    view.page = Math.min(view.page, pages - 1);
    const start = view.page * PAGE;
    const rows = rows0.slice(start, start + PAGE);

    const filtering = !!(view.q || view.type !== 'all' || view.status !== 'all');
    if (count) count.textContent = filtering
      ? `${rows0.length} of ${specs.length}`
      : `${specs.length} specs`;
    const clear = document.getElementById('setSpecClear');
    if (clear) clear.hidden = !filtering;

    if (!rows0.length) {
      host.innerHTML = `<div class="empty-state">${view.q
        ? 'no spec matches that filter' : 'no sources configured'}</div>`;
      return;
    }
    const defaults = typeDefaults();
    host.innerHTML = `<div class="src-table-wrap" tabindex="0" role="region" aria-label="Data table"><table class="src-table set-table">
      <thead><tr>
        <th scope="col">Source</th><th scope="col">Query</th><th scope="col">Interval</th>
        <th scope="col">On</th><th scope="col">Notify</th><th scope="col">Origin</th><th scope="col"><span class="sr-only">Actions</span></th>
      </tr></thead>
      <tbody>${rows.map(s => `<tr data-id="${esc(s.id)}">
        <td><div class="src-src-names"><div class="src-name">${esc(s.source)}</div>
          <div class="src-id">${esc(s.id)}</div></div></td>
        <td class="set-query" title="${esc(s.query)}">${esc(s.query)}</td>
        <td class="src-ago">${s.interval_s ? fmtDur(s.interval_s) : `default · ${fmtDur(defaults[s.source] || 0)}`}</td>
        <td><label class="set-switch"><input type="checkbox" data-toggle ${s.enabled === false ? '' : 'checked'}
          aria-label="Poll ${esc(s.id)}"><span></span></label></td>
        <td><label class="set-switch"><input type="checkbox" data-notify-toggle ${s.notify === false ? '' : 'checked'}
          aria-label="Notify ${esc(s.id)} in World Observation" title="Show in World Observation inbox"><span></span></label></td>
        <td>${originLabel(s.origin)}</td>
        <td class="set-row-actions">
          <button type="button" class="btn-icon" data-poll title="Poll now" aria-label="Poll ${esc(s.id)} now">${WOS.icon('refresh', 12)}</button>
          <button type="button" class="btn-icon" data-edit title="Edit" aria-label="Edit ${esc(s.id)}">${WOS.icon('edit', 12)}</button>
          <button type="button" class="btn-icon set-remove" data-del title="Remove" aria-label="Remove ${esc(s.id)}">${WOS.icon('trash-2', 12)}</button>
        </td>
      </tr>`).join('')}</tbody></table></div>
      ${pages > 1 ? `<div class="set-pager">
        <span>${start + 1}–${Math.min(start + PAGE, rows0.length)} of ${rows0.length}</span>
        <button type="button" class="btn btn-secondary btn-sm" data-prev ${view.page ? '' : 'disabled'}>Previous</button>
        <button type="button" class="btn btn-secondary btn-sm" data-next ${view.page < pages - 1 ? '' : 'disabled'}>Next</button>
      </div>` : ''}`;

    host.querySelector('[data-prev]')?.addEventListener('click', () => { view.page--; drawSpecs(); });
    host.querySelector('[data-next]')?.addEventListener('click', () => { view.page++; drawSpecs(); });

    host.querySelectorAll('tr[data-id]').forEach(tr => {
      const id = tr.dataset.id;
      const spec = specs.find(s => s.id === id);
      tr.querySelector('[data-toggle]').addEventListener('change', async (e) => {
        try {
          await A.api('./api/sources/' + encodeURIComponent(id), {
            method: 'PATCH', body: { enabled: e.target.checked },
          });
          spec.enabled = e.target.checked;
          WOS.toast((e.target.checked ? 'Enabled ' : 'Paused ') + id);
          drawSpecs();
        } catch (err) {
          e.target.checked = !e.target.checked;
          WOS.toast('Could not update: ' + err.message);
        }
      });
      tr.querySelector('[data-notify-toggle]').addEventListener('change', async (e) => {
        try {
          const updated = await A.api('./api/sources/' + encodeURIComponent(id), {
            method: 'PATCH', body: { notify: e.target.checked },
          });
          spec.notify = updated && typeof updated.notify === 'boolean'
            ? updated.notify : e.target.checked;
          WOS.toast((e.target.checked ? 'Notifications on for ' : 'Notifications off for ') + id);
          drawSpecs();
        } catch (err) {
          e.target.checked = !e.target.checked;
          WOS.toast('Could not update: ' + err.message);
        }
      });
      tr.querySelector('[data-poll]').addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          const r = await A.api('./api/sources/' + encodeURIComponent(id) + '/poll', { method: 'POST' });
          if (r.error) throw new Error(r.error);
          const task = r.task || r;
          WOS.toast('Queued in CTES — ' + task.id);
          const done = await WOS.Store.watchJob(task.id, t => {
            if (t.state === 'running') WOS.toast(id + ': polling in CTES…');
          });
          if (done.state !== 'completed') throw new Error(done.error || done.state);
          const res = done.result || {};
          WOS.toast(`${id}: ${res.written ?? 0} new, ${res.rejected ?? 0} rejected`);
        } catch (err) {
          WOS.toast('Poll failed: ' + err.message);
        } finally { btn.disabled = false; }
      });
      tr.querySelector('[data-edit]').addEventListener('click', () => startEdit(spec));
      tr.querySelector('[data-del]').addEventListener('click', () => removeSpec(spec));
    });
  }

  function startEdit(spec) {
    editing = spec.id;
    document.getElementById('setType').value = spec.source;
    document.getElementById('setQuery').value = spec.query;
    document.getElementById('setInterval').value = spec.interval_s ?? '';
    document.getElementById('setNotify').checked = spec.notify !== false;
    document.getElementById('setFormTitle').textContent = 'editing ' + spec.id;
    document.getElementById('setSubmit').textContent = 'Save changes';
    document.getElementById('setFormCancel').hidden = false;
    document.getElementById('setType').disabled = true;   // a type swap is delete + add
    document.getElementById('setForm').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    document.getElementById('setQuery').focus();
  }

  function resetForm() {
    editing = null;
    document.getElementById('setForm').reset();
    document.getElementById('setFormTitle').textContent = 'add a source';
    document.getElementById('setSubmit').textContent = 'Add source';
    document.getElementById('setFormCancel').hidden = true;
    document.getElementById('setType').disabled = false;
    document.getElementById('setFormMsg').textContent = '';
  }

  async function submitForm(e) {
    e.preventDefault();
    const msg = document.getElementById('setFormMsg');
    msg.textContent = '';
    const source = document.getElementById('setType').value;
    const query = document.getElementById('setQuery').value.trim();
    const rawInterval = document.getElementById('setInterval').value.trim();
    if (!query) { msg.textContent = 'A query is required.'; return; }
    const body = { query, notify: document.getElementById('setNotify').checked };
    if (rawInterval !== '') {
      if (!/^\d+$/.test(rawInterval)) { msg.textContent = 'Interval must be a whole number of seconds.'; return; }
      body.interval_s = Number(rawInterval);
    } else {
      // blank means "adapter default" (0), on add and on edit alike
      body.interval_s = 0;
    }
    const btn = document.getElementById('setSubmit');
    btn.disabled = true;
    try {
      if (editing) {
        await A.api('./api/sources/' + encodeURIComponent(editing), { method: 'PATCH', body });
        WOS.toast('Saved ' + editing);
      } else {
        body.source = source;
        const created = await A.api('./api/sources', { method: 'POST', body });
        WOS.toast('Added ' + created.id);
      }
      resetForm();
      await load();
    } catch (err) {
      msg.textContent = err.message;
    } finally { btn.disabled = false; }
  }

  async function removeSpec(spec) {
    const ok = await A.confirmDialog({
      title: 'Remove source',
      message: spec.origin === 'seed'
        ? `${spec.id} ships in the seed file. Removing it writes a tombstone so it does not come back.`
        : `${spec.id} was added here and will be deleted.`,
      confirmText: 'Remove',
    });
    if (!ok) return;
    try {
      await A.api('./api/sources/' + encodeURIComponent(spec.id), { method: 'DELETE' });
      WOS.toast('Removed ' + spec.id);
      await load();
    } catch (err) {
      WOS.toast('Could not remove: ' + err.message);
    }
  }

  /* ── load / wire ──────────────────────────────────────────── */
  async function load() {
    AUTOREGIA.renderState('setSpecs', 'loading', { inline: true, title: 'Loading settings…', skeleton: true });
    try {
      const [s, st] = await Promise.all([
        A.api('./api/sources'),
        A.api('./api/settings'),
      ]);
      specs = s;
      settings = st;
      types = st.source_types || [];
      const sel = document.getElementById('setType');
      if (sel && !sel.options.length) {
        sel.innerHTML = types.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');
      }
      const typeFilter = document.getElementById('setTypeFilter');
      if (typeFilter && typeFilter.options.length <= 1) {
        typeFilter.innerHTML = '<option value="all">Type</option>' +
          types.map(t => `<option value="${esc(t.name)}">${esc(t.name)}</option>`).join('');
      }
      drawInstances();
      drawSpecs();
    } catch (e) {
      AUTOREGIA.renderState('setSpecs', 'error', {
        title: 'Could not load settings',
        description: e.message + ' Check that the WOS server and CouchDB are reachable, then retry.',
        onRetry: load,
      });
    }
  }

  function afterRender() {
    document.getElementById('setInstAdd').addEventListener('click', () => addInstance());
    document.getElementById('setInstSave').addEventListener('click', saveInstances);
    document.getElementById('setForm').addEventListener('submit', submitForm);
    document.getElementById('setFormCancel').addEventListener('click', resetForm);
    document.getElementById('setFilter').addEventListener('input', (e) => {
      view.q = e.target.value; view.page = 0; drawSpecs();
    });
    document.getElementById('setTypeFilter')?.addEventListener('change', (e) => {
      view.type = e.target.value; view.page = 0; drawSpecs();
    });
    document.getElementById('setStatusFilter')?.addEventListener('change', (e) => {
      view.status = e.target.value; view.page = 0; drawSpecs();
    });
    document.getElementById('setSpecClear')?.addEventListener('click', () => {
      view.q = ''; view.type = 'all'; view.status = 'all'; view.page = 0;
      const f = document.getElementById('setFilter'); if (f) f.value = '';
      const t = document.getElementById('setTypeFilter'); if (t) t.value = 'all';
      const s = document.getElementById('setStatusFilter'); if (s) s.value = 'all';
      drawSpecs();
    });
    load();
  }

  return { render, afterRender };
})();
