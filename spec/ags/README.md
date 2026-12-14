# Agency Grounding System (AGS)

> AGS grounds the agent in one coherent stance: it binds the **World
> boundary**, the **Self Model**, and **Policy** into a single structure —
> who the agent is, where it stands, and what it may commit to — and checks
> over-allocation, constraint violation, and value drift.

**Status.** The grounding engine is still a model (see
[`spec/about.md`](../about.md) and the Element Set on `/about.html`). What is
implemented is the **policy corpus** and its read-only navigator: the
documents the agent binds itself to are tagged markdown files, rendered and
searched at [`/ags/notes/`](/ags/notes/).

## Surfaces

| URL | What it is |
|---|---|
| `/ags/` | the AGS plate: what the system is, and the policy set |
| `/ags/notes/` | the notes navigator: tree, search, reader, tags |
| `/ags/notes/?p=policy/charter.md` | a note (URL-addressable) |
| `/ags/notes/?dir=policy` | a folder view |
| `/ags/notes/?q=@health` | search, including exact `@tag` filters |
| `/ags/policies/<name>.html` | legacy URL → **301** to the matching note |

## Code

```
app/module/ags/
├── server.py          Flask app mounted at /ags/
├── notes_index.py     front matter, tree, plain text, safe path resolution
├── notes/             the corpus (index.md + policy/*.md + assets/)
├── data/              thresholds.json — declared numbers read by the Situation
├── static/            notes.css + notes.js (the navigator)
└── test_ags.py
```

## Policy and the other systems

The Situation (`/api/situation`) qualifies what the systems report against
the numbers declared in `data/thresholds.json`; it does not judge the agent
against prose. The notes corpus is the prose the numbers belong to — read it
at `/ags/notes/`, edit it in the repository.

The navigator is **read-only**: no writes, no database, no background job.
The corpus is declared configuration shipped with the image, so a restart or
redeploy loses nothing and cannot drift from what was committed.

See [`notes.md`](notes.md) for the corpus contract.
