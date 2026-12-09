# General Scratchpad System

> A **General Scratchpad System (GSS)** is a technical object engineered to
> `hold one working page` — the persistent Markdown + LaTeX surface on which the
> agent writes whatever is in front of mind right now.

Within the Autoregia Personal Viable System Model (PVSM), GSS is a tool of the
**Agent Toolbox Ecosystem (ATE)**: the working surface the agent opens when a
thought must be written down before it has a home. It is deliberately the
humblest object in the toolbox — one page, not a collection, and not a record
store:

- **not a record** — durable, retrievable state belongs to
  [MAD](../mad/) (the ship's log);
- **not knowledge** — concepts, episteme, and technique belong to
  [PKS](../pks/);
- **not action** — tasks, commitments, and scheduling belong to
  [AOOS](../../app/module/aoos/);
- **a page on the desk** — free-form, autosaved, rendered, and shareable, for
  the transient material that may never earn a durable place.

GSS was extracted from AOOS (formerly Component [S]) so that the toolbox owns
the scratch surface and the operations system owns operations.

## Status

**Implemented** — a WOS-style working app at:

    /ate/tool/gss/

One singleton document, edit ↔ preview (rendered Markdown with KaTeX math),
autosave, and permissioned share links (view / edit) at
`/ate/tool/gss/share/<token>`. CouchDB-backed (`gss` DB) and seeded from
`data/scratch.json`.

## Model

The document is a **singleton** (fixed id `GSS-SCRATCHPAD`). Its content is one
Markdown `body`; there are no notes, tags, or statuses.

| Field | Description | Example |
| --- | --- | --- |
| **Id** | Fixed singleton identifier. | `GSS-SCRATCHPAD`. |
| **Body** | The document — GitHub-flavored Markdown (headings, lists, checkboxes, `code`, links, quotes) with LaTeX math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`, rendered by KaTeX). The only content field. | `"# Today\n- [ ] draft PR\nThe area is $A=\\pi r^2$."` |
| **Shares** | Active share grants — permissioned links onto the document (`view` read-only, or `edit`). Empty by default. | `[{"token", "permission", "created_at"}]` |
| **Created / Updated At** | Provenance timestamps. | ISO 8601. |

## Functionality

- **Edit** — author the document as Markdown + LaTeX in a plain editor
  (autosaved; `Ctrl/Cmd+S` saves immediately).
- **Preview** — toggle to the rendered Markdown with typeset math (KaTeX).
- **Share by link** — mint a permissioned URL: a **view** link renders the
  document read-only; an **edit** link lets the holder update it. Links are
  token-scoped (unguessable), listable, and revocable.
- **Persist** — one document, server-backed (`GET` / `PUT` on the singleton);
  it survives reloads.

> GSS is deliberately *not* a record store. Anything that must be tracked,
> scheduled, or audited is lifted by hand into the system that owns it — a MAD
> record, a PKS note, or an AOOS action construct.

## API

| Endpoint | Description |
| --- | --- |
| `GET /api/scratch` | Retrieve the singleton document (Markdown + LaTeX). |
| `PUT /api/scratch` | Update the document body (`{body}`). |
| `POST /api/scratch/share` | Create a share link (`{permission: view\|edit}`). |
| `GET /api/scratch/shares` | List active share grants. |
| `DELETE /api/scratch/share/<token>` | Revoke a share link. |
| `GET /api/scratch/shared/<token>` | Public read via share token (body + permission). |
| `PUT /api/scratch/shared/<token>` | Public edit via share token (edit grants only; `403` for view). |
| `GET /share/<token>` | Public share page (standalone HTML). |

## Implementation

    app/module/ate/tool/gss/
    ├── server.py          # Flask app: singleton + share lifecycle
    ├── data/scratch.json  # seed document
    ├── static/index.html  # the app plate
    ├── static/share.html  # public share page
    ├── static/css/gss.css # working surface + share panel + share page
    ├── static/js/gss.js   # editor, preview, autosave, share links
    ├── static/js/icons.js # thin alias over /ui/js/icons.js
    └── test_gss.py        # singleton + share lifecycle tests

Shared layer: `/ui/js/md.js` (renderer), `/ui/vendor/katex/` (math),
`/ui/js/ui.js` (toast, confirm), `/ui/css/*` (tokens, shell, components).
