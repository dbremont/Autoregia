/* ════════════════════════════════════════════════════════════
   GSS live sync — Yjs CRDT session over SSE + HTTP

   One session = one scratchpad body (a Yjs Y.Text). Local edits are diffed
   into the shared text and posted as Yjs updates; the server fans updates out
   to every open session via Server-Sent Events. Remote updates merge
   conflict-free through Yjs and are handed to the page for painting.

   Server:  ../../server.py + sync.py — /api/gss/notes/<id>/events|ops
   ════════════════════════════════════════════════════════════ */
window.GSSL = (function () {
  'use strict';

  var LOCAL = { name: 'local' };
  var REMOTE = { name: 'remote' };
  var SYNC = { name: 'sync' };

  function noop() {}

  function bytesToBase64(bytes) {
    var out = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(out);
  }

  function base64ToBytes(text) {
    var bin = atob(text || '');
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function isHighSurrogate(code) { return code >= 0xD800 && code <= 0xDBFF; }
  function isLowSurrogate(code) { return code >= 0xDC00 && code <= 0xDFFF; }

  /* Minimal diff between two strings (UTF-16 indices, matching Yjs).
     Never cut a surrogate pair in half: an emoji edit must replace the whole
     pair, not leave a lone surrogate for Yjs's UTF-8 encoder. */
  function diff(oldVal, newVal) {
    var limit = Math.min(oldVal.length, newVal.length);
    var prefix = 0;
    while (prefix < limit && oldVal.charCodeAt(prefix) === newVal.charCodeAt(prefix)) prefix++;
    if (prefix > 0 && prefix < oldVal.length &&
        isHighSurrogate(oldVal.charCodeAt(prefix - 1)) &&
        isLowSurrogate(oldVal.charCodeAt(prefix))) prefix--;
    if (prefix > 0 && prefix < newVal.length &&
        isHighSurrogate(newVal.charCodeAt(prefix - 1)) &&
        isLowSurrogate(newVal.charCodeAt(prefix))) prefix--;
    var maxSuffix = limit - prefix;
    var suffix = 0;
    while (suffix < maxSuffix &&
           oldVal.charCodeAt(oldVal.length - 1 - suffix) ===
           newVal.charCodeAt(newVal.length - 1 - suffix)) suffix++;
    var changed = true;
    while (suffix > 0 && changed) {
      changed = false;
      var ob = oldVal.length - suffix;
      if (ob > 0 && isLowSurrogate(oldVal.charCodeAt(ob)) &&
          isHighSurrogate(oldVal.charCodeAt(ob - 1))) {
        suffix--;
        changed = true;
        continue;
      }
      var nb = newVal.length - suffix;
      if (nb > 0 && isLowSurrogate(newVal.charCodeAt(nb)) &&
          isHighSurrogate(newVal.charCodeAt(nb - 1))) {
        suffix--;
        changed = true;
      }
    }
    return {
      prefix: prefix,
      remove: oldVal.length - prefix - suffix,
      insert: newVal.slice(prefix, newVal.length - suffix),
      suffix: suffix,
    };
  }

  /* Map a caret offset in ``oldVal`` to the same logical spot in ``newVal``. */
  function mapIndex(oldVal, newVal, index) {
    var d = diff(oldVal, newVal);
    if (index <= d.prefix) return index;
    if (index >= oldVal.length - d.suffix) return index + (newVal.length - oldVal.length);
    return d.prefix + d.insert.length;
  }

  function Session(opts) {
    opts = opts || {};
    this.eventsUrl = opts.eventsUrl;
    this.opsUrl = opts.opsUrl;
    this.getTitle = opts.getTitle || null;
    this.onSync = opts.onSync || noop;
    this.onTextChange = opts.onTextChange || noop;
    this.onMeta = opts.onMeta || noop;
    this.onDeleted = opts.onDeleted || noop;
    this.onStatus = opts.onStatus || noop;
    this.onPads = opts.onPads || noop;

    this.doc = null;
    this.text = null;
    this.undoManager = null;
    this.ready = false;
    this.lastSeq = 0;
    this.closed = false;
    this.es = null;
    this.pending = [];
    this.sending = null;
    this.sendTimer = null;
    this.maxWaitTimer = null;
    this.retryTimer = null;
    this.reconnectTimer = null;
  }

  Session.prototype.connect = function () {
    if (this.closed) return;
    this._openStream();
  };

  Session.prototype._openStream = function () {
    var self = this;
    if (this.closed) return;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    var es = new EventSource(this.eventsUrl);
    this.es = es;
    es.addEventListener('sync', function (e) { self._handleSync(e); });
    es.addEventListener('update', function (e) { self._handleUpdate(e); });
    es.addEventListener('meta', function (e) { self._handleMeta(e); });
    es.addEventListener('deleted', function (e) { self._serverEnded(e); });
    es.addEventListener('revoked', function (e) { self._serverEnded(e); });
    es.addEventListener('resync', function () { self._reconnect(); });
    es.addEventListener('pads', function (e) {
      var data = {};
      try { data = JSON.parse(e.data); } catch (_) {}
      self.onPads(data);
    });
    es.onerror = function () {
      if (self.closed) return;
      // EventSource retries on its own and receives a fresh ``sync`` snapshot.
      if (self.ready) self.onStatus('reconnecting');
    };
  };

  Session.prototype._handleSync = function (e) {
    var data = {};
    try { data = JSON.parse(e.data); } catch (_) { return; }
    if (this.closed) return;
    if (!window.Y) {
      this.onStatus('error');
      return;
    }
    if (!this.doc) {
      this.doc = new Y.Doc();
      this.text = this.doc.get('body', Y.Text);
      this.undoManager = new Y.UndoManager(this.text, {
        trackedOrigins: new Set([LOCAL]),
        captureTimeout: 300,
      });
      this._bindDoc();
    }
    try {
      Y.applyUpdate(this.doc, base64ToBytes(data.state), SYNC);
    } catch (_) {
      this.onStatus('error');
      return;
    }
    this.lastSeq = data.seq || 0;
    this.ready = true;
    this.onSync(data);
    if (this.pending.length) this._kick(60);
  };

  Session.prototype._bindDoc = function () {
    var self = this;
    this.text.observe(function (event, transaction) {
      if (transaction.origin === LOCAL || transaction.origin === SYNC) return;
      var source = transaction.origin === REMOTE ? 'remote' : 'undo';
      self.onTextChange(self.getText(), source);
    });
    this.doc.on('update', function (update, origin) {
      if (origin === SYNC || origin === REMOTE) return;
      self._enqueue(update);
    });
  };

  Session.prototype._handleUpdate = function (e) {
    var data = {};
    try { data = JSON.parse(e.data); } catch (_) { return; }
    if (this.closed || !this.ready || !this.doc) return;
    if (data.seq) {
      if (data.seq <= this.lastSeq) {
        if (data.title != null) {
          this.onMeta({ title: data.title, updated_at: data.updated_at, words: data.words });
        }
        return;
      }
      if (data.seq > this.lastSeq + 1) {
        this._reconnect();
        return;
      }
      this.lastSeq = data.seq;
    }
    if (data.update) {
      try {
        Y.applyUpdate(this.doc, base64ToBytes(data.update), REMOTE);
      } catch (_) {
        this._reconnect();
        return;
      }
    }
    this.onMeta({ title: data.title, updated_at: data.updated_at, words: data.words });
  };

  Session.prototype._handleMeta = function (e) {
    var data = {};
    try { data = JSON.parse(e.data); } catch (_) { return; }
    if (this.closed) return;
    this.onMeta(data);
  };

  Session.prototype._serverEnded = function (e) {
    var data = {};
    try { data = JSON.parse(e.data); } catch (_) {}
    if (this.closed) return;
    this.closed = true;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    clearTimeout(this.sendTimer);
    clearTimeout(this.maxWaitTimer);
    clearTimeout(this.retryTimer);
    this.onDeleted(data);
  };

  Session.prototype._reconnect = function () {
    var self = this;
    if (this.closed) return;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(function () {
      if (!self.closed) self._openStream();
    }, 400);
  };

  Session.prototype._clearMaxWait = function () {
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer);
      this.maxWaitTimer = null;
    }
  };

  Session.prototype._enqueue = function (update) {
    if (this.closed) return;
    var self = this;
    this.pending.push(new Uint8Array(update));
    this.onStatus('saving');
    this._kick(180);
    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(function () {
        self.maxWaitTimer = null;
        self._drain();
      }, 500);
    }
  };

  Session.prototype._kick = function (delay) {
    var self = this;
    clearTimeout(this.sendTimer);
    this.sendTimer = setTimeout(function () { self._drain(); }, delay == null ? 180 : delay);
  };

  Session.prototype._drain = function () {
    if (this.sending) return this.sending;
    if (!this.pending.length || this.closed) {
      this._clearMaxWait();
      return Promise.resolve();
    }
    this._clearMaxWait();
    var self = this;
    this.sending = this._drainLoop().then(
      function () { self.sending = null; },
      function () { self.sending = null; }
    );
    return this.sending;
  };

  Session.prototype._drainLoop = async function () {
    while (this.pending.length && !this.closed) {
      var batch = this.pending;
      this.pending = [];
      var merged;
      try {
        merged = Y.mergeUpdates(batch);
      } catch (_) {
        continue;
      }
      var payload = { update: bytesToBase64(merged) };
      if (this.getTitle) {
        try { payload.title = this.getTitle(); } catch (_) {}
      }
      this.onStatus('saving');
      var res;
      try {
        res = await fetch(this.opsUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
      } catch (_) {
        this.pending = batch.concat(this.pending);
        this.onStatus('error');
        this._scheduleRetry();
        return;
      }
      if (!res.ok) {
        if (res.status >= 500) {
          this.pending = batch.concat(this.pending);
          this.onStatus('error');
          this._scheduleRetry();
          return;
        }
        // Permanent rejection (revoked link / deleted pad): stop retrying.
        this.pending = [];
        this.onStatus('error');
        return;
      }
      var data = {};
      try { data = await res.json(); } catch (_) {}
      if (data.title != null) {
        this.onMeta({ title: data.title, updated_at: data.updated_at, words: data.words });
      }
    }
    if (!this.pending.length) this._clearMaxWait();
    if (!this.closed) this.onStatus(this.pending.length ? 'saving' : 'saved');
  };

  Session.prototype._scheduleRetry = function () {
    var self = this;
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(function () {
      if (self.pending.length && !self.closed) self._drain();
    }, 2000);
  };

  Session.prototype.flush = function () {
    var self = this;
    clearTimeout(this.sendTimer);
    this._clearMaxWait();
    if (this.closed) return Promise.resolve();
    if (this.sending) {
      return this.sending.then(function () {
        if (self.pending.length && !self.closed) return self._drain();
      });
    }
    if (!this.pending.length) return Promise.resolve();
    return this._drain();
  };

  /* Best-effort final send when the page is being hidden/unloaded. */
  Session.prototype.flushBeacon = function () {
    if (this.closed || !this.pending.length || !window.Y) return;
    var merged;
    try {
      merged = Y.mergeUpdates(this.pending);
    } catch (_) {
      return;
    }
    var batch = this.pending;
    this.pending = [];
    this._clearMaxWait();
    var payload = { update: bytesToBase64(merged) };
    if (this.getTitle) {
      try { payload.title = this.getTitle(); } catch (_) {}
    }
    try {
      fetch(this.opsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      });
    } catch (_) {
      this.pending = batch.concat(this.pending);
    }
  };

  Session.prototype.getText = function () {
    return this.text ? this.text.toString() : '';
  };

  Session.prototype.applyLocalText = function (newVal) {
    if (!this.ready || !this.text) return false;
    var oldVal = this.text.toString();
    if (oldVal === newVal) return false;
    var d = diff(oldVal, newVal);
    var self = this;
    this.doc.transact(function () {
      if (d.remove > 0) self.text.delete(d.prefix, d.remove);
      if (d.insert) self.text.insert(d.prefix, d.insert);
    }, LOCAL);
    if (this.undoManager) {
      const u = this.undoManager;
      if (u.undoStack && u.undoStack.length > 100) u.undoStack.splice(0, u.undoStack.length - 100);
      if (u.redoStack && u.redoStack.length > 100) u.redoStack.splice(0, u.redoStack.length - 100);
    }
    return true;
  };

  Session.prototype.undo = function () {
    if (this.undoManager) this.undoManager.undo();
  };

  Session.prototype.redo = function () {
    if (this.undoManager) this.undoManager.redo();
  };

  Session.prototype.destroy = function () {
    this.closed = true;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    clearTimeout(this.sendTimer);
    clearTimeout(this.maxWaitTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.reconnectTimer);
    if (this.doc) {
      try { this.doc.destroy(); } catch (_) { /* noop */ }
    }
    this.doc = null;
    this.text = null;
    this.undoManager = null;
  };

  return {
    create: function (opts) { return new Session(opts); },
    diff: diff,
    mapIndex: mapIndex,
  };
})();
