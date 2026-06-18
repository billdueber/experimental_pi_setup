# ADR-002: Task Status Classification

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-001 (established the hub-and-spoke system where tasks live)

## Date

2026-06-13

## Key Terms

- **task**: A concrete, verifiable unit of work in the action register or a spoke. NOT an aspiration or a category — a thing that can be true or false when checked.
- **DONE**: The task's criteria are met. Verification is possible by inspecting one file, running one command, or checking one config. If verification requires multiple sources, the task is too coarse and must be split.
- **TODO**: The task has not been started. The criteria for DONE are clear enough that someone could begin work.
- **WONTDO**: The task was evaluated and explicitly rejected. The ADR or action register entry records why.
- **PARTIAL**: Not a valid top-level status. If a task is partially done, decompose it into sub-tasks that are individually DONE or TODO.

## Decision Drivers

- Must eliminate ambiguity about whether work is complete
- Must prevent "PARTIAL" status from hiding unfinished work
- Must make verification straightforward — any reader can check DONE-ness
- Should force decomposition of coarse tasks until each is atomic

## Context

The previous TODO.md (now archived) used a mix of **[DONE]** , **[PARTIAL]** , and **[TODO]** statuses. In practice, PARTIAL was a catch-all for "some of this works" without defining what "some" means. A reader couldn't tell whether a PARTIAL item was 90% done or 10% done, and there was no mechanism to split it into the finished and unfinished parts.

For example, the previous audit had:

```
| Phase-aware steer messages | **[PARTIAL]** | Only grep, mv, sed use phase-aware steer functions.
```

This is not actionable. The reader doesn't know which of the other 7 bash rules need work, or what "phase-aware" means concretely. Under this ADR, that entry would be decomposed into:

- grep steer: phase-aware -> **[DONE]**
- mv steer: phase-aware -> **[DONE]**
- sed steer: phase-aware -> **[DONE]**
- find steer: phase-aware -> **[TODO]**
- cat steer: phase-aware -> **[TODO]**
- head steer: phase-aware -> **[TODO]**
- tail steer: phase-aware -> **[TODO]**
- ls steer: phase-aware -> **[TODO]**
- curl steer: phase-aware -> **[TODO]**
- ps steer: phase-aware -> **[TODO]**
- du steer: phase-aware -> **[TODO]**

Now a reader knows exactly what remains. A contributor can pick any **[TODO]** item and start work without needing to re-analyze the situation.

## Decision

Every task in the hub/spoke system carries exactly one of three statuses:

| Status | Meaning | When to use |
|--------|---------|-------------|
| **[DONE]** | Verifiably complete. A concrete test exists (file exists, config has value, test passes, etc.) | Inspection confirms the criteria. |
| **[TODO]** | Not started. Criteria for DONE are documented. | Work has not begun. |
| **[WONTDO]** | Evaluated and rejected. Reason recorded. | An alternative was chosen, or the task was deemed unnecessary. |

**[PARTIAL]** is not a valid status. Any task that would be PARTIAL must be decomposed until each sub-task is either **[DONE]** or **[TODO]** .

**Verification rule**: A task is **[DONE]** only when someone can inspect exactly one artifact (file, config value, test output, running process) and confirm the criteria. If verification requires assembling evidence from multiple sources, the task is too coarse — split it.

**Example in the action register:**

```
| Spoke | Task | Status | Verification | ADR |
|---|---|---|---|---|
| Phase model | Define phase transition rules | **[DONE]** | AGENTS.md §Transition rules exists | 002 |
| Phase model | Add delegate phase to routing-hooks Phase type | **[TODO]** | TypeScript type Phase includes "delegate" | 002 |
| Phase model | Add delegate allowlist to PHASE_TOOLS | **[TODO]** | routing-hooks PHASE_TOOLS has delegate entry | 002 |
```

Note: Phase model is not one task with status PARTIAL. It's three concrete tasks. Two are TODO, one is DONE.

## Alternatives Considered

### Keep PARTIAL as a valid status
- **Wins**: Less decomposition work up front, fewer rows in tables
- **Loses**: Ambiguity — a reader can't tell what's finished, what's not, or what "partial" means. Accumulates managerial debt (someone must re-analyze later).
- **Rejected because**: The whole point of this reorganization is clarity. PARTIAL is the opposite of clarity.

### Use percentage-complete (e.g., "30% done")
- **Wins**: More granular, feels precise
- **Loses**: Percentages are subjective and unverifiable. "30% done" by what measure? Lines of code? Requirements? Time spent? Different evaluators will disagree.
- **Rejected because**: False precision. Ternary status (DONE/TODO/WONTDO) is honest where percentages are not.

## Consequences

### Positive

- Reader always knows exactly where work stands on every task
- No ambiguous PARTIAL states to investigate
- Forces decomposition of coarse work items, which surfaces hidden complexity early
- Atomic tasks make it easy to parallelize work

### Negative

- More rows in action register tables (each coarse task becomes 3-10 sub-tasks)
- Decomposition is subjective — two people may split the same task differently

### Neutral

- Existing PARTIAL entries from the archived TODO.md must be decomposed. This work is visible in the action register of ROADMAP.md.

## Open Questions

- Should WONTDO tasks remain visible in the action register, or be moved to a separate "rejected" appendix? Tentatively: keep them visible with a struck-through or italicized row, so readers know the option was considered.

## Documentation Impact

- `ROADMAP.md`: action register must use DONE/TODO/WONTDO triage. No PARTIAL.
- All spoke files: task lists inside spokes must follow the same rule.