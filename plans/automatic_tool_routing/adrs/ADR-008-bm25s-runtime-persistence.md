# ADR-008: BM25S Runtime Persistence

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-006 (BM25S as search method).

## Date

2026-06-14

## Key Terms

- **In-process**: BM25 retrieval library loaded directly into the extension's process (Node.js). No subprocess spawn.
- **Python subprocess**: Current architecture — `execSync("python3 bm25s_query.py ...")` from the TS extension.
- **Proportional upgrade**: The smallest change that solves the actual bottleneck, not the most capable system.

## Decision Drivers

- Must not increase per-query latency beyond 100ms (current: ~50ms Python subprocess)
- Must not add JVM, Docker, or container dependencies
- Must handle up to 1000 tool documents (current: 40)
- Must support phase filtering before scoring
- Persistence format must survive pi upgrades (index in `~/.pi/agent/`)

## Context

ADR-006 chose BM25S (Python, bm25s-retriever) as the tool search method and settled the search-vs-embedding question. What it left open: how does the BM25 runtime persist between pi sessions?

The Phase 3 implementation (bm25s-router extension) uses Python subprocess: `execSync("python3 bm25s_query.py ...")`. This works but spawns Python on every query. During a review of alternatives, several more-capable systems were discussed:

- **SQLite FTS5** — BM25 scorer built into sqlite3, accessible from Node.js via better-sqlite3
- **Qdrant** — Vector database with hybrid BM25+embedding search
- **OpenSearch** — Full-text search engine
- **Weaviate** — Vector database with built-in BM25

The question: should we switch to any of these, or stay on the Python subprocess, or move to a different in-process approach?

## Decision

**Stay on Python subprocess. Document SQLite FTS5 as the proportional upgrade path if subprocess overhead ever matters.**

Current architecture is sufficient for the foreseeable future:

- 50ms subprocess latency = 0.5% of a ~10s LLM inference turn
- Python dependencies (bm25s, vrraj-bm25s-retriever, PyYAML) are stable and tested
- Phase filtering via structured `purposes` field works cleanly in Python
- Correction journal, synthetic docs, accuracy guard — all implemented and working

No action needed. If a trigger condition fires (see Consequences), switch to SQLite FTS5.

### Upgrade path: SQLite FTS5 (if needed)

```typescript
import Database from "better-sqlite3";

const db = new Database(path.join(os.homedir(), ".pi", "agent", "bm25s", "tools.db"));
db.exec(`
  CREATE VIRTUAL TABLE IF NOT EXISTS tool_fts USING fts5(
    name, description, purposes,
    tokenize='porter'
  );
`);

function queryBM25S(task: string, phase: string | null): string[] {
  const sql = phase
    ? `SELECT name FROM tool_fts WHERE tool_fts MATCH ? AND purposes MATCH ? ORDER BY rank LIMIT 5`
    : `SELECT name FROM tool_fts WHERE tool_fts MATCH ? ORDER BY rank LIMIT 5`;
  const params = phase
    ? [task, phase]
    : [task];
  return db.prepare(sql).all(...params).map(r => r.name);
}
```

~50 lines to port. Zero new dependencies. Same BM25 algorithm. ~1ms query. No Python subprocess.

## Alternatives Considered

### SQLite FTS5 via better-sqlite3

- **Performance**: ~1ms in-process. Same BM25 algorithm (Okapi BM25). Porter stemmer built-in.
- **Cost**: `better-sqlite3` npm package (~200KB). Schema design for phase filtering: `purposes` must be a text column for MATCH, phase filter requires separate WHERE clause or combined FTS.
- **Verdict**: **Proportional upgrade**. Correct choice if subprocess overhead becomes a bottleneck. Not worth switching now — 50ms is irrelevant.

### Qdrant (embedded or Docker)

- **Performance**: <1ms (embedded Rust client). Hybrid BM25+vector available.
- **Cost**: Docker daemon or Qt embedded (~80MB). 200MB memory minimum for vector index. API key management if cloud. Embedding model download (~80MB for all-MiniLM-L6-v2).
- **Verdict**: **Rejected**. 1600x more infrastructure than needed. Vector embeddings solve semantic matching, but ADR-006 already established lexical BM25 is sufficient for 40 discriminative tool descriptions.

### OpenSearch

- **Performance**: <10ms after startup. Full BM25 + boosting + custom scoring.
- **Cost**: JVM, ~2GB RAM baseline, ~30s startup, cluster management, snapshot/restore. REST API from extension adds HTTP overhead.
- **Verdict**: **Rejected**. A search engine for millions of documents with sharding and replication solves problems that don't exist with 40 static tool entries.

### Weaviate

- **Performance**: ~5-10ms local HTTP. Hybrid BM25+vector with adjustable alpha.
- **Cost**: Docker container (~500MB RAM). Schema CRUD, tenant management. GraphQL API — different query surface from current code.
- **Verdict**: **Rejected**. Same vector-DB-overkill problem as Qdrant. Weaviate's hybrid search and multi-tenancy add zero value for a homogeneous 40-document catalog.

### In-process Python-to-Node bridge

- **Performance**: ~50µs (node-python-bridge or Pyodide).
- **Cost**: Fragile. Pyodide bundles CPython in WASM (~10MB). python-bridge requires child process management. Both add failure modes not present in subprocess model.
- **Verdict**: **Rejected**. More complexity than the current subprocess, less standard than SQLite FTS5.

## Consequences

### Positive

- Zero infrastructure changes. Current code continues working unmodified.
- SQLite FTS5 upgrade path is documented and simple (~50 lines) if ever needed.
- Decision explicitly documents why we didn't adopt Docker-based or vector-DB solutions — prevents re-litigation.

### Negative

- 50ms Python subprocess overhead persists. Not a bottleneck today, but every subprocess spawn adds some latency variance.
- Two runtimes (Node.js + Python). If Python is ever removed from the toolchain, BM25 routing breaks. Mitigation: SQLite FTS5 port would fix this (~50 lines).
- Correction journal and accuracy guard run in Python. If switching to FTS5, must port ~100 lines of Python logic to TypeScript.

### Neutral

- Subprocess spawn is `execSync()` — blocks the event loop for ~50ms. Not a problem for a tool_call hook (the LLM is waiting anyway).
- SQLite FTS5 path uses `better-sqlite3` which is synchronous (same blocking profile as execSync). No architectural change needed.
- The 4 alternatives (SQLite FTS5, Qdrant, OpenSearch, Weaviate) and their rejection reasoning are now on record. Any future re-evaluation must address new facts not captured here.

## Open Questions

- None. Decision is to stay on current path. Upgrade triggers defined below.

### Upgrade triggers (any one fires → re-evaluate against SQLite FTS5)

1. Tool catalog grows to 1000+ tools (25x current).
2. Python dependency becomes unsustainable in the runtime environment (e.g., deployment constraint).
3. Subprocess latency increases to >500ms due to Python version or environment changes.
4. A contributor volunteers a well-tested FTS5 port with no behavioral regressions.

## Documentation Impact

- `plans/automatic_tool_routing/spoke-bm25s-rollout.md`: Add reference to ADR-008 in the Integration Options table.
- `template/agent/extensions/bm25s-router/index.ts`: Comment referencing ADR-008 for rationale.
- `plans/automatic_tool_routing/ROADMAP.md`: Add ADR-008 to the ADR Index.
