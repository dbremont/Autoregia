/* ════════════════════════════════════════════════════════════
   GSS presence — local selection broadcast + remote caret overlay

   The local textarea selection is encoded as a pair of Yjs relative
   positions and handed to GSSL.Session (throttled HTTP + SSE fan-out).
   Remote presences are resolved back through the same Yjs document and
   painted in a transparent-text mirror laid over the textarea, so remote
   carets and selections stay aligned through wrapping, scrolling and
   concurrent edits. Presence is ephemeral: blur, pagehide and disconnects
   clear it; nothing is persisted.
   ════════════════════════════════════════════════════════════ */
window.GSSPresence = (function () {
  'use strict';

  function normalizeColor(color) {
    return /^#[0-9a-fA-F]{6}$/.test(color || '') ? color : '#7A1A2A';
  }

  function tint(hex, alpha) {
    var c = normalizeColor(hex);
    var r = parseInt(c.slice(1, 3), 16);
    var g = parseInt(c.slice(3, 5), 16);
    var b = parseInt(c.slice(5, 7), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function Controller(opts) {
    opts = opts || {};
    this.textarea = opts.textarea;
    this.layer = opts.layer || null;
    this.getSession = typeof opts.getSession === 'function'
      ? opts.getSession
      : function () { return opts.session || null; };
    this.isEditable = typeof opts.isEditable === 'function'
      ? opts.isEditable
      : function () { return true; };

    this.remote = [];
    this.localActive = false;
    this.renderTimer = null;
    this.resizeObserver = null;
    this._mirror = null;
    this._bound = {};

    if (!this.textarea) return;
    if (!this.layer) {
      this.layer = document.createElement('div');
      this.layer.className = 'presence-layer';
      this.layer.setAttribute('aria-hidden', 'true');
      if (this.textarea.parentNode) this.textarea.parentNode.insertBefore(this.layer, this.textarea.nextSibling);
    }
    this._bind();
    this.refresh();
  }

  Controller.prototype._bind = function () {
    var self = this;
    var ta = this.textarea;

    this._bound = {
      input: function () { self.scheduleRender(); self.updateLocal(); },
      focus: function () { self.updateLocal(); self.scheduleRender(); },
      blur: function () { self.clearLocal(); },
      keyup: function () { self.updateLocal(); },
      mouseup: function () { self.updateLocal(); },
      touchend: function () { self.updateLocal(); },
      select: function () { self.updateLocal(); },
      click: function () { self.updateLocal(); },
      scroll: function () { self.syncScroll(); },
      selectionchange: function () {
        if (document.activeElement === ta) self.updateLocal();
      },
      visibility: function () {
        if (document.hidden) self.clearLocal();
        else if (document.activeElement === ta) self.updateLocal();
      },
      resize: function () { self.scheduleRender(); },
    };

    ta.addEventListener('input', this._bound.input);
    ta.addEventListener('focus', this._bound.focus);
    ta.addEventListener('blur', this._bound.blur);
    ta.addEventListener('keyup', this._bound.keyup);
    ta.addEventListener('mouseup', this._bound.mouseup);
    ta.addEventListener('touchend', this._bound.touchend);
    ta.addEventListener('select', this._bound.select);
    ta.addEventListener('click', this._bound.click);
    ta.addEventListener('scroll', this._bound.scroll);
    document.addEventListener('selectionchange', this._bound.selectionchange);
    document.addEventListener('visibilitychange', this._bound.visibility);
    window.addEventListener('resize', this._bound.resize);

    if (window.ResizeObserver) {
      this.resizeObserver = new ResizeObserver(function () { self.scheduleRender(); });
      this.resizeObserver.observe(ta);
    }
  };

  Controller.prototype.updateLocal = function () {
    var session = this.getSession();
    var ta = this.textarea;
    if (!session || !session.ready || !this.isEditable() ||
        document.activeElement !== ta || document.hidden) {
      this.clearLocal();
      return;
    }
    var anchor = session.encodePosition(ta.selectionStart);
    var head = session.encodePosition(ta.selectionEnd);
    if (!anchor || !head) {
      this.clearLocal();
      return;
    }
    this.localActive = true;
    session.setPresence(anchor, head);
  };

  Controller.prototype.clearLocal = function () {
    if (!this.localActive) return;
    this.localActive = false;
    var session = this.getSession();
    if (session && session.clearPresence) session.clearPresence();
  };

  Controller.prototype.setRemote = function (list) {
    this.remote = Array.isArray(list) ? list : [];
    this.scheduleRender();
  };

  Controller.prototype.refresh = function () {
    var session = this.getSession();
    this.remote = (session && session.getRemotePresence) ? session.getRemotePresence() : [];
    this.scheduleRender();
    if (document.activeElement === this.textarea) this.updateLocal();
  };

  Controller.prototype.reset = function () {
    this.localActive = false;
    this.remote = [];
    this._mirror = null;
    if (this.layer) this.layer.innerHTML = '';
  };

  Controller.prototype.scheduleRender = function () {
    if (this.renderTimer) return;
    var self = this;
    this.renderTimer = setTimeout(function () {
      self.renderTimer = null;
      self.render();
    }, 0);
  };

  Controller.prototype._styleMirror = function (mirror) {
    var ta = this.textarea;
    var cs = window.getComputedStyle(ta);
    var props = [
      'fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'fontVariant',
      'lineHeight', 'letterSpacing', 'wordSpacing', 'tabSize', 'textIndent',
      'textTransform', 'textAlign', 'direction', 'whiteSpace', 'overflowWrap',
      'wordBreak', 'textRendering',
    ];
    props.forEach(function (prop) {
      if (cs[prop] != null && cs[prop] !== '') mirror.style[prop] = cs[prop];
    });
    mirror.style.position = 'absolute';
    mirror.style.top = '0';
    mirror.style.left = '0';
    mirror.style.boxSizing = 'border-box';
    mirror.style.width = ta.clientWidth + 'px';
    mirror.style.height = ta.clientHeight + 'px';
    mirror.style.paddingTop = cs.paddingTop;
    mirror.style.paddingRight = cs.paddingRight;
    mirror.style.paddingBottom = cs.paddingBottom;
    mirror.style.paddingLeft = cs.paddingLeft;
    mirror.style.margin = '0';
    mirror.style.border = '0';
    mirror.style.overflow = 'hidden';
    mirror.style.pointerEvents = 'none';
    mirror.style.background = 'transparent';
    mirror.style.color = 'transparent';
    mirror.style.caretColor = 'transparent';
    mirror.style.whiteSpace = cs.whiteSpace && cs.whiteSpace !== 'normal' ? cs.whiteSpace : 'pre-wrap';
    mirror.style.overflowWrap = cs.overflowWrap && cs.overflowWrap !== 'normal' ? cs.overflowWrap : 'break-word';
    mirror.style.userSelect = 'none';
    mirror.style.webkitUserSelect = 'none';
  };

  Controller.prototype._caretNode = function (item) {
    var span = document.createElement('span');
    span.className = 'presence-caret';
    span.style.setProperty('--presence-color', item.color);
    var bar = document.createElement('i');
    bar.className = 'presence-caret-bar';
    bar.setAttribute('aria-hidden', 'true');
    span.appendChild(bar);
    var label = document.createElement('span');
    label.className = 'presence-caret-label';
    label.textContent = item.rec.name || 'Guest';
    span.appendChild(label);
    return span;
  };

  Controller.prototype._buildMirror = function (mirror, text, items) {
    var points = {};
    var selections = [];
    items.forEach(function (item) {
      if (item.end > item.start) {
        selections.push({ start: item.start, end: item.end, color: item.color });
      }
      if (!points[item.head]) points[item.head] = [];
      points[item.head].push(item);
    });

    var bps = [0, text.length];
    selections.forEach(function (sel) { bps.push(sel.start, sel.end); });
    Object.keys(points).forEach(function (key) { bps.push(parseInt(key, 10)); });
    bps = bps.filter(function (n, i, arr) {
      return n >= 0 && n <= text.length && arr.indexOf(n) === i;
    }).sort(function (a, b) { return a - b; });

    bps.forEach(function (bp, idx) {
      var carets = points[bp];
      if (carets) carets.forEach(function (item) { mirror.appendChild(this._caretNode(item)); }, this);
      if (idx >= bps.length - 1) return;
      var next = bps[idx + 1];
      if (next <= bp) return;
      var seg = document.createTextNode(text.slice(bp, next));
      var node = seg;
      selections.forEach(function (sel) {
        if (sel.start <= bp && sel.end >= next) {
          var span = document.createElement('span');
          span.className = 'presence-selection';
          span.style.backgroundColor = tint(sel.color, 0.18);
          span.appendChild(node);
          node = span;
        }
      });
      mirror.appendChild(node);
    }, this);
  };

  Controller.prototype.syncScroll = function () {
    if (!this._mirror || !this.textarea) return;
    this._mirror.scrollTop = this.textarea.scrollTop;
    this._mirror.scrollLeft = this.textarea.scrollLeft;
  };

  Controller.prototype.render = function () {
    if (!this.layer || !this.textarea) return;
    var session = this.getSession();
    var ta = this.textarea;
    if (!session || !session.ready || !session.getDoc || !this.isEditable() ||
        !ta.clientWidth || !ta.clientHeight) {
      this.layer.innerHTML = '';
      this._mirror = null;
      return;
    }
    var records = this.remote && this.remote.length ? this.remote : [];
    if (!records.length) {
      this.layer.innerHTML = '';
      this._mirror = null;
      return;
    }
    var text = ta.value;
    var items = [];
    records.forEach(function (rec) {
      if (!rec || !rec.session_id) return;
      var a = session.decodePosition(rec.anchor);
      var h = session.decodePosition(rec.head);
      if (a == null && h == null) return;
      if (a == null) a = h;
      if (h == null) h = a;
      a = Math.max(0, Math.min(text.length, a));
      h = Math.max(0, Math.min(text.length, h));
      items.push({
        rec: rec,
        start: Math.min(a, h),
        end: Math.max(a, h),
        head: h,
        color: normalizeColor(rec.color),
      });
    });
    if (!items.length) {
      this.layer.innerHTML = '';
      this._mirror = null;
      return;
    }

    this.layer.innerHTML = '';
    var mirror = document.createElement('div');
    mirror.className = 'presence-mirror';
    mirror.setAttribute('aria-hidden', 'true');
    this._styleMirror(mirror);
    this.layer.appendChild(mirror);
    this._mirror = mirror;
    this._buildMirror(mirror, text, items);
    this.syncScroll();
  };

  Controller.prototype.destroy = function () {
    clearTimeout(this.renderTimer);
    this.renderTimer = null;
    var ta = this.textarea;
    if (ta && this._bound) {
      var pairs = [
        ['input', 'input'], ['focus', 'focus'], ['blur', 'blur'],
        ['keyup', 'keyup'], ['mouseup', 'mouseup'], ['touchend', 'touchend'],
        ['select', 'select'], ['click', 'click'], ['scroll', 'scroll'],
      ];
      pairs.forEach(function (pair) {
        var fn = this._bound[pair[1]];
        if (fn) ta.removeEventListener(pair[0], fn);
      }, this);
    }
    if (this._bound.selectionchange) document.removeEventListener('selectionchange', this._bound.selectionchange);
    if (this._bound.visibility) document.removeEventListener('visibilitychange', this._bound.visibility);
    if (this._bound.resize) window.removeEventListener('resize', this._bound.resize);
    if (this.resizeObserver) {
      this.resizeObserver.disconnect();
      this.resizeObserver = null;
    }
    this.clearLocal();
    if (this.layer) this.layer.innerHTML = '';
    this._mirror = null;
    this._bound = {};
  };

  return {
    create: function (opts) { return new Controller(opts); },
  };
})();
