/* ════════════════════════════════════════════════════════════
   MAD Store — Data Layer (CouchDB, server-first)
   CouchDB is the system of record. Every load reads the API;
   the browser cache is a read-only offline fallback and is never
   preferred over the server. Writes are awaited, and only a
   failed write leaves the local copy ahead of the database.
   ════════════════════════════════════════════════════════════ */
// Ensure the MAD namespace exists before the first use.
// This file is loaded before app.js (which declares `const MAD`),
// so we seed window.MAD here. Idempotent and order-independent.
window.MAD = window.MAD || {};
MAD.Store = (() => {
  const KEY = 'mad_records';
  let records = [];
  let listeners = [];
  let syncListeners = [];
  // source: 'server' — the in-memory set is a CouchDB read;
  //         'cache'  — CouchDB was unreachable, showing the last
  //                    successful read (read-only, writes pending).
  let sync = { source: null, lastError: null };
  // When the in-memory set was last read from its source.
  // Surfaced on the dashboard as "as of HH:MM" (ui.spec §2).
  let loadedAt = null;

  function notify() { listeners.forEach(fn => fn(records)); }
  function notifySync() { syncListeners.forEach(fn => fn(sync)); }

  function setSync(source, err) {
    if (sync.source === source && sync.lastError === (err || null)) return;
    sync = { source, lastError: err || null };
    notifySync();
  }

  MAD.Store_syncState = () => ({ ...sync });
  MAD.Store_onSync = (fn) => { syncListeners.push(fn); return () => { syncListeners = syncListeners.filter(f => f !== fn); }; };
  MAD.Store_loadedAt = () => loadedAt;

  // Returns the parsed server document, or null when the write failed.
  async function pushToAPI(method, url, body) {
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      setSync('server');
      const text = await res.text();
      return text ? JSON.parse(text) : {};
    } catch (e) {
      setSync('cache', e.message);
      return null;
    }
  }

  // Read CouchDB. The cache is consulted only when the API is
  // unreachable, so a stale browser snapshot can never win.
  async function load() {
    const ok = await fetchFromAPI();
    if (!ok) readCache();
    loadedAt = new Date().toISOString();
    notify();
    return records;
  }

  async function fetchFromAPI() {
    try {
      const res = await fetch('/mad/api/records');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      records = await res.json();
      saveLocal();
      setSync('server');
      return true;
    } catch (e) {
      setSync('cache', e.message);
      return false;
    }
  }

  function readCache() {
    try {
      records = JSON.parse(localStorage.getItem(KEY) || '[]');
    } catch {
      records = [];
    }
  }

  function saveLocal() {
    try { localStorage.setItem(KEY, JSON.stringify(records)); } catch {}
  }

  function getAll() { return [...records]; }

  function getById(id) { return records.find(r => r.id === id); }

  function getByType(type) { return records.filter(r => r.record_type === type); }

  function filter(fn) { return records.filter(fn); }

  async function add(recordData) {
    const rec = { ...recordData,
      id: recordData.id || generateId(),
      created_at: recordData.created_at || new Date().toISOString(),
      updated_at: new Date().toISOString(),
      annotations: recordData.annotations || [],
      links: recordData.links || []
    };
    const saved = await pushToAPI('POST', '/mad/api/records', rec);
    const stored = saved || rec;
    records = [stored, ...records.filter(r => r.id !== stored.id)];
    saveLocal();
    notify();
    return { ...stored, _persisted: !!saved };
  }

  async function update(id, updates) {
    const idx = records.findIndex(r => r.id === id);
    if (idx === -1) return null;
    const saved = await pushToAPI('PUT', '/mad/api/records/' + encodeURIComponent(id), updates);
    records[idx] = saved || { ...records[idx], ...updates, updated_at: new Date().toISOString() };
    saveLocal();
    notify();
    return { ...records[idx], _persisted: !!saved };
  }

  async function remove(id) {
    const ok = await pushToAPI('DELETE', '/mad/api/records/' + encodeURIComponent(id));
    records = records.filter(r => r.id !== id);
    saveLocal();
    notify();
    return ok;
  }

  async function addAnnotation(id, annotation) {
    const rec = getById(id);
    if (!rec) return null;
    const ann = { ...annotation, id: 'ann-' + Math.random().toString(36).substr(2,6), created_at: new Date().toISOString() };
    const saved = await pushToAPI('POST', '/mad/api/records/' + encodeURIComponent(id) + '/annotations', ann);
    rec.annotations = [...(rec.annotations || []), saved || ann];
    rec.updated_at = new Date().toISOString();
    saveLocal();
    notify();
    return saved || ann;
  }

  function subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter(f => f !== fn); }; }

  function getStats() {
    const byType = {}, byStateClass = {}, byDomain = {};
    let withAnnotations = 0, withLinks = 0, withDeadlines = 0, annotations = 0, links = 0;
    records.forEach(r => {
      byType[r.record_type] = (byType[r.record_type]||0)+1;
      byStateClass[r.state_class || 'Unclassified'] = (byStateClass[r.state_class || 'Unclassified']||0)+1;
      byDomain[r.domain || 'General'] = (byDomain[r.domain || 'General']||0)+1;
      const na = (r.annotations || []).length;
      const nl = (r.links || []).length;
      annotations += na;
      links += nl;
      if (na) withAnnotations++;
      if (nl) withLinks++;
      if (r.deadline) withDeadlines++;
    });
    return {
      total: records.length,
      byType, byStateClass, byDomain,
      withAnnotations, withLinks, withDeadlines, annotations, links
    };
  }

  function generateId() {
    const d = new Date();
    return `REC-${d.getFullYear()}-${Math.random().toString(36).substr(2,5).toUpperCase()}`;
  }

  function search(query) {
    if (!query) return records;
    const q = query.toLowerCase();
    return records.map(r => {
      let score = 0;
      if (r.content && r.content.toLowerCase().includes(q)) score += 10;
      if (r.detail && r.detail.toLowerCase().includes(q)) score += 5;
      if (r.tags && r.tags.some(t => t.toLowerCase().includes(q))) score += 7;
      if (r.subject && r.subject.toLowerCase().includes(q)) score += 3;
      if (r.domain && r.domain.toLowerCase().includes(q)) score += 2;
      if (r.record_type && r.record_type.toLowerCase().includes(q)) score += 2;
      if (r.id && r.id.toLowerCase().includes(q)) score += 8;
      return score > 0 ? {...r, _sc: score} : null;
    }).filter(Boolean).sort((a,b) => b._sc - a._sc);
  }

  return {
    load, refresh: load, getAll, getById, getByType, filter,
    add, update, remove, addAnnotation, subscribe, getStats,
    search, generateId
  };
})();
