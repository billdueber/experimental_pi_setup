# BM25S Pre-Filter: Design Spec

## Purpose

Narrow 40+ agentbridge tools to 3-5 candidates before the agent selects.
Reduces context bloat and prevents tool selection errors from catalog
overload. Follows the search-before-invoke pattern validated by
bm25s-retriever, agent-tool-router, microresolve, and lazy-tool.

## Architecture

```
Agent declares task intent
        |
        v
BM25S Pre-Filter (lexical retrieval)
  - Index: agentbridge tool names + descriptions + purpose tags
  - Query: the agent's declared task ("find all callers of authenticate")
  - Returns: top 3-5 tool names + scores
        |
        v
Agent selects from shortlist
        |
        v
Hooks validate: phase? target known? authority?
```

## Why BM25S over alternatives

| Approach | Pros | Cons | Verdict |
|----------|------|------|---------|
| BM25S (bm25s-retriever) | Lexical, deterministic, no GPU, no training, explainable scores, PyStemmer stemming | Pure lexical — won't match semantic paraphrasing | **Primary choice**. Tool names + descriptions are lexically discriminative. |
| Centroid retrieval (agent-tool-router) | 76.5% top-1 cold on 129 MCP tools, Markov-2 history rerank, 14K-trace training data | Requires training data, scipy/numpy deps, ~6 MB model download | **Good fallback** if lexical underperforms. |
| Band classification (microresolve) | 50µs per query, confidence bands, online learning, multilingual | Rust core, requires building packs (seed phrases per intent), overkill for 40 tools | **Heavy**. For 40 tools, lexical is sufficient. |
| Vector search (lazy-tool) | Semantic matching, SQLite + vector store | Requires embeddings, GPU or API call, non-deterministic | **Unnecessary**. Tool routing is lexical, not semantic. |

## Index format

Each agentbridge tool gets a BM25S document:

```yaml
# agentbridge_tools.yaml (input to indexer)
tools:
  - name: find_references
    description: "All usages of a symbol across the project. Semantic — follows renames and imports. Returns structured results with file, line, column."
    purposes: [explore, decide]
    category: symbol_nav
    fallback: ctx_grep

  - name: refactor
    description: "Safe atomic rename, extract method, inline, or safe delete. Updates all references across the project. Actions: rename, extract_method, inline, safe_delete."
    purposes: [implement]
    category: edits
    fallback: read+edit

  - name: get_compilation_errors
    description: "Build errors without full build. Returns structured error objects with file, line, message. Faster than build_project."
    purposes: [validate, evaluate]
    category: diagnostics
    fallback: ctx_execute("npm run build")
```

## Query format

The agent declares its task as a natural language string:

```
"Find all callers of the authenticate function in the auth module"
"Rename PaymentService to BillingService across the project"
"Check if the build passes after the last change"
```

The pre-filter tokenizes the query (BM25S + PyStemmer), scores against
all indexed documents, returns top-k with softmax scores.

## Scoring

- BM25S with default k1=1.2, b=0.75
- PyStemmer English stemming
- Softmax normalization with configurable temperature:
  - Low temperature (0.3): aggressive — only the best match matters
  - Default (1.0): balanced
  - High temperature (3.0): permissive — broader candidate set
- Return only scores above cutoff threshold (default: 0.1)

## Integration points

### Option A: Python script called by pi extension

```
Agent tool call -> extension hook -> spawn `python bm25s_query.py "<task>"`
-> parse JSON output -> inject as steer message with top-k tools
```

Pro: Simple, works with any pi extension. Con: Process spawn overhead (~50ms).

### Option B: In-process BM25S (Rust/Python via napi)

Build a native Node module wrapping the BM25S index.
Query in-process with no spawn overhead.

Pro: ~50µs per query. Con: Build complexity, native deps.

### Option C: REST service

Run a small FastAPI server with the BM25S index loaded.
Extension makes HTTP call on tool selection.

Pro: Language-agnostic, debuggable, reusable. Con: Network overhead (~5ms local).

**Recommended**: Option A for MVP. Simple, no build system changes,
~50ms is negligible compared to LLM inference. Upgrade to Option B
or C if performance becomes an issue.

## Phase-aware filtering

The index includes `purposes` tags per tool. When the agent has a
declared phase, filter the index to only tools matching that phase
before scoring:

```python
def route(task: str, phase: str | None = None, k: int = 5):
    if phase:
        docs = [d for d in index if phase in d.purposes]
    else:
        docs = index
    return bm25s.search(task, docs, k=k)
```

This enforces phase boundaries at the retrieval level: in `implement`
phase, only `implement`-tagged tools are candidates.

## Always-on tools

Some tools bypass the pre-filter entirely. These are always exposed
to the agent regardless of phase or task match:

- `agentbridge_scan` — recovery (reconnect to IntelliJ)
- `mem_save` / `mem_search` — memory (record decisions in any phase)
- `ctx_search` — knowledge retrieval (needed in any phase)
- `read` / `edit` / `write` — fallback when agentbridge unavailable

These map to ITR's "safety overlay" concept: tools needed for recovery
and basic operation.

## Implementation plan

### Phase 1: Index generation (offline)

1. Parse `template/agent/agentbridge_tools.yaml` for tool names + descriptions
2. Add purpose tags from the phase definitions (which phase each tool serves)
3. Build BM25S index, save to disk
4. Regenerate index when agentbridge_tools.yaml changes

### Phase 2: Query script

1. `scripts/bm25s_query.py` — loads index, accepts query string, returns JSON
2. CLI: `python scripts/bm25s_query.py "find all callers of authenticate" --phase implement --k 3`
3. Output: `[{"tool": "find_references", "score": 0.87}, {"tool": "get_call_hierarchy", "score": 0.72}, ...]`

### Phase 3: Pi integration

1. Extension hook on tool selection: intercepts agentbridge calls
2. If agent tries to call a tool not in the pre-filter top-k, inject steer:
   "[bm25s-router] consider: find_references (0.87), get_call_hierarchy (0.72)"
3. Block or warn based on confidence band:
   - High (>0.8): no intervention
   - Medium (0.5-0.8): warn, allow agent to choose
   - Low (<0.5): block, force agent to pick from candidates

### Phase 4: Online learning (future)

Track corrections: when agent picks a tool not in top-k, record the
(task, correct_tool) pair. Periodically rebuild index with boosted
weights for corrected tools. This mirrors microresolve's online
learning and agent-tool-router's Markov-2 rerank.

## Open questions

1. **Token exposure**: How to expose top-k tools to the agent without adding them to the system prompt? Options: (a) inject via steer message, (b) replace agentbridge tool description with shortlist, (c) add a `bm25s_suggest` tool that the agent calls.

2. **Phase detection**: How does the extension know the agent's current phase? Options: (a) agent self-declares in conversation, (b) hook detects phase from tool patterns, (c) phase is always the first phase of the task type.

3. **Multi-tool tasks**: Some tasks legitimately need multiple tools from different phases. How to handle? BM25S returns top-k, agent picks as needed.

4. **Index freshness**: Agentbridge tools are static (defined in yaml). No need for dynamic reindexing. But if tools are added/removed, regenerate index.
