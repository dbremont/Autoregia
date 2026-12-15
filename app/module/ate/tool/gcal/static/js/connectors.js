/* ════════════════════════════════════════════════════════════
    GCAL Connectors — the registry: every connector, its type
    and auth scheme, its actions and their schemas, a per-connector
    playground (pick a connected app, pick an action, run), and the
    Connect button that opens the manager with this connector.
   ════════════════════════════════════════════════════════════ */
window.GCAL = window.GCAL || {};
GCAL.Connectors = (() => {
  const v = GCAL.view;
  const esc = GCAL.esc;

  // Connections this connector can actually run against.
  const connectedFor = (id) =>
    GCAL.Store.connections().filter(c => c.connector_id === id && c.state === 'connected');

  function playgroundHTML(c) {
    const conns = connectedFor(c.id);
    if (!conns.length) {
      return `<div class="conn-pg" data-pg="${esc(c.id)}">
        <div class="eyebrow">playground</div>
        <div class="empty-inline">Connect this app to open its playground.</div>
      </div>`;
    }
    return `<div class="conn-pg" data-pg="${esc(c.id)}">
      <div class="eyebrow">playground</div>
      <div class="conn-pg-row">
        <select class="pg-conn" aria-label="connection">
          ${conns.map(x => `<option value="${esc(x.id)}">${esc(x.name)} · ${esc(x.id)}</option>`).join('')}
        </select>
        <select class="pg-action" aria-label="action"></select>
      </div>
      <div class="pg-params"></div>
      <div class="conn-pg-run">
        <button type="button" class="btn btn-primary btn-sm pg-run" disabled>${GCAL.icon('play', 12)} Run</button>
        <span class="pg-status form-hint"></span>
      </div>
      <pre class="code-view pg-result" hidden></pre>
    </div>`;
  }

  function paramInput(f) {
    const data = `data-p="${esc(f.name)}"`;
    if (f.type === 'boolean') {
      return `<label class="pg-check"><input type="checkbox" ${data} ${f.default ? 'checked' : ''}> ${esc(f.name)}</label>`;
    }
    if (f.type === 'select') {
      return `<select ${data}>${(f.options || []).map(o =>
        `<option value="${esc(o)}" ${String(f.default) === String(o) ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
    }
    if (['body', 'payload', 'doc', 'selector', 'text'].includes(f.name)) {
      return `<textarea ${data} style="font-family:var(--font-mono);font-size:var(--text-2sm)" placeholder="${esc(f.description || '')}">${esc(f.default ?? '')}</textarea>`;
    }
    const type = f.type === 'number' ? 'number' : (f.type === 'password' ? 'password' : 'text');
    return `<input ${data} type="${type}" value="${esc(f.default ?? '')}" placeholder="${esc(f.description || '')}">`;
  }

  function bindPlayground(box) {
    const def = GCAL.Store.connectorById(box.dataset.pg);
    const connSel = box.querySelector('.pg-conn');
    if (!def || !connSel) return;
    const actSel = box.querySelector('.pg-action');
    const paramsHost = box.querySelector('.pg-params');
    const runBtn = box.querySelector('.pg-run');
    const status = box.querySelector('.pg-status');
    const result = box.querySelector('.pg-result');
    let actionId = null;

    const drawParams = () => {
      const act = (def.actions || []).find(a => a.id === actionId);
      runBtn.disabled = !act;
      paramsHost.innerHTML = act ? (act.params || []).map(f => `
        <div class="form-group"><label>${esc(f.name)}${f.required ? ' *' : ''}</label>
          ${paramInput(f)}
          <span class="form-hint">${esc(f.description || '')}</span></div>`).join('') : '';
    };
    const drawActions = () => {
      const acts = def.actions || [];
      actSel.innerHTML = acts.map(a =>
        `<option value="${esc(a.id)}">${esc(a.kind)} · ${esc(a.id)}</option>`).join('');
      actionId = acts.length ? acts[0].id : null;
      if (actionId) actSel.value = actionId;
      drawParams();
    };

    connSel.addEventListener('change', drawActions);
    actSel.addEventListener('change', () => { actionId = actSel.value; drawParams(); });
    runBtn.addEventListener('click', async () => {
      const params = {};
      paramsHost.querySelectorAll('[data-p]').forEach(el => {
        params[el.dataset.p] = el.type === 'checkbox' ? el.checked
          : (el.type === 'number' && el.value !== '' ? +el.value : el.value);
      });
      status.textContent = 'running…';
      runBtn.disabled = true;
      try {
        const body = await GCAL.Store.executeAction({
          connection_id: connSel.value, action: actionId, params,
        });
        result.hidden = false;
        result.textContent = JSON.stringify(body.result ?? body, null, 2);
        status.textContent = 'ok · logged';
        GCAL.Store.loadConnections().catch(() => {});
      } catch (e) {
        result.hidden = false;
        result.textContent = e.message;
        status.textContent = 'error';
      } finally {
        runBtn.disabled = false;
      }
    });
    drawActions();
  }

  function render() {
    const reg = GCAL.Store.registry();
    return `
      ${v.header('Connectors')}
      <p class="text-sm text-muted animate-in" style="max-width:var(--measure)">The catalog of doors: each connector declares its connection model — settings and credential shapes, action schemas, health contract — and carries a playground for every connected app. Adding a connector is adding one module; the manager dispatches into it.</p>
      ${!reg.length ? '<div class="empty-state">no connectors registered</div>' : reg.map(c => `
        <div class="chart-card animate-in" style="margin-bottom:var(--space-4)">
          <div class="chart-head">
            <div><span class="eyebrow">${esc(c.type)} · ${esc(c.auth_scheme)}</span>
              <h3>${esc(c.name)} ${v.pill(c.status)}</h3></div>
            <div class="actions">
              <button class="btn btn-primary btn-sm" data-connect="${esc(c.id)}">${GCAL.icon('plug', 12)} Connect</button>
            </div>
          </div>
          <div class="chart-sub">${esc(c.summary)}</div>
          <div class="duo-grid" style="margin-bottom:0">
            <div>
              <div class="eyebrow" style="margin-bottom:4px">actions · ${c.actions.length}</div>
              ${(c.actions || []).map(a => `
                <div class="meta-row"><span class="meta-key"><span class="kind-tag">${esc(a.kind)}</span></span>
                  <span class="meta-val"><code class="text-mono text-xs">${esc(a.id)}</code> — ${esc(a.summary || '')}</span></div>`).join('')}
            </div>
            <div>
              <div class="eyebrow" style="margin-bottom:4px">setup schema</div>
              ${v.schemaTable(c.setup_schema)}
              <div class="eyebrow" style="margin:8px 0 4px">credentials schema</div>
              ${v.schemaTable(c.credentials_schema)}
            </div>
          </div>
          ${playgroundHTML(c)}
        </div>`).join('')}`;
  }

  function afterRender() {
    document.querySelectorAll('[data-connect]').forEach(b =>
      b.addEventListener('click', () => {
        GCAL.navigate('connections');
        setTimeout(() => GCAL.Connections.openCreate(b.dataset.connect), 80);
      }));
    document.querySelectorAll('[data-pg]').forEach(bindPlayground);
  }

  return { render, afterRender };
})();
