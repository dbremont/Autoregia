"""Remove the management fields from MAD records.

``status``, ``priority``, ``workflow_state`` and ``deadline`` describe work
with a lifecycle that MAD does not implement: a record is memory, not a task.
The fields were carried by the seed fixtures and by documents written before
the surface dropped them; this script removes them in place, so CouchDB — the
system of record — matches the archive the interface describes.

Idempotent: documents without the fields are left untouched.

Run:  python3 app/module/mad/bin/purge_operational_fields.py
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

FIELDS = ("status", "priority", "workflow_state", "deadline")


def main():
    store = Store("mad")
    changed = 0
    for record in store.all():
        present = [field for field in FIELDS if field in record]
        if not present:
            continue
        for field in present:
            record.pop(field)
        store.put(record)
        changed += 1
    print(f"[mad] removed {', '.join(FIELDS)} from {changed} record(s)")


if __name__ == "__main__":
    main()
