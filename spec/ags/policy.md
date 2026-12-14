# AGS Policy — corpus and reader contract

> The policy corpus is the AGS's written standard. It is markdown, tagged in
> front matter, versioned with the repository, and served read-only as a small
> library: a paginated note-card index at `/ags/` and one chapter per note at
> `/ags/policy/<slug>`.

## Content model

Files live under `app/module/ags/notes/` (`AGS_NOTES_DIR` overrides the root).
The title is the first `#` heading; the filename stem is the chapter slug.

```markdown
---
tags: [policy, health]
summary: How the body and energy are stewarded.
order: 4
group: domain
keywords: [sleep, movement, nutrition, recovery]
---
# Health Policy
```

| Field | Required | Meaning |
|---|---|---|
| `tags` | yes | Facet tags, lowercase kebab-case. The first tag is the corpus tag (`policy`); `apex` marks the charter. |
| `summary` | no | One-line reading shown on the index card and chapter header. |
| `order` | no | Position in the reading sequence and the previous/next pager. |
| `group` | no | Editorial group: `constitution` or `domain`. Defaults by order for older notes. |
| `keywords` | no | Search words retained in the index (not displayed). |

Conventions:

- lowercase kebab-case file names; the slug is the filename stem;
- one topic per file; the editorial groups live in front matter, not folders;
- front matter tags are the only facet vocabulary — do not add a tag that no
  other note shares without meaning to;
- images live in `notes/assets/` and are referenced as `assets/<file>`;
- note-to-note links are absolute chapter URLs (`/ags/policy/values`), so the
  same link works on the index, the chapter, and the source view.

The first H1 is removed from the rendered body (the chapter header owns the
title) and the heading outline is computed from the stripped body, so the TOC
anchors line up with the shared renderer's `h-<n>` ids.

## Routes

| Route | Behaviour |
|---|---|
| `GET /ags/` | the note-card index; rows fit the viewport (minimum one) |
| `GET /ags/?q=…` | search title, summary, tags, keywords, and body; `@tag` filters |
| `GET /ags/policy/<slug>` | the chapter shell; the markdown body is rendered client-side |
| `GET /ags/policy/<slug>/source` | the `.md` source as `text/markdown`; `.md` only |
| `GET /ags/api/index` | index JSON (metadata, groups, plain text), rebuilt when a file's mtime/size changes |
| `GET /ags/assets/<path>` | images only (`png jpg jpeg webp svg gif`) |
| `GET /ags/policies/<name>.html` | 301 to `/ags/policy/<name>` |
| `GET /ags/policies/` | 301 to `/ags/` |
| `GET /ags/notes/…` | 301 to the canonical chapter or index |

There is no write route. `/ags/notes` and query-string note addresses are
legacy redirects only.

## Reader

- The index page is server-rendered with every card. Each policy is a card
  with a note icon, title, and one-line summary, four across on desktop. The
  browser measures the grid and footer, keeps at least one full row, and
  paginates the rest. No group headings, counts, status badges, or duplicate
  “browse all” links. Without JavaScript every card is visible and the pager
  stays hidden. The `group` front matter is retained for the chapter eyebrow.
- Search is a GET form under the masthead, not in the navbar. All free-text
  terms must occur in title, summary, tags, keywords, or body; `@health` is a
  tag filter. Results are ranked (title > tags > summary > keywords > body),
  matching terms are marked in gold, the card shows a body snippet when the
  body matched, and the result count has a `Clear search` action. The query is
  in the URL, so a search result is addressable and works without JavaScript.
- The chapter page is a standalone document: contextual navbar, breadcrumb,
  title, summary, facet tags, TOC, body, previous/next pager, and a colophon
  footer with `About` and `Docs`. The raw source endpoint remains at
  `/ags/policy/<slug>/source` for provenance.
- Markdown is rendered by `/ui/js/md.js`: escape-then-render, URL whitelisting,
  no raw HTML. Internal chapter links stay in the tab; external links keep the
  new-tab marker.
- The TOC is a sticky right rail on wide screens and a collapsed `<details>`
  on narrow screens. Print hides the chrome and prints the chapter cleanly.
- No tree, folder view, file paths, word count, or raw `.md` link in the
  reading chrome. Search uses `@tag` only as a query shorthand, not as a tag
  vocabulary on the cards.

## Safety and continuity

- Paths are resolved server-side; `..`, hidden segments, reserved segments
  (`assets api raw static`), symlinks escaping the root, and every non-`.md`
  extension are refused.
- No database, no writes, no background worker. A missing corpus renders the
  policy 404 or an empty index state rather than failing the mount.
- The chapter body is generated from the same front matter as the index, so
  there is one summary and one order per document.

## Adding a chapter

1. Create the markdown file with front matter and a `# Title`.
2. Set `order` and `group` (`constitution` or `domain`).
3. Add absolute `/ags/policy/<slug>` links to related chapters.
4. Run `env/bin/python -m pytest app/module/ags/test_ags.py` (the tests check
   tags, reachability, groups, the pager, and that every policy link resolves).
5. Deploy; the index picks the file up on the next request. No build step.

## Provenance

The seven policy notes were converted once from the standalone policy HTML
pages by `app/support/tools/ags_policies_to_md.py`. The converter lifts
`pp-title/summary/domain/tags` into front matter, rewrites legacy links to
chapter URLs, and refuses to write unless the converted note carries the same
word stream as the source page. It remains in the repository so the
transformation can be re-audited.
