# ADR-003: Governance Thresholds — ADRs, File Count, and Spoke Splitting

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-001 (defined hub-and-spoke structure), ADR-002 (defined task status rules)

## Date

2026-06-13

## Key Terms

- **governance threshold**: A concrete, numeric or predicate rule that triggers a structural action (create ADR, split file, restructure directory).
- **spoke**: A file under `plans/automatic_tool_routing/` that is not ROADMAP.md and not an ADR.

## Decision Drivers

- Must prevent the hub-and-spoke system from degrading into a flat pile
- Must provide clear, objective triggers for structural actions
- Must prevent ADR proliferation for trivial choices
- Must prevent any single file from growing too large for LLM context windows
- Should be machine-checkable (file sizes, file counts are trivial to automate)

## Context

ADR-001 created the hub-and-spoke structure but left three governance gaps open in the critique:

1. **ADR granularity**: No rule for when a decision is important enough to warrant an ADR. Risk: either under-documentation (missing decision history) or over-documentation (ADRs for trivial choices, drowning signal in noise).

2. **File count growth**: No maximum file count per directory. Risk: as the project accumulates spokes and ADRs, `plans/automatic_tool_routing/` becomes a flat pile with no navigability.

3. **Spoke file size**: No threshold for splitting a spoke into smaller files. Risk: a single spoke grows to 25-30 KB, defeating the purpose of splitting content out of ROADMAP.md.

## Decision

### Rule 1: When a decision warrants an ADR

An ADR is required when EITHER of these conditions is true:

- **Two or more viable alternatives exist** with materially different tradeoffs. A "viable alternative" is one that a reasonable engineer could defend. If there's only one sensible path, record it in ROADMAP.md prose — it does not need an ADR.
- **The decision constrains future decisions.** If choosing A over B means future options C and D are no longer available, or must be implemented differently, it is an ADR. Example: choosing BM25S over centroid retrieval means all future routing improvements must support a lexical-first model.

Decisions that do not meet either threshold are recorded inline in ROADMAP.md or the relevant spoke. Examples of non-ADR decisions: choosing a Python version for a script, naming a YAML key, ordering a table.

### Rule 2: Maximum files per directory

When a directory under `plans/automatic_tool_routing/` exceeds **20 files**, it must be restructured:

1. Create subdirectories by category (e.g., `adrs/` already exists; future categories might include `specs/`, `experiments/`).
2. Move files into the appropriate subdirectory.
3. Update ROADMAP.md's directory listing to reflect the new structure.
4. Create a brief index file in any subdirectory that has more than 5 files.

This rule applies recursively. If `adrs/` exceeds 20 files, it must be split further (e.g., `adrs/phases/`, `adrs/bm25s/`, `adrs/process/`).

### Rule 3: Spoke file size limit

When a spoke file exceeds **15 KB**, it must be split:

1. Identify logical subsection boundaries within the file.
2. Split into a subdirectory with its own ROADMAP entry (e.g., `spoke-bm25s-rollout.md` at 18 KB becomes `bm25s/ROADMAP.md` + `bm25s/phase-1-index.md` + `bm25s/phase-3-hook.md`).
3. The original spoke file becomes a sub-hub ROADMAP.md in the new subdirectory.
4. The parent ROADMAP.md entry for that topic changes from a spoke link to a subdirectory link.

This rule does not apply to ADR files. ADRs are intentionally small and atomic; if an ADR exceeds 15 KB, the decision itself is too broad and should be split into multiple ADRs before being filed.

### Rule 4: Archive triggers

A file should be moved from active plans to `plans/archived/` when:

- It is explicitly superseded by a newer document (update the superseding ADR to note the archive)
- It has no active TODO or WONTDO items and has not been modified in 3 months
- A restructuring (Rule 2 or Rule 3) produces orphan files that no longer fit the new structure

## Alternatives Considered

### No thresholds — ad-hoc decisions
- **Wins**: Maximum flexibility, no bureaucratic overhead
- **Loses**: Exactly the problem ADR-001's critique identified — granularity, size, and count drift ungoverned
- **Rejected because**: The whole point of the reorganization is to replace ambiguity with clarity. Ad-hoc governance recreates the old scatter.

### Percentage-based thresholds (e.g., "10% of directory growth")
- **Wins**: Adapts to different directory sizes
- **Loses**: Harder to check, harder to remember, varies by context
- **Rejected because**: Absolute thresholds (20 files, 15 KB) are memoizable and machine-checkable. Percentages are not.

## Consequences

### Positive

- Anyone can check whether a structural action is needed by running `ls | wc -l` or `wc -c`
- Prevents the flat-pile degradation that ADR-001's critique identified
- ADR granularity rule prevents both under- and over-documentation
- Archive trigger prevents dead documents from accumulating in active space

### Negative

- Thresholds are arbitrary (why 20 files and not 25? Why 15 KB and not 20 KB?). They can be adjusted by a future ADR if experience shows they're wrong.
- Rule 4 (archive after 3 months of inactivity) may archive work that is paused but not abandoned. The archive is recoverable, but the mental overhead of deciding what to archive is nonzero.

### Neutral

- These rules apply only to `plans/automatic_tool_routing/`. Other plan directories follow their own conventions.

## Open Questions

- Should the 15 KB spoke limit count against the file on disk, or against what a reader would see (including rendered markdown)? Tentatively: file bytes on disk, since that's machine-checkable.
- Should ADRs have a minimum size? Tentatively no — an ADR that is one paragraph with one alternative is still valid if the threshold test passes.

## Documentation Impact

- `ROADMAP.md`: Reference this ADR in the section that describes the file structure. Note the 20-file and 15 KB limits.
- Future restructures will be triggered by these rules automatically — no proactive action needed.