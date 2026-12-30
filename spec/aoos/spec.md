# Agent Operation Organization System

> This document establishes the conceptual foundations, data model, functionality,
> and implementation of a **Agent Operation Organization System (AOOS)**. A AOOS is a
> technical object engineered to `organize the agent's operative action` — it lifts
> the action-bearing states recorded elsewhere (in the MAD) into a steerable,
> dependency-aware, capacity-checked, and calendar-coordinated execution structure,
> and it keeps that structure synchronized with the platforms the agent actually
> operates through.

> Within the Autoregia Personal Viable System Model (PVSM), AOOS is the
> **Operations System** (VSM System 1 – Operations): it is the layer of the agent
> that *does things*. By making action explicit, ordered, and accountable, it
> converts an implicit, scattered, anxiety-prone work life into an intelligible,
> navigable, and steerable operative structure — and gives the higher regulatory
> systems (Control S3, Audit S3*, Policy S5) a concrete object to regulate.

Fundamentally, a AOOS exists to maintain persistent, executable representations of
the **action** relevant for effective agency. These include:

- **Action Constructs** — tasks, projects, routines, and initiatives: the
  structured units of work the agent is (or may be) performing, each optionally
  linked to a problem.
- **Operational Dependencies** — the graph of blocking, ordering, and enabling
  relations between action constructs and between constructs and resources.
- **Temporal Commitments** — the concrete placement of work in time: scheduled
  blocks, deadlines, recurring cadences, and calendar commitments.
- **External Platform State** — the calendar and task systems the agent operates
  through (Google Calendar, and future platforms), kept synchronized with the
  internal model.
- **Execution Actuals** — the real counterpart to the plan: **work sessions**
  that record what was actually done and for how long. A session stands on its
  own (a description + a time span); an action and a block are optional links.
  The gap between a planned *block* (intended) and the *sessions* (actual) is the
  deviation signal that closes the loop and feeds Audit (S3\*) and Grounding
  (AGS).

By preserving these across time, a AOOS functions as an externalized **operative
substrate**, reducing action blindness, improving throughput, and enabling more
reliable, capacity-aware, policy-compliant execution.

## Internal Composition

> AOOS is a single System 1 composite of three cooperating components. The
> conceptual separation between them is real; the deployment boundary is one
> project.

```
AOOS — Agent Operation Organization System  (VSM System 1 – Operations)
 |
 +-- [A] Work Organization & Registration
 |     \_ Action Constructs (tasks, projects, routines, initiatives)
 |        + problem links + dependency graph + effort/capacity
 |        Operates OVER MAD records (single source of truth) + a thin
 |        operational extension (dependencies, estimates, scheduling).
 |
 +-- [B] Work Calendarization  — the calendar system
 |     \_ Concrete temporal scheduling: deadlines -> dated blocks;
 |        conflict detection; workload vs. capacity; recurrence expansion.
 |
 +-- [D] Execution & Actuals  — the work-session system
 |     \_ Start/stop timer + manual entry; one running session at a time;
 |        a session stands on its own (description + time); action/block are
 |        optional links. Where [B] reasons over intended time, [D] records
 |        actual time.
 |
 +-- [C] Platforms Integration
 |     \_ Adapters that normalize external systems into AOOS terms.
 |        Primary: Google Calendar (OAuth 2.0, two-way sync).
 |        Future: task tools, communication sources, other calendars.
 |
 +-- [G] Goal Tracking  — the objective-tracking system
      \_ Measurable objectives (the apex of the action hierarchy) bound to a
         declared target and a measured present, decomposed into Key Results.
         "What future state I am committing to, and how close am I?"
```

| Component | Role | Owns | Does NOT own |
| --- | --- | --- | --- |
| **[A] Work Organization & Registration** | The action hierarchy — "what to do" | Action constructs, dependency graph, effort estimates, logical ordering | The underlying record store (MAD owns that) |
| **[B] Work Calendarization** | Temporal coordination — "when, against the real calendar" | Scheduled blocks, recurrence expansion, conflict detection, workload | The authoritative external calendar (the platform owns that; this mirrors it) |
| **[D] Execution & Actuals** | The actuals layer — "what really happened" | Work sessions (start/stop, actual effort, outcomes), the block↔session deviation | The durable execution *event stream* (that remains MAD-backed; AOOS holds the operational session object) |
| **[C] Platforms Integration** | The boundary with the outside world — "how it connects" | Adapters, credentials, sync model, field mapping | The semantics of action (A), time (B), or actuals (D) |
| **[G] Goal Tracking** | The objective layer — "what I am committing to become/do" | Measurable objectives: targets, Key Results, progress, status, momentum | The *declared end as identity* (that is AGS/AGS's job); [G] tracks the operative objective |

> [B] and [C] together realize what the original AOOS formulation called *"Work
> Calendarization"*: [C] brings the platform's calendar in, [B] reasons over it.

## Formulation

> How to think about a `Agent Operation Organization System`?

A `Agent Operation Organization System` is a technical object with the role of
externalizing **the agent's operative action** to scaffold extended agency:

- preserve action continuity,
- stabilize the work inventory as an intelligible structure,
- reduce action discovery and resumption cost,
- maintain coordination of dependencies across constructs and across domains,
- keep the internal operative model synchronized with the external platforms the
  agent actually operates through,
- and support consistent, capacity-aware, policy-compliant execution.

### What is an Action Construct? What is its nature?

#### Principle

> An action construct is any *structured unit of work* whose organization,
> ordering, or temporal placement changes what the agent can or should do, and
> when.

> AOOS should organize any action construct whose unorganized, forgotten, or
> unmapped state would degrade the agent's ability to execute effectively. The
> objective is not exhaustive task hoarding, but selective registration of
> **operationally relevant action**.

Conversely, a construct should generally not be registered when it is:

- Ephemeral and never recurs (a throwaway action with no durable role).
- Trivial enough to hold in working memory without loss.
- Fully internal to a single construct already registered (a sub-step of a task
  that needs no independent tracking).
- Operationally irrelevant to current or foreseeable objectives.
- More costly to maintain than the value it provides.

> Such transient, working-memory-grade thoughts are not lost — they land on the
> **General Scratchpad System (GSS)**, the toolbox's working surface: a single
> persistent Markdown document at `/ate/tool/gss/`. Anything that earns a
> durable place is lifted, by hand, into a registered action construct
> (Component [A]).

#### Action Construct Kind Taxonomy

> What classes of action construct should the system recognize?

> Action constructs are a *subset* of MAD records: those whose `record_type` is
> action-bearing. AOOS does not redefine these; it manages them. The kind is
> derived from the record's `record_type` and its `strategicMetadata`.

| Kind | Origin (`record_type`) | Description | Example Instances |
| --- | --- | --- | --- |
| **Routine** | `Procedure` / recurring `Task` | A repeating operational process with a cadence. | Weekly review; daily standup note; nightly backup. |
| **Task** | `Task` | The atomic unit of actionable work — a single discrete step. | "Implement search index"; "Reply to reviewer." |
| **Project** | `Project` | A coordinated collection of tasks with a shared outcome. | Memory Aid System (MAD); AOOS itself. |
| **Initiative** | `Goal` (with `strategicMetadata.initiative`) | A multi-project effort addressing a problem. | "Build the Autoregia operational core." |

> The **action hierarchy** falls out of the existing `strategicMetadata` block
> (Problem → Initiative → Project → Task / Routine), so AOOS renders a hierarchy
> that MAD already stores but does not steer.

### What should be the structure of such **action construct**?

> An action construct is a MAD record of an action-bearing type, *plus* a thin
> AOOS operational extension. MAD remains the single source of truth for the
> record's content and metadata; AOOS adds only what MAD has no reason to store:
> execution-specific structure.

#### Inherited from the MAD record (owned by MAD)

| Field | Description | Example |
| --- | --- | --- |
| **Record Id** | Globally unique identifier (the MAD record id). | `REC-2026-00042`. |
| **Content / Detail** | What the work is. | "Implement search index." |
| **Record Type** | Determines the action-construct kind (see taxonomy). | `Task`, `Project`, `Initiative`. |
| **Operational Metadata** | `status` (Draft/Active/Pending/Blocked/Completed/Archived/Scheduled/Cancelled), `priority` (Critical/High/Medium/Low), `owner`, `project`, `workflow_state` (Planned/In Progress/Under Review/Approved/Deprecated). | `status: Active`, `priority: High`. |
| **Temporal Metadata** | `deadline`, `horizon` (Immediate/Short-term/Medium-term/Long-term), `relevance`, `recurrence` (None/Daily/Weekly/Monthly/Yearly/Custom), `validity`. | `deadline`, `recurrence: Weekly`. |
| **Strategic Metadata** | `problem`, `initiative`, `project`, `capability` — places the construct in the action hierarchy. | `problem: PRB-1`, `project: P-MAD`. |
| **Classification** | `domain`, `subject`, `tags`, `state_class`. | `domain: Software Engineering`. |
| **Relational (links)** | `[{target, type}]` — general graph links to other records. | `[{REC-104, depends-on}]`. |
| **Annotation Log** | Append-only commentary without mutating content. | Reflections, progress notes. |

#### Added by AOOS (the operational extension)

| Field | Description | Example |
| --- | --- | --- |
| **Action Id** | AOOS-local identifier for the managed action (may alias the record id). | `ACT-2026-00042`. |
| **Effort Estimate** | Estimated cost to complete (duration or abstract points) and the unit. | `{value: 2.5, unit: "hours", confidence: Medium}`. |
| **Dependencies** | Ordered edges to other constructs or external resources (see Action Construct Link). | `[{ACT-7, blocked-by}, {OBJ-3, uses-capability}]`. |
| **Scheduling State** | Whether and how the construct is placed in time by component [B]. | `unscheduled`, `scheduled`, `deferred`, `in-progress`, `done`. |
| **Scheduled Occurrences** | Expanded instances for recurring constructs (component [B] computes these). | `[{starts_at, ends_at, calendar_block_id}]`. |
| **Capacity Profile** | The resource the construct consumes (time, focus, energy band) — used for workload checks. | `{resource: focus, band: deep}`. |
| **External Mappings** | Links to platform objects maintained by component [C] (e.g., a Google Calendar event id). | `[{platform: google-calendar, external_id: "evt_123", sync_state: synced}]`. |
| **Execution Log** | A stream of execution events. Each event is itself a MAD record (`Event`/`Observation`) linked back to the construct; AOOS does not duplicate it. | `→ REC-2026-00099 (started)`. |
| **document_ids** | Ordered references to GDS working documents (`DOC-*`). AOOS owns the link; GDS owns title and content. Missing or unavailable documents stay visible as references and can be unlinked. | `["DOC-7BB5735B"]`. |

> The execution log is *not* a AOOS-owned store. It is the set of MAD records that
> reference the action construct. AOOS reads them; Audit (S3*) reasons over them.
> The operational object a user interacts with live — the **work session** (start/
> stop, actual effort, outcome) — *is* a AOOS extension entity (Component [D]),
> like a block; on completion a session may emit/link a MAD record, so the durable
> trace remains MAD-backed for audit while the live object stays operable.

### Action Construct Link

> How can the action constructs be linked?

> AOOS uses the MAD link vocabulary for general relationships, and adds an
> execution-specific edge set for the dependency and scheduling graph.

| Category | Link | Description |
| --- | --- | --- |
| **Structural** | `part-of` | Construct belongs to a larger aggregate (task → project). |
| **Structural** | `contains` | Construct structurally includes subordinate constructs. |
| **Structural** | `addresses-problem` | Addresses a declared problem, initiative, or goal. |
| **Dependency** | `depends-on` | Requires another construct or resource to be available first. |
| **Dependency** | `blocked-by` | Cannot progress until another construct or condition is resolved. |
| **Dependency** | `required-by` | Another construct depends on this one. |
| **Dependency** | `enables` | Completing this unlocks another construct. |
| **Capability** | `uses-capability` | Consumes a capability cataloged in **PTOCS** (→ `OBJ-*`). |
| **Capability** | `fulfills` | Discharges an obligation or commitment. |
| **Governance** | `governed-by` | Subject to a **AGS** policy or constraint (→ `pp-*`). |
| **Scheduling** | `scheduled-in` | Placed in a calendar block (component [B]); maps to a calendar item. |
| **Scheduling** | `recurs-from` | This occurrence repeats according to a prior one. |
| **Provenance** | `spawned-from` | Originated operationally from another activity (e.g., a meeting record). |
| **Platform** | `mirrors-external` | This construct is synchronized with an external platform object (component [C]). |

### Classification Metadata

> How to classify the **action construct**?

#### Dimension

| Classification Dimension | Purpose | Field Set |
| --- | --- | --- |
| **Kind** | What class of action is this? | Kind (derived from `record_type` + `strategicMetadata`). |
| **Operational** | How is this action managed or executed? | Status, Priority, Owner, Workflow State, Scheduling State. |
| **Strategic** | Where does this sit in the action hierarchy? | Problem, Initiative, Project, Capability, Theme. |
| **Temporal** | How is this situated in time? | Deadline, Horizon, Recurrence, Validity, Scheduled Occurrences. |
| **Capacity** | What does this action cost? | Effort Estimate, Capacity Profile (resource, band). |
| **Domain** | What domain of life does this belong to? | Domain, Subject, Tags. |

#### Field Set

| Dimension | Field | Allowed Value Set |
| --- | --- | --- |
| **Kind** | Kind | Routine, Task, Project, Initiative |
| **Operational** | Status *(from MAD)* | Draft, Active, Pending, Blocked, Completed, Archived, Scheduled, Cancelled |
| | Priority *(from MAD)* | Critical, High, Medium, Low |
| | Workflow State *(from MAD)* | Planned, In Progress, Under Review, Approved, Deprecated |
| | Scheduling State *(AOOS)* | unscheduled, scheduled, deferred, in-progress, done |
| **Strategic** | Problem *(from MAD `strategicMetadata`)* | Problem identifier |
| | Initiative *(from MAD `strategicMetadata`)* | Initiative identifier |
| | Project *(from MAD)* | Project identifier |
| **Temporal** | Horizon *(from MAD)* | Immediate, Short-term, Medium-term, Long-term |
| | Recurrence *(from MAD)* | None, Daily, Weekly, Monthly, Yearly, Custom |
| | Validity *(from MAD)* | Permanent, Temporary, Expired |
| | Deadline *(from MAD)* | ISO 8601 timestamp or null |
| **Capacity** | Effort Estimate | `{value, unit: hours|points|sessions, confidence: Low|Medium|High}` |
| | Capacity Profile | `{resource: time|focus|energy|attention, band: deep|shallow|low}` |
| **Domain** | Domain *(from MAD)* | Software Engineering, Health, Finance, Research, ... |
| | Tags *(from MAD)* | Free-form tags |

## Scratchpad — moved to the toolbox

> Component [S] was extracted from AOOS and now lives in the Agent Toolbox
> Ecosystem as the **General Scratchpad System (GSS)**: one persistent
> Markdown + LaTeX working document, shared by link, at
> `/ate/tool/gss/` (spec: [`../gss/`](../gss/)). A scratch surface is toolbox
> furniture, not operations logic; AOOS keeps action — the hierarchy, the
> calendar, and the actuals.

## Documents — General Document System (GDS)

> Work-item working documents are owned by the **General Document System
> (GDS)** in the Agent Toolbox Ecosystem at `/ate/tool/gds/`
> (spec: [`../gds/`](../gds/)). AOOS keeps only the reference on the action
> (`document_ids`); the document list and editor live in GDS. An action's
> detail page can create a new GDS document or link an existing one, and
> opens attached documents in GDS.

## Work Calendarization (Component B)

> Component [B] is the **calendar system** inside AOOS. It takes the logical action
> structure built by [A] and resolves it against a concrete timeline, detecting
> conflicts and checking the result against measured capacity.

### Calendar Model

> A **calendar block** is the atomic temporal unit produced by [B]. It is a concrete
> placement of work (or a commitment) on the timeline.

| Field | Description | Example |
| --- | --- | --- |
| **Block Id** | Unique identifier for the scheduled occurrence. | `BLK-2026-06-28-001`. |
| **Action Id** | The action construct this block realizes. | `ACT-2026-00042`. |
| **Starts At / Ends At** | Concrete placement on the timeline. | ISO 8601 timestamps. |
| **All-Day** | Whether the block is a date, not a time range. | `true` / `false`. |
| **Calendar Id** | Which calendar this block belongs to (see Platforms Integration). | `primary`, `work`, `personal`. |
| **Recurrence Source** | If this block was generated from a recurring construct, the construct id and rule. | `{action_id, rule: FREQ=WEEKLY}`. |
| **External Mapping** | The platform object this block mirrors (component [C]). | `{platform: google-calendar, external_id}`. |
| **Conflict Flags** | Detected conflicts (double-booking, overload, policy violation). | `[{kind: overlap, with: BLK-…}]`. |
| **Status** | tentative, confirmed, cancelled, completed. | `confirmed`. |

### Functionality

- **Recurrence expansion** — expand a construct's `recurrence` rule into concrete
  dated blocks over a horizon window.
- **Deadline projection** — place a deadline-anchored block backwards from its
  `deadline` using its effort estimate.
- **Conflict detection** — detect temporal overlaps between blocks and overload
  relative to capacity (component [B] vs. measured capacity from MAD/PKTS).
- **Policy gating** — before confirming a block, check it against applicable **AGS**
  policies (e.g., a deep-work block scheduled at 02:00 violates a Sleep Policy).
- **Workload view** — aggregate scheduled effort per day/week against measured
  throughput (the S1↔S3 capacity channel).

> [B] is *not* an authoritative calendar store. Authoritative temporal truth for
> external commitments lives in the platform (Google Calendar). [B] mirrors and
> reasons; [C] keeps the mirror in sync.

## Execution & Actuals (Component D)

> Component [D] is the **actuals layer** inside AOOS. Where [B] reasons over
> *intended* time (blocks), [D] records *actual* time (work sessions). It is what
> turns AOOS from an open-loop planner into a closed-loop operations system: the
> gap between a block and the sessions that realize it is the deviation signal
> that Audit (S3\*) reasons over and Grounding (AGS) reflects on.

### Work Session Model

> A **work session** is the atomic execution unit: a time-tracker entry — a span
> of real work described in free text, with an optional link to an action (and
> optionally to the block it realizes). It does not require an action; it stands
> on its description and its time span.

| Field | Description | Example |
| --- | --- | --- |
| **Session Id** | Unique identifier. | `SES-2026-00042`. |
| **Description** | The session's title — what was worked on. Primary field. | "Component D backend." |
| **Started At / Ended At** | The real span. `ended_at` is null while a timer runs. | ISO 8601 timestamps. |
| **Status** | `active` (running), `completed`, `abandoned`. | `completed`. |
| **Action Id** | *Optional* link to an action (FK to `ACT-`). | `ACT-2026-00009`. |
| **Block Id** | *Optional* link to the planned block this session realizes (FK to `BLK-`). | `BLK-2026-00002`. |
| **Capacity** | Actual `{resource, band}` consumed; defaults from the action's profile when linked. | `{resource: focus, band: deep}`. |
| **Source** | `timer`, `manual`, or `platform`. | `timer`. |

### Functionality

- **Timer** — a persistent focus bar holds the single running session; start
  from a free-text "what are you working on?" (an action link is optional), stop
  with an optional closing note. One session at a time (starting a new one stops
  the previous).
- **Manual entry** — backfill a session with explicit start/end times.
- **Actuals vs Estimates** — sum session durations per action and compare to its
  `effort_estimate`; the accuracy ratio calibrates future planning.
- **Totals** — aggregate actual time by day / action / project over a window
  (the S1↔S3 measured-throughput channel).
- **Deviation** — when `block_id` is set, compare the session's real duration to
  the block's planned duration; the delta is the feedback signal.

> [D] does not itself own the durable execution *event stream* — that remains
> MAD-backed (the spec's "Execution Log"). It owns the operational session object
> the agent starts and stops. On completion a session may link a MAD record so
> the trace is durable; a future `AdaptationEnacted`/`ExecutionFinished` event on
> the [ISCB](../iscb/spec.md) bus will carry enactment across systems.

## Platforms Integration (Component C)

> Component [C] is the boundary between AOOS and the external systems the agent
> operates through. Each platform is wrapped by an **adapter** that normalizes the
> platform's objects into AOOS terms (action constructs and calendar blocks) and
> keeps them synchronized.

### Platform: Google Calendar (primary)

Google Calendar is the first platform. It provides the authoritative external
calendar that [B] mirrors and that [A] commitments are checked against.

#### Authentication

- **Protocol:** OAuth 2.0 (Google API).
- **Scopes:** `https://www.googleapis.com/auth/calendar` (read/write) — the minimum
  scope required for two-way sync. Read-only deployments may use `calendar.readonly`.
- **Credentials:** a Google Cloud OAuth **client secret** (`client_secret.json`),
  provided by the agent's Google Cloud project. **Never committed to the repository.**
- **Token storage:** OAuth refresh + access tokens stored in the AOOS local store
  (SQLite), encrypted at rest. The first run performs an interactive consent flow;
  subsequent runs use the refresh token.

> The agent must create a Google Cloud project, enable the Google Calendar API,
> create an OAuth 2.0 Client ID (Desktop app type), and download the client secret.
> Setup steps are documented in the AOOS README; the credentials are brought in
> out-of-band.

#### Sync Model

- **Direction:** **two-way** by default. Constructs created/scheduled in AOOS are
  pushed to Google; events changed in Google are pulled into AOOS.
- **Calendar selection:** the agent selects which Google calendars to sync (e.g.,
  `primary`, `work`, `personal`). Each is mapped to a AOOS `calendar_id`.
- **Change detection:**
  - **Polling (baseline):** periodic `events.list` with `syncToken` incremental
    sync (Google's `nextSyncToken` / `pageToken`) to fetch only changes.
  - **Push (optional, future):** Google Calendar push notifications (`watch` /
    `channels`) for near-real-time webhooks, requiring a public callback endpoint.
- **Conflict resolution:** each synced object carries a `sync_state`
  (`synced` / `dirty-local` / `dirty-remote` / `conflict`). On conflict, the
  *local* (agent-authored) change is preferred for AOOS-originated fields; the
  *remote* (platform) change is preferred for platform-originated fields; ties are
  surfaced to the agent for resolution.

#### Field Mapping — Google Calendar ↔ Autoregia

| Google Calendar (`events`) | Autoregia (AOOS) | Notes |
| --- | --- | --- |
| `id` | `External Mappings[].external_id` | Stable platform identity. |
| `summary` | record `content` | The action title. |
| `description` | record `detail` | Extended context. |
| `start` / `end` (`dateTime` or `date`) | block `starts_at` / `ends_at`, `all_day` | Temporal placement. |
| `recurrence` (`RRULE`) | record `recurrence` + expanded blocks | [B] expands locally. |
| `status` (`confirmed`/`tentative`/`cancelled`) | block `status` | Map directly. |
| `attendees` | linked `Commitment` / `Meeting` records | Become social-state records. |
| `reminders` | → Notification System (S2) | Handled downstream. |
| `extendedProperties` (private) | AOOS action id, scheduling state, domain | Carries the Autoregia back-reference so round-trips are unambiguous. |
| `calendarId` | `calendar_id` | Which calendar. |
| `colorId` | domain / capacity-band color (optional) | Cosmetic alignment. |

#### Future Platforms

The adapter interface is defined so that additional platforms can be added without
disturbing [A] or [B]: task tools (Todoist, etc.), communication sources (email
deadlines), and other calendars (iCal feeds). Each adapter implements: *list
objects, normalize to AOOS terms, push local changes, pull remote changes*.

## Goal Tracking (Component G)

> Component [G] is the **goal-tracking system** inside AOOS. It takes an
> **Initiative** action and binds it to a measurable **target** (the declared end)
> and a measured **present** (the current value), decomposed into **Key Results**.
> Where [A] organizes *what to do*, [G] tracks *what I am committing to become or
> achieve, and how close I am*.

> A goal is the **intention** against which AOOS measures **reality** (progress,
> momentum). It is the apex set-point of the operations system: the initiatives,
> projects, and tasks beneath it exist to advance it.

### Principle

> A goal is an Initiative action carrying a `goal` extension. The extension binds a
> declared target to a measured present and decomposes the gap into Key Results.
> Progress and momentum are derived; status is assigned from progress against the
> target and the deadline.

Conversely, a plain Initiative without a `goal` extension is an untracked effort
— a direction with no measurable commitment. Attaching the extension is what turns
a declared end into a tracked goal.

### Model

The `goal` extension is an optional field on an Initiative action construct.
See [`schema.json`](schema.json) §`goalExtension`.

| Field | Description | Example |
| --- | --- | --- |
| **Target** | The declared end: a metric, a value, a unit, and a direction (`gte` higher-is-better / `lte` lower-is-better). | `{metric: "deep-work hours/week", value: 15, unit: "hours", direction: "gte"}`. |
| **Baseline / Current** | The starting value and the latest measured value of the target metric. | baseline `4`, current `9`. |
| **Progress %** | 0–100. The share of the intended change achieved. Computed from Key Results when present, else set manually. | `45`. |
| **Key Results** | The measurable line items that roll up into the goal (OKR-style). Each has its own target/current/direction. | "Mean deep-work hours/week ≥ 15 (now 9)". |
| **Status** | `on-track` · `at-risk` · `off-track` · `achieved` · `dormant`. Assigned from progress and deadline proximity. | `at-risk`. |
| **Horizon** | `quarterly` · `annual` · `long-term`. | `quarterly`. |
| **Deadline** | The date by which the target should be met. | ISO 8601. |
| **Progress History** | A time series of `progress_pct` (`{date, pct}`). Its slope yields **momentum**. | `[{..., pct: 30}, {pct: 42}, {pct: 50}, {pct: 48}]`. |

#### Key Results

A Key Result binds a single measurable quantity to a target. Progress on a KR is
`current ÷ target` (inverted for `lte` directions); a goal's overall progress is
the mean of its KRs (clamped to 0–100) when KRs are present. KR status follows the
same `gte`/`lte` logic, surfacing which line items are carrying the goal and which
are dragging it.

#### Momentum

Momentum is **derived from the progress-history slope**, not stored: a positive
recent slope = `advancing`; flat = `stalled`; negative = `regressing`. It answers
whether the gap to the target is closing or widening — the leading indicator that
distinguishes a goal that is merely *behind* from one that is *falling further
behind*.

### Roll-up

A goal may also roll up from the action hierarchy beneath it: the initiatives,
projects, and tasks whose `strategic.problem` matches the goal. Their completion
provides an alternative ground-truth for progress (mean completion of realized
children). When both KRs and child-roll-up are available, the agent chooses which
governs `progress_pct`; the other is shown as corroboration.

### Evaluation

| Criterion | Indicator | Description |
| --- | --- | --- |
| Goal Advancement | Progress vs Target | Share of the intended change achieved, across goals. |
| Goal Momentum | Advancing/Stalled/Regressing | Count of goals whose gap is closing vs widening. |
| Goal Health | At-Risk / Off-Track | Goals behind pace or past deadline. |
| Goal Completion | Achieved | Goals whose target was met within horizon. |

### Relation to AGS

The **declared end** of a goal — the objective as an identity/direction facet —
belongs to the Agent Self-Representation System ([AGS](../../spec/ags/ags/)
*Commitment* facet, with ranking from [AGS](/about.html#elements)). Component [G] does not
own the declared end; it **operationalizes** it: a measurable target, tracked
progress, and momentum. The goal in AGS is the *intention*; the goal in AOOS [G]
is the *measured pursuit* of it.

## Evaluation

> How to evaluate a Agent Operation Organization System?

| Criterion | Indicator | Description |
| --- | --- | --- |
| Execution Throughput | Completion Rate | Share of scheduled action constructs completed within their horizon |
| Execution Throughput | Throughput Stability | Variance of completion rate over time |
| Dependency Visibility | Critical-Path Visibility | Ability to identify the chain blocking a desired outcome |
| Dependency Visibility | Blocker Resolution Latency | Time to resolve a blocking dependency |
| Capacity Adherence | Overload Frequency | How often scheduled load exceeds measured capacity |
| Capacity Adherence | Estimate Accuracy | Ratio of estimated effort to actual (from execution log / PKTS) |
| Commitment Reliability | Deadline Adherence | Share of commitments met by their deadline |
| Commitment Reliability | Slippage Detection | Ability to detect deadline drift early |
| Calendar Sync Integrity | Sync Drift | Latency and divergence between AOOS and the external calendar |
| Calendar Sync Integrity | Conflict-Free Sync | Rate of unresolved sync conflicts |
| Conflict Detection | Collision Detection | Ability to identify temporal overlaps before they occur |
| Coordination Coherence | Cross-Domain Harmonization | Degree to which work across domains is de-conflicted |
| Policy Compliance | Policy Adherence | Share of scheduled blocks compliant with applicable AGS policies |
| Policy Compliance | Constraint Visibility | Visibility of operational, temporal, and cognitive constraints |
| Operational Continuity | Restart Latency | Time to resume an interrupted action using its context |
| Resumption | Context Availability | Availability of context needed to resume a construct |
| Strategic Alignment | Problem Backing | Share of active problems backed by scheduled action |
| Auditability | Execution Traceability | Ability to reconstruct what was done, when, and why |
| Usability | Capture Friction | Effort to register and schedule action without disrupting work |
| Viability Contribution | Operating Stability | Overall contribution to sustainable personal execution |

## Implementation

### Functionality Set

- **Work Organization & Registration ([A])**
  - Action Construct: register, edit, annotate, search, pin/unpin.
  - Action Hierarchy: render and navigate Problem → Initiative → Project → Task / Routine.
  - Dependency Graph: add/remove edges; compute blockers, critical path, "what's unblocked now."
  - Capacity: set effort estimate and capacity profile; compare to measured capacity.
  - Derivative: JSON export & import (merge-by-id); append-only annotation log.
- **Work Calendarization ([B])**
  - Recurrence expansion; deadline projection.
  - Conflict detection (overlap, overload, policy violation).
  - Workload view (effort per period vs. measured throughput).
  - Block lifecycle: tentative → confirmed → completed.
- **Execution & Actuals ([D])**
  - Work sessions: one live timer at a time over one or more linked **Subject Actions** (`action_ids`, primary `action_id` for compatibility) — start, pause/resume, stop, restart and manual entry (`paused_at` + `paused_ms` freeze the worked duration; timer endpoints `/api/sessions/start`, `/stop`, `/<id>/pause`, `/<id>/resume`). Each session carries its own `bitacora` lifecycle log (started, paused, resumed, stopped, restarted, edited).
  - Session detail: a full read-only page at `#representation/sessions/<id>` (legacy `#sessions/<id>`) showing the description, linked Subject Actions and block, lifecycle bitácora, timing, capacity and record facts. Registry Edit/Delete actions remain explicit and separate from the view.
  - Actuals vs estimates per action; totals by day / action / project.
  - Block↔session deviation (the feedback signal to S3\* / AGS).
  - Focus bar (live timer) in the header; session log grouped by day.
- **Platforms Integration ([C])**
  - Google Calendar: OAuth consent, calendar listing/selection, two-way sync
    (incremental polling), create/update/delete with round-trip field mapping,
    conflict surfacing.
  - Adapter interface for future platforms.
- **Complementary Functionality**
  - Next-action surface (unblocked, in-horizon, capacity-available constructs).
  - Command palette (`Ctrl/Cmd+K`), quick capture.
  - Cross-links to MAD records, PTOCS capabilities, AGS policies.

### Technical Element Set

| Layer | Recommendation |
| --- | --- |
| Storage | JSON + SQLite (records live in MAD; AOOS extension tables: dependencies, blocks, external mappings, sync state) |
| API | Simple Python Flask |
| UI | CSS, JS, HTML (can use libraries, not frameworks) |
| Analysis / Charts | Apache ECharts (within the design system) |
| Platform Auth (Google) | OAuth 2.0 via `google-auth` / `google-api-python-client`; tokens in SQLite, encrypted at rest |

#### AI Integration

> AI mechanisms are not standalone features; they are integrated capabilities that
> augment work-organization workflows through suggestions, automation, assistance,
> and AI-first workflows where appropriate (effort estimation, dependency
> inference, scheduling suggestions, conflict-aware next-action proposals).

#### UI / UX Guiding Principle

> The interface follows the **Autoregia UI specification** ([`../ui.spec`](../ui.spec)):
> visually calm, consistent, and minimal, with an elegant, timeless, Oxford-inspired
> aesthetic. Every surface must converge on the shared design tokens, typography,
> component grammar, and interaction model defined there. This document does not
> re-specify the UI layer; `ui.spec` is normative.

## References

- [Agency — Execution Architecture](https://bremontix.xyz/lab/ar/Locus-Social-Realitatis/Onto/Guide/Agency/#execution-architecture) — the originating execution-architecture reference.
- [Autoregia](../../README.md) — workspace overview & VSM mapping.
- [MAD — spec](../mad/spec.md) / [schema](../mad/schema.json) — sibling recording system; AOOS operates over its action-bearing records.
- [PTOCS — spec](../ptocs/spec.md) — capability catalog referenced by `uses-capability` edges.
- [AGS — README](/about.html#elements) — policy corpus referenced by `governed-by` edges.
- [Autoregia UI Specification](../ui.spec) — canonical, project-wide UI standard.
- [Google Calendar API — Events](https://developers.google.com/calendar/api/v3/reference/events) — authoritative calendar resource model.
- [Google OAuth 2.0 for Mobile & Desktop Apps](https://developers.google.com/identity/protocols/oauth2/native-app) — authentication protocol.
- [Personal Viable System Model (PVSM)](https://app.notion.com/p/Personal-Viable-System-Model-PVSM-2bcc0f5171ec80878d83d041ea5723f6?source=copy_link)
- [Self-Management](https://app.notion.com/p/Self-Management-2a6c0f5171ec80e5bd2dfa83993a3c84?source=copy_link)
