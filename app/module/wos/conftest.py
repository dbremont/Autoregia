"""Pytest bootstrap for the WOS suites.

``wos.server`` reads the ``COUCHDB_*`` environment **at import time**, and
``support.storage`` freezes ``DB_PREFIX`` in a module constant when it is first
imported. A pytest session shares one process across suites: CTES/CSS tests run
before WOS and import the shared layer with *their* prefixes, so by the time a
WOS module imports ``wos.server`` the store may be bound to ``ctes_test_wos``.
The fixture that wipes the store would then wipe the wrong database.

Two things keep the suites honest:

* the prefix and path are set here, before any test module is imported;
* ``pytest_collection_finish`` rebinds the store once every suite has imported
  its own, so the WOS tests always run against ``wos_test_wos``.

The ``client`` fixture asserts the database name as a last line of defence, and
imports the server lazily so the offline content suite still runs without
CouchDB.
"""
import os
import sys

# Make ``import wos`` resolve regardless of the directory pytest started from.
_HERE = os.path.dirname(os.path.abspath(__file__))
for _p in (_HERE, os.path.dirname(_HERE)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

os.environ["COUCHDB_DB_PREFIX"] = "wos_test_"
os.environ.setdefault("COUCHDB_URL", "http://localhost:5984")
os.environ.setdefault("COUCHDB_USER", "admin")
os.environ.setdefault("COUCHDB_PASSWORD", "admin")

import pytest  # noqa: E402

# Drop any stale test database before the server module binds to it. Failing
# here is not fatal: the suites that need CouchDB skip on their own.
try:
    import couchdb  # noqa: E402

    _server = couchdb.Server(os.environ["COUCHDB_URL"])
    _server.resource.credentials = (os.environ["COUCHDB_USER"],
                                    os.environ["COUCHDB_PASSWORD"])
    _server.version                       # reachable?
    if "wos_test_wos" in _server:
        _server.delete("wos_test_wos")
except Exception:                         # pragma: no cover
    pass


def pytest_collection_finish(session):
    """Re-bind the shared store to the WOS test prefix, once per session.

    Earlier suites (CTES, CSS, GCAL …) import ``support.storage`` with their own
    ``COUCHDB_DB_PREFIX``; the module constant is frozen at that point. Rebind
    here — after every test module is imported, before any test runs — keeps the
    WOS suites on ``wos_test_wos``.

    Both the module constant and the environment are put back straight after
    the store is constructed: the suites that run *after* WOS (ACSMS, PKS) read
    the prefix when they create their own stores, and must not inherit ours.
    """
    # Offline content runs never import the storage layer; there is nothing to
    # rebind, and importing it here would require CouchDB for a pure text test.
    if "support.storage.couchdb_store" not in sys.modules:
        return
    import support.storage.couchdb_store as _cs

    old_env = os.environ.get("COUCHDB_DB_PREFIX")
    old_prefix = _cs.DB_PREFIX
    os.environ["COUCHDB_DB_PREFIX"] = "wos_test_"
    _cs.DB_PREFIX = "wos_test_"
    try:
        import wos.server as _srv

        if not _srv.store.db_name.startswith("wos_test_"):
            _srv.store = _cs.Store("wos")
            # The import-time initializer ran against the wrong store.
            _srv._ensure_search_layer()
            _srv._ANALYTICS_CACHE.clear()
    finally:
        _cs.DB_PREFIX = old_prefix
        if old_env is None:
            os.environ.pop("COUCHDB_DB_PREFIX", None)
        else:
            os.environ["COUCHDB_DB_PREFIX"] = old_env


@pytest.fixture
def client():
    """Flask test client over a wiped ``wos_test_wos`` database."""
    import wos.server as srv

    # Last line of defence: never wipe anything but the isolated test DB.
    assert srv.store.db_name.startswith("wos_test_"), (
        f"refusing to wipe non-test database {srv.store.db_name!r}")
    for doc in srv.store.all():
        srv.store.delete(doc["id"])
    # A wiped store has no ROLL-META, so the TTL would serve a stale blob.
    srv._ANALYTICS_CACHE.clear()
    srv.app.config["TESTING"] = True
    with srv.app.test_client() as c:
        yield c
