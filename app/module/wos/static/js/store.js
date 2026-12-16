/* ════════════════════════════════════════════════════════════
   WOS Store — data layer over /api/*.
   Loads analytics + observations + lexicon + configured sources, owns the
   click→filter state bus, read/unread (localStorage), client-side
   term-frequency, and per-item tone scoring (delegates to WOS.Vader).
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.Store = (() => {
  const API = '.'; // mounted under /wos/, so relative "." resolves to /wos/

  let _analytics = null, _obs = [], _sources = [], _clustersMeta = {}, _ivs = null;
  let _analyticsPromise = null;
  let _stopwords = new Set();
  // filter state — the click→filter bus reads and writes this
  const state = { source:null, cluster:null, term:null, sinceMs:null, q:'', hideRead:false, sort:'recent', minIvs:null, ivsBand:null };
  // server-side paging over /api/search. The page size is not a constant:
  // the Observations sheet measures how many rows fit the viewport and sets
  // it, so one page is one screen (see search.js fit()).
  let _pageSize = 20;
  let _offset = 0, _paging = { has_more:false, page:1, total:0 };
  let _facets = null;
  // window presets (hours); 0 = All
  const WINDOWS = [ {h:24,label:'24h'}, {h:168,label:'7d'}, {h:720,label:'30d'}, {h:0,label:'All'} ];
  let _windowH = 168;

  // read/unread keyed by stable OBS- id (sha1 of source:native_id)
  const READ_KEY = 'wos.read';
  let _read = new Set((JSON.parse(localStorage.getItem(READ_KEY) || '[]')));
  function _persistRead(){ localStorage.setItem(READ_KEY, JSON.stringify([..._read])); }

  async function _j(url, params){
    const r = await fetch(url + (params?('?'+new URLSearchParams(Object.fromEntries(Object.entries(params).filter(([_,v])=>v!=null&&v!=='')))):''));
    if(!r.ok) throw new Error(r.status+' '+url);
    return r.json();
  }

  async function _send(url, method = 'POST', body = null){
    const r = await fetch(url, {
      method, headers: { 'Content-Type': 'application/json' },
      body: body == null ? undefined : JSON.stringify(body),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || (r.status + ' ' + url));
    return j;
  }

  async function load(){
    // resilient boot: one failing fetch must never leave the store half-empty
    await loadLexicon().catch(e=>console.error('wos: lexicon load failed', e));
    const names = ['analytics','observations','sources','ivs'];
    const results = await Promise.allSettled([loadAnalytics(), loadObservations(), loadSources(), loadIvs()]);
    results.forEach((r, i) => { if (r.status === 'rejected') console.error('wos: ' + names[i] + ' load failed', r.reason); });
  }
  async function loadLexicon(){
    const L = await _j(`${API}/api/lexicon`);
    _stopwords = new Set(L.stopwords || []);
    if (window.WOS && WOS.Vader) WOS.Vader.setLexicon(L.vader || {});
  }
  async function loadAnalytics(){
    // Boot and the dashboard can ask for the same payload at the same time;
    // one in-flight request keeps the first paint from doubling the latency.
    if (_analyticsPromise) return _analyticsPromise;
    _analyticsPromise = (async () => {
      const params = {};
      if (_windowH) params.hours = _windowH;
      _analytics = await _j(`${API}/api/analytics`, params);
      return _analytics;
    })();
    try { return await _analyticsPromise; }
    finally { _analyticsPromise = null; }
  }
  async function loadObservations(){
    const params = { limit: _pageSize, offset: _offset, facets: 1 };
    if (state.source) params.source = state.source;
    if (state.cluster) params.cluster = state.cluster;
    const since = state.sinceMs != null ? state.sinceMs : (_windowH ? (Date.now()-_windowH*3600000) : null);
    if (since) params.since_ms = since;
    if (state.q) params.q = state.q;
    if (state.sort && state.sort !== 'recent') params.sort = state.sort;
    if (state.minIvs != null) params.min_ivs = state.minIvs;
    if (state.ivsBand) params.ivs_band = state.ivsBand;
    const res = await _j(`${API}/api/search`, params);
    if (Array.isArray(res)) {
      _obs = res;
      const newest_ms = _obs.reduce((latest, o) => {
        const pub = o.observed_at_ms || 0, cap = o.captured_at_ms || 0;
        const ms = pub && cap ? Math.min(pub, cap) : (cap || pub || 0);
        return Math.max(latest, ms);
      }, 0);
      _paging = { has_more:false, page:1, total:res.length, limit:_pageSize, newest_ms };
      _facets = null;
    } else {
      _obs = res.items || [];
      _paging = { has_more:!!res.has_more, page:res.page||1, total:res.total||0,
        limit:_pageSize, capped:!!res.capped, newest_ms:res.newest_ms||0 };
      _facets = res.facets || null;
    }
    return _obs;
  }
  async function loadSources(){ _sources = await _j(`${API}/api/sources`); return _sources; }
  async function loadIvs(){ _ivs = await _j(`${API}/api/ivs`); return _ivs; }
  const ivs = () => _ivs;

  // ── highlights (a durable flag on the observation doc) ──
  async function setHighlighted(id, on){
    const r = await fetch(`${API}/api/observations/${encodeURIComponent(id)}/highlight`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ highlighted: !!on }),
    });
    if(!r.ok) throw new Error(r.status+' highlight');
    const doc = await r.json();
    const o = _obs.find(x => x.id === id);
    if(o) o.highlighted = !!doc.highlighted;
    return doc;
  }
  function isHighlighted(id){
    const o = _obs.find(x => x.id === id);
    return !!(o && o.highlighted);
  }
  async function loadHighlights(limit = 8){
    const res = await _j(`${API}/api/highlights`, { limit });
    return Array.isArray(res) ? res : (res.items || []);
  }

  // ── paging ──
  function getPaging(){ return Object.assign({ offset:_offset }, _paging); }
  function resetOffset(){ _offset = 0; }
  async function nextPage(){ _offset += _pageSize; await loadObservations(); }
  async function prevPage(){ _offset = Math.max(0, _offset - _pageSize); await loadObservations(); }

  // The sheet owns the page size. Snapping the offset to the new grid keeps
  // a resize from skipping or repeating items: you stay on the page you were
  // reading, not on an arbitrary new slice.
  function setPageSize(n){
    n = Math.max(1, Math.min(200, parseInt(n, 10) || 20));
    if (n === _pageSize) return false;
    _pageSize = n;
    _offset = Math.floor(_offset / n) * n;
    return true;
  }
  const getPageSize = () => _pageSize;
  const facets = () => _facets;

  // ── filter bus ──
  function applyFilter(patch){
    Object.assign(state, patch);
    _offset = 0;                       // any filter change restarts paging
    return loadObservations();
  }
  function resetFilter(){ Object.assign(state, {source:null,cluster:null,term:null,sinceMs:null,q:'',sort:'recent',minIvs:null,ivsBand:null}); }
  function getState(){ return state; }
  function filterSummary(){
    const parts = [];
    if (state.sort === 'ivs') parts.push('IVS order');
    if (state.minIvs != null) parts.push('IVS ≥ ' + state.minIvs);
    if (state.ivsBand) {
      const b = (WOS.Store.ivs()?.bands || []).find(x => x.slug === state.ivsBand);
      parts.push('IVS · ' + (b ? b.label : state.ivsBand));
    }
    if (state.source) parts.push(state.source);
    if (state.cluster) parts.push('cluster '+state.cluster);
    if (state.term) parts.push('“'+state.term+'”');
    if (state.q) parts.push('“'+state.q+'”');
    if (state.sinceMs) parts.push('since ' + (WOS.view ? WOS.view.date(state.sinceMs) : new Date(state.sinceMs).toISOString().slice(0,10)));
    return parts.join(' · ');
  }

  // ── window presets ──
  function getWindow(){ return _windowH; }
  function setWindow(h){ _windowH = h; state.sinceMs = h ? (Date.now()-h*3600000) : null; }
  const WINDOWS_ = () => WINDOWS;

  // ── read/unread ──
  const isRead = (id) => _read.has(id);
  function markRead(id){ _read.add(id); _persistRead(); }
  function unmarkRead(id){ _read.delete(id); _persistRead(); }
  function toggleRead(id){ const was = _read.has(id); if (was) _read.delete(id); else _read.add(id); _persistRead(); return !was; }
  function markAllRead(ids){ ids.forEach(id=>_read.add(id)); _persistRead(); }

  // ── client-side term frequency over a set of items (live with filters) ──
  function termFreq(items, n=80){
    const c = {};
    (items||[]).forEach(o=>{
      const txt = ((o.title||'')+' '+(o.body||'')).toLowerCase().replace(/https?:\/\/\S+/g,' ');
      const toks = txt.match(/[^\W_]+/g) || [];
      const seen = new Set();
      toks.forEach(t=>{ if(t.length>=3 && !_stopwords.has(t) && !seen.has(t)){ c[t]=(c[t]||0)+1; seen.add(t);} });
    });
    return Object.entries(c).map(([name,value])=>({name,value})).sort((a,b)=>b.value-a.value).slice(0,n);
  }

  // ── tone tint per item (coarse VADER) ──
  function toneOf(o){
    if (!window.WOS || !WOS.Vader) return 0;
    return WOS.Vader.score((o.title||'')+' '+(o.body||''));
  }
  function toneClass(v){ return v>0.15?'tone-pos':(v<-0.15?'tone-neg':'tone-neu'); }

  // ── escape + highlight matched terms ──
  function esc(s){ if(s==null) return ''; const d=document.createElement('div'); d.textContent=String(s); return d.innerHTML; }
  function highlight(text){
    let h = esc(text);
    const terms = [state.term, state.q].filter(Boolean);
    terms.forEach(t=>{
      try { const re = new RegExp('('+t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','gi'); h = h.replace(re,'<mark>$1</mark>'); } catch{}
    });
    return h;
  }

  // ── thread dedup: group HN comments by story, others by title-prefix ──
  function dedupThreads(items){
    const groups = new Map();
    items.forEach(o=>{
      let key;
      if (o.source==='hackernews' && o.raw && (o.raw.story_id||o.raw.parent_id)) key = 'hn:'+(o.raw.story_id||o.raw.parent_id);
      else key = (o.source||'')+':'+(o.title||'').toLowerCase().slice(0,40);
      if(!groups.has(key)) groups.set(key, []);
      groups.get(key).push(o);
    });
    const out = [];
    for(const arr of groups.values()){
      arr.sort((a,b)=>(b.score||0)-(a.score||0));
      out.push(arr[0]);
      if(arr.length>1) out[out.length-1]._more = arr.length-1;
    }
    return out;
  }

  // ── accessors ──
  const analytics_ = () => _analytics;
  const observations = () => _obs;
  const sources = () => _sources;
  const clustersMeta = () => _clustersMeta;
  async function loadClustersMeta(){ _clustersMeta = (await _j(`${API}/api/clusters`)).meta||{}; return _clustersMeta; }
  async function recomputeClusters(k){ return _send(`${API}/api/cluster`, 'POST', { k }); }
  async function job(taskId){ return _j(`${API}/api/jobs/${encodeURIComponent(taskId)}`); }
  async function watchJob(taskId, onTick, { interval = 2000, maxMs = 30 * 60 * 1000 } = {}) {
    const started = Date.now();
    while (Date.now() - started < maxMs) {
      const task = await job(taskId);
      if (onTick) onTick(task);
      if (['completed', 'failed', 'cancelled'].includes(task.state)) return task;
      await new Promise(resolve => setTimeout(resolve, interval));
    }
    throw new Error('task still running after ' + Math.round(maxMs / 60000) + ' min');
  }

  return {
    load, loadLexicon, loadAnalytics, loadObservations, loadSources, loadIvs,
    setHighlighted, isHighlighted, loadHighlights,
    applyFilter, resetFilter, getState, filterSummary,
    getPaging, resetOffset, nextPage, prevPage,
    setPageSize, getPageSize, facets,
    getWindow, setWindow, WINDOWS: WINDOWS_,
    ivs: ivs, isRead, markRead, unmarkRead, toggleRead, markAllRead,
    termFreq, toneOf, toneClass, esc, highlight, dedupThreads,
    analytics: analytics_, observations, sources, clustersMeta,
    loadClustersMeta, recomputeClusters, job, watchJob,
    _setObs(o){ _obs=o; } // for tests
  };
})();
