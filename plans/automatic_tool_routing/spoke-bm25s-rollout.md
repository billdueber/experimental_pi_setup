# Spoke: BM25S Rollout

4-phase implementation plan for BM25S-based lexical tool routing.
Design spec archived at `plans/archived/tool_routing/prefilter_spec.md`.

## Why BM25S

| Approach | Verdict | ADR |
|---|---|---|
| BM25S (bm25s-retriever) | **Primary choice**. Lexical, deterministic, no GPU, explainable scores. Tool names + descriptions are lexically discriminative. | 006 |
| Centroid retrieval (agent-tool-router) | Fallback if lexical underperforms. Requires training data + ~6 MB model download. | 006 |
| Band classification (microresolve) | Overkill for 40 tools. Rust core, seed phrases per intent. | 006 |
| Vector search (lazy-tool) | Unnecessary. Tool routing is lexical, not semantic. | 006 |

## Architecture

```
Agent declares task ("find callers of authenticate")
        │
        ▼
BM25S Pre-Filter
  - Index: AB tool names + descriptions + purpose tags
  - Query: agent's declared task string
  - Returns: top 3-5 tool names + softmax scores
        │
        ▼
Agent selects from shortlist
        │
        ▼
Hooks validate: phase? target known? authority?
```

## Index format

Each AB tool is a BM25S document. Source of truth: `scripts/tool_routing/tools.yaml`.

```yaml
# tools.yaml entry shape
- name: find_references
  description: "All usages of a symbol across the project. Follows renames."
  purposes: [explore, decide]
  category: symbol_nav
  fallback: ctx_grep
```

## Scoring

- BM25S with k1=1.2, b=0.75
- PyStemmer English stemming
- Softmax normalization with configurable temperature:
  - Low (0.3): aggressive — best match only
  - Default (1.0): balanced
  - High (3.0): permissive — broader set
- Cutoff threshold: 0.1 (scores below discarded)

## Phase-aware filtering

When agent has a declared phase, filter index to tools matching that
phase before scoring. Enforces phase boundaries at retrieval level.

## Always-on tools (bypass BM25S entirely)

- `agentbridge_scan` — recovery (reconnect IntelliJ)
- `mem_save` / `mem_search` — memory in any phase
- `ctx_search` — knowledge retrieval
- `read` / `edit` / `write` — fallback when AB unavailable

Maps to ITR's "safety overlay" concept.

## Research background

The BM25S pre-filter was informed by 5 external research sources.
Full details in `plans/archived/tool_routing/findings.md`. Key takeaways:

### bm25s-retriever (primary source)

A lightweight lexical retrieval library using BM25S + PyStemmer. No GPU,
no vector DB, no training data. The homepage made the case that tool
routing is a lexical task: tool names and descriptions are carefully
written, discriminative text. Semantic search adds complexity without
measurable lift. This was the direct inspiration for the pre-filter.

**What to adapt**: BM25S pre-filter with configurable temperature,
softmax cutoff threshold, and phase-aware filtering.

### agent-tool-router

Centroid retrieval using TF-IDF trained on 14K traces from public agent
benchmarks. 76.5% top-1, 88.2% top-3 on 129 MCP tools cold start.
Markov-2 history-aware reranking adds +4.4pp top-3. ~50µs per query
(Rust) or ~9ms (Python CPU).

**What to adapt**: Adopted as the BM25S fallback path (ADR-006). Markov-2
is deferred to Phase 4 as an optional rerank step. The 50µs benchmark is
the target for Rust/Node native optimization (post-MVP).

### lazy-tool

Local-first MCP tool discovery using search-then-invoke. Rather than
putting all tools in the system prompt (current pi approach), index them
and search by task intent before the agent ever tries to invoke one.

**What to adapt**: The inverted model (search before invoke, not invoke
then correct). This is the architectural insight behind the BM25S
architecture diagram above.

### ITR (Instruction Tool Router)

Hybrid retrieval (dense + sparse) for tool selection within a token
budget. Key contribution: always-on safety overlay — critical recovery
tools must bypass the filter.

**What to adapt**: The always-on tool list (agentbridge_scan, mem_save,
ctx_search, read/edit/write). Confidence-gated fallback (high = no
intervention, medium = warn, low = block) maps to Phase 3 confidence
bands.

### Tool Forge

Intent-scoped routing with compact catalog records. Two-level selection:
profile (task type) determines the universe, session (intent) selects
within it. Demonstrated 99.49% context reduction.

**What to adapt**: The Row 6 correction (ctx_overview before AB
get_project_info) came from Tool Forge's two-level model. The 99.49%
reduction validates that exposing 3-5 candidates instead of 40+ works.

**Status**: **[TODO]**

Build script that:
1. Reads `scripts/tool_routing/tools.yaml` for tool names + descriptions
2. Reads `template/agent/agentbridge_tools.yaml` for full metadata
3. Builds BM25S index with PyStemmer
4. Saves index to `scripts/tool_routing/bm25s_index/`
5. Regenerates when tools.yaml changes (hash check)

**Output**: Serialized BM25S index on disk. No runtime build need.

## Phase 2: Query script

**Status**: **[DONE]**

`scripts/tool_routing/bm25s_query.py` with:
- `--query` : task string (required)
- `--phase` : filter to tools matching this phase (optional)
- `--k` : top-k results (default: 5)
- `--scores` : include softmax scores in output
- `--temperature` : softmax temperature (default: 1.0)

**Current limitation**: Loads YAML and builds retriever at runtime
every call (no pre-built index). Phase 1 fix eliminates this.

## Phase 3: Pi extension hook

**Status**: **[DONE]** — see `template/agent/extensions/bm25s-router/index.ts`

A standalone pi extension (`bm25s-router`) that implements the search-before-invoke pattern:

1. **Intercepts agentbridge tool calls** via `pi.on("tool_call")`
2. **Parses task intent** from last assistant message (falls back to user message)
3. **Detects current phase** (duplicates detectPhase() from routing-hooks — 15 lines)
4. **Queries BM25S** with parsed task + current phase via `bm25s_query.py` subprocess
5. **Caches results** per unique task — no redundant queries for same task across multiple tools
6. **Injects steer message** when chosen tool is NOT in top-k:
   `[bm25s-router] For "find callers of authenticate" consider: find_references, get_call_hierarchy, search_symbols. (chose: git_diff)`

**Design decisions**:
- **Warn only, never block** — agentbridge tool choice is less destructive than bash
- **Standalone extension** — not merged into routing-hooks (separation of concerns)
- **Phase detection duplicated** — avoids shared-module infra for 15 lines of regex
- **User message fallback** — when no assistant message exists before tool call
- **Silent skip on error** — if bm25s_query.py or Python is unavailable, extension silently passes through

**Integration options**:

| Option | Pro | Con | Recommendation |
|---|---|---|---|
| Python subprocess (spawn script) | Simple, works with any extension | ~50ms per query | **MVP** — 50ms is negligible vs LLM inference. ADR-008 documents upgrade path. |
| In-process Rust/Node native | ~50µs per query | Build complexity, native deps | Post-MVP optimization |
| FastAPI REST service | Language-agnostic, debuggable | ~5ms local network | Not needed at this scale |

## Phase 4: Online learning

**Status**: **[DONE]**

Three-layer implementation:

### 1. Correction journal (JSONL, in bm25s-router extension)
- `writeCorrection()` fires after every steer injection
- Records: timestamp, task, phase, recommended[], chosen
- Appended to `~/.pi/agent/scripts/tool_routing/corrections.jsonl`
- Non-blocking — failures silently ignored
- `/bm25s-stats` slash command shows total corrections, per-tool breakdown, accuracy

### 2. Correction-boosted index (in bm25s_query.py)
- `load_corrections()` reads JSONL, aggregates task texts by chosen_tool
- `build_synthetic_docs()` creates Document objects: `correction_{tool}` with concatenated task texts
- Filter: min 3 corrections per tool before inclusion, max 5 synthetic docs per tool (prevents overfitting)
- `--apply-corrections` flag triggers correction-aware index build
- `--corrections-stats` flag prints stats JSON without running a query

### 3. Accuracy guard
- 20-entry hand-labeled test set (TEST_SET constant in bm25s_query.py)
- Before applying corrections: run TEST_SET → baseline accuracy
- After applying corrections: run TEST_SET → boosted accuracy
- If boosted < baseline: corrections SKIPPED, warning to stderr, unboosted index used instead
- Freshness check: index pkl must be newer than corrections.jsonl AND tools.yaml

### Trigger
- Extension passes `--apply-corrections` on every query when corrections.jsonl exists and has content
- Python side checks mtime: if index is newer than corrections, skips rebuild (cache hit)
- No separate rebuild daemon — rebuild is lazy (happens on first query after corrections are written)

## Dependencies

Python packages needed:
- `bm25s` — BM25S retrieval
- `PyStemmer` — stemming
- `PyYAML` — parse tools.yaml

`scripts/tool_routing/requirements.txt` created (task 4.8):
```
bm25s>=0.3.9
vrraj-bm25s-retriever>=1.0.2
PyYAML>=6.0
```

## Action register (spoke-scoped)

| Task | Status |
|---|---|
| Phase 1: Build script for BM25S index from tools.yaml | **[DONE]** |
| Phase 2: Pre-built index loading (not runtime build) | **[DONE]** |
| Phase 3: Pi extension hook for BM25S suggestions | **[DONE]** |
| Phase 3: Confidence bands with intervention levels | **[DONE]** |
| Phase 3: Always-on tool bypass | **[DONE]** |
| Phase 4: Online learning (correction tracking + rebuild) | **[DONE]** |
| requirements.txt for Python deps | **[DONE]** |

These correspond to ROADMAP.md tasks 4.1 through 4.8.