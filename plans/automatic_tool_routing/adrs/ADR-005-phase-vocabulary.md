# ADR-005: 6-Phase Vocabulary

## Status

Accepted

## Supersedes / Depends on

Supersedes the implicit 10-phase model from earlier AGENTS.md versions.
Depends on ADR-001 (hub-and-spoke structure for recording the decision).

## Date

2026-06-14

## Key Terms

- **phase**: Current work mode — determines which tools are allowed and which transitions are safe.
- **sub-activity**: A granular task within a phase (e.g., evaluate within validate). NOT a phase — not tracked by routing-hooks.
- **phase allowlist**: Set of agentbridge tools permitted in a given phase (defined in routing-hooks PHASE_TOOLS).

## Decision Drivers

- Must be simple enough that the agent can self-declare phase without cognitive overhead
- Must be action-guiding — each phase has a clear tool chain and exit condition
- Must map to the governed-skill-tree's proven controller model
- Must not require PHASE_TOOLS entries for no-agentbridge phases
- Should collapse granular phases (evaluate, produce_report, delegate, collect) into broader ones where they share tool chains

## Context

Earlier versions of AGENTS.md defined 10 phases: explore, decide, implement,
validate, evaluate, produce_report, handoff, delegate, collect, archive.

In practice, this caused two problems:

1. **Phase detection noise**: The agent had to declare one of 10 phases.
   Routing-hooks only implemented 6 — produce_report, delegate, collect, and
   archive had no PHASE_TOOLS entries. This meant phase declarations for
   those 4 phases caused false "tool not in phase" steer messages for any
   tool call.

2. **Tool chain overlap**: evaluate and validate share the same tool chain
   (get_compilation_errors, get_problems, get_highlights, get_coverage).
   produce_report uses only ctx_execute + write — no agentbridge tools —
   so it doesn't need PHASE_TOOLS at all. delegate and collect use only
   the subagent tool and ctx_execute — no agentbridge tools.

External research (governed-skill-tree) validated a 6-phase model:
explore, decide, implement, validate, handoff, archive. This model is
proven in production and satisfies all decision drivers.

## Decision

Adopt 6 phases for the routing system:

| Phase | Purpose | Tool chain | PHASE_TOOLS needed? |
|---|---|---|---|
| **explore** | Gather context, inspect, reduce ambiguity | ctx_overview → agentbridge(find_references, get_type_hierarchy, get_call_hierarchy) → ctx_execute_file | Yes (21 tools) |
| **decide** | Choose direction, classify risks, lock scope | ctx_callgraph → agentbridge(get_type_hierarchy) → mem_save | Yes (5 tools) |
| **implement** | Edit files, execute bounded changes | agentbridge(refactor, edit_text, ...) → agentbridge(optimize_imports, format_code). Fallback: read+edit | Yes (15 tools) |
| **validate** | Test, compile, inspect quality, produce report | agentbridge(get_compilation_errors) → agentbridge(run_tests) → ctx_execute(aggregate) → write | Yes (8 tools) |
| **handoff** | Compress status for next session or worker | mem_session_summary → ctx_search | No (mem tools only) |
| **archive** | Close out when complete | mem_session_summary → mem_session_end | No (mem tools only) |

**What happens to the 4 dropped phases**:

| Dropped phase | Merge into | Rationale |
|---|---|---|
| evaluate | validate | Same tool chain (compilation errors, problems, highlights, coverage). validate covers both checking correctness and assessing quality. |
| produce_report | validate → write step | Report writing is the final step of validate, not a separate phase. Adds no unique tool chain. |
| delegate | implement | Subdivision of work is the first step of implementing a multi-part change, not a standalone phase. |
| collect | implement | Gathering subagent results is a mid-implement task. Read + ctx_execute + mem_save fits naturally in implement. |

**Transition rules** (updated for 6 phases):

| From | To | Precondition |
|---|---|---|
| explore | decide | Main uncertainty reduced enough to choose a bounded path |
| decide | implement | Target is named explicitly. NOT context-inferred. |
| implement | validate | Meaningful artifact exists to check |
| implement | delegate | Subagents needed for parallel sub-work |
| delegate | collect | Subagents have returned results |
| validate | handoff | Pausing, context is long, or another window continues |
| validate | archive | Requested goal is complete enough to stop |
| any | explore | New information invalidates current understanding |

**Impact on routing-hooks**:

- Phase type reduces from `"explore" | "decide" | "implement" | "validate" | "evaluate" | "handoff"` to `"explore" | "decide" | "implement" | "validate" | "handoff" | "archive"`
- PHASE_TOOLS.handoff becomes empty set (no agentbridge tools)
- PHASE_TOOLS.archive added (empty set)
- PHASE_TOOLS validate expands to include evaluate's tools (they were already the same set)
- PHASE_PATTERNS regexes unchanged except type narrowing

## Alternatives Considered

### Keep 10 phases

- **Wins**: More granular. Each activity has its own phase declaration.
- **Loses**: 4 of 10 phases have no PHASE_TOOLS entries. Creates false "tool not in phase" warnings. More cognitive load for phase declaration. No evidence that finer granularity improves routing accuracy.
- **Rejected because**: The 4 phantom phases create more noise than value. 6 phases cover all routing-relevant distinctions.

### Single-phase model (no phase awareness)

- **Wins**: Zero complexity. Agent always has full tool access.
- **Loses**: No phase-based gating. Agent can call refactor tools during explore. Bash blocking loses context. Purpose-aware steering impossible.
- **Rejected because**: Phase awareness is the core of the governance system. Without it, tool routing is just a flat priority list.

### 5-phase model (drop archive from the 6)

- **Wins**: One fewer phase. "archive" is rarely declared.
- **Loses**: archive has a unique exit condition and tool chain (mem_session_end). If the agent skips it, sessions don't close properly.
- **Rejected because**: archive is rarely needed but when it is, it's critical for session hygiene. Keeping it costs ~100 B in AGENTS.md and one empty PHASE_TOOLS entry.

## Consequences

### Positive

- Phase detection is simpler — only 6 patterns to match
- Every phase either has a PHASE_TOOLS entry or explicitly doesn't need one
- No phantom phases causing false steer messages
- ALigned with governed-skill-tree's proven controller model
- Reduces AGENTS.md phase table size (~40% fewer rows)

### Negative

- evaluate/produce_report/delegate/collect lose standalone identity. Someone who wants "report writing mode" must read the note that it's part of validate's final step.
- Phase transition rules need updating. produce_report's transition (evaluate → produce_report) disappears; it's now an implicit step within validate.
- Existing experiments (spoke-experiments.md) use "find_root_cause" as a purpose — this no longer maps to a phase. Must update experiment scope.

### Neutral

- The 6-phase model was the alternative in findings.md R2. Adopting it is a return to external precedent, not a novel choice.
- routing-hooks extension needs a small refactor: remove evaluate from Phase type, merge its tools into validate, add archive. This is bounded work (~30 lines changed).

## Open Questions

- Should explore absorb any of delegate's behavior? Currently delegate is in implement, but subdivision could also happen during explore ("I need to understand these 3 subsystems"). Tentatively: no. Subdivision during explore is still exploration.
- What happens when the agent declares a dropped phase name (evaluate, produce_report, delegate, collect)? Routing-hooks should NOT warn — just treat as an alias for the parent phase. This avoids breaking existing sessions.

## Documentation Impact

- `template/agent/AGENTS.md`: Phase definitions table reduces to 6 rows. Transition rules updated.
- `template/agent/extensions/routing-hooks/index.ts`: Phase type narrowed. PHASE_TOOLS.validate expanded. PHASE_TOOLS.archive added. PHASE_TOOLS.handoff emptied. PHASE_PATTERNS unchanged.
- `plans/automatic_tool_routing/spoke-phase-model.md`: Phase table updated to 6 phases. Gaps section removed (no more gaps).
- `plans/automatic_tool_routing/spoke-experiments.md`: "find_root_cause" changed to "explore" in Expected output table.
- `docs/governed-routing-guide.md`: Updated phase list.