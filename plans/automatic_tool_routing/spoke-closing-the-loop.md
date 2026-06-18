# Spoke: Closing the Routing Loop — Steer Visibility, AGENTS.md Mapping, and Verification

## Position in Architecture

This spoke closes the remaining gaps between the routing infrastructure (BM25S,
phase filters, bash blocks) and actual agent behavior. It addresses three layers:

```
Agent plans tool call
    │
    ├── [NEW] Layer -1: AGENTS.md reference table
    │   Agent reads "find usages → find_references" before reaching for grep
    │
    ├── BM25S pre-filter (after AB tool picked)
    │   Suggests 3-5 candidates. Steer is currently `display: "hidden"` — invisible.
    │
    └── Routing-hooks bash block (after bash command typed)
        Steer is `deliverAs: "steer"` with hint on first offense — ignorable.
```

**Problem**: Agent treats every steer as optional advice. The BM25S "hidden" steers
may never reach the agent's reasoning. Bash block hints escalate only after 2+
offenses. Combined: agent has no reliable signal that the routing system expects
compliance.

## Goal

Make steers impossible to ignore. Add AGENTS.md reference table so agent plans
correctly the first time. Verify deployed infrastructure actually produces results.

## Architecture: Three-Layer Visibility

```
AGENTS.md (§Intent-to-tool mapping)
   ├─ Teaches 10-15 common bash→AB swaps at planning time
   ├─ Agent reads during system prompt, not when already committed to grep
   └─ No runtime cost (part of initial system prompt)

BM25S steers (bm25s-router)
   ├─ Fires when agent picks wrong AB tool
   ├─ Currently `display: "hidden"` — agent may not see it
   ├─ FIX: change to `display: true` or escalate after N misses
   └─ Only triggers if agent uses agentbridge at all

Bash block (routing-hooks)
   ├─ Fires when agent types grep/find/cat/etc
   ├─ Currently hint on 1st offense, block on 2nd
   ├─ FIX: block on first offense for all rules (not just escalateAfter)
   └─ Highest-touch intervention (11 hits/session in traces)
```

## Why AGENTS.md (not just BM25S)

BM25S is reactive — fires only after agent has already chosen a tool. But the
agent choosing grep over find_references happens during *planning*, not during
execution. By the time the agent types `grep authenticate .` in bash, it has
already decided "I need to find all usages of authenticate → grep is the tool."

AGENTS.md intercepts at the planning stage: when the agent reads "find usages
of a symbol → find_references" in its system prompt, it will plan `agentbridge`
instead of `bash grep` — before any steering is needed.

**Token cost**: ~1.5 KB for the mapping table. In a 262K context window, that's
0.57%. The agent reads it once at session start. Compare to: 40 BASH_EXEC entries
worth ~8-12 KB of context the current approach burns on wrong tools.

## Verification Before New Work

Tasks 9.6 and 9.7 must be completed before implementing anything in this spoke.
Without verification that the deployed infra actually works (BM25S_SUGGEST in
traces, AB calls after steer), new features would be built on untested ground.

### 9.6 Verify BM25S_SUGGEST appears in traces

1. Run install-pi to deploy scripts/tool_routing/
2. Start a pi session
3. Use an agentbridge tool (any)
4. Run: `python3 ~/.pi/agent/scripts/tool_routing/chain-analyzer.py steps --type BM25S_SUGGEST`
5. Expected: >=1 BM25S_SUGGEST steps with task_query, candidates, scores

### 9.7 Verify agentbridge tool calls after steer

1. After BM25S is confirmed working
2. Type a user message that triggers the agent to search for something (e.g., "find all usages of authenticate")
3. Check if agent reaches for agentbridge/find_references instead of bash grep
4. Run: `python3 ~/.pi/agent/scripts/tool_routing/chain-analyzer.py steps --type AGENTBRIDGE_EXEC`
5. Expected: >=1 AGENTBRIDGE_EXEC steps

If 9.7 shows zero AB calls despite BM25S working, it proves the current steer
visibility is insufficient — which directly motivates this spoke.

## The Plan

### Phase 1: Make Steers Visible (11 tasks)

**Goal**: Agent cannot miss or ignore routing guidance.

| # | Task | File | Description |
|---|---|---|---|
| P1.1 | BM25S steer `display: true` | bm25s-router/index.ts | Change `display: "hidden"` to `display: true` so agent sees the tool suggestion in conversation |
| P1.2 | BM25S escalate after N misses | bm25s-router/index.ts | If agent ignores BM25S steer 3x for same tool, escalate to "block: true" with reason |
| P1.3 | Bash block: first offense = block (no hint) | routing-hooks/index.ts | Remove the hint-on-first-offense pattern. All rules block immediately. Agent learns steers are directives, not suggestions |
| P1.4 | Bash block reason includes exact AB params | routing-hooks/index.ts | Already implemented (ADR-015 9.2). Verify deployed. |
| P1.5 | `/agentbridge-scan` promptGuidelines mention cross-project | agentbridge-router/index.ts | Add "Pass project='name' to agentbridge_scan to register another IntelliJ project" |
| P1.6 | Phase block message lists allowed tools inline | routing-hooks/index.ts | Current: "Allowed in explore: search_symbols, find_references..." Make: show ALL allowed tools for the phase, not just first 6 |
| P1.7 | Phase block suggests /phase:implement if applicable | routing-hooks/index.ts | If agent calls implement tool during explore, suggest declaring implement phase |
| P1.8 | Chain trace: log steer_missed events | routing-hooks/index.ts | Add `STEER_MISSED` step type when agent ignores a steer and calls same wrong tool |
| P1.9 | `chain-analyzer.py` diagnose: steer miss rate | chain-analyzer.py | Add `diagnose --steer-miss-rate` that calculates % of steers ignored |
| P1.10 | `chain-analyzer.py` surface: add steer miss rate | chain-analyzer.py | Show in default surface output |
| P1.11 | Tests: verify block-on-first-offense | routing-hooks/__tests__/ | Update test assertions for changed escalate behavior |

### Phase 2: AGENTS.md Intent-to-Tool Mapping (7 tasks)

**Goal**: Agent plans correctly at system prompt time.

| # | Task | File | Description |
|---|---|---|---|
| P2.1 | Create §Intent-to-tool mapping section | AGENTS.md | 10-15 row table. See spec below. |
| P2.2 | Add cross-project scan guidance to §AgentBridge description | AGENTS.md | "Use agentbridge_scan project='name' to register another project" |
| P2.3 | Update routing-hooks test for new AGENTS.md mapping | routing-hooks/__tests__/ | No test change needed — mapping is prose consumed by agent, not code |
| P2.4 | Verify mapping doesn't exceed 2 KB | (measure) | Use `wc -c` on the section. If >2 KB, trim. |
| P2.5 | Add AGENTS.md edit guard exception for mapping updates | routing-hooks/index.ts | Mapping section should be safe to update without user authorization |
| P2.6 | Update BM25S tools.yaml descriptions to reference mapping | tools.yaml | Cross-reference "See AGENTS.md §Intent-to-tool mapping" in descriptions |
| P2.7 | Tests: verify mapping loads in system prompt | (integration) | E2E test: session starts, mapping section present in entries |

### AGENTS.md §Intent-to-tool mapping — Spec

Add after §Phase definitions, before §Tool routing:

```markdown
## Intent-to-tool mapping

When you need to do something with code, use the AgentBridge tool (agentbridge)
before falling back to ctx_execute or bash. These are the most common swaps:

| Intent | AgentBridge tool | Key params | Why not bash |
|--------|-----------------|------------|--------------|
| Find all usages of a symbol | `find_references` | `symbol`, `scope` (project/libraries/all) | grep misses renames, inherited members |
| Find a symbol by name | `search_symbols` | `query`, `type` (class/method/field), `scope` | grep across files is slower, less precise |
| Go to declaration of a symbol | `go_to_declaration` | `symbol` or `file`+`line` | grep requires exact file path |
| Find implementations of an interface | `find_implementations` | `symbol`, `file`, `line` | grep can't resolve interface hierarchy |
| Find callers of a method | `get_call_hierarchy` | `symbol`, `depth` (1-5 levels) | grep shows text matches, not actual calls |
| Show class hierarchy | `get_type_hierarchy` | `symbol`, `direction` (supertypes/subtypes) | grep can't follow inheritance |
| List methods/fields in a class | `get_class_outline` | `class_name` | read + grep for defs |
| Get file structure | `get_file_outline` | `path` | cat + count lines |
| Rename a symbol (all refs) | `refactor` | `operation: "rename"`, `symbol`, `new_name` | sed -i misses references in other files |
| Replace method body | `replace_symbol_body` | `file`, `symbol`, `new_body` | edit_text needs exact byte match |
| Move file with import updates | `move_file` | `path`, `destination` | bash mv breaks imports |
| Check compilation errors | `get_compilation_errors` | `path` (optional, file-scoped) | npm test is slower |
| Get project structure | `get_project_info` | (none) | ls . doesn't show modules |
| Show git diff with IDE context | `git_diff` | `staged`, `commit`, `path` | bash git diff shows raw text |
| Show git status | `git_status` | `verbose` | bash git status misses IDE file state |

**Fallback chain**: agentbridge → ctx_execute (for batch/pipeline work) → bash (for file mutations only).

**If agentbridge is unavailable**: run `agentbridge_scan` tool. It auto-detects
the IntelliJ server. For another project's server: `agentbridge_scan project='name'`.
```

### Phase 3: Verification (3 tasks)

| # | Task | File | Description |
|---|---|---|---|
| P3.1 | Run 9.6: verify BM25S_SUGGEST in traces | (manual) | chain-analyzer.py steps --type BM25S_SUGGEST |
| P3.2 | Run 9.7: verify AB calls after steer | (manual) | chain-analyzer.py steps --type AGENTBRIDGE_EXEC |
| P3.3 | Before/after comparison: AGENTBRIDGE_EXEC rate | chain-analyzer.py | `surface --period today` — compare AB exec count before and after changes |

### Phase 4: Future (not in scope)

| Area | Description |
|------|-------------|
| History-aware rerank | BM25S candidates reranked by prior tool usage in same session |
| Auto-correction from trace | BM25S learns from STEER_MISSED events automatically |
| AGENTS.md → tools.yaml sync check | CI check that AGENTS.md mapping matches tools.yaml purposes |

## Acceptance

| Criterion | Evidence |
|-----------|----------|
| BM25S_SUGGEST in traces | `chain-analyzer.py steps --type BM25S_SUGGEST` returns >0 |
| AGENTBRIDGE_EXEC after steer | Same session shows REDIRECT then AGENTBRIDGE_EXEC |
| Steer miss rate <50% | `diagnose --steer-miss-rate` shows <50% |
| AGENTS.md mapping loads | `wc -c` on mapping section ≤ 2 KB |
| Bash blocks on first offense | Test: `chain-analyzer.py steps --type BASH_BLOCK` shows `action: "block"` not `action: "hint"` |

## Open Questions

- **`display: true` vs escalate pattern**: Show every steer inline (visible but cluttered) or only escalate after N misses (cleaner but agent may miss first guidance)?
- **Phase 1 scope**: Should we also add `chain-analyzer.py watch --live` to monitor steer miss rate in real time?
- **AGENTS.md update guard**: Should mapping section be exempt from the AGENTS.md edit gate? Or require authorization like other sections?
