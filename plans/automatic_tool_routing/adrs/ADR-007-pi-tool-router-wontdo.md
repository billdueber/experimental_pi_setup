# ADR-007: pi-tool-router Integration (WONTDO)

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-006 (choosing BM25S as the search method determines the
integration surface). Open question Q5 from findings.md.

## Date

2026-06-14

## Key Terms

- **pi-tool-router**: An existing pi package that implements capability-based
  routing. Maps keywords → capabilities → tools with priority, cost, and
  capability matching. Available via `pi install`.
- **capability-based routing**: Tools are selected by what they can do
  (capabilities) rather than by task description (lexical matching).
- **phase-based routing**: Tools are selected by the agent's current work
  mode (phase), with phase allowlists. The BM25S layer provides
  task-specific narrowing within the allowed phase set.

## Decision Drivers

- Must not introduce external dependency that constrains the phase model
- Must not add a second routing layer that competes with routing-hooks
- Must keep the routing system understandable — one flow, one governance model
- Should not duplicate functionality that already exists in routing-hooks

## Context

Open question Q5 from findings.md asked: "pi-tool-router already implements
capability-based routing. Could it be used as the routing engine instead of
building purpose-aware hooks from scratch?"

At the time, this was a valid question. pi-tool-router's pattern (keywords
→ capabilities → tools with confidence scoring) overlaps with what the
BM25S pre-filter + phase filtering + bash blocking system achieves.

Since then, three things changed:

1. **Phase-based governance was chosen** (ADR-005). The routing system is
   organized around phases, not capabilities. pi-tool-router doesn't model
   phases — it models capabilities. Using it would mean either mapping
   capabilities to phases (another translation layer) or replacing the
   phase model entirely. Neither is desirable.

2. **BM25S was chosen** (ADR-006). The search layer is BM25S, which is
   lexical and deterministic. pi-tool-router's capability matching uses
   a different approach (priority + cost + capability score). Running both
   would create a dual-routing system where the agent gets suggestions from
   two different models, making debugging harder.

3. **routing-hooks already implements the 3-layer governance**. The safety
   gate, phase boundaries, and bash blocking are all in pi-native code.
   Adding pi-tool-router would mean either replacing part of routing-hooks
   (disruptive) or layering another system on top (bloated).

## Decision

pi-tool-router integration is **WONTDO**.

The decision is conditional: build the custom BM25S + routing-hooks
system. Only reconsider pi-tool-router if BM25S fails two or more of
the ADR-006 pass criteria AND the centroid retrieval fallback also fails.

| Condition | Action |
|---|---|
| BM25S meets all pass criteria | Keep custom. pi-tool-router stays WONTDO permanently. |
| BM25S fails but centroid succeeds | Remediate BM25S or switch to centroid. pi-tool-router still WONTDO — centroid is the fallback, not pi-tool-router. |
| BM25S AND centroid both fail | Re-open ADR-007. Evaluate pi-tool-router against the current architecture. |

**What pi-tool-router offers that we might still adopt piecemeal**:
- Confidence scoring with reasoning trace — already planned for Phase 3 confidence bands
- Multi-strategy selection (auto, priority, cost, capability) — the phase model replaces this with simpler single-strategy routing
- TOOL_CAPABILITIES registry — we don't need this because tools are scoped by phase, not capability

None of these are exclusive to pi-tool-router. They're design patterns
that can be adopted independently without the package dependency.

## Alternatives Considered

### Use pi-tool-router as the primary routing engine

- **Wins**: Existing code, proven pattern, confidence scoring built-in.
- **Loses**: Phase model must be reimplemented on top of pi-tool-router's
  capability model. Two routing systems compete for authority. Migration
  cost to replace routing-hooks functionality.
- **Rejected because**: Phase-based governance is the organizing principle.
  pi-tool-router doesn't model phases. Rebuilding phase awareness on top
  of pi-tool-router would be more work than continuing the current path.

### Use pi-tool-router as an advisory layer alongside BM25S

- **Wins**: Get capability-based suggestions as a second signal.
- **Loses**: Two suggestion sources (BM25S and pi-tool-router) create
  confusion when they disagree. More system prompt bloat from both.
  No evidence that dual-source routing improves accuracy over single-source.
- **Rejected because**: Complex systems should not add components that
  duplicate existing function without measured benefit. No such measurement
  exists.

## Consequences

### Positive

- Single routing path: BM25S → phase filter → bash block → agent chooses
- No external dependency on pi-tool-router (no version pinning, no API drift)
- routing-hooks remains the sole authority for routing governance
- Phase model is not constrained by pi-tool-router's capability vocabulary

### Negative

- pi-tool-router's confidence scoring with reasoning trace must be
  built from scratch in the Phase 3 extension hook
- pi-tool-router's multi-strategy selection (cost-aware routing) is
  unavailable. If cost-aware routing becomes important, it must be
  built separately.
- If BM25S fails AND centroid fails, we've lost a known-good alternative.
  The re-evaluation gate mitigates this.

### Neutral

- pi-tool-router remains installable via `pi install`. If a future
  contributor wants to evaluate it, they can do so without reverting
  this ADR.
- The "piecemeal adoption" of pi-tool-router patterns (confidence bands,
  reasoning traces) is explicitly allowed and not blocked by this ADR.

## Open Questions

- Should any pi-tool-router patterns be adopted in Phase 3 (confidence
  bands, scoring traces)? Tentatively: yes, adopt the confidence band
  idea. The implementation is specific enough that we don't need the
  package.

## Documentation Impact

- `plans/automatic_tool_routing/Roadmap.md`: No direct impact. pi-tool-router
  was not in the action register.
- `docs/project_overview.yaml`: pi-tool-router is not a documented plan item.
  No update needed.