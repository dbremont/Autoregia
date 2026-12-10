/* ════════════════════════════════════════════════════════════
   WOS Representation — instrument previews. Each card shows its
   module rendered at full design width (1100px) and scaled down:
   mount the module offscreen, run its afterRender, freeze every
   canvas to an image, cache the markup, then place it in the card
   under a CSS transform. Nothing per-chart is rewritten here.
   ════════════════════════════════════════════════════════════ */
window.WOS = window.WOS || {};
WOS.RepPreview = (() => {
  const DESIGN_W = 1100;
  const MAX_H = 900;
  const cache = new Map();
  const inflight = new Map();
  let bound = false;

  const wait = (ms) => new Promise(r => setTimeout(r, ms));

  function fit(el){
    const shot = el.querySelector('.rep-shot');
    if (!shot) return;
    const k = (el.clientWidth || DESIGN_W) / DESIGN_W;
    shot.style.width = DESIGN_W + 'px';
    shot.style.transform = 'scale(' + k.toFixed(4) + ')';
  }

  function fitAll(){
    document.querySelectorAll('.rep-preview').forEach(fit);
  }

  function bind(){
    if (bound) return;
    bound = true;
    let t = null;
    window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(fitAll, 120); });
  }

  /* Render a module offscreen, freeze its canvases, return its markup. */
  async function capture(key){
    if (cache.has(key)) return cache.get(key);
    if (inflight.has(key)) return inflight.get(key);
    const job = (async () => {
      const mod = WOS[key];
      if (!mod || typeof mod.render !== 'function') return '';
      const host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-20000px;top:0;width:' + DESIGN_W +
        'px;max-height:' + MAX_H + 'px;overflow:hidden;pointer-events:none;z-index:-1';
      document.body.appendChild(host);
      try {
        host.innerHTML = (WOS.Representation && WOS.Representation.shape)
          ? WOS.Representation.shape(mod.render())
          : mod.render();
        host.querySelectorAll('.animate-in').forEach(el => el.classList.remove('animate-in'));
        if (typeof mod.afterRender === 'function') mod.afterRender();
        await wait(420);   // timers only: rAF may not fire in headless / virtual time
        // the snapshot is the instrument only — no page head, quote or actions
        host.querySelectorAll('.rep-actions, .rep-quote').forEach(el => el.remove());
        host.querySelectorAll('canvas').forEach(cv => {
          let url;
          try { url = cv.toDataURL('image/png'); } catch (e) { return; }
          const w = cv.getBoundingClientRect().width || cv.clientWidth;
          const h = cv.getBoundingClientRect().height || cv.clientHeight;
          const img = document.createElement('img');
          img.src = url;
          img.alt = '';
          img.style.cssText = 'display:block;width:' + Math.round(w) + 'px;height:' + Math.round(h) + 'px';
          cv.replaceWith(img);
        });
        const html = (() => {
          // the snapshot is inert: strip ids so live modules rendered later
          // (modal) never resolve getElementById against a preview copy
          const clone = host.cloneNode(true);
          clone.querySelectorAll('[id]').forEach(el => el.removeAttribute('id'));
          clone.querySelectorAll('[_echarts_instance_]').forEach(el => el.removeAttribute('_echarts_instance_'));
          clone.querySelectorAll('[aria-labelledby],[aria-describedby]').forEach(el => {
            el.removeAttribute('aria-labelledby');
            el.removeAttribute('aria-describedby');
          });
          return clone.innerHTML;
        })();
        if (window.echarts) {
          host.querySelectorAll('[_echarts_instance_]').forEach(el => {
            try { echarts.dispose(el); } catch (e) { /* already gone */ }
          });
        }
        cache.set(key, html);
        return html;
      } catch (e) {
        console.error('preview capture failed:', key, e);
        return '';
      } finally {
        host.remove();
      }
    })();
    inflight.set(key, job);
    const html = await job;
    inflight.delete(key);
    return html;
  }

  async function mount(el, key){
    bind();
    el.dataset.state = 'loading';
    const html = await capture(key);
    if (!el.isConnected) return;
    delete el.dataset.state;
    if (!html) {
      el.innerHTML = '<p class="rep-preview-empty">no preview yet</p>';
      return;
    }
    el.innerHTML = '<div class="rep-shot" aria-hidden="true">' + html + '</div>';
    fit(el);
  }

  function invalidate(){ cache.clear(); }

  /* Resolve once no capture is in flight — a live capture owns duplicate
     element ids, so the modal must wait for it before mounting the same module. */
  function idle(){
    return Promise.all(Array.from(inflight.values())).catch(() => {});
  }

  return { capture, mount, invalidate, idle, fitAll };
})();
