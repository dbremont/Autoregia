"""CouchDB-backed document store shared by PBS, PTOCS, and AOOS.

Each sub-system owns one CouchDB database (``pbs``, ``ptocs``, ``aoos``) and
maps its existing record ``id`` field onto the CouchDB ``_id``. CouchDB's own
``_id``/``_rev`` bookkeeping is kept internal so the public API surface (and
therefore the web clients) is unchanged.

Connection is configured purely via environment variables so every prototype
server can run with the same defaults::

    COUCHDB_URL       default http://localhost:5984
    COUCHDB_USER      default admin
    COUCHDB_PASSWORD  default admin
    COUCHDB_DB_PREFIX default ""  (prepended to every db name, e.g. "dev_")

On first use against an *empty* database, the store seeds it from the local
JSON mock files (the existing prototype fixtures), preserving the "works
offline with sample data" behaviour while moving persistence into CouchDB.
"""
import json
import os

import couchdb


class StoreError(RuntimeError):
    """Raised when CouchDB cannot be reached or configured."""


def _env(name, default):
    return os.environ.get(name, default)


URL = _env("COUCHDB_URL", "http://localhost:5984")
USER = _env("COUCHDB_USER", "admin")
PASSWORD = _env("COUCHDB_PASSWORD", "admin")
DB_PREFIX = _env("COUCHDB_DB_PREFIX", "")


def get_server():
    """Return an authenticated CouchDB :class:`Server`, or raise."""
    srv = couchdb.Server(URL)
    srv.resource.credentials = (USER, PASSWORD)
    return srv


def _open_or_create(server, db_name):
    full = DB_PREFIX + db_name
    if full not in server:
        server.create(full)
    return server[full]


def _extract_items(raw):
    """Normalize the various fixture shapes into a flat list of dicts."""
    if isinstance(raw, list):
        return raw
    if isinstance(raw, dict):
        for key in ("items", "records", "entries", "actions", "blocks"):
            if isinstance(raw.get(key), list):
                return raw[key]
        # A single dict record.
        return [raw]
    return []


class Store:
    """A thin document store over one CouchDB database.

    Each document is expected to carry an ``id`` field (the application-level
    identifier); it is used as the CouchDB ``_id``. Internal ``_id``/``_rev``
    fields are stripped from every value returned to callers.
    """

    def __init__(self, db_name, seed_paths=None):
        self.db_name = DB_PREFIX + db_name
        try:
            server = get_server()
            self.db = _open_or_create(server, db_name)
        except Exception as exc:  # pragma: no cover - network/config errors
            raise StoreError(
                f"Cannot connect to CouchDB at {URL} as '{USER}': {exc}. "
                "Set COUCHDB_URL/COUCHDB_USER/COUCHDB_PASSWORD or start a "
                "local instance (e.g. docker run -p 5984:5984 couchdb)."
            ) from exc
        self._maybe_seed(seed_paths)

    # ── seeding ──────────────────────────────────────────────────────────────
    def seed(self, seed_paths):
        """Seed from local JSON fixtures (idempotent by document id).

        Unlike :meth:`_maybe_seed` this runs unconditionally — it is the
        path to use after wiping a database that still holds design
        documents (whose presence makes ``count() > 0``).
        """
        seeded = 0
        for path in seed_paths or []:
            if not path or not os.path.exists(path):
                continue
            with open(path, "r", encoding="utf-8") as fh:
                items = _extract_items(json.load(fh))
            for item in items:
                if isinstance(item, dict) and item.get("id"):
                    if item["id"] not in self.db:
                        self.db[item["id"]] = item
                        seeded += 1
        if seeded:
            print(f"[couchdb] seeded {self.db_name}: {seeded} docs from fixtures")
        return seeded

    def _maybe_seed(self, seed_paths):
        """Seed an *empty* DB from local JSON fixtures (idempotent)."""
        if not seed_paths:
            return
        if self.count() > 0:
            return
        self.seed(seed_paths)

    # ── internals ────────────────────────────────────────────────────────────
    @staticmethod
    def _clean(doc):
        if not doc:
            return doc
        doc = dict(doc)
        doc.pop("_id", None)
        doc.pop("_rev", None)
        return doc

    # ── public API ───────────────────────────────────────────────────────────
    def all(self):
        """Return every application document (design docs excluded).

        One ``_all_docs?include_docs=true`` read, not one GET per id: iterating
        ``self.db`` and indexing it fetches each document in its own request,
        which is 13x slower on a 6k-document database (11.6 s vs 0.86 s) and
        gets worse linearly.
        """
        rows = self.db.view("_all_docs", include_docs=True)
        return [self._clean(r.doc) for r in rows
                if r.doc and not r.id.startswith("_")]

    def ids_range(self, start_id, end_id, *, limit=None, descending=False):
        """Document ids in a key range, without fetching the documents.

        Useful for existence/coverage checks over a large corpus: the view
        carries ids only, so 8k observation bodies are never pulled into the
        process just to ask which ids are missing a projection. Pass
        ``descending=True`` for the newest tail of a time-ordered range;
        ``limit`` caps the rows CouchDB returns.
        """
        opts = {"startkey": start_id, "endkey": end_id}
        if descending:
            opts = {"startkey": end_id, "endkey": start_id, "descending": True}
        if limit is not None:
            opts["limit"] = limit
        rows = self.db.view("_all_docs", **opts)
        return [r.id for r in rows if r.id and not r.id.startswith("_")]

    def docs_range(self, start_id, end_id, *, limit=None, descending=False):
        """Documents whose id sorts between ``start_id`` and ``end_id``.

        Used by the WOS rollups, whose ids are time-ordered prefixes
        (``ROLL-D-2026-12-11``), so one range read replaces N gets.
        """
        opts = {"startkey": start_id, "endkey": end_id, "include_docs": True}
        if descending:
            opts = {"startkey": end_id, "endkey": start_id, "include_docs": True,
                    "descending": True}
        if limit is not None:
            opts["limit"] = limit
        rows = self.db.view("_all_docs", **opts)
        return [self._clean(r.doc) for r in rows
                if r.doc and not r.id.startswith("_")]

    def get(self, doc_id):
        doc = self.db.get(doc_id)
        return self._clean(doc) if doc else None

    def get_many(self, doc_ids):
        """Fetch many docs by id via one ``_all_docs?keys=…`` read.

        Returns a ``{id: doc}`` map of the documents that exist. Batched so a
        large list never becomes one URL with thousands of keys.
        """
        ids = [i for i in (doc_ids or []) if i]
        found = {}
        for start in range(0, len(ids), 500):
            chunk = ids[start:start + 500]
            rows = self.db.view("_all_docs", keys=chunk, include_docs=True)
            for row in rows:
                if row.doc and not row.id.startswith("_"):
                    doc = self._clean(row.doc)
                    found[doc.get("id") or row.id] = doc
        return found

    def exists(self, doc_id):
        return doc_id in self.db

    def put(self, doc):
        """Insert or update a document keyed by its ``id`` field.

        The caller's dict is never mutated: the couchdb client attaches
        ``_id``/``_rev`` to the object it receives, so we hand it a copy and
        return a cleaned view of the stored document. Two HTTP requests remain
        (read the current rev, write); the write response already carries the
        new rev so no re-read is needed.
        """
        if not doc.get("id"):
            raise ValueError("document is missing required 'id' field")
        doc_id = doc["id"]
        existing = self.db.get(doc_id)
        stored = dict(doc)
        if existing:
            stored["_rev"] = existing["_rev"]
        self.db[doc_id] = stored
        return self._clean(stored)

    def delete(self, doc_id):
        doc = self.db.get(doc_id)
        if doc:
            self.db.delete(doc)
        return doc is not None

    def put_attachment(self, doc_id, filename, content, content_type):
        """Attach binary content to an existing document (upsert).

        Returns the new revision id. Raises ``KeyError`` when the document
        does not exist. Binary blobs (e.g. uploaded images) persist with the
        document inside CouchDB instead of the server's filesystem.
        """
        doc = self.db.get(doc_id)
        if doc is None:
            raise KeyError(doc_id)
        res = self.db.put_attachment(doc, content, filename=filename,
                                     content_type=content_type)
        return res.get("_rev") if isinstance(res, dict) else None

    def get_attachment(self, doc_id, filename):
        """Return the attachment's bytes, or ``None`` when absent."""
        att = self.db.get_attachment(doc_id, filename)
        if att is None:
            return None
        try:
            return att.read()
        finally:
            att.close()

    def count(self):
        return int(self.db.info().get("doc_count", 0))

    def bulk_put(self, docs):
        """Insert/replace many docs via ``_bulk_docs``; returns the count written.

        Existing revs are fetched in one ``_all_docs?keys=`` read and injected
        into the payload; a failed bulk item is retried through :meth:`put`
        (which reads a fresh rev), preserving per-document last-writer-wins
        semantics without losing the batch speed in the normal case.
        """
        valid = [d for d in (docs or []) if isinstance(d, dict) and d.get("id")]
        written = 0
        for start in range(0, len(valid), 500):
            chunk = valid[start:start + 500]
            ids = [d["id"] for d in chunk]
            revs = {}
            try:
                rows = self.db.view("_all_docs", keys=ids)
                revs = {r.id: r.value.get("rev") for r in rows
                        if r.id and r.value and r.value.get("rev")}
            except Exception:
                revs = {}
            payload = []
            for doc in chunk:
                body = dict(doc)
                body["_id"] = doc["id"]
                rev = revs.get(doc["id"])
                if rev:
                    body["_rev"] = rev
                payload.append(body)
            try:
                results = self.db.update(payload)
            except Exception:
                results = None
            if not isinstance(results, list):
                for doc in chunk:
                    try:
                        self.put(doc)
                        written += 1
                    except Exception:
                        pass
                continue
            failed = []
            for index, result in enumerate(results):
                if isinstance(result, tuple) and result and result[0]:
                    written += 1
                else:
                    if index < len(chunk):
                        failed.append(chunk[index])
            for doc in failed:
                try:
                    self.put(doc)
                    written += 1
                except Exception:
                    pass
        return written

    def purge_many(self, doc_ids, batch=500):
        """Permanently purge docs (and all revisions) with CouchDB ``_purge``.

        Unlike DELETE, ``_purge`` leaves no tombstone or revision history, so
        repeated cleanup of log/audit documents does not grow ``doc_del_count``
        indefinitely. Current winning revs are read first via one
        ``_all_docs?keys=`` request per chunk.
        """
        ids = [i for i in (doc_ids or []) if i]
        purged = 0
        for start in range(0, len(ids), batch):
            chunk = ids[start:start + batch]
            rows = self.db.view("_all_docs", keys=chunk)
            payload = {}
            for row in rows:
                if row.id and row.value and row.value.get("rev"):
                    payload[row.id] = [row.value["rev"]]
            if not payload:
                continue
            body = self._resource_data(self.db.resource.post("_purge", body=payload)) or {}
            purged += len(body.get("purged") or {})
        return purged

    def find_ids(self, selector, *, limit=500):
        """Mango ``_find`` returning only matching document ids."""
        res = self.db.find({"selector": selector, "fields": ["_id"],
                            "limit": limit})
        return [d.get("_id") for d in res if d.get("_id")]

    # ── query layer (views + Mango — queries execute inside CouchDB) ────────
    def ensure_view(self, ddoc, name, map_fun, reduce_fun=None):
        """Idempotently define ``ddoc/name``; True if the ddoc was written.

        ``ddoc`` is the design-document name (stored as ``_design/<ddoc>``).
        The view is (re)written only when its definition changed, so startup
        calls are cheap and do not rebuild indexes needlessly.
        """
        doc_id = f"_design/{ddoc}"
        current = self.db.get(doc_id) or {}
        views = dict(current.get("views") or {})
        target = {"map": map_fun}
        if reduce_fun:
            target["reduce"] = reduce_fun
        if views.get(name) == target and current.get("autoupdate") is False:
            return False
        views[name] = target
        doc = dict(current)
        doc["language"] = "javascript"
        doc["views"] = views
        # Update view indexes on query, not in the background after every
        # write. Autoupdate turns each write into a rebuild of every index.
        doc["autoupdate"] = False
        if current.get("_rev"):
            doc["_rev"] = current["_rev"]
        self.db[doc_id] = doc
        return True

    @staticmethod
    def _resource_data(res):
        """couchdb-python resource calls return (status, headers, body)."""
        body = res[2] if isinstance(res, tuple) else res
        if hasattr(body, "read"):                        # http.ResponseBody
            import json as _json
            body = _json.loads(body.read())
        return body

    def ensure_indexes(self, indexes):
        """Idempotently create Mango indexes (``[{"name":…, "fields":[…]}]``).

        Mango design documents are pinned to ``autoupdate: false`` so writes
        do not trigger a background rebuild of every index; each index catches
        up when a query actually uses it.
        """
        try:
            existing = {i.get("name"): i.get("def", {}).get("fields")
                        for i in (self._resource_data(
                            self.db.resource.get("_index")) or [])}
        except Exception:
            existing = {}
        for idx in indexes:
            name, fields = idx["name"], idx["fields"]
            if existing.get(name) != fields:
                body = {"index": {"fields": fields}, "name": name,
                        "type": "json", "ddoc": f"idx-{name}"}
                self.db.resource.post("_index", body=body)
            ddoc_id = f"_design/idx-{name}"
            try:
                ddoc = self.db.get(ddoc_id)
            except Exception:
                continue
            if ddoc and ddoc.get("autoupdate") is not False:
                ddoc["autoupdate"] = False
                try:
                    self.db[ddoc_id] = ddoc
                except Exception:
                    pass

    def query_view(self, ddoc, name, *, startkey=None, endkey=None, keys=None,
                   descending=False, limit=None, include_docs=False,
                   reduce=False, skip=None, group=None, group_level=None):
        """Query ``ddoc/name``; returns rows as dicts (id/key/value/doc).

        ``doc`` is populated only with ``include_docs=True``. All options map
        1:1 onto CouchDB view query parameters.
        """
        opts = {}
        if startkey is not None:
            opts["startkey"] = startkey
        if endkey is not None:
            opts["endkey"] = endkey
        if keys is not None:
            opts["keys"] = keys
        if descending:
            opts["descending"] = True
        if limit is not None:
            opts["limit"] = limit
        if include_docs:
            opts["include_docs"] = True
        opts["reduce"] = bool(reduce)
        if skip is not None:
            opts["skip"] = skip
        if group is not None:
            opts["group"] = bool(group)
        if group_level is not None:
            opts["group_level"] = group_level
        rows = self.db.view(f"{ddoc}/{name}", **opts)
        return [{"id": r.id, "key": r.key, "value": r.value,
                 "doc": self._clean(r.doc) if include_docs and r.doc else None}
                for r in rows]

    def find(self, selector, *, fields=None, sort=None, limit=None, skip=0):
        """Mango ``_find``: query documents by selector, inside the DB."""
        query = {"selector": selector}
        if fields:
            query["fields"] = fields
        if sort:
            query["sort"] = sort
        # CouchDB's _find defaults to 25 rows. Callers that do not ask for a
        # limit expect the full selector result (the scheduler, the queue and
        # the audit trail all depend on it), so make the default explicit.
        query["limit"] = 10000 if limit is None else limit
        if skip:
            query["skip"] = skip
        return [self._clean(d) for d in self.db.find(query)]
