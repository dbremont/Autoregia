# General Scratchpad System

> A **General Scratchpad System (GSS)** is a technical object engineered to
> `hold working pages` — persistent Markdown + LaTeX surfaces on which the
> agent writes whatever is in front of mind right now.

Within the Autoregia Personal Viable System Model (PVSM), GSS is a tool of the
**Agent Toolbox Ecosystem (ATE)**: the working surface the agent opens when a
thought must be written down before it has a home. Its pages are deliberately
the humblest objects in the toolbox — free-form, autosaved, rendered, and
shareable, not a record store:

- **not a record** — durable, retrievable state belongs to
  [MAD](../mad/) (the ship's log);
- **not knowledge** — concepts, episteme, and technique belong to
  [PKS](../pks/);
- **not action** — tasks, commitments, and scheduling belong to
  [AOOS](../../app/module/aoos/);
- **pages on the desk** — a short, flat list of scratchpads, created when
  needed and deleted when done, for transient material that may never earn a
  durable place.

GSS was extracted from AOOS (formerly Component [S]) so that the toolbox owns
the scratch surfaces and the operations system owns operations.

## Status

**Implemented** — a working app at:

    /ate/tool/gss/

A document list (drag to reorder), a title, and a Markdown + LaTeX editor
with **Write / Split / Preview**, document metrics, and per-document share
links (view / edit). CouchDB-backed (`gss` DB), seeded from `data/pads.json`.

## Model

A scratchpad is a document with a title and one Markdown `body`. Documents are
listed by last update, opened one at a time, and addressed by URL hash
(`/ate/tool/gss/#PAD-…`).

| Field | Description | Example |
| --- | --- | --- |
| **Id** | Document identifier (`PAD-` + 8 hex chars). The first page keeps `PAD-SCRATCHPAD`. | `PAD-7BB5735B` |
| **Title** | Human label. Derived from the first `#` heading until renamed by hand. | `"Working note"` |
| **Body** | The page — GitHub-flavored Markdown (headings, lists, checkboxes, `code`, links, quotes) with LaTeX math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`, rendered by KaTeX). | `"# Today\n- [ ] draft PR"` |
| **Order** | Manual position in the sidebar, set by drag-and-drop (0 = top). Autosaves never reorder. | `0`, `1`, `2` |
| **Shares** | Active share grants for *this page* — permissioned links (`view` read-only, `edit`). | `[{"token", "permission", "created_at"}]` |
| **Created / Updated At** | Provenance timestamps; `updated_at` orders the list. | ISO 8601. |

> Titles are a convenience, not a filing system. There are no folders, tags,
> or hierarchy: at most a handful of pages, ordered by recency and deleted when
> they no longer earn a place.

**Migration.** A pre-list deployment stored one document `GSS-SCRATCHPAD`; on
first boot GSS moves it to `PAD-SCRATCHPAD` (body, shares, and timestamps
intact) and deletes the old id.

## Functionality

- **Guide** — `docs.html` explains documents, drag-reordering, the editor,
  sharing, and where GSS ends and MAD/PKS/AOOS begin.
- **Document list** — the sidebar lists pages in a manual order with word
  count; **drag a row** (or `Alt+↑/↓`) to reorder, and the order is saved;
  **New page** creates a blank one at the top; delete removes the current page
  (the last page is never lost — an empty default is recreated).
- **Editor** — Write, Split (side-by-side), and Preview modes; formatting
  toolbar (bold, italic, code, headings, list, quote, link, equation);
  `Ctrl/Cmd+B` / `Ctrl/Cmd+I` / `Ctrl/Cmd+S`.
- **Vim mode** — an optional modal layer (toggle in the toolbar, remembered
  per browser): normal/insert/visual (`v`, `V`), `hjkl w b e 0 ^ $ gg G`,
  `i I a A o O`, `x X dd dw D yy p P`, visual `d x y c o`, `u` / `Ctrl+r`,
  and counts.
- **Autosave** — debounced server save; the header shows `Saved` /
  `Unsaved changes` / `Saving…`, and the footer carries character and line
  counts.
- **Metrics** — words, characters, lines, and reading time (220 wpm), created
  and updated stamps.
- **Share by link** — permissioned URLs scoped to one page: a **view** link
  renders read-only, an **edit** link may update the body. Links are
  token-scoped (unguessable), listable, and revocable, and serve a standalone
  public page at `/share/<token>`.
- **Focus mode** — collapses the sidebar and metrics rail.
- **Persist** — every page is server-backed; the legacy `/api/scratch`
  singleton endpoints remain as aliases for old clients and links.

> GSS is deliberately *not* a record store. Anything that must be tracked,
> scheduled, or audited is lifted by hand into the system that owns it — a MAD
> record, a PKS note, or an AOOS action construct.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/pads` | List documents (id, title, timestamps, word count, share count). |
| `POST /api/pads` | Create a blank document (`{title?, body?}`). |
| `GET /api/pads/<id>` | Retrieve one document. |
| `PUT /api/pads/<id>` | Update `{body?, title?}`; derived title when omitted. |
| `DELETE /api/pads/<id>` | Delete a document (recreates a default if it was the last). |
| `PUT /api/pads/order` | Persist the sidebar order (`{ids: [...]}`, every pad once). |
| `POST /api/pads/<id>/share` | Create a share link (`{permission: view\|edit}`). |
| `GET /api/pads/<id>/shares` | List that document's active grants. |
| `DELETE /api/pads/<id>/share/<token>` | Revoke a share link. |
| `GET /api/shared/<token>` | Public read via share token (title, body, permission). |
| `PUT /api/shared/<token>` | Public edit via share token (edit grants only; `403` for view). |
| `GET /share/<token>` | Public share page (standalone HTML). |
| `GET/PUT /api/scratch` | Legacy alias for the default document. |
| `GET/PUT /api/scratch/shared/<token>` | Legacy alias for the public token surface. |

## Implementation

    app/module/ate/tool/gss/
    ├── server.py          # Flask app: document list, shares, migration
    ├── data/pads.json     # seed documents
    ├── static/index.html  # workspace: list, title, editor, rail
    ├── static/docs.html   # the in-tool guide (reordering, shortcuts, shares)
    ├── static/share.html  # public share page
    ├── static/css/gss.css # workspace layout + editor + share page
    ├── static/js/gss.js   # list, drag-reorder, editor, metrics, shares
    ├── static/js/icons.js # thin alias over /ui/js/icons.js
    └── test_gss.py        # document list + share lifecycle tests

Shared layer: `/ui/js/md.js` (renderer), `/ui/vendor/katex/` (math),
`/ui/js/ui.js` (toast, confirm), `/ui/css/*` (tokens, shell, components).
