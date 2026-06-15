# ADR-006: BM25S for Agent-Side Tool Search

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-001 (hub-and-spoke structure for recording the decision).

## Date

2026-06-14

## Key Terms

- **search-before-invoke**: Pattern where the agent's task intent is used to search for candidate tools before the agent picks one. Inverts the invoke-then-correct model.
- **agent-side tool search**: A retrieval layer that narrows 40+ agentbridge tools to 3-5 candidates based on the agent's task query.
- **BM25S**: A lexical BM25 retrieval library (bm25s-retriever) with PyStemmer stemming. Pure in-memory, no GPU, no training data.

## Decision Drivers

- Must narrow 40+ agentbridge tools to 3-5 candidates per task query
- Must have deterministic, explainable scores (for audit and debug)
- Must not require GPU or embedding API calls
- Must not require training data or offline model building
- Must run faster than 100ms per query (not the bottleneck vs LLM inference)
- Should not add Python toolchain dependencies outside standard data-science packages

## Context

The agent has 40+ agentbridge tools available. The current system puts all
of them in the system prompt via agentbridge_tools.yaml. Research from
Tool Forge (99.49% context reduction), lazy-tool (search-then-invoke),
and agent-tool-router (centroid retrieval at 50µs) all showed that
narrowing candidates before tool selection improves context usage and
reduces wrong-tool errors.

The prefilter_spec.md (now archived) designed a BM25S-based pre-filter.
A query script exists at `scripts/tool_routing/bm25s_query.py`. A tool
registry at `scripts/tool_routing/tools.yaml` maps tools to phases.

What remained open: is BM25S the right search method, or should we use
one of the alternatives?

## Decision

BM25S is the chosen search method for agent-side tool search.

BM25S satisfies all decision drivers: deterministic (same query = same
results every time), token-frequency-based scoring is fully explainable,
no GPU needed, no training data required, ~9ms per query in Python CPU.

The decision is settled. BM25S will be the search layer in the Phase 3
pi extension hook. No re-evaluation unless BM25S fails production
benchmarks (pass criteria defined below).

### Pass criteria (re-evaluation triggers)

If any of these conditions are observed in production, BM25S should be
re-evaluated against alternatives:

1. **Mean top-1 accuracy <60%** on a labeled test set of 50 typical
   agent task queries. (Current centroid retrieval baseline: 76.5%
   top-1 cold on 129 MCP tools.)

2. **Query latency >200ms** average on the target hardware (MacBook M-series).
   (Current BM25S latency on tools.yaml: ~9ms.)

3. **Discovery failure**: The agent consistently picks tools NOT in the
   top-5 candidates, meaning lexical matching systematically misses the
   right tool for common task types.

4. **Online learning reduces accuracy**: Correction tracking makes
   results worse, not better (overfitting to corrected pairs).

If any trigger fires, the fallback path is agent-tool-router's centroid
retrieval (50µs, 76.5% top-1, existing training data from 14K traces).

### What BM25S is NOT for

BM25S does NOT replace routing-hooks phase filtering. BM25S narrows the
tool catalog by task intent. Phase filtering restricts by current work
mode. They operate in sequence:

```
Task query → BM25S (top-5 by intent) → Phase filter (intersection) → Agent picks
```

BM25S does NOT replace the bash blocking rules. Bash blocking is about
command hygiene (don't grep in the shell, use agentbridge). BM25S is
about tool selection (which of 40 agentbridge tools is right for this
task). Different layers.

## Alternatives Considered

### Centroid retrieval (agent-tool-router)

- **Performance**: 76.5% top-1 cold, 88.2% top-3. 50µs per query. Markov-2
  history rerank available.
- **Cost**: Requires ~6 MB model download. scipy/numpy dependencies.
  Training data from external benchmarks (14K traces from tau-bench,
  Hermes, ToolACE, SWE-bench, OSWorld) — may not match pi's usage patterns.
- **Verdict**: Best fallback. If lexical BM25S fails the pass criteria,
  centroid retrieval is the next step. Markov-2 history rerank could be
  added separately as a Phase 4 enhancement regardless of search method.

### Band classification (microresolve)

- **Performance**: 50µs per query. Confidence bands. Online learning.
  Multilingual.
- **Cost**: Rust core. Requires building "packs" (seed phrases per intent).
  Overkill for 40 tools — designed for hundreds to thousands of tools.
- **Verdict**: Rejected for now. BM25S handles 40 tools with negligible
  complexity. microresolve's online learning pattern (Bandit-inspired
  correction tracking) is worth adopting for Phase 4, but the search
  method stays BM25S.

### Vector search (lazy-tool)

- **Performance**: Semantic matching. SQLite + vector store.
- **Cost**: Requires embedding model (GPU or API). Non-deterministic
  output. Harder to debug — "why did this tool match?" requires inspecting
  embedding space.
- **Verdict**: Rejected. Tool routing is a lexical task. Tool names and
  descriptions are carefully written, discriminative text. Semantic search
  adds complexity without measurable lift for this use case.

### No search layer (current state)

- **Performance**: Zero latency. Full catalog always exposed.
- **Cost**: Agent must scan 40+ tools for every decision. Context bloat
  from full tool descriptions. Higher wrong-tool rate (no filtering).
- **Verdict**: Rejected. Research from Tool Forge (99.49% reduction),
  lazy-tool, and agent-tool-router all document that context reduction
  measurably improves tool selection.

## Consequences

### Positive

- Deterministic, explainable tool candidate selection
- No GPU, no training data, no model downloads
- ~9ms query latency in Python CPU — negligible vs LLM inference time
- Gradual upgrade path: MVP is Python subprocess, optimizable to in-process later
- Online learning (Phase 4) is additive — doesn't change the search foundation

### Negative

- Lexical-only: synonyms and paraphrases may miss the right tool.
  Mitigation: tools.yaml descriptions should include common synonyms.
- Python dependency for the search layer (bm25s, PyStemmer, PyYAML).
  If the project moves to an all-Rust toolchain, this is a conversion cost.
- No built-in history awareness (no Markov-2). Phase 4 could add it as
  a separate rerank step, but it won't be as tight as agent-tool-router's
  integrated approach.

### Neutral

- The search extension hook (Phase 3) still needs to be built. BM25S
  being settled removes the "which search method?" variable.
- Phase 4 online learning is deferred. It's implementation work, not
  architectural.

## Open Questions

- Should the BM25S index be regenerated on every pi startup (lazy build)
  or once on install (stored build)? Affects Phase 1 design.
- Should the search layer cache frequent queries? (e.g., "find callers of X"
  always maps to find_references — cache the mapping.)

## Documentation Impact

- `plans/automatic_tool_routing/spoke-bm25s-rollout.md`: Reference this ADR. The "Why BM25S" table is superseded by this ADR's formal analysis.
- `scripts/tool_routing/bm25s_query.py`: Add comment referencing ADR-006.