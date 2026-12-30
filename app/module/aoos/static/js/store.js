/* ============================================================
   AOOS Store - Data Layer (CouchDB via API)
   ============================================================ */
window.AO = window.AO || {};
AO.Store = (function () {
  let actions = [];
  let blocks = [];
  let sessions = [];
  let stats = {};
  let listeners = [];

  const LEGACY_CACHE_KEYS = ['aoos_actions', 'aoos_blocks', 'aoos_sessions'];

  function notify() { listeners.forEach(function (fn) { fn(); }); }

  function normalizeAction(a) {
    if (!a || typeof a !== 'object') return a;
    const out = Object.assign({}, a);
    if (out.kind === 'Objective') out.kind = 'Initiative';
    else if (out.kind === 'Commitment') out.kind = 'Task';
    if (out.strategic && typeof out.strategic === 'object') {
      const st = Object.assign({}, out.strategic);
      if (st.objective !== undefined && st.problem === undefined) st.problem = st.objective;
      delete st.objective;
      out.strategic = st;
    }
    if (Array.isArray(out.dependencies)) {
      out.dependencies = out.dependencies.map(function (d) {
        if (!d) return d;
        if (d.kind === 'implements-objective') return Object.assign({}, d, { kind: 'addresses-problem' });
        if (d.kind === 'fulfills-commitment') return Object.assign({}, d, { kind: 'fulfills' });
        return d;
      });
    }
    if (!Array.isArray(out.document_ids)) out.document_ids = [];
    return out;
  }

  function normalizeActions(list) { return (Array.isArray(list) ? list : []).map(normalizeAction); }

  function clearLegacyCache() {
    try {
      LEGACY_CACHE_KEYS.forEach(function (key) { localStorage.removeItem(key); });
    } catch (e) { /* localStorage unavailable */ }
  }

  async function apiJSON(path, options) {
    const res = await fetch(path, options);
    let body = null;
    try { body = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) {
      const detail = body && (body.error || body.message);
      throw new Error(detail || ('HTTP ' + res.status));
    }
    return body;
  }

  async function fetchFromAPI() {
    const [ra, rb, rs] = await Promise.all([
      apiJSON('/aoos/api/actions'),
      apiJSON('/aoos/api/blocks'),
      apiJSON('/aoos/api/sessions'),
    ]);
    actions = normalizeActions(ra);
    blocks = Array.isArray(rb) ? rb : [];
    sessions = Array.isArray(rs) ? rs : [];
  }

  async function load() {
    clearLegacyCache();
    try {
      await fetchFromAPI();
    } catch (e) {
      console.error('[aoos] database unavailable', e);
      actions = [];
      blocks = [];
      sessions = [];
      stats = {};
      if (AO.toast) AO.toast('AOOS database unavailable');
    }
    await refreshStats();
    notify();
    return { actions: actions, blocks: blocks, sessions: sessions };
  }

  async function refreshFromAPI() {
    await fetchFromAPI();
    await refreshStats();
    notify();
  }

  async function refreshStats() {
    try {
      stats = await apiJSON('/aoos/api/dashboard/stats');
    } catch (e) { /* keep last stats */ }
  }

  function getActions() { return [...actions]; }
  function getBlocks() { return [...blocks]; }
  function getSessions() { return [...sessions]; }
  function getStats() { return stats; }
  function getById(id) { return actions.find(function (a) { return a.id === id; }); }
  function getPinned() { return actions.filter(function (a) { return a.pinned; }); }
  function subscribe(fn) { listeners.push(fn); return function () { listeners = listeners.filter(function (f) { return f !== fn; }); }; }

  async function addAction(data) {
    await apiJSON('/aoos/api/actions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    await refreshFromAPI();
  }

  async function updateAction(id, updates) {
    await apiJSON('/aoos/api/actions/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    await refreshFromAPI();
  }

  async function removeAction(id) {
    await apiJSON('/aoos/api/actions/' + id, { method: 'DELETE' });
    await refreshFromAPI();
  }

  async function togglePin(id) {
    await apiJSON('/aoos/api/actions/' + id + '/pin', { method: 'POST' });
    await refreshFromAPI();
  }

  async function addBlock(data) {
    const b = await apiJSON('/aoos/api/blocks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (b && b.conflict_flags && b.conflict_flags.length) {
      if (AO.toast) AO.toast(b.conflict_flags.length + ' conflict(s) detected on this block');
    }
    await refreshFromAPI();
    return b;
  }

  async function removeBlock(id) {
    await apiJSON('/aoos/api/blocks/' + id, { method: 'DELETE' });
    await refreshFromAPI();
  }

  /* ── Work Sessions (Component D — Execution & Actuals) ─────── */
  async function addSession(data) {
    await apiJSON('/aoos/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    await refreshFromAPI();
  }

  async function updateSession(id, updates) {
    await apiJSON('/aoos/api/sessions/' + id, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    });
    await refreshFromAPI();
  }

  async function removeSession(id) {
    await apiJSON('/aoos/api/sessions/' + id, { method: 'DELETE' });
    await refreshFromAPI();
  }

  function genId(prefix) {
    return prefix + '-2026-' + Math.random().toString(36).substr(2, 5).toUpperCase();
  }

  function searchActions(query) {
    if (!query) return actions;
    const q = query.toLowerCase();
    return actions.filter(function (a) {
      const st = a.strategic || {};
      const hay = [a.id, a.record_id, a.title || '', a.kind, st.project || '',
                   st.problem || st.objective || ''].join(' ').toLowerCase();
      return hay.indexOf(q) !== -1;
    });
  }

  return { load, refreshFromAPI, refreshStats, getActions, getBlocks, getSessions, getStats,
           getById, getPinned,
           addAction, updateAction, removeAction, togglePin, addBlock, removeBlock,
           addSession, updateSession, removeSession,
           subscribe, searchActions, genId };
})();
