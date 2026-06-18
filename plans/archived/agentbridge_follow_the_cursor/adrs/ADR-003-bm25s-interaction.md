# ADR-003: BM25S Interaction with Resolved Context#

## Status#

Proposed#

## Supersedes / Depends on#

Depends on ADR-001 (trigger patterns), ADR-006 (BM25S search method)#

## Date#

2026-06-14#

## Key Terms#

- **resolution**: Process of determining file/symbol/line from "this X" or "that X"#
- **scope**: Resolved context (file, symbol, line) — NOT the tool choice#
- **BM25S enrichment**: Adding resolved scope to BM25S query for better tool suggestions#
- **tool suggestion**: BM25S returns top-k tool names based on enriched query#

## Decision Drivers#

- Must NOT make BM25S redundant (if resolution knows scope, why call BM25S?)#
- Must improve BM25S accuracy (resolved scope disambiguates vague queries)#
- Should minimize latency (extra BM25S call after resolution)#
- Should handle resolution failure gracefully (BM25S still works without scope)#

## Context#

Resolution finds **scope** (symbol, file, line) — NOT the tool. For example:
- User: "Find where this method is used"#
- Resolution: `{ file: "AuthService.ts", symbol: "authenticate", line: 42 }`#
- Tool needed: `find_references` (NOT known from resolution alone)#

BM25S suggests tools based on the user's task description. Without resolution,#
BM25S query is: "Find where this method is used" → may mis-match "this method".#
With resolution, query becomes: "Find where authenticate method in AuthService.ts is used" → accurate.#

Challenge: If resolution fails (IntelliJ not running), should BM25S still run?#

## Decision#

**Resolution enriches BM25S query with scope context.**#

### Flow#

```
1. Detect "this method" in user message#
2. Attempt resolution (get_active_file + get_file_outline)#
3. If resolution succeeds:#
   - Build enriched query: "[original query] [resolved file] [resolved symbol]"#
   - Example: "Find where authenticate method in AuthService.ts is used"#
   - Call BM25S with enriched query → returns `find_references`, `get_call_hierarchy`#
4. If resolution fails (IntelliJ not running):#
   - Call BM25S with original query (no enrichment)#
   - Inject steer: "Cursor context unavailable — start IntelliJ for better accuracy"#
```

### Enriched Query Format#

```
Original: "document this method"#
Enriched: "document authenticate method in AuthService.ts"#

Original: "find callers of this function"#
Enriched: "find callers of validateToken function in auth.ts"#
```

Format: `[original task] [resolved symbol] [type] in [resolved file]`#

## Alternatives Considered#

### Skip BM25S if resolution knows scope#

- **Wins**: Faster — no BM25S call (~50ms saved)#
- **Loses**: Resolution doesn't know the tool. "Document this method" → scope known, but should we use `get_documentation` or `get_symbol_info`? BM25S decides.#
- **Rejected because**: Resolution finds scope, NOT tool choice. BM25S is still needed for tool selection.#

### Resolution replaces BM25S (resolution chooses tool)#

- **Wins**: One less step (~50ms faster)#
- **Loses**: Resolution logic must encode tool-selection rules ("document" → `get_documentation`, "find callers" → `find_references`). This duplicates BM25S purpose.#
- **Rejected because**: BM25S already does tool selection via lexical matching. Resolution should enrich, not replace.#

### Independent (resolution and BM25S separate)#

- **Wins**: Parallelizable — resolution and BM25S can run concurrently#
- **Loses**: Enriched query is better. Parallel doesn't help if sequential is ~100ms (acceptable).#
- **Rejected because**: Enriched query improves accuracy. Sequential is fine.#

## Consequences#

### Positive#

- Better BM25S accuracy — resolved scope disambiguates "this method"#
- Graceful degradation — BM25S still works if resolution fails#
- Minimal latency — enrichment adds ~0ms (string concat)#

### Negative#

- Extra complexity — resolution must format enriched query#
- BM25S depends on resolution output (coupling)#
- If resolution returns wrong scope → BM25S gets wrong query#

### Neutral#

- Only applies to "this X" triggers (cursor context). "that X" (history) uses different enrichment.#

## Open Questions#

- Should "that X" resolution also enrich BM25S? (History-derived scope may be less accurate than cursor scope)#
- Should we cache BM25S results per enriched query? (Cache key: `[original query] + [resolved scope]`)#

## Documentation Impact#

- `template/agent/extensions/bm25s-router/index.ts`: Update to accept enriched query from resolution#
- `template/agent/extensions/routing-hooks/index.ts`: Pass resolved scope to BM25S router#
- `plans/agentbridge_follow_the_cursor/initial_investigation.md`: Update "BM25S Integration" section#
