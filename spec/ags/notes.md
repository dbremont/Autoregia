# AGS Notes — corpus and navigator contract

> The policy corpus is the AGS's written standard. It is markdown, tagged in
> front matter, versioned with the repository, and served read-only at
> `/ags/notes/`.

## Content model

Files live under `app/module/ags/notes/` (`AGS_NOTES_DIR` overrides the root).
The title is the first `#` heading; the path is the address.

```markdown
---
tags: [policy, health]
summary: How the body and energy are stewarded.
order: 4
keywords: [sleep, movement, nutrition, recovery]
---
# Health Policy
```

| Field | Required | Meaning |
|---|---|---|
| `tags` | yes | Facet tags, lowercase kebab-case. The first tag is the corpus tag (`policy`, `notes`); `apex` marks the charter. |
| `summary` | no | One-line reading shown under the title and used in search. |
| `order` | no | Position among siblings; unnumbered notes sort last. |
| `keywords` | no | Search words that are not facet tags (the old `pp-tags` metadata). |

Conventions:

- lowercase kebab-case file and directory names;
- one topic per file; folders group a shelf, not a version;
- front matter tags are the only facet vocabulary — do not add a tag that no
  other note shares without meaning to;
- images live in `notes/assets/` and are referenced as `assets/<file>`;
- note-to-note links should be relative (`charter.md`, `../policy/values.md`)
  or absolute (`/ags/notes/?p=policy/values.md`); the navigator resolves both.

The first H1 is removed from the rendered body (the reader header owns the
title) and the heading outline is computed from the stripped body, so the
TOC anchors line up with the shared renderer's `h-<n>` ids.

## Routes

| Route | Behaviour |
|---|---|
| `GET /ags/notes/` | the navigator shell; `?p`, `?dir`, `?q` are the whole state |
| `GET /ags/notes/raw/<path>` | the `.md` source as `text/markdown`; `.md` only |
| `GET /ags/notes/api/index` | index JSON (tree, tags, metadata, plain text), rebuilt when a file's mtime/size changes |
| `GET /ags/notes/assets/<path>` | images only (`png jpg jpeg webp svg gif`) |
| `GET /ags/policies/<name>.html` | 301 to `/ags/notes/?p=policy/<name>.md` |
| `GET /ags/policies/` | 301 to `/ags/notes/?dir=policy` |

Bare `/ags/notes` 301s to `/ags/notes/`. There is no write route.

## Search

Client-side over the index. Ranking is title > headings > tags/keywords >
summary > body. `@tag` tokens are exact, case-insensitive **AND** filters; the
remaining words are free text and must all match. The query is a deep link
(`?q=`), and tag chips anywhere in the UI open the same search.

## Safety and continuity

- Paths are resolved server-side; `..`, hidden segments, reserved segments
  (`assets api raw static`), symlinks escaping the root, and every non-`.md`
  extension are refused.
- Markdown is rendered by `/ui/js/md.js`: escape-then-render, URL
  whitelisting, no raw HTML.
- No database, no writes, no background worker. A missing corpus renders an
  empty state rather than failing the mount.

## Adding a note

1. Create the markdown file with front matter and a `# Title`.
2. Add it to the shelf that owns its topic.
3. Run `env/bin/python -m pytest app/module/ags/test_ags.py` (the tests check
   tags, reachability and that every relative link resolves).
4. Deploy; the index picks the file up on the next request. No build step.

## Provenance

The seven policy notes were converted once from the standalone policy HTML
pages by `app/support/tools/ags_policies_to_md.py`. The converter lifts
`pp-title/summary/domain/tags` into front matter, rewrites legacy links to the
navigator, and refuses to write unless the converted note carries the same
word stream as the source page. It remains in the repository so the
transformation can be re-audited.
