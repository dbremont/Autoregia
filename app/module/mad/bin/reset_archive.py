"""Delete every record in the MAD archive.

MAD is about to carry real memory; the demo dataset is not that. This empties
the live ``mad`` database so a fresh start is genuinely empty — the seed
fixture is already ``[]``, so a restart does not repopulate it.

Destructive and idempotent: running it on an empty database deletes nothing.
Export first with ``GET /mad/api/export``.

Run:  python3 app/module/mad/bin/reset_archive.py
"""

import os
import sys

sys.path.insert(
    0,
    os.path.dirname(
        os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    ),
)

from support.storage import Store


def main():
    store = Store("mad")
    deleted = 0
    for record in store.all():
        if store.delete(record["id"]):
            deleted += 1
    print(f"[mad] deleted {deleted} record(s)")


if __name__ == "__main__":
    main()
