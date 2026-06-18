# Tool Routing Explained

This document describes how a tool is selected once a user asks for a task to be accomplished. Three extensions collaborate to route tool calls:

1. **routing-hooks** — Phase-aware governance (blocks/warns)
2. **bm25s-router** — Lexical pre-filter (suggests)
3. **agentbridge-router** — MCP routing to IntelliJ (executes)

## Overview

```
User asks: "Rename UserService to AccountService"
         │
         ▼
    ┌─────────────────────────────────────┐
    │  routing-hooks (Layer 1-3)          │
    │  • Safety gate (vague referents?)   │
    │  • Phase boundaries (tool allowed?) │
    │  • Bash blocking (better tool?)     │
    └─────────────────────────────────────┘
         │ allowed
         ▼
    ┌─────────────────────────────────────┐
    │  bm25s-router (pre-filter)          │
    │  • Query BM25S with task + phase    │
    │  • If chosen tool not in top-k:     │
    │    inject steer with candidates     │
    │  • Never blocks — WARN only         │
    └─────────────────────────────────────┘
         │ steer may redirect
         ▼
    ┌─────────────────────────────────────┐
    │  agentbridge-router (execution)     │
    │  • Route to correct IntelliJ MCP    │
    │  • Execute tool via HTTP JSON-RPC   │
    │  • Return structured result         │
    └─────────────────────────────────────┘
         │
         ▼
    Tool result returned to agent
```

## Step 1: Phase Detection

Both routing-hooks and bm25s-router detect the agent's current phase by scanning the last 10 assistant messages for declarations like:

```
Phase: explore
Phase: implement
Current phase is validate
```

Six phases exist:

| Phase | Purpose | Tools allowed (AgentBridge) |
|-------|---------|-----------------------------|
| **explore** | Understand code | search_symbols, find_references, get_type_hierarchy, etc. (21 tools) |
| **decide** | Choose direction | get_type_hierarchy, get_call_hierarchy, get_class_outline (5 tools) |
| **implement** | Edit code | refactor, replace_symbol_body, edit_text, etc. (15 tools) |
| **validate** | Test/check | get_compilation_errors, run_tests, build_project (8 tools) |
| **handoff** | Save context | No AgentBridge tools |
| **archive** | Close out | No AgentBridge tools |

## Step 2: Safety Gate (routing-hooks Layer 1)

**Blocks** mutating tools when the agent's last message contains vague referents:

- "this", "that", "just continue", "proceed directly"
- Message must be short (< 200 chars) — long messages with "this" are usually fine

**Applies to**: agentbridge tools (refactor, edit_text, replace_symbol_body, etc.) and native tools (edit, write)

**Example block**:
```
[routing-hooks] Missing referent — your last message contains 'this',
'that', or 'just continue' without naming a concrete target.
Name the file, symbol, or object before mutating.
```

## Step 3: Phase Boundaries (routing-hooks Layer 2)

**Steers** when a tool doesn't match the declared phase. Does NOT block — only sends an advisory steer message.

**Example steer**:
```
[routing-hooks] refactor is not in the explore phase toolset.
Allowed in explore: search_symbols, find_references, search_symbols...
If you meant to change phase, declare it first.
```

## Step 4: Bash Blocking (routing-hooks Layer 3)

**Blocks** bash commands that have better alternatives. Some rules escalate: first call → steer, second call → block.

| Command | Alternative | Escalation |
|---------|-------------|------------|
| grep | agentbridge/find_references (explore) or ctx_grep (other) | Block immediately |
| find | fd + jq inside ctx_execute | Block immediately |
| cat | read tool or ctx_execute_file | Block immediately |
| ls | lsd --json inside ctx_execute | Block immediately |
| mv | agentbridge/move_file (implement) or read+edit | Steer → block |
| sed -i | agentbridge/refactor (implement) or read+edit | Steer → block |

## Step 5: BM25S Pre-filter (bm25s-router)

**Warns only — never blocks**. Intercepts agentbridge tool calls, queries BM25S with the current task and phase, and injects a steer if the chosen tool is outside the top-k recommendations.

**How it works**:

1. Extract task from last assistant message (fallback: user message)
2. Query BM25S: `python3 bm25s_query.py "rename UserService" --phase implement --k 5`
3. If chosen tool is in top-5 candidates → no steer
4. If chosen tool is NOT in top-5 → inject steer with candidates

**Example steer**:
```
[bm25s-router] For "rename UserService to AccountService"
consider: refactor, rename_file, replace_symbol_body, edit_text, format_code.
(chose: agentbridge_scan)
```

**Correction journal**: When agent ignores BM25S recommendations, the correction is recorded in `corrections.jsonl`. Future BM25S queries use this to boost accuracy.

## Step 6: AgentBridge Routing (agentbridge-router)

**Executes** the tool call by routing to the correct IntelliJ project's MCP server.

**How it works**:

1. Load server map from `.pi/mcp.json` (project-local) or `~/.pi/agent/mcp.json` (global)
2. Detect project from cwd: walk up directory tree, match against server names
3. Send HTTP JSON-RPC request to `http://127.0.0.1:{port}/mcp`
4. Return structured result to agent

**Auto-configuration**: The `agentbridge_scan` tool scans ports 8642-8662 for IntelliJ AgentBridge servers, matches project path, and writes `.pi/mcp.json` with the discovered port.

## Example: Full Flow

**User**: "Find all callers of authenticate and check if any are missing null checks"

1. **Phase**: explore (agent declares: "Phase: explore — need to understand call graph")
2. **routing-hooks**: 
   - Safety gate: OK (concrete target: "authenticate")
   - Phase boundaries: find_references allowed in explore ✓
   - Bash blocking: No bash calls
3. **bm25s-router**: 
   - Task: "Find all callers of authenticate and check if any are missing null checks"
   - Top-5: find_references, get_call_hierarchy, search_symbols, get_class_outline, get_documentation
   - Chosen tool: find_references — in top-5 ✓
4. **agentbridge-router**: 
   - Detect project: "experimental_pi_setup" matches server name
   - Route to IntelliJ MCP on port 8642
   - Execute: find_references(file="src/auth/user.ts", line=15, column=10)
5. **Result**: List of 12 call sites returned to agent

## Example: Steering in Action

**User**: "Rename UserService to AccountService"

1. **Phase**: implement (agent declares: "Phase: implement — executing rename")
2. **routing-hooks**: 
   - Safety gate: OK (concrete target: "UserService")
   - Phase boundaries: refactor allowed in implement ✓
3. **bm25s-router**: 
   - Task: "Rename UserService to AccountService"
   - Top-5: refactor, rename_file, replace_symbol_body, edit_text, format_code
   - Chosen tool: refactor — in top-5 ✓
4. **agentbridge-router**: 
   - Route to IntelliJ MCP
   - Execute: refactor(action="rename", file="src/auth/user.ts", line=15, col=10, newName="AccountService")
5. **Result**: 23 files updated, 0 errors

## Example: Block + Steer

**User**: "just do it"

1. **Phase**: implement (agent declares: "Phase: implement")
2. **routing-hooks**: 
   - Safety gate: **BLOCKED** — "just continue" is vague referent
   - Message: "Missing referent — name the file, symbol, or object before mutating"
3. **Agent**: Declares target explicitly: "Rename UserService to AccountService in src/auth/user.ts"
4. **Flow continues** as above

## Configuration

### Enable/disable extensions

In `settings.json`:
```json
{
  "extensions": [
    "routing-hooks",
    "agentbridge-router",
    "bm25s-router"
  ]
}
```

Comment out any line to disable that layer.

### BM25S tuning

- `MIN_SCORE` threshold: `0.5` (tools below this score are excluded)
- Correction journal: `~/.pi/agent/scripts/tool_routing/corrections.jsonl`
- Query script: `~/.pi/agent/scripts/tool_routing/bm25s_query.py`

### AgentBridge port range

Default: 8642-8662. Change in `agentbridge-router/index.ts`:
```typescript
const PORT_RANGE_START = 8642;
const PORT_RANGE_END = 8662;
```

## Key Design Decisions

- **Phase detection duplicated** across routing-hooks and bm25s-router (15 lines, pure function). See ADR-009 for rationale.
- **bm25s-router never blocks** — only warns. Agent can always override recommendations.
- **routing-hooks never queries BM25S** — only enforces phase boundaries and safety rules.
- **agentbridge-router never intercepts** — only executes tool calls via MCP.

## Related Documents

- ADR-005: Phase vocabulary (6-phase model)
- ADR-006: BM25S as search method
- ADR-009: Extension separation
- ADR-010: Trigger patterns for cursor-aware resolution
- `docs/governed-routing-guide.md`: User-facing guide for working with the system
