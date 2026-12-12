"""wos-rollup — rebuild WOS analytics buckets outside the WOS web process."""

import json
import os
import sys


def _setup():
    here = os.path.dirname(os.path.abspath(__file__))
    root = here
    for _ in range(10):
        if os.path.isdir(os.path.join(root, "app")) and os.path.isfile(
                os.path.join(root, "app", "module", "wos", "rollup.py")):
            break
        parent = os.path.dirname(root)
        if parent == root:
            break
        root = parent
    sys.path.insert(0, os.path.join(root, "app", "module"))
    sys.path.insert(0, os.path.join(root, "app"))
    try:
        from dotenv import load_dotenv
        load_dotenv(os.path.join(root, ".env"))
    except Exception:
        pass
    return root


def _lexicon(root):
    path = os.path.join(root, "app", "module", "wos", "data", "vader.json")
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def run(payload):
    root = _setup()
    from support.storage import Store
    from wos import rollup

    result = rollup.rebuild(Store("wos"), _lexicon(root))
    return {"ok": True, **result}
