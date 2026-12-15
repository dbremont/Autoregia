/* ════════════════════════════════════════════════════════════
   WOS Model Loop — the leverage loop, in one dialog.

   Step 1 exports the window's observations as JSON (byte-budgeted
   for a model context, bodies truncated). Step 2 holds the prompt,
   which demands a wos.brief.v1 answer. Step 3 takes the pasted
   answer back, validates it live, and saves it — the Summary page
   then presents it as the window's reading. Nothing is sent
   anywhere by WOS; the copy and the paste are the human's.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.ModelLoop = (() => {
  const v = WOS.view;
  const PROMPT_KEY = 'wos.sumPrompt';
  const CAP = 2000;            // hard item cap
  const BUDGET = 240_000;      // JSON characters ≈ 60k tokens
  const BODY_MAX = 800;        // per-observation body truncation
  const PREVIEW = 8000;        // characters shown in the <details> preview
  const SCHEMA_HINT =
    'Return ONLY a JSON object — no prose, no markdown fences — with exactly ' +
    'this shape:\n' +
    '{ "schema": "wos.brief.v1",\n' +
    '  "window": { "hours": <window hours or null>, "from": "<ISO>", "to": "<ISO>" },\n' +
    '  "headline": "<one sentence, ≤240 chars>",\n' +
    '  "takeaway": "<the closing synthesis paragraph, ≤600 chars>",\n' +
    '  "model": { "name": "<your name/version>", "notes": "<optional>" },\n' +
    '  "sections": [\n' +
    '    { "id": "new", "question": "What\'s new?", "gloss": "≤160 chars", "claims": [\n' +
    '      { "title": "≤120 chars", "detail": "≤400 chars",\n' +
    '        "refs": ["OBS-…"], "certainty": 0.82,\n' +
    '        "certainty_basis": "≤160 chars — why you are this confident" } ] },\n' +
    '    { "id": "changed", "question": "What changed?", "claims": [] },\n' +
    '    { "id": "implications", "question": "What are the implications?", "claims": [] },\n' +
    '    { "id": "takeaways", "question": "What are the key takeaways?", "claims": [] } ] }\n' +
    'Rules: exactly these four section ids, in this order; at most 8 claims per ' +
    'section; "refs" are observation "id" values from the payload below — if no ' +
    'observation supports a claim, use an empty array and say why in ' +
    '"certainty_basis"; "certainty" is YOUR OWN confidence (0-1) that the ' +
    'sentence is correct given the payload — it is not a measured probability; ' +
    'plain text only, no markdown or HTML inside any field.\n\n';

  const DEFAULT_PROMPT =
    'You are assisting a personal observation system. Below is a JSON export of ' +
    'everything collected in the last <window>. Answer the four questions of the ' +
    'brief — What\'s new? What changed? What are the implications? What are the ' +
    'key takeaways? — in the exact JSON shape described after this paragraph. Be ' +
    'concrete; cite observation ids; prefer fewer, stronger claims.\n\n' +
    SCHEMA_HINT;

  let payload = null, payloadText = '', _fetching = false, _dlg = null;

  const el = (id) => document.getElementById(id);
  const windowHours = () => WOS.Store.getWindow();
  const windowLabel = () => v.windowLabel(windowHours());
  const fmtBytes = (b) => b >= 1e6 ? (b / 1e6).toFixed(1) + ' MB'
    : b >= 1e3 ? Math.round(b / 1e3) + ' kB' : b + ' B';

  // ── export (unchanged grammar, moved off the page) ───────────
  function projection(o) {
    const iso = (ms) => ms ? new Date(ms).toISOString() : null;
    const body = o.body || '';
    return {
      id: o.id, source: o.source || null, author: o.author || null,
      title: o.title || null,
      body: body.length > BODY_MAX ? body.slice(0, BODY_MAX) : body,
      url: o.open_url || o.native_url || o.url || null,
      observed_at: iso(o.observed_at_ms), collected_at: iso(o.captured_at_ms),
      ivs: o.ivs == null ? null : o.ivs, band: o.ivs_band || null,
    };
  }

  async function fetchWindow() {
    const hours = windowHours();
    const since = hours ? Date.now() - hours * 3600000 : null;
    const observations = [];
    let total = 0, offset = 0, itemsCapped = false, budgetHit = false, chars = 0;
    for (;;) {
      const params = new URLSearchParams({ limit: '200', offset: String(offset), facets: '0' });
      if (since) params.set('since_ms', String(since));
      const r = await fetch(`./api/search?${params}`);
      if (!r.ok) throw new Error('search ' + r.status);
      const j = await r.json();
      const items = Array.isArray(j) ? j : (j.items || []);
      total = Array.isArray(j) ? items.length : (j.total || total);
      for (const o of items) {
        if (observations.length >= CAP) { itemsCapped = true; break; }
        const p = projection(o);
        const size = (JSON.stringify(p).length + 2) * 2;   // ≈ pretty-printed size
        if (chars + size > BUDGET && observations.length) { budgetHit = true; break; }
        chars += size;
        observations.push(p);
      }
      if (itemsCapped || budgetHit || Array.isArray(j) || !j.has_more || !items.length) break;
      offset += items.length;
    }
    const to = Date.now();
    return {
      window: { hours: hours || null,
        from: since ? new Date(since).toISOString() : null,
        to: new Date(to).toISOString() },
      count: observations.length,
      total_in_window: total,
      body_chars: BODY_MAX,
      capped: (itemsCapped || budgetHit) ? (itemsCapped ? 'items' : 'budget') : undefined,
      observations,
    };
  }

  async function ensurePayload() {
    const hours = windowHours();
    if (payload && payload.window.hours === (hours || null)) return payload;
    if (_fetching) return null;
    _fetching = true;
    setBusy(true, 'assembling the export…');
    try {
      payload = await fetchWindow();
      payloadText = JSON.stringify(payload, null, 2);
      paintPayload();
      WOS.toast(`Export ready · ${fmtBytes(payloadText.length)}`);
      return payload;
    } catch (e) {
      payload = null; payloadText = '';
      setBusy(false, 'the window could not be read — ' + e.message);
      return null;
    } finally {
      _fetching = false;
      setBusy(false);
    }
  }

  function setBusy(on, msg) {
    ['loopCopyJson', 'loopCopyBoth', 'loopDownload'].forEach(id => {
      const b = el(id); if (b) b.disabled = on;
    });
    const pre = el('loopJson'), meta = el('loopExportMeta');
    if (pre) {
      pre.classList.toggle('is-busy', on && !payload);
      if (msg) pre.textContent = msg;
    }
    if (meta && msg) meta.textContent = msg;
  }

  function paintPayload() {
    const pre = el('loopJson'), meta = el('loopExportMeta');
    if (!pre || !payload) return;
    pre.textContent = payloadText.length > PREVIEW
      ? payloadText.slice(0, PREVIEW) + `\n\n… showing ${fmtBytes(PREVIEW)} of ${fmtBytes(payloadText.length)} — Copy and Download carry the full export`
      : payloadText;
    if (meta) {
      const bits = [`${Number(payload.count).toLocaleString()} observations`,
        `of ${Number(payload.total_in_window).toLocaleString()} in the window`,
        `${fmtBytes(payloadText.length)}`, `≈ ${Math.round(payloadText.length / 4 / 1000)}k tokens`,
        `bodies ≤ ${Number(BODY_MAX).toLocaleString()} chars`];
      if (payload.capped) bits.push(payload.capped === 'items' ? 'capped at 2,000 items' : 'byte budget reached');
      meta.textContent = bits.join(' · ');
    }
  }

  function promptText() {
    const ta = el('loopPrompt');
    const raw = (ta && ta.value.trim()) || localStorage.getItem(PROMPT_KEY) || DEFAULT_PROMPT;
    return raw.replace('<window>', windowLabel());
  }

  async function copy(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      WOS.toast(label + ' copied');
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); WOS.toast(label + ' copied'); }
      catch { WOS.toast('Copy failed — select the text manually'); }
      ta.remove();
    }
  }

  // ── the answer: strip prose, parse, validate ─────────────────
  function extractJson(text) {
    let t = String(text || '').trim();
    if (!t) return { error: 'paste the model\'s answer first' };
    if (t.startsWith('```')) t = t.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
    const first = t.indexOf('{'), last = t.lastIndexOf('}');
    if (first < 0 || last <= first) return { error: 'no JSON object found in the pasted text' };
    t = t.slice(first, last + 1);
    try {
      return { value: JSON.parse(t) };
    } catch (e) {
      return { error: 'not valid JSON — ' + e.message };
    }
  }

  // Client-side mirror of brief.py's structural rules: the same errors the
  // server would raise, shown before the round trip.
  const SECTIONS = ['new', 'changed', 'implications', 'takeaways'];
  const LIMITS = { headline: 240, takeaway: 600, gloss: 160, title: 120,
    detail: 400, basis: 160, refs: 6, perSection: 8 };
  function validate(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'the answer must be a JSON object';
    if (raw.schema !== 'wos.brief.v1') return 'schema must be "wos.brief.v1"';
    const sections = raw.sections;
    if (!Array.isArray(sections)) return 'sections must be a list';
    const ids = sections.map(s => s && s.id);
    const missing = SECTIONS.filter(s => !ids.includes(s));
    if (missing.length) return `sections: missing ${missing.join(', ')}`;
    const unknown = ids.filter(s => !SECTIONS.includes(s));
    if (unknown.length) return `sections: unknown ${unknown.join(', ')}`;
    if (!String(raw.headline || '').trim()) return 'headline must be a non-empty string';
    if (!String(raw.takeaway || '').trim()) return 'takeaway must be a non-empty string';
    for (const s of sections) {
      if (!Array.isArray(s.claims)) return `sections.${s.id}.claims must be a list`;
      for (let i = 0; i < Math.min(s.claims.length, LIMITS.perSection); i++) {
        const c = s.claims[i], p = `sections.${s.id}.claims[${i}]`;
        if (!c || typeof c !== 'object') return `${p} must be an object`;
        if (!String(c.title || '').trim()) return `${p}.title must be a non-empty string`;
        if (!Array.isArray(c.refs || [])) return `${p}.refs must be a list of observation ids`;
        const cert = c.certainty;
        if (cert != null && (typeof cert !== 'number' || Number.isNaN(cert) || cert < 0 || cert > 1))
          return `${p}.certainty must be a number 0-1 or null`;
      }
    }
    return null;
  }

  function quickStats(raw) {
    const claims = [];
    for (const s of raw.sections || []) for (const c of (s.claims || []).slice(0, LIMITS.perSection)) claims.push(c);
    const withRefs = claims.filter(c => (c.refs || []).length);
    const certs = claims.map(c => c.certainty).filter(x => typeof x === 'number');
    return {
      claims: claims.length,
      withRefs: withRefs.length,
      mean: certs.length ? (certs.reduce((a, b) => a + b, 0) / certs.length) : null,
    };
  }

  // ── the dialog ───────────────────────────────────────────────
  function mount(invoker, onSaved) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay';
    ov.innerHTML = `
      <div class="modal loop-modal" role="dialog" aria-labelledby="loopTitle" style="max-width:860px">
        <div class="modal-header">
          <div>
            <span class="doc-kicker">Observation · Instruments</span>
            <h2 id="loopTitle">Model loop — ${WOS.esc(windowLabel())}</h2>
          </div>
          <button class="btn-icon" type="button" aria-label="Close" data-loop-close data-autofocus>${WOS.icon('x', 16)}</button>
        </div>
        <p class="loop-lede">Export the window as JSON, take prompt and payload to any model, and bring the structured reading back. WOS sends nothing anywhere — the copy and the paste are yours.</p>
        <div class="modal-body loop-body">
          <section class="loop-step">
            <span class="loop-step-k">1 · Export</span>
            <span class="loop-export-meta" id="loopExportMeta">the window's observations, budgeted for a model context</span>
            <div class="loop-actions">
              <button type="button" class="btn btn-secondary btn-sm" id="loopCopyJson">Copy JSON</button>
              <button type="button" class="btn btn-secondary btn-sm" id="loopCopyBoth">Copy prompt + JSON</button>
              <button type="button" class="btn btn-secondary btn-sm" id="loopDownload">Download</button>
            </div>
            <details class="loop-preview"><summary>preview</summary>
              <pre class="sum-json" id="loopJson" aria-label="JSON preview of the window's observations">press Copy JSON — the window's observations land here</pre>
            </details>
          </section>
          <section class="loop-step">
            <span class="loop-step-k">2 · Prompt</span>
            <span class="loop-export-meta">editable · remembered on this machine · the schema the model must answer with</span>
            <button type="button" class="btn btn-secondary btn-sm loop-reset" id="loopPromptReset">Reset</button>
            <textarea class="sum-prompt" id="loopPrompt" rows="7" spellcheck="false"></textarea>
          </section>
          <section class="loop-step">
            <span class="loop-step-k">3 · Bring it back</span>
            <span class="loop-export-meta">paste the model's JSON answer — it is validated before it can be saved</span>
            <textarea class="sum-paste" id="loopPaste" rows="7" placeholder="Paste the model's wos.brief.v1 answer here."></textarea>
            <p class="loop-verdict" id="loopVerdict" role="status" aria-live="polite"></p>
          </section>
          <details class="loop-archive"><summary>Archive</summary>
            <div id="loopArchive"><div class="empty-inline">reading the archive…</div></div>
          </details>
        </div>
        <div class="modal-footer">
          <button type="button" class="btn btn-secondary btn-sm" id="loopSavePlain">Save as plain reading</button>
          <span class="loop-foot-gap"></span>
          <button type="button" class="btn btn-secondary btn-sm" data-loop-close>Cancel</button>
          <button type="button" class="btn btn-primary btn-sm" id="loopSave" disabled>Save brief</button>
        </div>
      </div>`;

    const q = (sel) => ov.querySelector(sel);
    const promptTa = q('#loopPrompt'), pasteTa = q('#loopPaste'), verdict = q('#loopVerdict');
    const saveBtn = q('#loopSave');
    promptTa.value = localStorage.getItem(PROMPT_KEY) || DEFAULT_PROMPT;
    promptTa.addEventListener('input', () => {
      try { localStorage.setItem(PROMPT_KEY, promptTa.value); } catch {}
    });
    q('#loopPromptReset').addEventListener('click', () => {
      promptTa.value = DEFAULT_PROMPT;
      try { localStorage.setItem(PROMPT_KEY, DEFAULT_PROMPT); } catch {}
      WOS.toast('Prompt reset');
    });

    let parsed = null;
    function onPaste() {
      const ex = extractJson(pasteTa.value);
      if (ex.error) {
        parsed = null; saveBtn.disabled = true;
        verdict.textContent = ex.error;
        verdict.className = 'loop-verdict is-error';
        return;
      }
      const err = validate(ex.value);
      if (err) {
        parsed = null; saveBtn.disabled = true;
        verdict.textContent = err;
        verdict.className = 'loop-verdict is-error';
        return;
      }
      parsed = ex.value;
      const st = quickStats(parsed);
      const bits = [`${st.claims} claims`, `${st.withRefs} with observation refs`,
        st.mean != null ? `mean certainty ${st.mean.toFixed(2)}` : 'certainty unstated',
        'refs are verified against the store on save'];
      verdict.textContent = bits.join(' · ');
      verdict.className = 'loop-verdict is-ok';
      saveBtn.disabled = false;
    }
    pasteTa.addEventListener('input', onPaste);

    q('#loopCopyJson').addEventListener('click', async () => {
      const p = await ensurePayload(); if (p) copy(payloadText, 'JSON');
    });
    q('#loopCopyBoth').addEventListener('click', async () => {
      const p = await ensurePayload(); if (p) copy(promptText() + payloadText, 'Prompt + JSON');
    });
    q('#loopDownload').addEventListener('click', async () => {
      const p = await ensurePayload(); if (!p) return;
      const blob = new Blob([payloadText], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `wos-observations-${windowHours() || 'all'}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      WOS.toast('Export downloaded');
    });

    loadArchive(q('#loopArchive'));

    async function saveBrief() {
      if (!parsed) return;
      saveBtn.disabled = true; saveBtn.textContent = 'Saving…';
      try {
        const hours = windowHours();
        const r = await fetch('./api/briefs', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            window_hours: hours || null,
            from_ms: hours ? Date.now() - hours * 3600000 : null,
            to_ms: Date.now(),
            count: payload && payload.window.hours === (hours || null) ? payload.count : null,
            brief: parsed,
          }),
        });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || r.status);
        WOS.toast('Brief updated · ' + j.stats.claims + ' claims');
        _dlg.close();
        if (onSaved) onSaved(j);
      } catch (e) {
        verdict.textContent = 'Save failed — ' + e.message;
        verdict.className = 'loop-verdict is-error';
        saveBtn.disabled = false; saveBtn.textContent = 'Save brief';
      }
    }
    saveBtn.addEventListener('click', saveBrief);

    q('#loopSavePlain').addEventListener('click', async () => {
      const text = pasteTa.value.trim();
      if (!text) { WOS.toast('Nothing to save yet — paste the model\'s answer first'); return; }
      const btn = q('#loopSavePlain');
      btn.disabled = true;
      try {
        const hours = windowHours();
        const r = await fetch('./api/summaries', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            window_hours: hours || null,
            from_ms: hours ? Date.now() - hours * 3600000 : null,
            to_ms: Date.now(),
            count: payload && payload.window.hours === (hours || null) ? payload.count : null,
            text,
          }),
        });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.status);
        WOS.toast('Plain reading saved to the archive');
        loadArchive(q('#loopArchive'));
      } catch (e) {
        WOS.toast('Save failed: ' + e.message);
      } finally { btn.disabled = false; }
    });

    _dlg = AUTOREGIA.dialog(ov, {
      label: 'Model loop',
      invoker: invoker || document.activeElement,
      onClose: () => { _dlg = null; ov.remove(); },
    });
    ov.addEventListener('click', (e) => {
      if (e.target.closest('[data-loop-close]')) _dlg.close();
    });

    // warm the export quietly — the first Copy must not feel slow
    setTimeout(() => { ensurePayload(); }, 50);
  }

  async function loadArchive(host) {
    if (!host) return;
    try {
      const [b, s] = await Promise.all([
        fetch('./api/briefs').then(r => r.ok ? r.json() : { entries: [] }),
        fetch('./api/summaries').then(r => r.ok ? r.json() : { entries: [] }),
      ]);
      const briefs = (b.entries || []).slice(0, 10);
      const readings = (s.entries || []).slice(0, 10);
      if (!briefs.length && !readings.length) {
        host.innerHTML = '<div class="empty-state"><h3>Archive is empty</h3><p>Every reading you save lands here — structured briefs and plain readings alike.</p></div>';
        return;
      }
      const rows = [];
      for (const e of briefs) rows.push(`
        <div class="sum-reading loop-arch-row" data-brief="${WOS.esc(e.id)}">
          <div class="sum-reading-head">
            <span class="sum-reading-meta"><b>brief</b> · ${WOS.esc(v.date(e.at_ms))} ${WOS.esc(v.clock(e.at_ms))} (UTC)
              · ${e.window_hours ? WOS.esc(v.windowLabel(e.window_hours)) : 'all time'}
              · ${e.stats ? `${e.stats.claims} claims · ${e.stats.with_refs} with refs` : ''}</span>
            <span class="sum-reading-actions">
              <button type="button" class="btn-icon" data-loop-del-brief="${WOS.esc(e.id)}" title="Delete this brief">${WOS.icon('trash', 12)}</button>
            </span>
          </div>
        </div>`);
      for (const e of readings) rows.push(`
        <div class="sum-reading loop-arch-row" data-reading="${WOS.esc(e.id)}">
          <div class="sum-reading-head">
            <span class="sum-reading-meta"><b>plain</b> · ${WOS.esc(v.date(e.at_ms))} ${WOS.esc(v.clock(e.at_ms))} (UTC)
              · ${e.window_hours ? WOS.esc(v.windowLabel(e.window_hours)) : 'all time'}</span>
            <span class="sum-reading-actions">
              <button type="button" class="btn-icon" data-loop-del-reading="${WOS.esc(e.id)}" title="Delete this reading">${WOS.icon('trash', 12)}</button>
            </span>
          </div>
        </div>`);
      host.innerHTML = rows.join('');
      host.querySelectorAll('[data-loop-del-brief]').forEach(btn => btn.addEventListener('click', async () => {
        await del('./api/briefs/' + encodeURIComponent(btn.dataset.loopDelBrief), 'Brief deleted');
        loadArchive(host);
      }));
      host.querySelectorAll('[data-loop-del-reading]').forEach(btn => btn.addEventListener('click', async () => {
        await del('./api/summaries/' + encodeURIComponent(btn.dataset.loopDelReading), 'Reading deleted');
        loadArchive(host);
      }));
    } catch (e) {
      host.innerHTML = '<div class="empty-state">the archive could not be read</div>';
    }
  }

  async function del(url, okMsg) {
    const ok = await AUTOREGIA.confirmDialog({
      title: 'Delete from archive',
      message: 'The reading is removed from the archive. This cannot be undone.',
      confirmText: 'Delete',
    });
    if (!ok) return false;
    try {
      const r = await fetch(url, { method: 'DELETE' });
      if (!r.ok) throw new Error(r.status);
      WOS.toast(okMsg);
      return true;
    } catch { WOS.toast('Delete failed'); return false; }
  }

  return {
    open: (invoker, onSaved) => mount(invoker, onSaved),
    DEFAULT_PROMPT,           // summary.js's reset uses the same words
    extractJson, validate,    // testable seams
  };
})();
