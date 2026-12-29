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
with **Write / Split / Preview**, document metrics, manual named checkpoints,
and per-document share links (view / edit). Editing is live: the body is a
Yjs CRDT replicated across open tabs and share pages over SSE + HTTP.
CouchDB-backed (`gss` DB), seeded from `data/pads.json`.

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
| **CRDT state** | Server-side Yjs snapshot (`crdt_state`), snapshot sequence (`crdt_snap_seq`), and latest sequence (`crdt_seq`). `body` is materialized from the room for REST readers. | base64 Yjs update |

> Titles are a convenience, not a filing system. There are no folders, tags,
> or hierarchy: at most a handful of pages, ordered by recency and deleted when
> they no longer earn a place.

**Live body model.** The body is a single `Y.Text` in a `pycrdt` room on the
server (the authoritative replica). Clients hold the same Yjs document, send
base64 Yjs updates over HTTP `POST .../ops`, and receive them on the session's
SSE stream. Concurrent edits merge without overwriting each other; the server
serializes pad writes, appends each update as an op document
(`GSSOP-<pad-id>-<seq:08d>`), and snapshots the room back onto the pad
document every 200 ops. Metadata (`title`, `order`, `shares`, `updated_at`)
stays server-authoritative and is broadcast alongside updates. A pre-CRDT pad
is snapshotted lazily from its stored `body` on first touch; existing share
tokens and timestamps survive. `PUT .../notes/<id>` with a plain `{body}` is
still supported and is diffed into a Yjs update.

**Migration.** A pre-list deployment stored one document `GSS-SCRATCHPAD`; on
first boot GSS moves it to `PAD-SCRATCHPAD` (body, shares, and timestamps
intact) and deletes the old id.

**Checkpoints.** A checkpoint is an explicitly named, immutable snapshot of
one page's `title` and Markdown `body`. Checkpoints are **manual only**:
creating/editing a page, saving it, sharing it, or restoring a checkpoint
never creates one; only an explicit *Save checkpoint* does. Each checkpoint
is a plain side document in the same `gss` DB
(`GSSCHK-<pad-id>-<seq:06d>`) with `pad_id`, `seq`, `name`, `title`, `body`,
`words`, and `created_at` — no CRDT state and no dependency on the op log,
rooms, or open clients. The database is the only source of truth: list, read,
restore, and delete are CouchDB reads/writes. Restoring replaces the current
title and body through the existing write path (so the live room and open
clients stay consistent) and leaves the checkpoint untouched; it does not
snapshot the replaced content first. Deleting a checkpoint removes that side
document; deleting the page cascades all of its checkpoints.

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
- **Live collaboration** — every open workspace tab and share page for a pad
  stays in sync. Local edits are diffed into Yjs updates, batched for a moment,
  and sent while the header shows `Saved` / `Unsaved changes` / `Saving…`;
  remote updates merge into the editor and sidebar title without reloading.
  Vim undo/redo uses `Y.UndoManager` so it only reverses local edits.
- **Metrics** — words, characters, lines, and reading time (220 wpm), created
  and updated stamps.
- **Checkpoints** — the bookmark action in the header opens a dialog to save
  the current saved page under a name, preview a saved checkpoint, restore it
  (with an explicit warning that the current page is not saved automatically),
  or delete it. The list shows name, save time, and word count.
- **Share by link** — permissioned URLs scoped to one page: a **view** link
  renders read-only and follows live updates, an **edit** link may update the
  body and collaborates live. Links are token-scoped (unguessable), listable,
  and revocable; revocation closes the open stream immediately. Share pages
  live at `/ate/tool/gss/share/<token>`.
- **Focus mode** — collapses the sidebar and metrics rail.
- **Persist** — every page is server-backed in CouchDB. The canonical API
  lives under `/api/gss/` (i.e. `/ate/tool/gss/api/gss/...`); the legacy
  `/api/pads`, `/api/shared` and `/api/scratch` paths remain as aliases for
  old clients and links.

> GSS is deliberately *not* a record store. Anything that must be tracked,
> scheduled, or audited is lifted by hand into the system that owns it — a MAD
> record, a PKS note, or an AOOS action construct.

## API

Canonical paths below are shown relative to the mount
(`/ate/tool/gss`), so `/api/gss/notes` is served at
`/ate/tool/gss/api/gss/notes`. The pre-namespace paths (`/api/pads…`,
`/api/shared/…`, `/api/scratch…`, `/share/<token>`) remain aliases.

| Endpoint | Description |
| --- | --- |
| `GET /api/gss/notes` | List documents (id, title, timestamps, word count, share count). |
| `POST /api/gss/notes` | Create a blank document (`{title?, body?}`). |
| `GET /api/gss/notes/<id>` | Retrieve one document (materialized `body`, CRDT seq fields; internal `crdt_state` is omitted). |
| `PUT /api/gss/notes/<id>` | Update `{body?, title?}`; body changes are diffed into the CRDT. |
| `DELETE /api/gss/notes/<id>` | Delete a document (recreates a default if it was the last). |
| `PUT /api/gss/notes/order` | Persist the sidebar order (`{ids: [...]}`, every pad once). |
| `GET /api/gss/notes/<id>/events` | SSE session: `sync` snapshot, `update`, metadata/pad-list events. |
| `POST /api/gss/notes/<id>/ops` | Submit a Yjs update (`{update: base64}`); merges and broadcasts it. |
| `GET /api/gss/notes/<id>/checkpoints` | List manual checkpoints, newest first (id, seq, name, title, words, created_at; snapshots omitted). |
| `POST /api/gss/notes/<id>/checkpoints` | Save a named snapshot of the current persisted title/body (`{name}` required). |
| `GET /api/gss/notes/<id>/checkpoints/<seq>` | Retrieve one checkpoint with its full `title` and `body`. |
| `DELETE /api/gss/notes/<id>/checkpoints/<seq>` | Delete one checkpoint. |
| `POST /api/gss/notes/<id>/checkpoints/<seq>/restore` | Replace the current title/body with the checkpoint; checkpoints are not modified. |
| `POST /api/gss/notes/<id>/share` | Create a share link (`{permission: view\|edit}`). |
| `GET /api/gss/notes/<id>/shares` | List that document's active grants. |
| `DELETE /api/gss/notes/<id>/share/<token>` | Revoke a share link (broadcasts `revoked`). |
| `GET /api/gss/shared/<token>` | Public read via share token (title, body, permission). |
| `PUT /api/gss/shared/<token>` | Public edit via share token (edit grants only; `403` for view). |
| `GET /api/gss/shared/<token>/events` | Token-scoped SSE session for the share page. |
| `POST /api/gss/shared/<token>/ops` | Token-scoped Yjs update (edit grants only). |
| `GET /api/gss/events` | Global SSE stream (pad-list snapshot and events). |
| `GET /share/<token>` | Public share page (standalone HTML). |

## Implementation

    app/module/ate/tool/gss/
    ├── server.py          # Flask app: notes, CRDT rooms, SSE/ops, checkpoints, shares
    ├── sync.py            # pycrdt Room, SSE Broker, update encoding
    ├── data/pads.json     # seed documents
    ├── static/index.html  # workspace: list, title, editor, rail
    ├── static/docs.html   # the in-tool guide (reordering, shortcuts, checkpoints, shares)
    ├── static/share.html  # public share page (live view/edit)
    ├── static/css/gss.css # workspace layout + editor + checkpoint modal + share page
    ├── static/js/gss.js   # list, drag-reorder, editor, metrics, checkpoints, shares
    ├── static/js/live.js  # browser Yjs session: SSE down, ops up
    ├── static/js/icons.js # thin alias over /ui/js/icons.js
    └── test_gss.py        # API, CRDT merge, checkpoints, persistence and share tests

Shared layer: `/ui/js/md.js` (renderer), `/ui/vendor/katex/` (math),
`/ui/vendor/yjs/yjs.min.js` (CRDT client), `/ui/js/ui.js` (toast, confirm),
`/ui/css/*` (tokens, shell, components).
