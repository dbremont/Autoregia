# Agency Grounding System (AGS)

> AGS grounds the agent in one coherent stance: it binds the **World
> boundary**, the **Self Model**, and **Policy** into a single structure —
> who the agent is, where it stands, and what it may commit to — and checks
> over-allocation, constraint violation, and value drift.

**Status.** The grounding engine is still a model (see
[`spec/about.md`](../about.md) and the Element Set on `/about.html`). What is
implemented is the **policy corpus**, presented at [`/ags/`](/ags/) as a
small library: a note-card index with viewport-fit pagination, and one
standalone chapter per document at `/ags/policy/<slug>`. Policy is the
document type implemented today; the system itself is broader than the corpus.

## Surfaces

| URL | What it is |
|---|---|
| `/ags/` | the AGS index: policy note cards (icon, title, summary), four across |
| `/ags/?q=…` | search title, summary, tags, and body; `@tag` filters; gold marks |
| `/ags/policy/<slug>` | a policy chapter (standalone document) |
| `/ags/policy/<slug>/source` | the chapter's markdown source, `text/markdown` |
| `/ags/api/index` | index JSON (metadata, groups, plain text) |
| `/ags/policies/<name>.html` | legacy URL → **301** to the matching chapter |
| `/ags/notes/…` | legacy URL → **301** to the chapter or the AGS index |

There is no tree or folder view. Search is one form under the masthead:
title, summary, tags, and body text, with `@tag` filters and gold term marks.
The index is the only browse surface; it measures the viewport and shows as
many rows as fit (at least one), paginating the rest in the browser. Chapters
are ordinary pages with a previous/next pager.

The chrome is AGS-led: the Autoregia mark and the `AGS` context sit in the
navbar (no right-side global links), and the footer holds the Autoregia
wordmark with `About` and `Docs` on the right. Autoregia is a footer wordmark,
not a navbar label.

## Code

```
app/module/ags/
├── server.py          Flask app mounted at /ags/
├── notes_index.py     front matter, slugs, groups, plain text, safe paths
├── index.html         the note-card index template (Jinja, every card)
├── chapter.html       the chapter shell (header, TOC, pager, footer)
├── 404.html           a policy 404
├── notes/             the corpus (policy/*.md + assets/)
├── data/              thresholds.json — declared numbers read by the Situation
├── static/
│   ├── css/policy.css the AGS chrome + note-index + reader layer
│   ├── js/index.js    viewport-fit pagination for the note index
│   ├── js/search.js   `/` focuses the masthead search field
│   └── js/chapter.js  renders one chapter's markdown and TOC
└── test_ags.py
```

## Policy and the other systems

The Situation (`/api/situation`) qualifies what the systems report against
the numbers declared in `data/thresholds.json`; it does not judge the agent
against prose. The policy corpus is the prose the numbers belong to — read it
at `/ags/`, edit it in the repository.

The surface is **read-only**: no writes, no database, no background job. The
corpus is declared configuration shipped with the image, so a restart or
redeploy loses nothing and cannot drift from what was committed.

See [`policy.md`](policy.md) for the corpus and reader contract.
