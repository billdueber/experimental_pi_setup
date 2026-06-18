# Spoke: Tool Choice Trace — Full Decision Chain Capture & Query

## Position in Architecture

This spoke defines a **capture-and-query layer** instrumenting all routing
components to emit structured records for every tool-choice attempt. Records
form a DAG where nodes = tool-choice attempts, edges = redirects.

```
User request
    │
    ├─ L0 Cursor Resolution     → CURSOR_RESOLUTION step
    ├─ L1 Safety Gate           → SAFETY_GATE step
    ├─ L2 Phase Controller      → PHASE_CHECK step
    ├─ L3 Tool Routing
    │   ├─ BM25S pre-filter     → BM25S_SUGGEST step
    │   ├─ Bash blocking        → BASH_BLOCK step
    │   ├─ Fallback chain       → FALLBACK step
    │   └─ Redirect?            → REDIRECT step → new chain
    └─ Tool execution           → EXEC step (AB/BASH/CTX)
```

One **chain** = one tool-choice attempt. Redirects create a child chain
via `parent_chain_id`. Loop = chain A -> B -> A detected by following
parent links.

## Goal

Capture every routing decision as structured data. Provide query tools
to analyze:
- Which stages block/redirect most
- Redirect loops (same tool 3+ times in lineage)
- BM25S suggestion accuracy vs actual tool
- Phase compliance violations
- Safety gate false positives
- Bash block patterns (hit rules, steered tools)
- Cursor resolution success rate

## Data Model

### One chain = one tool-choice attempt

```jsonc
{
  "chain_id": "uuid",
  "parent_chain_id": "uuid|null",
  "root_chain_id": "uuid",
  "session_id": "uuid|null",
  "task_type": "bug_fix|...",
  "phase": "explore|...",
  "user_intent": "string (trunc 200)",
  "attempt_number": 1,
  "steps": [ /* ordered step objects */ ],
  "eventual_tool": "string|null",
  "eventual_success": true|false,
  "total_steps": 7,
  "redirect_count": 0,
  "loop_detected": false,
  "duration_ms": 340,
  "timestamp": "ISO8601_UTC"
}
```

### Step types

Every step has `type` (string) and `ts` (ISO8601). Other fields per type:

| Step type | Key fields | Emitter |
|-----------|-----------|---------|
| REQUESTED_TOOL | `tool_name`, `args_snapshot` | routing-hooks PreToolUse |
| SAFETY_GATE | `mutating`, `has_missing_referent`, `action`, `reason` | routing-hooks L1 |
| PHASE_CHECK | `current_phase`, `tool`, `allowed`, `reason` | routing-hooks L2 |
| BM25S_SUGGEST | `task_query`, `candidates[{tool,score}]`, `selected_in_top_k` | bm25s-router |
| BM25S_LEARN | `task`, `used_tool`, `suggested_tools[]`, `user_corrected` | bm25s-router correction |
| BASH_BLOCK | `command`, `rule`, `action` (hint/block) | routing-hooks bash |
| REDIRECT | `from_tool`, `to_tool`, `reason`, `source` | routing-hooks steer |
| FALLBACK | `from_layer`, `to_layer`, `reason` | routing-hooks fallback |
| CURSOR_RESOLUTION | `trigger`, `agentbridge_available`, `success`, `resolved_file/symbol/line`, `fallback_rule` | routing-hooks/resolution |
| EDIT_GATE | `action`, `reason`, `file` | routing-hooks edit |
| AGENTBRIDGE_EXEC | `tool_name`, `args`, `project`, `port`, `success`, `error`, `duration_ms` | agentbridge-router PostToolUse |
| CTX_EXEC | `tool_name`, `language`, `success`, `duration_ms` | routing-hooks |
| BASH_EXEC | `command`, `success`, `error_code`, `duration_ms` | routing-hooks |

### Invariants

1. Every chain has exactly one REQUESTED_TOOL step (first).
2. CURSOR_RESOLUTION at most once per chain, before checks.
3. REDIRECT step means no execution — `eventual_tool` null, child chain exists.
4. No REDIRECT and no EXEC step = abort (blocked without steer).
5. Loop = same `tool_name` in REQUESTED_TOOL of 3+ chains in one lineage.
6. `attempt_number` resets to 1 per chain. Root=1, 1st redirect child=2.

## Storage

### Primary: JSONL with daily rotation

```
~/.pi/agent/logs/routing-chains-YYYYMMDD-0.jsonl
~/.pi/agent/logs/routing-chains-YYYYMMDD-1.jsonl  (10MB rotate)
```

One line per chain. Written once on completion (execution, redirect, or
abort). No partial rows.

### Secondary: SQLite (built by query tool)

```
~/.pi/agent/logs/routing-chains.db
```

```sql
CREATE TABLE chains (
    chain_id TEXT PRIMARY KEY,
    parent_chain_id TEXT REFERENCES chains(chain_id),
    root_chain_id TEXT, session_id TEXT,
    task_type TEXT, phase TEXT, user_intent TEXT,
    eventual_tool TEXT, eventual_success INTEGER,
    total_steps INTEGER, redirect_count INTEGER,
    loop_detected INTEGER, duration_ms INTEGER,
    timestamp TEXT
);
CREATE TABLE steps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chain_id TEXT REFERENCES chains(chain_id),
    seq INTEGER, step_type TEXT,
    step_data TEXT,  -- JSON blob
    ts TEXT
);
CREATE INDEX idx_steps_chain ON steps(chain_id);
CREATE INDEX idx_steps_type ON steps(step_type);
CREATE INDEX idx_chains_eventual ON chains(eventual_tool);
```

## Capture Points

### Shared module: `template/agent/extensions/logging/routing-trace.ts`

Singleton with:
- `startChain(opts)` — returns chain_id, links parent if provided
- `emitStep(step)` — buffer append
- `closeChain(tool, success)` — flush buffer to JSONL
- `abortChain(reason)` — flush without eventual_tool

Thread-safe via write mutex. Active chain_id stored on module.

### Injection per extension

**routing-hooks** (8 points):
- PreToolUse: `startChain()` + REQUESTED_TOOL step
- After safety gate: SAFETY_GATE step (allow/block/steer)
- After phase check: PHASE_CHECK step (allowed true/false)
- After bash block: BASH_BLOCK step
- On steer: REDIRECT step → `closeChain(null)` → `startChain({parent})`
- After edit gate: EDIT_GATE step
- After resolution: CURSOR_RESOLUTION step
- PostToolUse: CTX_EXEC / BASH_EXEC step → `closeChain()`

**agentbridge-router** (1 point):
- After every AB call: AGENTBRIDGE_EXEC step → `closeChain(tool, success)`

**bm25s-router** (2 points):
- After BM25S query: BM25S_SUGGEST step
- On correction write: BM25S_LEARN step

### Chain ID propagation

1. routing-hooks PreToolUse: `startChain()` → sets active chain_id
2. L1/L2 checks: `emitStep()` against active chain
3. bm25s-router: reads active chain_id from shared module
4. agentbridge-router: reads active chain_id, `closeChain()`
5. routing-hooks PostToolUse: if no AB/ctx exec happened, `closeChain()`

Redirects: `closeChain(null)` on old → `startChain({parent})` on new.

## Query Tool: `scripts/tool_routing/chain-analyzer.py`

CLI that reads JSONL (or SQLite) for analysis. Commands:

### Surface & Lists

```
chain-analyzer surface --period today
  # Redirect rate, block rate, avg steps/chain, loop count

chain-analyzer chains --phase explore
  # List: chain_id (first 8), ts, task_type, eventual_tool, steps, redirect

chain-analyzer chains --eventual-tool find_references
  # All chains ending in given tool. Shows parent lineage.

chain-analyzer chains --loop-detected
  # Chains flagged as loops.

chain-analyzer chain <chain_id> --full
  # Full step dump.
```

### Step queries

```
chain-analyzer steps --type BM25S_SUGGEST --match-tool read
  # Query, top 3 candidates, scores where selected tool was 'read'.

chain-analyzer steps --type BASH_BLOCK --rule grep
  # All grep blocks: command, action (hint/block).

chain-analyzer steps --type CURSOR_RESOLUTION --success false
  # Failed resolutions: trigger, error, fallback.
```

### Aggregates

```
chain-analyzer agg --by phase --metric block-rate
chain-analyzer agg --by eventual-tool --count          # Top 10 tools
chain-analyzer agg --by task-type --metric redirect-rate
chain-analyzer agg --by step-type --metric avg-count   # Layer activity
```

### Diagnose

```
chain-analyzer diagnose --redirect-loop
  # Cycle detection via parent_chain_id links. Output: DOT/mermaid graph.

chain-analyzer diagnose --long-chains --min-steps 10
  # Chains with excessive steps (redirect churn probable).

chain-analyzer diagnose --mismatch
  # Chains where BM25S top candidate != eventual_tool.
  # Sorted by score gap. Shows query, top 5, actual tool.
```

### Utilities

```
chain-analyzer import --jsonl ~/.pi/agent/logs/routing-chains-*.jsonl
  # Rebuild SQLite from JSONL.

chain-analyzer export --sqlite chains.db
  # Export to JSONL.

chain-analyzer watch --tail
  # Live tail of active JSONL.
```

## Implementation Phases

### P1: Schema + Shared Module (capture)

1. `template/agent/extensions/logging/routing-trace.ts`
   - `startChain`, `emitStep`, `closeChain`, `abortChain`
   - JSONL writer with 10MB rotation
   - Singleton active chain_id
2. Instrument routing-hooks (8 points above)
3. Instrument agentbridge-router (1 point)
4. Instrument bm25s-router (2 points)
5. Update `bin/install-pi` to copy module
6. Unit tests: chain structure, error handling, rotation

### P2: Query Tool (analysis)

1. `scripts/tool_routing/chain-analyzer.py`
   - Sweep: `surface`, `chains`, `chain --full`, `steps`
   - Agg: `agg --by X --metric Y`
   - Diagnose: `--redirect-loop`, `--long-chains`, `--mismatch`
   - Util: `import`, `export`, `watch --tail`
2. SQLite schema in script (created on first import)
3. Tests: mock JSONL, verify all commands

### P3: Integration

1. E2E test: tool call through all 3 extensions → verify JSONL output
2. Rotation boundary test
3. Redirect lineage test
4. Update ROADMAP.md

## Acceptance

| Criterion | Evidence |
|-----------|----------|
| Every tool call captured across all 3 extensions | JSONL files in `~/.pi/agent/logs/routing-chains-*.jsonl` |
| Redirect chains linked via parent_chain_id | `chains --eventual-tool X` shows lineage |
| Loop detection | `diagnose --redirect-loop` returns 3+ same-tool attempts |
| BM25S suggestion capture | `steps --type BM25S_SUGGEST` returns queries + candidates + scores |
| Bash block capture | `steps --type BASH_BLOCK` returns commands + rules |
| Cursor resolution capture | `steps --type CURSOR_RESOLUTION --success false` |
| 10MB rotation | Verified with synthetic 11MB JSONL |
| All 6 command groups | Tested per above |

## Non-goals

- **Real-time dashboard**. CLI only. Web UI is future.
- **Automatic routing tuning from traces**. No feedback loop to BM25S
  weights or phase thresholds. Separate spoke.
- **Multi-user trace separation**. Single-user. Add filter field later.
- **Historical backfill**. No existing logs to migrate.
- **Existing logging verbosity**. No logging exists today. If console noise
  emerges, add log-level config.