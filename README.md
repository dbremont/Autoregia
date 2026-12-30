# Autoregia

> Autoregia is a self-management system — a **Personal Viable System Model (PVSM)**.

> Self-management is the praxis of constructing and sustaining an agential hierarchy—perception, ideation, goal formation, action, and reflection—so that operative processes evolve from implicit, unexamined routines into explicit, intelligible, and systematically steerable structures.

> A self-management system is a recursive regulatory architecture through which an individual monitors, organizes, and steers their perceptual, cognitive, and behavioral processes, converting implicit routines into explicit and adaptively controlled operations.

Autoregia decomposes self-management into a set of cooperating systems, each mapped to a level of the Viable System Model. Some systems are materialized as dedicated tools developed in this workspace; others are satisfied by existing tools or documents.

> **Start here:** [`app/index.html`](app/index.html) — the project landing page.

---

## Repository Layout

```
Autoregia/
├── README.md            # this document (about)
├── design.md            # front page for the design system (rules live in spec/ui.spec)
├── log.md         # decision & design log
├── spec/                # conceptual specifications of every sub-system
│   ├── ui.spec          # normative UI spec (policy register §14, voice §15)
│   ├── ui.policy.json   # machine-checkable UI policy (contrast, icons, breakpoints)
│   └── ui.tokens.json   # generated W3C-style token export
├── projects/            # external projects as git submodules
│   └── fin-research/    # Market Research site — converted to /ui/ and
│                        #   mounted read-only at /ate/tool/market-research/
├── ops/
│   ├── cluster/         # cluster Compose stack (app, CouchDB, optional nodes)
│   ├── nitter/          # private X/Twitter mirror
│   └── redlib/          # private Reddit mirror
├── img/                 # images (control-loop diagrams, …)
├── requirements.txt     # root application dependencies
├── Dockerfile           # application image
├── Dockerfile.ctes-runtime # CTES heavy runtime image
├── Makefile             # build, cluster and per-part deploy targets
└── app/                 # the application
    ├── app.py           # unified server — mounts every module under /<prefix>/
    ├── index.html       # project landing / index page
    ├── about.html       # the system described in full
    ├── docs.html        # documentation plate
    ├── module/          # all materialized sub-systems
    │   ├── ags/         # Agency Grounding System — grounding index + chapter reader
    │   │   ├── server.py      # AGS index, /policy/ chapters, corpus API, legacy 301s
    │   │   ├── notes_index.py # front matter, slugs, groups, search text, safe paths
    │   │   ├── index.html     # paginated note-card index
    │   │   ├── chapter.html   # one chapter (header, TOC, pager, footer)
    │   │   ├── notes/         # the corpus (policy/*.md + assets/)
    │   │   ├── data/thresholds.json  # declared numbers read by the Situation
    │   │   ├── static/        # ags.css + chapter.js
    │   │   └── test_ags.py
    │   ├── pks/         # Personal Knowledge System — landing plate, Lebrija trainer,
    │   │                #   Naturgnosis Index (universal snapshot + node overlay)
    │   │   ├── server.py
    │   │   ├── static/index.html      # landing plate
    │   │   ├── static/naturgnosis/    # one universal space (5 graph spaces, 16,165 nodes)
    │   │   ├── learn/lebrija/         # Spanish norma-culta trainer
    │   │   ├── data/                  # committed Naturgnosis snapshot + layout
    │   │   ├── bin/snapshot_naturgnosis.py
    │   │   └── test_pks.py
    │   ├── mad/         # Memory Aid System (MAD) — formerly PBS
    │   │   ├── server.py
    │   │   ├── requirements.txt
    │   │   ├── bin/purge_operational_fields.py
    │   │   ├── data/
    │   │   └── static/
    │   ├── pkts/        # Personal Keyword Tracking System
    │   ├── pwts/        # Personal Workstation Tracking System
    │   ├── wos/        # World Observation System
    │   │   ├── README.md
    │   │   ├── server.py    # Flask API + CouchDB persistence
    │   │   ├── poll_gen.py  # poll-task generator (CSS WosPollGen)
    │   │   ├── analytics.py # sense-making aggregations
    │   │   ├── clustering.py# semantic clustering (embeddings / lexical)
    │   │   ├── config/seed.json  # the watched sources (poll specs)
    │   │   ├── sources/     # Nitter/X, Hacker News, Lobsters, Reddit, Mastodon, GDELT, papers
    │   │   ├── data/
    │   │   ├── static/
    │   │   └── test_wos.py
    │   ├── ate/         # Agent Toolbox Ecosystem — hosts tools under tool/
    │   │   ├── server.py    # toolbox registry + /ate/tool/<id>/ mounting
    │   │   └── tool/       # tools mounted at /ate/tool/<id>/
    │   │       ├── ctes/  #   Computation Task Execution System (WOS-style shell: handle register, task specs, runs, audit)
    │   │       ├── sopcs/ #   Standard Operating Procedure Catalog System (markdown SOPs, full-text + semantic search, figures as CouchDB attachments)
    │   │       ├── gss/   #   General Scratchpad System (markdown + LaTeX scratchpads, live CRDT editing, per-page share links)
    │   │       ├── gds/   #   General Document System (markdown + LaTeX work-item documents, plain autosave, AOOS action links)
    │   │       ├── gcal/  #   General Connector Abstraction Layer (wave 1 live: 6 connectors, lifecycle, gateway)
    │   │       ├── acms/ #   Cluster monitor: declared nodes (autoregia, couchdb, redis, nitter + its redis, redlib) — Docker state + service checks, root-cause incidents
    │   │       └── sarl/  #   Sistema Asistencia de Revisión Lingüística (WOS-style shell: text edition tasks, rule packs, glossaries, phrase catalog, audit)
    │   ├── acsms/       # Agent Capability Self Management System
    │   │   ├── README.md
    │   │   ├── server.py       # Flask API + CouchDB persistence (skills, practice self-reports, paths, tracking)
    │   │   ├── data/           # seed skills + paths (applies only when the DB is empty)
    │   │   ├── static/         # WOS-style shell: dashboard, catalog + rail, skill detail, paths
    │   │   └── test_acsms.py
    │   └── ...          # gis, aoos, loop, pwos
    └── support/         # everything that supports the modules
        ├── storage/     # shared CouchDB document store (Store)
        ├── shared/      # shared Python package (focus_watcher, …)
        ├── tools/       # repo tooling (asset prefixing)
        └── bin/         # standalone utility scripts
```

---

## Deployment

The deployment unit is the declared cluster, not the Flask process alone:

```sh
make deploy-cluster     # whole cluster: app + CouchDB + optional nodes
make deploy-autoregia   # app only; CouchDB must already exist
make deploy-couchdb     # CouchDB only
make deploy-nitter      # Nitter + Nitter Redis only
make deploy-redlib      # Redlib only
make deploy-redis       # Redis only
make deploy-worker      # only the CTES queue worker
make deploy-cluster-down
make deploy-autoregia-down
```

`deploy-cluster` owns the whole cluster, including CouchDB, the dedicated CTES
worker and the warm heavy runtime. `deploy-autoregia` never starts, stops or
removes CouchDB: it checks that the external store is reachable and
authenticated, then starts only the app with in-process workers and lexical
WOS fallback. Every other `deploy-<part>` starts only that component. The full
node table, per-part commands and CTES execution model are in
[`spec/cluster.md`](spec/cluster.md).

`make deploy-server` is the production variant: it pulls the GHCR image and
deploys the same cluster. Swarm is not required; it changes runtime
orchestration but does not replace the Dockerfile layer order that keeps the
IVS model cached.

## Formulation

- Information Catalog System: Source, Document
- Agency Grounding System (AGS)
- Note: The dayly - links - papers - etc- should be handdle by the MAD.
- ...

| **Part** | **Description** | **Level (VSM)** | **Implementation** |
| --- | --- | --- | --- |
| **Policy System** | Defines long-term direction, identity, principles, constraints, commitments, and life-policy. | **System 5 – Policy** | Personal Constitution, Core Values Document, Life Strategy Note  (Agency Grounding System (AGS)) |
| **Intelligence System** | Scans environment, synthesizes information, learns, anticipates, and adapts strategies. | **System 4 – Intelligence** | General Index System (GIS),  Research Notes, Learning Pipeline, Annual Review, **Documentation System** |
| **Documentation System** | Stores explicit knowledge, processes, references, and decision records; forms the agent's external memory. | **System 4 – Intelligence** | Notion, Obsidian, Logseq |
| **Control System** | Priority-setting, scheduling, load management, and day-to-day steering of behavior. | **System 3 – Control** | Daily Planner, Weekly Review, Time-Blocking Sheet |
| **Accounting System** | Tracks resource usage (time, money, energy, attention) and monitors constraints. | **System 3 – Audit / Accounting** | Quicken, Time-Tracking Apps, Energy Logs, **MAD**, **PKTS**, **PWTS** |
| **Audit System** | Performs diagnostic checks, detects deviations, evaluates performance, and ensures compliance with standards. | **System 3 – Audit** | Monthly Review Template, Error Logs, KPIs |
| **Task Management Assistance System** (Agential Operating Management System) | Organizes Action Constructs (projects, tasks, routines), maintains the work inventory, and supports execution. | **System 1 – Operations** | Trello, Todoist, Asana |
| **Notification System** | Ensures timely external triggers for commitments, reminders, and events. | **System 2 – Coordination** | Google Calendar, Alarms |
| **Coordination System** | Resolves conflicts, harmonizes schedules, syncs across domains, avoids overload. | **System 2 – Coordination** | Calendar + Integrations, Workflow Rules |
| **Execution System** | Physical and cognitive tools used to perform work (doing, writing, computing, communicating). | **System 1 – Operations** | Laptop, IDEs, Email, Physical Workspace |
| **Inventory System** | Maintains a structured registry of assets, capabilities, commitments, reference objects, and actionable resources (material, digital, cognitive); supports availability, reuse, and capacity awareness. | **System 3 – Control (Resource Visibility)** | Asset Register, Knowledge Index, Tooling Catalog, Reading Lists, Software & Subscription Ledger |

---

## Materialized Sub-systems

The sub-systems developed within this workspace:

- **[Memory Aid System (MAD)](spec/mad/README.md)** — the Accounting System component; a technical object that externalizes relevant states for persistent recording, discovery, and retrieval. See the MAD [specification](spec/mad/spec.md) and [implementation](app/module/mad/).
- **[Personal Keyword Tracking System (PKTS)](app/module/pkts/README.md)** — a sibling accounting component tracking resource usage and keyword attention.
- **[Personal Workstation Tracking System (PWTS)](app/module/pwts/README.md)** — a sibling accounting component recording mouse/focus interaction and joining it with PKTS keystrokes to surface application-interaction analytics (time-per-app, click-rate, app-switch frequency, focus fragmentation). Shares [`app/support/shared/focus_watcher.py`](app/support/shared/) as the single source of truth for the focused window with PKTS.
- **[World Observation System (WOS)](app/module/wos/README.md)** — the **Perception** sub-system (VSM System 4 – Intelligence): polls a configured set of free, no-auth public feeds (Nitter/X, Hacker News, Lobsters, Reddit, Mastodon, GDELT, paper feeds) and persists each item as an unclassified `observational` event in CouchDB (topic assignment happens downstream), with batch semantic clustering and a sense-making analytics overlay (volume, trending, tone). The external-world complement of MAD. Aggregated, with PKTS and PWTS, under the **[General World and Self Observation System (GWOB)](/gwob/)** gateway. See the WOS [specification](spec/wos/spec.md) and [implementation](app/module/wos/README.md#run).
- **[General Index System (GIS)](app/module/gis/README.md)** — the Intelligence System component; a general index of everything the agent knows and uses — each entry a point → element pair pointing into the systems or out to the world (GitHub projects, documents, services). The entry point to everything.
- **[Agency Grounding System (AGS)](app/module/ags/index.html)** — the grounding substrate (the grounding engine is still in the model): binds the World boundary, the Self Model, and Policy into one coherent stance. Its **policy corpus** is a read-only library at [`/ags/`](app/module/ags/index.html): a note-card index with viewport-fit pagination and corpus search, with each policy — the [charter](app/module/ags/notes/policy/charter.md), principles, values, commitments, and domain policies (health, learning, conduct) — as a standalone chapter at `/ags/policy/<slug>`.
- **[Agent Operation Organization System (AOOS)](app/module/aoos/README.md)** — the Operations System component (VSM System 1); organizes action constructs (tasks, projects, routines, commitments) over MAD records, with a dependency graph, calendarization (conflict detection, workload), and Google Calendar two-way sync. Includes a working prototype.
- **[General Scratchpad System (GSS)](spec/gss/README.md)** — the toolbox's working surface: a list of persistent markdown + LaTeX scratchpads with write/split/preview, drag-to-reorder, metrics, live CRDT collaboration, and per-page permissioned share links. Extracted from AOOS Component [S]; records live in MAD, knowledge in PKS, action in AOOS.
- **[General Document System (GDS)](spec/gds/README.md)** — the toolbox's work-item document surface: a small Markdown + LaTeX editor with a flat document list, Write/Split/Preview, and autosave, linked to AOOS actions through `document_ids`. No rail, shares, checkpoints, or CRDT.

- **[Cluster Monitor (ACMS)](spec/acms/spec.md)** — the observability surface of the cluster the whole PVSM runs on: a declared set of nodes (Autoregia, CouchDB, optional Redis, optional Nitter + its Redis, optional Redlib, and the no-container Market Research mount) read through a read-only Docker socket and their own service APIs, with one root-cause incident per node, symptoms collapsed underneath, availability counters and an audit trail. Operational logs default to a 3-day retention window; monitoring is leader-elected through a shared CouchDB lease. Read-only with respect to everything it watches; the substrate counterpart of [The Loop](/loop/).
- **[Market Research](projects/fin-research/)** — an external educational site pinned as a git submodule under `projects/` and mounted read-only at `/ate/tool/market-research/`. Toolbox, Research, Systems and Datasets now share Autoregia's `/ui/` tokens, fonts, chrome and accessibility rules; the project keeps only its notebook components and domain content. The conversion contract for future projects is [`spec/external-projects.md`](spec/external-projects.md).

> The design rationale and decision log live in [`log.md`](log.md).

---

## References

- [Personal Viable System Model (PVSM)](https://app.notion.com/p/Personal-Viable-System-Model-PVSM-2bcc0f5171ec80878d83d041ea5723f6?source=copy_link)
- [Self-Management](https://app.notion.com/p/Self-Management-2a6c0f5171ec80e5bd2dfa83993a3c84?source=copy_link)
- [Autoregia * Project](https://app.notion.com/p/Autoregia-390e2010b23f80b392b5d1621c10de0c?v=2a6e2010b23f81c0a027000c38d7f8d2&source=copy_link)
