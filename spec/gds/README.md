# General Document System

> A **General Document System (GDS)** is a technical object engineered to
> `hold working documents` — persistent Markdown + LaTeX files attached to
> the work that needs them.

Within the Autoregia Personal Viable System Model (PVSM), GDS is a tool of the
**Agent Toolbox Ecosystem (ATE)**: the document surface for work items. It is
deliberately smaller than GSS:

- **not a scratchpad** — quick, transient notes belong to
  [GSS](../gss/README.md);
- **not a record or knowledge store** — durable records and knowledge belong to
  MAD and PKS;
- **working documents** — a flat list of Markdown + LaTeX documents, created
  when needed and linked to AOOS actions.

## Status

**Implemented** — a working app at:

    /ate/tool/gds/

A document list, title, and a Markdown + LaTeX editor with **Write / Split /
Preview**, a formatting toolbar, and debounced REST autosave. There is no
GSS-style details rail, share links, checkpoints, vim mode, or CRDT layer;
the shared shell minimap and command palette remain.

CouchDB-backed (`gds` DB), documents `DOC-*`, no seed.

## Model

| Field | Description | Example |
| --- | --- | --- |
| **Id** | Document identifier (`DOC-` + 8 hex chars). | `DOC-7BB5735B` |
| **Title** | Human label. Derived from the first `#` heading until renamed by hand. | `"Brief"` |
| **Body** | GitHub-flavored Markdown with LaTeX math (`$...$`, `$$...$$`), rendered by `/ui/js/md.js` + KaTeX. | `"# Brief\n\n..."` |
| **Created / Updated At** | Provenance timestamps; the list sorts by last update. | ISO 8601 |

Documents are opened by URL hash (`/ate/tool/gds/#DOC-…`). The list is flat:
no folders, tags, or hierarchy.

## API

Paths below are relative to `/ate/tool/gds/`.

| Endpoint | Description |
| --- | --- |
| `GET /api/gds/documents` | List document summaries (`id`, `title`, `words`, timestamps), newest updated first. |
| `POST /api/gds/documents` | Create `{title?, body?}` → `201` with the document. Empty title derives from the body H1. |
| `GET /api/gds/documents/<id>` | Retrieve one document. |
| `PUT /api/gds/documents/<id>` | Update `{title?, body?}`; bumps `updated_at`. |
| `DELETE /api/gds/documents/<id>` | Delete one document. |

Autosave is last-write-wins REST; the editor debounces PUTs and flushes on
page hide. There is no live session or CRDT merge path.

## AOOS integration

AOOS actions reference GDS documents by id in `document_ids`. AOOS owns the
link; GDS owns title and content. An action's detail page lists attached
documents, lets the user create a new GDS document or link an existing one,
and opens documents in GDS. If GDS is unavailable or a document was deleted,
the action still loads and shows the reference as unavailable with an unlink
action. Deleting a GDS document never cascades into AOOS.

## Implementation

    app/module/ate/tool/gds/
    ├── server.py          # Flask app: document CRUD + static
    ├── test_gds.py        # API and static tests
    └── static/
        ├── index.html     # document list + editor workspace
        ├── css/gds.css    # editor layout and Markdown preview styles
        └── js/
            ├── gds.js             # list, editor, autosave, modes
            ├── command-palette.js # Cmd/Ctrl+K commands
            └── icons.js           # thin adapter over /ui/js/icons.js
