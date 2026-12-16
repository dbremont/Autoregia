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
  const WINDOWS = [
    { h: 24, label: '24h' },
    { h: 168, label: '7d' },
    { h: 720, label: '30d' },
    { h: 0, label: 'All' }
  ];
  let _windowH = 168;
  let records = [];
  let listeners = [];

  function notify() { listeners.forEach(fn => fn(records)); }

  // Returns the parsed server document, or null when the write failed.
  async function pushToAPI(method, url, body) {
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : {},
        body: body ? JSON.stringify(body) : undefined
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      return text ? JSON.parse(text) : {};
    } catch (e) {
      return null;
    }
  }

  // Read CouchDB. The cache is consulted only when the API is
  // unreachable, so a stale browser snapshot can never win.
  async function load() {
    const ok = await fetchFromAPI();
    if (!ok) readCache();
    notify();
    return records;
  }

  async function fetchFromAPI() {
    try {
      const res = await fetch('/mad/api/records');
      if (!res.ok) throw new Error('HTTP ' + res.status);
      records = await res.json();
      saveLocal();
      return true;
    } catch (e) {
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
    const saved = await pushToAPI('POST', '/mad/api/records/' + encodeURIComponent(id) + '/annotations', annotation);
    if (!saved) return null;
    rec.annotations = [...(rec.annotations || []), saved];
    rec.updated_at = new Date().toISOString();
    saveLocal();
    notify();
    return saved;
  }

  async function addRelation(id, target, type) {
    const rec = getById(id);
    if (!rec) return null;
    const saved = await pushToAPI('POST', '/mad/api/records/' + encodeURIComponent(id) + '/links', { target, type });
    if (!saved) return null;
    rec.links = [...(rec.links || []), saved];
    rec.updated_at = new Date().toISOString();
    saveLocal();
    notify();
    return saved;
  }

  function subscribe(fn) { listeners.push(fn); return () => { listeners = listeners.filter(f => f !== fn); }; }

  function getWindow() { return _windowH; }

  function setWindow(h) {
    const val = Number(h);
    _windowH = WINDOWS.some(w => w.h === val) ? val : 0;
  }

  function windowLabel(h) {
    const val = h == null ? _windowH : h;
    const w = WINDOWS.find(x => x.h === val);
    return w ? (val === 0 ? 'all time' : 'last ' + w.label) : 'all time';
  }

  function windowRecords(rows) {
    const all = rows || records;
    if (!_windowH) return all.slice();
    const cutoff = Date.now() - _windowH * 3600000;
    return all.filter(r => {
      const t = Date.parse(r.created_at || '');
      return t && t >= cutoff;
    });
  }

  function getStats(rows) {
    const source = rows || records;
    const byType = {}, byStateClass = {}, byDomain = {};
    let withLinks = 0, links = 0;
    source.forEach(r => {
      byType[r.record_type] = (byType[r.record_type]||0)+1;
      byStateClass[r.state_class || 'Unclassified'] = (byStateClass[r.state_class || 'Unclassified']||0)+1;
      byDomain[r.domain || 'General'] = (byDomain[r.domain || 'General']||0)+1;
      const nl = (r.links || []).length;
      links += nl;
      if (nl) withLinks++;
    });
    return { total: source.length, byType, byStateClass, byDomain, withLinks, links };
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
    add, remove, addAnnotation, addRelation, subscribe, getStats,
    search, generateId, WINDOWS, getWindow, setWindow, windowLabel, windowRecords
  };
})();
