# ADR-004: Verification Pass — Auditing the Roadmap Against Implementation

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-001 (hub-and-spoke structure creates the spec that needs verification)

## Date

2026-06-13

## Key Terms

- **verification pass**: A structured audit of the ROADMAP and spokes against the actual files in `template/agent/` and `scripts/`. Produces a single artifact: the verified action register.
- **spec phase**: The current period during which the ROADMAP and spokes are being written as a complete specification, without checking existing implementation.
- **implementation**: The files under `template/agent/`, `template/scripts/` (if any), and `scripts/` that are installed by `bin/install-pi`.
- **action register**: The master table in ROADMAP.md listing every concrete task with status, verification criterion, and ADR reference.

## Decision Drivers

- Must close the gap created by the "no code audit" rule (ADR-001 deliberately defers verification)
- Must happen early enough to prevent wasted work on already-implemented features
- Must happen late enough to avoid biasing the spec toward what currently exists
- Must produce a single, authoritative artifact that replaces the archived TODO.md

## Context

ADR-001 established a deliberate "no code audit" rule during roadmap creation. The rationale: writing the specification from scratch prevents the spec from being constrained by what happens to exist in `template/` today. The spec describes what the system SHOULD look like, not what it DOES look like.

This creates a blind spot. The ROADMAP may describe tasks that are already implemented, partially implemented, or implemented incorrectly. Without a verification pass, the action register will contain stale TODO items for things that are already DONE, and may miss items that ARE missing but were never captured in the spec.

The archived TODO.md attempted this audit but was organized by component, not by spec task, and used PARTIAL statuses that hid real gaps. The verification pass replaces it.

## Decision

The verification pass is a single, time-boxed milestone that runs after the ROADMAP and all spokes are complete but before any implementation work begins.

### Timing

The verification pass runs exactly once: after ROADMAP.md and all spoke files are approved as complete, and before any task in the action register is marked DONE via implementation work.

### Method

For each **[TODO]** task in the action register:

1. **Check existence**: Does the expected artifact exist in `template/` or `scripts/`? If yes, mark the task **[EXISTS]** (not yet DONE — existence does not imply correctness).
2. **Check correctness**: Does the existing implementation match the spec? Check against the ADR that governs this task, the verification criterion in the action register, and the spoke that describes the feature. If yes, mark the task **[DONE]** . If no, file a sub-task to fix the mismatch and leave the original task **[TODO]** .
3. **Check sufficiency**: Does the existing implementation cover all the cases the spec requires? Edge cases, error paths, phase transitions. If gaps exist, file sub-tasks.
4. **No spec change during verification**: If the implementation reveals a flaw in the spec (e.g., the spec requires something impossible), file an issue in Open Questions — do not mutate the spec during verification. Spec changes are a separate session after verification completes.

### Output

The verification pass produces exactly one artifact: an updated action register in ROADMAP.md. Each task's status reflects the verification result. Sub-tasks for mismatches are added to the action register.

### Scope

| What is checked | What is NOT checked |
|---|---|
| `template/agent/AGENTS.md` | `~/.pi/agent/` (live install) |
| `template/agent/extensions/*/index.ts` | `plans/archived/` (dead history) |
| `template/agent/agentbridge_tools.yaml` | `docs/` (documentation is checked separately) |
| `scripts/tool_routing/` | Packages installed by `pi install` |
| `template/agent/settings.json` | | 
| `template/agent/packages.yaml` | |

### Who performs it

The verification pass is performed by the same agent or contributor who wrote the ROADMAP. They already know the spec and can efficiently check existence and correctness. A reviewer (human or subagent) validates the verification pass output, not the original spec.

### Exit criteria

The verification pass is complete when:
- Every **[TODO]** task in the action register has been checked
- No task remains with an unverified status
- Mismatches between spec and implementation are recorded as sub-tasks
- The updated action register is committed

## Alternatives Considered

### Continuous verification (check as you write each spoke)
- **Wins**: Earlier feedback, no separate time-boxed pass
- **Loses**: Contaminates the spec with implementation knowledge. If you write a spoke and immediately check `template/`, the spoke will be shaped by what exists, not by what the system needs. This defeats the purpose of the "no code audit" rule.
- **Rejected because**: The whole point is an unbiased spec. Continuous verification reintroduces the bias.

### Defer verification until implementation time
- **Wins**: Least overhead up front, implementer checks as they go
- **Loses**: Risk of wasted work — implementer spends time building something that already exists, or building something that conflicts with an existing implementation they didn't know about. The blind spec creates real inefficiency.
- **Rejected because**: The cost of a single time-boxed verification pass is lower than the cumulative cost of implementing already-done work.

### Subagent-performed verification
- **Wins**: Parallel, fast, separate context
- **Loses**: Subagent doesn't have the full spec context. May miss subtle correctness issues that the spec author would catch.
- **Rejected for initial pass**: The first verification pass is manual, performed by the spec author. Future passes (after implementation or spec changes) may use a subagent.

## Consequences

### Positive

- Closes the blind spot created by ADR-001's "no code audit" rule
- Single time-boxed pass is cheaper than continuous partial checks
- Verification output is a single artifact (updated action register) — no new files needed
- Prevents wasted implementation work on already-done features

### Negative

- Requires the spec to be fully complete before verification starts — no iterative spec-and-check
- If the spec is large, a single verification pass may take significant time
- The spec author must switch from "write mode" to "audit mode", which is a context shift

### Neutral

- Verification may reveal that some spec requirements are impossible with the current extension API. These go to Open Questions, not into the spec.
- If verification reveals a fundamentally wrong spec assumption, the spec may need significant revision. This is healthy but may feel like backtracking.

## Open Questions

- Should the verification pass also check `docs/` for documentation accuracy? Tentatively: no. Documentation is a separate pass that happens after implementation is stable.
- Should verification results be stored in a file (e.g., `verification-results.md`) or only in ROADMAP.md? Tentatively: only in ROADMAP.md. One artifact, one source of truth.

## Documentation Impact

- `ROADMAP.md`: Add a "Verification Status" section or note near the action register. Reference this ADR.
- No other files need changes — the verification pass updates ROADMAP.md in place.