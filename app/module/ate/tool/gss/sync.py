"""GSS live sync — Yjs CRDT documents + Server-Sent Events fan-out.

The scratchpad body is a Yjs ``Y.Text``. All edits (browser typing, toolbar
helpers, vim operations, legacy whole-body ``PUT``s and share-link edits)
funnel into the same shared type, so concurrent edits merge instead of
overwriting each other. The server holds the authoritative Yjs document per
pad (via ``pycrdt``) and only needs a plain HTTP + SSE transport:

    GET  .../events   SSE: initial ``sync`` snapshot, then ``update``/``meta``
    POST .../ops      one base64 Yjs update (client → server)

This module is transport/room machinery only; the CouchDB persistence and
route wiring live in ``server.py``.
"""
import base64
import json
import queue
import threading

from pycrdt import Doc, Text

# CouchDB documents for the append-only CRDT update log. Pad documents keep
# the ``PAD-`` prefix; op documents live under their own prefix so the pad
# list ("every PAD-* document") never mistakes them for scratchpads.
OP_PREFIX = "GSSOP-"
COMPACT_EVERY = 200
ROOM_LIMIT = 32
HEARTBEAT_SECONDS = 15.0


def b64e(data):
    return base64.b64encode(bytes(data)).decode("ascii")


def b64d(text):
    return base64.b64decode(text or "", validate=True)


class Room:
    """One pad's in-memory Yjs document (the body is a single ``Y.Text``).

    ``pycrdt`` (yrs) addresses text positions in UTF-8 byte offsets, while the
    browser side indexes UTF-16 code units. All offsets are computed on
    character boundaries in Python and converted to UTF-8 byte lengths here.
    """

    def __init__(self, state=None, body=""):
        self.doc = Doc()
        self.text = self.doc.get("body", type=Text)
        if state:
            self.doc.apply_update(state)
        elif body:
            self.text += body
        self.seq = 0

    @property
    def value(self):
        return str(self.text)

    def apply_update(self, update):
        self.doc.apply_update(update)

    def full_state(self):
        return bytes(self.doc.get_update())

    def state_vector(self):
        return bytes(self.doc.get_state())

    def replace_text(self, new_body):
        """Minimally diff ``new_body`` into the text; return the Yjs update.

        Returns ``b""`` when the materialized text is already identical.
        """
        old = self.value
        if old == new_body:
            return b""
        sv = self.state_vector()
        limit = min(len(old), len(new_body))
        prefix = 0
        while prefix < limit and old[prefix] == new_body[prefix]:
            prefix += 1
        max_suffix = limit - prefix
        suffix = 0
        while (suffix < max_suffix
               and old[len(old) - 1 - suffix] == new_body[len(new_body) - 1 - suffix]):
            suffix += 1
        at = len(old[:prefix].encode("utf-8"))
        cut = old[prefix:len(old) - suffix] if suffix else old[prefix:]
        insert = new_body[prefix:len(new_body) - suffix] if suffix else new_body[prefix:]
        cut_bytes = len(cut.encode("utf-8"))
        with self.doc.transaction():
            if cut_bytes:
                del self.text[at:at + cut_bytes]
            if insert:
                self.text.insert(at, insert)
        return bytes(self.doc.get_update(sv))


class Broker:
    """In-process pub/sub keyed by channel name (one process serves the app)."""

    def __init__(self):
        self._lock = threading.Lock()
        self._subs = {}

    def subscribe(self, channel):
        q = queue.Queue(maxsize=512)
        with self._lock:
            self._subs.setdefault(channel, set()).add(q)
        return q

    def unsubscribe(self, channel, q):
        with self._lock:
            subs = self._subs.get(channel)
            if subs is not None:
                subs.discard(q)
                if not subs:
                    self._subs.pop(channel, None)

    def _deliver(self, subscribers, payload):
        for q in subscribers:
            try:
                q.put_nowait(payload)
            except queue.Full:
                # Slow client: drop its oldest frame so it gets a fresh one;
                # it also resyncs from the latest snapshot on reconnect.
                try:
                    q.get_nowait()
                    q.put_nowait(payload)
                except queue.Empty:
                    pass

    def publish(self, channel, event, data):
        payload = {"event": event, "data": data}
        with self._lock:
            subscribers = list(self._subs.get(channel, ()))
        self._deliver(subscribers, payload)

    def broadcast(self, event, data, exclude_prefix=None):
        """Send an event to every open stream (every channel, every session).

        The pad-list changes ride on each session's single SSE connection
        instead of a second per-tab EventSource: browsers cap HTTP/1.1
        connections per origin at six, so two streams per workspace tab would
        starve the HTTP op POSTs of other tabs. Share streams do not carry the
        workspace pad list, so their channels can be skipped.
        """
        payload = {"event": event, "data": data}
        with self._lock:
            subscribers = [
                q for channel, subs in self._subs.items()
                if not (exclude_prefix and channel.startswith(exclude_prefix))
                for q in subs
            ]
        self._deliver(subscribers, payload)


broker = Broker()


def frame(event, data):
    return f"event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


def sse_generator(channel, q, initial, on_close=None):
    """Yield SSE frames: retry hint, initial snapshot, then live events."""
    try:
        yield "retry: 3000\n\n"
        for event, data in initial:
            yield frame(event, data)
        while True:
            try:
                payload = q.get(timeout=HEARTBEAT_SECONDS)
            except queue.Empty:
                # Comment heartbeat keeps proxies/dev-server connections alive.
                yield ": ping\n\n"
                continue
            yield frame(payload["event"], payload["data"])
    finally:
        broker.unsubscribe(channel, q)
        if on_close:
            try:
                on_close()
            except Exception:
                pass


def make_publisher(pad_id):
    """Return the per-pad channel name."""
    return f"pad:{pad_id}"
