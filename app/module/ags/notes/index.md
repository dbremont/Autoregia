---
tags: [notes]
summary: The Agency Grounding System's written corpus — the policy documents the agent binds itself to, kept as tagged markdown.
order: 0
keywords: [ags, notes, grounding, policies, charter, corpus, navigator]
---
# AGS Notes

The written corpus of the Agency Grounding System: the policies that state who
the agent is, what it values, what it has taken on, and the limits it accepts.
Policy is not a dashboard reading — it is the standard the other systems are
judged by.

These notes are plain markdown, versioned with the repository. Tags name what a
note is for; the tree on the left shows where it sits.

## The Policy Set

- [Personal Charter](policy/charter.md) — the apex: identity, purpose, constitution.
- [Operating Principles](policy/principles.md) — how policy is formed and reviewed.
- [Core Values](policy/values.md) — the non-negotiables every policy must honor.
- [Commitments](policy/commitments.md) — standing obligations and how they change.
- [Health Policy](policy/health.md) — sleep, movement, nutrition, recovery.
- [Learning Policy](policy/learning.md) — study, practice, consolidation.
- [Conduct & Ethics](policy/conduct.md) — how the agent behaves toward others and itself.

## Conventions

- The title is the first `#` heading; the file name is the address.
- Tags live in front matter. `policy` marks the policy corpus; the second tag
  names the facet (`identity`, `method`, `obligations`, `health`, `learning`,
  `conduct`), and `apex` marks the charter.
- `order` places a note among its siblings; `summary` is the one-line reading.
- Images belong in `notes/assets/` and are referenced as `assets/<file>`.

The navigator is read-only: it displays and searches these files. Edits are
made in the repository and deployed, so the corpus always has a history.
