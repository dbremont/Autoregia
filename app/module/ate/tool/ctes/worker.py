"""CTES queue worker — a process that only drains the durable queue.

The light deployment keeps the queue workers inside the Flask process
(``CTES_QUEUE_WORKER=1``). This entrypoint is the *worker* profile: run the
same image with the app's worker threads disabled and this process instead.

    CTES_QUEUE_WORKER=0 CTES_WORKER_LANES=heavy,poll,ivs \
        python app/module/ate/tool/ctes/worker.py

It imports the server module for the queue helpers but never starts Flask or
the app's own worker threads. CouchDB remains the shared queue; no HTTP hop is
needed between the API and this worker.
"""
from __future__ import annotations

import importlib.util
import os
import signal
import sys
import threading

_HERE = os.path.dirname(os.path.abspath(__file__))
_REPO = os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.dirname(os.path.dirname(_HERE)))))

try:  # worker containers get real env vars; a host run picks up .env
    from dotenv import load_dotenv
    load_dotenv(os.path.join(_REPO, ".env"))
except Exception:
    pass

# The server imports support.storage at module import time, so the environment
# must already be complete here.
_spec = importlib.util.spec_from_file_location(
    "ctes_worker_server", os.path.join(_HERE, "server.py"))
server = importlib.util.module_from_spec(_spec)
sys.modules["ctes_worker_server"] = server
_spec.loader.exec_module(server)

LANES = tuple(
    lane.strip()
    for lane in os.environ.get("CTES_WORKER_LANES", "heavy,poll,ivs").split(",")
    if lane.strip()
)
if not LANES:
    print("[ctes] worker: no lanes configured; exiting", file=sys.stderr, flush=True)
    raise SystemExit(2)

stop = threading.Event()


def _stop(signum, _frame):
    print(f"[ctes] worker: signal {signum}; draining and stopping",
          file=sys.stderr, flush=True)
    stop.set()


signal.signal(signal.SIGTERM, _stop)
signal.signal(signal.SIGINT, _stop)

threads = []
for lane in LANES:
    thread = threading.Thread(
        target=server._worker_loop,
        args=(lane, stop),
        name=f"ctes-{lane}-worker",
        daemon=True,
    )
    thread.start()
    threads.append(thread)
    print(f"[ctes] worker: {lane} lane started", file=sys.stderr, flush=True)

print(f"[ctes] worker: id={os.environ.get('CTES_WORKER_ID', 'ctes-worker')} "
      f"lanes={','.join(LANES)}", file=sys.stderr, flush=True)

while not stop.is_set():
    stop.wait(1.0)

for thread in threads:
    thread.join(timeout=server.QUEUE_WORKER_POLL_S + 5)
print("[ctes] worker: stopped", file=sys.stderr, flush=True)
