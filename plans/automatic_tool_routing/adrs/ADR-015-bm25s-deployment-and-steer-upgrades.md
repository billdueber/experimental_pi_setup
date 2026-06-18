# ADR-015: BM25S Deployment Fix + Steer Upgrades

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-006 (BM25S search method), ADR-009 (Extension separation)

## Date

2026-06-15

## Key Terms

- **enrichQuery**: Function in resolution.ts that transforms vague referents ("this method") into BM25S-optimal queries ("authenticate method in AuthService.ts")
- **steer params**: Suggested tool parameters in steer messages, e.g., "find_references symbol='authenticate'" instead of "use find_references"
- **deployment gap**: BM25S Python scripts exist in repo at scripts/tool_routing/ but never copied to ~/.pi/agent/scripts/ by install-pi

## Decision Drivers

- Must fix the BM25S deployment gap (scripts never deployed = 0 BM25S_SUGGEST steps every session)
- Must make bash block steers immediately actionable (generic "use find_references" requires agent to still guess params)
- Must connect enrichQuery() to BM25S pipeline (exists but disconnected)
- Must upgrade BM25S tool descriptions to capture parameter hints
- Must not add new infrastructure or code dependencies

## Context

Chain trace analysis of 77 routing chains revealed:

| Metric | Value |
|--------|-------|
| Total chains | 77 |
| BM25S_SUGGEST steps | 0 |
| AGENTBRIDGE_EXEC steps | 0 |
| REDIRECT steps | 0 |
| BASH_EXEC | 40 |
| CTX_EXEC | 14 |
| BASH_BLOCK | 11 |

Root causes:
1. **install-pi never copies scripts/tool_routing/** The bm25s_query.py and tools.yaml exist in the template repo but never reach ~/.pi/agent/scripts/. The bm25s-router extension has a guard: `if (!fs.existsSync(script)) return []` — so it silently skips every query.
2. **Bash block steers are generic** Steers say "grep -> agentbridge/find_references or search_symbols for semantic search" but don't include the specific symbol name from the bash command. Agent still has to guess which tool and what params.
3. **enrichQuery() exists but disconnected** resolution.ts has `enrichQuery()` that transforms "rename this method" → "rename authenticate method in AuthService.ts" when cursor context is available. BM25S pipeline uses raw `extractTask()` instead.
4. **BM25S descriptions lack parameter hints** tools.yaml descriptions are short and don't capture which parameters fit which intent (e.g., search_symbols has `max_results`, find_references has `scope`).

AgentBridge MCP IS connected (41 tools available). The tools exist but the agent never chooses them — instead reaching for bash (47 execs, 11 blocked).

## Decision

### 1. Fix install-pi to deploy BM25S scripts

Add a copy step in bin/install-pi for `scripts/tool_routing/` to `~/.pi/agent/scripts/tool_routing/`:

```bash
# In install-pi, add after extensions copy:
SCRIPTS_DIR="$PI_AGENT_DIR/scripts"
SCRIPTS_SRC="$TEMPLATE_DIR/../scripts"
if [ -d "$SCRIPTS_SRC/tool_routing" ]; then
  mkdir -p "$SCRIPTS_DIR/tool_routing"
  cp "$SCRIPTS_SRC/tool_routing/bm25s_query.py" "$SCRIPTS_DIR/tool_routing/"
  cp "$SCRIPTS_SRC/tool_routing/tools.yaml" "$SCRIPTS_DIR/tool_routing/"
  cp "$SCRIPTS_SRC/tool_routing/chain-analyzer.py" "$SCRIPTS_DIR/tool_routing/"
  cp "$SCRIPTS_SRC/tool_routing/requirements.txt" "$SCRIPTS_DIR/tool_routing/"
  # Rebuild BM25S index at destination
  cd "$SCRIPTS_DIR/tool_routing" && python3 -c "from bm25s_query import *; build_index('tools.yaml')" 2>/dev/null || true
fi
```

### 2. Upgrade bash block steers to include params

Each BASH_BLOCK rule extracts the search term from the command and includes it in the steer:

```
grep -> find_references symbol='<term>' (semantic symbol search)
     or search_symbols query='<term>' (broad symbol lookup)
cat  -> read (edit target) or ctx_execute_file (analysis)
find -> find_file query='<pattern>' (IntelliJ filename index)
        or search_symbols query='<term>' (symbol search)
```

Implementation: add a `extractParams(cmd: string): Record<string,string>` helper to routing-hooks that extracts search terms from common bash patterns. Each BashRule gets a `params(cmd): string` callback that returns the parameterized steer string.

### 3. Connect enrichQuery() to BM25S pipeline

In bm25s-router's extractTask(), after getting raw task text, call enrichQuery() if cursor resolution data exists:

```typescript
// In bm25s-router/index.ts, modify extractTask:
function extractTask(entries: any[], resolution?: CursorResolution | null): string | null {
  const raw = rawExtractTask(entries);
  if (!raw) return null;
  if (resolution) {
    return enrichQuery(raw, resolution);
  }
  return raw;
}
```

The resolution data is passed from routing-hooks Layer 0 via sessionManager or a shared module.

### 4. Upgrade BM25S tool descriptions in tools.yaml

Add a `parameters` section to each tool entry capturing key params:

```yaml
- name: find_references
  description: "Find all usages of a symbol throughout the project. Semantic — finds through renames and imports."
  parameters:
    - name: symbol
      required: true
      type: string
    - name: scope
      required: false
      type: string
      values: [project, production, tests, libraries, all]
  purposes: [explore, decide]
```

BM25S index includes these in the searchable text so queries like "find usages of authenticate across whole project" rank find_references higher than search_symbols.

### Design: Reactive + Proactive

**Reactive** (bash block time): When agent types `grep authenticate`, routing-hooks fires BM25S query with task enriched by the bash command + extractParams(). Returns specific steer: "grep -> find_references symbol='authenticate' (semantic, finds through renames)"

**Proactive** (before any tool pick): The already-installed bm25s-router extension queries BM25S on every agentbridge tool call. After deploy fix, this actually runs. When agent picks a non-recommended AB tool, it steers with top-k candidates + params.

## Alternatives Considered

### Full pipeline (add fallback matrix, AGENTS.md mapping table)

- Rejected: Need baseline evidence first. Fix deployment + steers first, measure whether agent behavior changes, then add mapping if needed.

### Steer-only (no BM25S deployment)

- Rejected: Leaves BM25S infra dead. Deploy fix is one line. BM25S provides multi-candidate suggestions instead of hardcoded 1:1 mappings.

### Proactive-only (skip reactive bash block upgrade)

- Rejected: Bash block is highest-volume intervention point (11 hits/session). Reactive upgrade requires BM25S query + param extraction — both cheap. Agent currently never reaches AB tools, so proactive-only has no trigger to fire on.

## Consequences

### Positive

- BM25S pre-filter becomes live for the first time (was dead since installation)
- Bash block steers become immediately actionable — agent can copy-paste tool call
- enrichQuery() feeds cursor context into BM25S, improving suggestion relevance
- Richer tool descriptions improve BM25S ranking accuracy
- No new infrastructure, no new dependencies

### Negative

- Param extraction from bash commands is heuristic (may extract wrong term on complex commands)
- enrichQuery() wiring depends on cursor resolution data propagation (may be stale)
- BM25S index regeneration adds ~2s to install-pi

### Neutral

- install-pi becomes slightly slower (scripts copy + index rebuild)
- enrichQuery() wiring couples bm25s-router more tightly to resolution.ts types

## Open Questions

- Should enrichQuery() be called inline (synchronous) or passed as a callback? Synchronous is simpler but harder to test.
- Should param extraction be per-rule (each BashRule has its own extractor) or one shared regex? Per-rule is more accurate but more verbose.
- How to propagate cursor resolution from routing-hooks L0 to bm25s-router? sessionManager shared key? Or inject into conversation context?

## Documentation Impact

- `bin/install-pi`: Add scripts/tool_routing/ copy step + index rebuild
- `template/agent/extensions/routing-hooks/index.ts`: Add `extractParams()` helper, upgrade steer strings, wire BM25S query at block time
- `template/agent/extensions/bm25s-router/index.ts`: Call enrichQuery() in extractTask()
- `scripts/tool_routing/tools.yaml`: Add parameters section to each tool entry
- `plans/automatic_tool_routing/ROADMAP.md`: Add ADR-015 to index, add action register tasks