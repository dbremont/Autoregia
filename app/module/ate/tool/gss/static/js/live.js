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
  var PRESENCE_THROTTLE_MS = 80;
  var PRESENCE_HEARTBEAT_MS = 12000;
  var PRESENCE_TTL_MS = 45000;
  var STATE_FALLBACK_MS = 1500;
  var STATE_RETRY_MS = 2000;
  var STATE_POLL_MS = 4000;
  var PRESENCE_COLORS = [
    '#7A1A2A', '#A8854A', '#2563EB', '#0F766E',
    '#7C3AED', '#B45309', '#BE123C', '#0369A1',
  ];

  function noop() {}

  function randomId(bytes) {
    try {
      var arr = new Uint8Array(bytes || 8);
      (window.crypto || window.msCrypto).getRandomValues(arr);
      var out = '';
      for (var i = 0; i < arr.length; i++) {
        out += ('0' + arr[i].toString(16)).slice(-2);
      }
      return out;
    } catch (_) {
      return Math.random().toString(36).slice(2, 2 + (bytes || 8) * 2);
    }
  }

  function colorFor(seed) {
    var h = 0;
    for (var i = 0; i < seed.length; i++) h = ((h * 31) + seed.charCodeAt(i)) >>> 0;
    return PRESENCE_COLORS[h % PRESENCE_COLORS.length];
  }

  function withQuery(url, params) {
    var sep = url.indexOf('?') >= 0 ? '&' : '?';
    var parts = [];
    Object.keys(params).forEach(function (key) {
      parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(params[key]));
    });
    return url + sep + parts.join('&');
  }

  function encodeRelativePosition(text, index) {
    if (!window.Y || !text) return null;
    try {
      var i = Math.max(0, Math.min(text.length, index | 0));
      var rel = Y.createRelativePositionFromTypeIndex(text, i);
      return bytesToBase64(Y.encodeRelativePosition(rel));
    } catch (_) {
      return null;
    }
  }

  function decodeRelativePosition(doc, encoded) {
    if (!window.Y || !doc || !encoded) return null;
    try {
      var rel = Y.decodeRelativePosition(base64ToBytes(encoded));
      var abs = Y.createAbsolutePositionFromRelativePosition(rel, doc);
      return abs && typeof abs.index === 'number' ? abs.index : null;
    } catch (_) {
      return null;
    }
  }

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
    this.stateUrl = opts.stateUrl || null;
    this.presenceUrl = opts.presenceUrl || null;
    this.getTitle = opts.getTitle || null;
    this.onSync = opts.onSync || noop;
    this.onTextChange = opts.onTextChange || noop;
    this.onMeta = opts.onMeta || noop;
    this.onDeleted = opts.onDeleted || noop;
    this.onStatus = opts.onStatus || noop;
    this.onPads = opts.onPads || noop;
    this.onPresence = opts.onPresence || noop;

    this.sessionId = opts.sessionId || randomId(8);
    this.name = opts.name || ('Guest ' + this.sessionId.slice(0, 4).toUpperCase());
    this.color = opts.color || colorFor(this.sessionId);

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
    this.fallbackTimer = null;
    this.pollTimer = null;
    this.fetchingState = null;
    this.sseSynced = false;

    this.streamId = '';
    this.localPresence = null;
    this.remotePresence = {};
    this.presenceTimer = null;
    this.presenceHeartbeat = null;
    this.presenceSweep = null;
    this.lastPresenceSent = 0;
  }

  Session.prototype.connect = function () {
    if (this.closed) return;
    this._openStream();
    this._scheduleFallback();
  };

  /* Some reverse proxies buffer text/event-stream responses forever, so the
     initial ``sync`` event never reaches EventSource. Fall back to the plain
     JSON snapshot endpoint shortly after connecting; once it lands, poll it
     while SSE stays silent and stop as soon as SSE delivers. */
  Session.prototype._scheduleFallback = function () {
    var self = this;
    if (this.closed || !this.stateUrl) return;
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = setTimeout(function () {
      self.fallbackTimer = null;
      if (!self.closed && !self.ready) self._fetchState(true);
    }, STATE_FALLBACK_MS);
  };

  Session.prototype._startPolling = function () {
    var self = this;
    if (this.pollTimer || this.closed || !this.stateUrl || this.sseSynced) return;
    this.pollTimer = setInterval(function () {
      if (!self.closed && !self.sseSynced) self._fetchState(false);
    }, STATE_POLL_MS);
  };

  Session.prototype._stopPolling = function () {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  };

  Session.prototype._fetchState = function (initial) {
    var self = this;
    if (this.closed || !this.stateUrl) return Promise.resolve();
    if (this.fetchingState) return this.fetchingState;
    this.fetchingState = fetch(this.stateUrl, {
      headers: { 'Accept': 'application/json' },
      cache: 'no-store',
    }).then(function (res) {
      if (!res.ok) throw new Error('state ' + res.status);
      return res.json();
    }).then(function (data) {
      self.fetchingState = null;
      if (self.closed || !data) return;
      if (!self.ready) {
        self._applySnapshot(data);
        if (!self.sseSynced) self._startPolling();
      } else {
        self._applySnapshotUpdate(data);
        if (!self.sseSynced) self._startPolling();
      }
    }).catch(function () {
      self.fetchingState = null;
      if (self.closed || self.ready) return;
      clearTimeout(self.fallbackTimer);
      self.fallbackTimer = setTimeout(function () {
        self.fallbackTimer = null;
        if (!self.closed && !self.ready) self._fetchState(true);
      }, STATE_RETRY_MS);
    });
    return this.fetchingState;
  };

  Session.prototype._openStream = function () {
    var self = this;
    if (this.closed) return;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    this.streamId = randomId(6);
    var eventsUrl = this.eventsUrl;
    if (this.presenceUrl) {
      eventsUrl = withQuery(eventsUrl, { session: this.sessionId, stream: this.streamId });
    }
    this._ensurePresenceSweep();
    var es = new EventSource(eventsUrl);
    this.es = es;
    es.addEventListener('sync', function (e) { self._handleSync(e); });
    es.addEventListener('update', function (e) { self._handleUpdate(e); });
    es.addEventListener('meta', function (e) { self._handleMeta(e); });
    es.addEventListener('presence', function (e) { self._handlePresence(e); });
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
    this.sseSynced = true;
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this._stopPolling();
    this._applySnapshot(data);
  };

  Session.prototype._applySnapshot = function (data) {
    if (this.closed || !data) return;
    if (!window.Y) {
      this.onStatus('error');
      return;
    }
    var wasReady = this.ready;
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
      Y.applyUpdate(this.doc, base64ToBytes(data.state), wasReady ? REMOTE : SYNC);
    } catch (_) {
      this.onStatus('error');
      return;
    }
    this.lastSeq = Math.max(this.lastSeq || 0, data.seq || 0);
    this.ready = true;
    this._setRemoteSnapshot(data.presences || []);
    this.onSync(data);
    this.onPresence(this.getRemotePresence());
    if (this.localPresence) {
      this.lastPresenceSent = 0;
      this._schedulePresence(true);
    }
    if (this.pending.length) this._kick(60);
  };

  /* Polled full-state snapshots while SSE is silent: merge into the local
     CRDT document so edits made elsewhere still arrive. */
  Session.prototype._applySnapshotUpdate = function (data) {
    if (this.closed || !this.ready || !this.doc || !data || !data.state) return;
    try {
      Y.applyUpdate(this.doc, base64ToBytes(data.state), REMOTE);
    } catch (_) {
      return;
    }
    if ((data.seq || 0) > this.lastSeq) this.lastSeq = data.seq || 0;
    this._setRemoteSnapshot(data.presences || []);
    this.onPresence(this.getRemotePresence());
    if (data.title != null || data.updated_at != null) {
      this.onMeta({
        title: data.title,
        updated_at: data.updated_at,
        words: data.words,
        permission: data.permission,
      });
    }
  };

  Session.prototype._setRemoteSnapshot = function (list) {
    var next = {};
    var now = Date.now();
    (list || []).forEach(function (rec) {
      if (!rec || !rec.session_id || rec.session_id === this.sessionId) return;
      next[rec.session_id] = {
        session_id: rec.session_id,
        name: rec.name || 'Guest',
        color: rec.color || '#7A1A2A',
        anchor: rec.anchor,
        head: rec.head,
        _seen: now,
      };
    }, this);
    this.remotePresence = next;
  };

  Session.prototype._handlePresence = function (e) {
    var data = {};
    try { data = JSON.parse(e.data); } catch (_) { return; }
    if (this.closed || !data || !data.session_id) return;
    if (data.session_id === this.sessionId) return;
    if (data.leave) {
      delete this.remotePresence[data.session_id];
    } else {
      if (typeof data.anchor !== 'string' || typeof data.head !== 'string') return;
      this.remotePresence[data.session_id] = {
        session_id: data.session_id,
        name: data.name || 'Guest',
        color: data.color || '#7A1A2A',
        anchor: data.anchor,
        head: data.head,
        _seen: Date.now(),
      };
    }
    this.onPresence(this.getRemotePresence());
  };

  Session.prototype.getRemotePresence = function () {
    var out = [];
    var self = this;
    Object.keys(this.remotePresence).forEach(function (sid) {
      var rec = self.remotePresence[sid];
      out.push({
        session_id: rec.session_id,
        name: rec.name,
        color: rec.color,
        anchor: rec.anchor,
        head: rec.head,
      });
    });
    return out;
  };

  Session.prototype._ensurePresenceSweep = function () {
    var self = this;
    if (this.presenceSweep || this.closed) return;
    this.presenceSweep = setInterval(function () {
      if (self.closed) return;
      var now = Date.now(), changed = false;
      Object.keys(self.remotePresence).forEach(function (sid) {
        if (now - (self.remotePresence[sid]._seen || 0) > PRESENCE_TTL_MS) {
          delete self.remotePresence[sid];
          changed = true;
        }
      });
      if (changed) self.onPresence(self.getRemotePresence());
    }, 10000);
  };

  Session.prototype.setPresence = function (anchor, head) {
    if (!this.presenceUrl) return;
    this.localPresence = { anchor: anchor, head: head };
    this._schedulePresence(false);
  };

  Session.prototype.clearPresence = function () {
    var had = !!this.localPresence || this.lastPresenceSent > 0;
    this.localPresence = null;
    clearTimeout(this.presenceTimer);
    this.presenceTimer = null;
    clearTimeout(this.presenceHeartbeat);
    this.presenceHeartbeat = null;
    if (had) this._sendLeave();
  };

  Session.prototype._schedulePresence = function (immediate) {
    if (this.closed || !this.presenceUrl || !this.localPresence || !this.ready) return;
    var self = this;
    if (immediate) {
      clearTimeout(this.presenceTimer);
      this.presenceTimer = null;
      this._sendPresence();
      return;
    }
    if (this.presenceTimer) return;
    var elapsed = Date.now() - (this.lastPresenceSent || 0);
    if (elapsed >= PRESENCE_THROTTLE_MS) {
      this._sendPresence();
      return;
    }
    this.presenceTimer = setTimeout(function () {
      self.presenceTimer = null;
      if (!self.closed && self.localPresence && self.ready) self._sendPresence();
    }, PRESENCE_THROTTLE_MS - elapsed);
  };

  Session.prototype._sendPresence = function () {
    if (this.closed || !this.presenceUrl || !this.localPresence || !this.ready) return;
    var self = this;
    clearTimeout(this.presenceHeartbeat);
    var payload = {
      session_id: this.sessionId,
      stream_id: this.streamId,
      name: this.name,
      color: this.color,
      anchor: this.localPresence.anchor,
      head: this.localPresence.head,
    };
    this.lastPresenceSent = Date.now();
    try {
      fetch(this.presenceUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(noop);
    } catch (_) { /* noop */ }
    this.presenceHeartbeat = setTimeout(function () {
      if (!self.closed && self.localPresence && self.ready) self._sendPresence();
    }, PRESENCE_HEARTBEAT_MS);
  };

  Session.prototype._sendLeave = function () {
    if (!this.presenceUrl) return;
    var payload = { session_id: this.sessionId, stream_id: this.streamId, leave: true };
    this.lastPresenceSent = 0;
    try {
      fetch(this.presenceUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        keepalive: true,
      }).catch(noop);
    } catch (_) { /* noop */ }
  };

  Session.prototype.encodePosition = function (index) {
    return encodeRelativePosition(this.text, index);
  };

  Session.prototype.decodePosition = function (encoded) {
    return decodeRelativePosition(this.doc, encoded);
  };

  Session.prototype.getDoc = function () { return this.doc; };
  Session.prototype.getYText = function () { return this.text; };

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
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this._stopPolling();
    clearTimeout(this.presenceTimer);
    clearTimeout(this.presenceHeartbeat);
    clearInterval(this.presenceSweep);
    this.presenceTimer = null;
    this.presenceHeartbeat = null;
    this.presenceSweep = null;
    this.localPresence = null;
    this.remotePresence = {};
    this.onPresence([]);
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
    if (this.closed) return;
    this.clearPresence();
    if (!this.pending.length || !window.Y) return;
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
    this.clearPresence();
    this.closed = true;
    if (this.es) {
      try { this.es.close(); } catch (_) { /* noop */ }
      this.es = null;
    }
    clearTimeout(this.sendTimer);
    clearTimeout(this.maxWaitTimer);
    clearTimeout(this.retryTimer);
    clearTimeout(this.reconnectTimer);
    clearTimeout(this.fallbackTimer);
    this.fallbackTimer = null;
    this._stopPolling();
    clearTimeout(this.presenceTimer);
    clearTimeout(this.presenceHeartbeat);
    clearInterval(this.presenceSweep);
    this.presenceTimer = null;
    this.presenceHeartbeat = null;
    this.presenceSweep = null;
    this.remotePresence = {};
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
    encodeRelativePosition: encodeRelativePosition,
    decodeRelativePosition: decodeRelativePosition,
  };
})();
