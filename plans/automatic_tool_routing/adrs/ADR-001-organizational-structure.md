# ADR-001: Hub-and-Spoke Organization for Tool Routing Plans

## Status

Accepted

## Supersedes / Depends on

(The first ADR — no predecessors.)

## Date

2026-06-13

## Key Terms

- **hub**: The single entry-point document (`ROADMAP.md`) that defines vocabulary, architecture, the master action register, and links to spokes.
- **spoke**: A supporting document in the same directory that deep-dives one dimension (e.g., BM25S rollout, experiment designs, detailed action breakdowns).
- **hub-and-spoke**: One logical document physically split across multiple files. All content is self-contained within the file set. Archived files are dead history, not dependencies.
- **ADR**: Architecture Decision Record — a structured document recording a decision, its alternatives, rationale, and consequences.
- **archived**: Moved to `plans/archived/`. Readable history but not source of truth. Not linked as dependencies.

## Decision Drivers

- Must replace 5 scattered plan documents with a single coherent system
- Must be self-contained — no dependency on archived files for content
- Must separate decisions (ADRs) from plans (timelines, experiments, specs)
- Must allow future readers to get the full picture from one entry point
- Should keep file sizes manageable — no single file exceeding ~15 KB
- Should preserve archival traceability — footnotes to archived docs allowed, but never as source of truth

## Context

The tool routing plan was scattered across five files with different vocabularies, conflicting phase models, no cross-references, and no single entry point:

| File | Role | Problem |
|------|------|---------|
| `plans/tool_routing.md` (88 KB) | Flat priority tables | No layers, no governance structure, superseded by later work |
| `plans/tool_routing/findings.md` (31 KB) | External research + recommendations | No implementation mapping, experiments orphaned |
| `plans/tool_routing/prefilter_spec.md` (7.5 KB) | BM25S rollout spec | One feature, no connection to larger system |
| `plans/tool_routing/TODO.md` (8 KB) | File-component audit | Organized by code artifact, not by strategy |
| `docs/governed-routing-guide.md` | User workflow docs | Describes a future state as current (BM25S "runs automatically") |

A new reader had to read all five to understand what was planned, what was done, and what was still undecided. Even then, the three conflicting phase models and orphaned experiments made the full picture unrecoverable.

These files have been archived to `plans/archived/tool_routing/` and `plans/archived/tool_routing.md`.

We need a replacement that is coherent, self-contained, and organized for action, not for reference.

## Decision

We adopt a hub-and-spoke file organization under `plans/automatic_tool_routing/` with ADRs in a separate `adrs/` subdirectory.

```
plans/automatic_tool_routing/
  ROADMAP.md                  -- Hub: entry point, vocabulary, architecture,
                                  master action register
  spoke-phase-model.md        -- Deep-dive: phase definitions, transitions
  spoke-bm25s-rollout.md      -- Deep-dive: BM25S 4-phase implementation
  spoke-experiments.md        -- Deep-dive: 4 validation experiments
  adrs/
    ADR-000-template.md       -- Template for all future ADRs
    ADR-001-this-file.md      -- This decision
    ADR-002-*.md              -- (future) Phase model choice
    ADR-003-*.md              -- (future) BM25S vs alternatives
    ...
```

**Rules of the hub-and-spoke system:**

1. **ROADMAP.md is the sole entry point.** It defines vocabulary, declares the architecture model, carries the master action register table, lists all ADRs with their status, and links to each spoke with a one-paragraph summary of what it contains.

2. **Every spoke file is reachable from ROADMAP.md.** No spoke file should be necessary to understand ROADMAP.md. ROADMAP.md must be self-sufficient for the high-level picture. Spokes carry depth that only a subset of readers will need.

3. **All content is self-contained within the file set.** Content is copied from archived docs inline. Archived files are never linked as source of truth. Footnotes like "see plans/archived/tool_routing/findings.md for the original research" are allowed for historical traceability only.

4. **ADRs are separated from plans.** ADRs record settled decisions — the choice, the rationale, the alternatives, the consequences. Plans (spokes) describe work to do — rollout phases, experiments, timelines. A decision lives in exactly one ADR. If a plan changes because of a new decision, the ADR is updated or a new ADR supersedes it.

5. **No code audit during roadmap creation.** The ROADMAP and spokes describe the complete system as specified. A separate verification pass (after the roadmap is written) will compare against `template/agent/AGENTS.md`, `template/agent/extensions/*`, and `scripts/*` to determine what's actually implemented.

6. **Archive old files.** Old plan files are moved to `plans/archived/` as dead history. They remain readable for forensic purposes but are not maintained.

## Alternatives Considered

### Single mega-doc (one ROADMAP.md containing everything)
- **Wins**: Simplest file structure, one file to open
- **Loses**: Estimated 25-40 KB file. Audience mixing (reference tables, research reasoning, and action items in one doc). Harder to maintain — one edit anywhere changes the whole file.
- **Rejected because**: Manageable file sizes matter for LLM context usage, and audience mixing makes the doc harder to navigate.

### Keep all current files, add a master index
- **Wins**: Zero migration cost
- **Loses**: Does not resolve the three conflicting vocabularies, orphaned experiments, or the governance gap. Just adds another document on top of the mess.
- **Rejected because**: Piles more documents on an already incoherent set rather than replacing them with a coherent system.

### No ADRs — embed decisions in ROADMAP.md
- **Wins**: Simpler, one fewer subdirectory
- **Loses**: Decisions get lost in prose. No way to trace a decision's history (supersedes chain). No way to tell which decisions are settled and which are still open.
- **Rejected because**: Routing decisions stack on each other. Without explicit ADRs with supersedes/depends-on tracking, the decision graph is invisible.

## Consequences

### Positive

- One entry point gives a new reader the full picture in one file
- Self-contained file set has no external dependencies
- ADR separation makes the decision history queryable — "what did we decide about BM25S and why"
- Spoke files keep individual file sizes under 15 KB
- Archive preserves history without polluting the active plan

### Negative

- Migration cost: copying content from archived docs into the new files
- Risk of drift: ROADMAP.md must be updated when a spoke or ADR changes, or they desync
- More files to open if you need the full depth across multiple spokes

### Neutral

- The three conflicting phase models (6, 6-with-archive, 10) are not resolved by this ADR — they'll be resolved in ADR-002
- The "no code audit" rule means some items in the action register may already be implemented. This is intentional — we verify later

## Open Questions

- What granularity should trigger a new spoke vs a subsection in ROADMAP.md? Tentatively: anything exceeding ~3 KB of prose inline should be a spoke.
- When should a spoke graduate to a standalone plan document? (Probably never — hub-and-spoke is the permanent structure for this topic.)

## Documentation Impact

- `plans/archived/tool_routing/` — created (done)
- `plans/archived/tool_routing.md` — created (done)
- `plans/automatic_tool_routing/ROADMAP.md` — to be written
- `plans/automatic_tool_routing/adrs/ADR-000-template.md` — done
- `plans/automatic_tool_routing/adrs/ADR-001-*.md` — this file
- `docs/project_overview.yaml` — must be updated to point to `plans/automatic_tool_routing/ROADMAP.md` instead of archived files