# BUG-001: Routing Trace Missing Most Tool Executions

**Status**: Fixed (2026-06-17)
**Severity**: High
**Affects**: routing-hooks extension, all trace-based analysis in CURRENT_STATE.md

## Description

The `routing-trace` module captures every tool-choice attempt across all routing layers,
but `closeChain()` is only called for two tool types: `bash` and `ctx_execute`.
All other successful tool calls (agentbridge, mcp, read, edit, write, mem_save, etc.)
create chains that are silently dropped when the next tool call overwrites `activeChain`.

## Root Cause

In `~/.pi/agent/extensions/routing-hooks/index.ts`, the `tool_result` handler:

```typescript
// Lines ~277-293 — only handles bash and ctx_execute
if (event.toolName === "bash") {
    emitStep({ type: "BASH_EXEC", command: ..., success: ... });
    closeChain("bash", !event.error);
} else if (["ctx_execute", "ctx_execute_file", "ctx_batch_execute"].includes(event.toolName)) {
    emitStep({ type: "CTX_EXEC", ... });
    closeChain(event.toolName, !event.error);
}
// NO handlers for: agentbridge, mcp, read, edit, write, mem_save, agentbridge_scan
```

When `agentbridge({ tool: "search_symbols" })` succeeds:
1. `pi.on("tool_call")` fires — `startChain()` creates a chain, `emitStep()` records REQUESTED_TOOL
2. Safety gate, phase check all pass — more `emitStep()` calls
3. Tool executes on IDE side successfully
4. `pi.on("tool_result")` fires — but `agentbridge` isn't handled
5. Chain sits in `activeChain` forever
6. Next tool call triggers `startChain()` which overwrites `activeChain` **without flushing**
7. The agentbridge chain is lost forever — never written to JSONL

## Evidence

**Dromedary session log** (`~/.pi/agent/sessions/--Users-dueberb-devel-mlibrary-dromedary--/2026-06-17T02-32-48-660Z_*.jsonl`):

| Tool | Actual Calls | Recorded in Trace |
|------|-------------|-------------------|
| agentbridge | 36 | **0** |
| mcp | 56 | **0** |
| read | 16 | **0** |
| edit | 10 | **0** |
| mem_save | 7 | **0** |
| write | 3 | **0** |
| mem_session_summary | 2 | **0** |
| agentbridge_scan | 1 | **0** |
| bash | 20 | 67 (all sessions) |
| **Total** | **151** | **80 (53%)** |

Global trace file (`~/.pi/agent/logs/routing-chains-20260617-0.jsonl`):
- 414 chains with `eventual_tool: null` — these appear as "blocked" but many are actually successful.
- Only 2 eventual_tool values ever appear: `bash` (68) and `ctx_execute` (13).
- 494 chains total, 151 actual tool calls in one session alone — math doesn't add up.

## Impact

| Misleading Metric | Current Value | Reality |
|-------------------|--------------|---------|
| Block rate | 83.8% | Much lower — many "NULL" chains are successful calls |
| AB execution count | 0 | 36+ in one session alone |
| MCP execution count | 0 | 56+ in one session alone |
| Read/edit/write analysis | 0 | 29+ combined |
| BM25S activity | 0 steps | State unknown (see BUG-002) |

Every downstream analysis in CURRENT_STATE.md §Surface Metrics is corrupted.

## Fix

Add close handlers in `tool_result` for all tools that can succeed:

```typescript
// In routing-hooks index.ts, tool_result handler:

// agentbridge — close with the actual AB sub-tool name
if (event.toolName === "agentbridge") {
    const abTool = (event.input as any).tool as string;
    emitStep({
        type: "AGENTBRIDGE_EXEC",
        ab_tool: abTool,
        success: !event.error,
    });
    closeChain("agentbridge/" + abTool, !event.error);
}
// mcp
else if (event.toolName === "mcp") {
    const mcpTool = (event.input as any).tool as string;
    emitStep({
        type: "MCP_EXEC",
        mcp_tool: mcpTool,
        success: !event.error,
    });
    closeChain("mcp/" + (mcpTool || "none"), !event.error);
}
// read, edit, write — standard file ops
else if (["read", "edit", "write"].includes(event.toolName)) {
    emitStep({
        type: "FILE_EXEC",
        tool: event.toolName,
        file: (event.input as any).path as string,
        success: !event.error,
    });
    closeChain(event.toolName, !event.error);
}
// mem tools — mem_save, mem_search, etc.
else if ((event.toolName as string).startsWith("mem_")) {
    emitStep({
        type: "MEM_EXEC",
        tool: event.toolName,
        success: !event.error,
    });
    closeChain(event.toolName, !event.error);
}
// agentbridge_scan
else if (event.toolName === "agentbridge_scan") {
    emitStep({
        type: "AB_SCAN_EXEC",
        success: !event.error,
    });
    closeChain("agentbridge_scan", !event.error);
}
```

### Files to Edit

- `template/agent/extensions/routing-hooks/index.ts` (source of truth)
- `~/.pi/agent/extensions/routing-hooks/index.ts` (running instance)

## Verification

After fix, re-run the chain-analyzer and check that:
1. `agentbridge/*` appears in eventual_tool distribution
2. `mcp/*` appears in eventual_tool distribution
3. `read`, `edit`, `write`, `mem_*`, `agentbridge_scan` appear
4. Block rate drops significantly (from 83.8% toward actual)
5. Step types include AGENTBRIDGE_EXEC, MCP_EXEC, FILE_EXEC, MEM_EXEC, AB_SCAN_EXEC

## Fix Applied (2026-06-17)

Two changes applied to both template and running instance:

**File 1**: `template/agent/extensions/routing-hooks/index.ts` (+ `~/.pi/agent/...`)
- Added closeChain handlers in `tool_result` for: agentbridge, mcp, read, edit, write, mem_*, agentbridge_scan
- Each emits a typed step (AGENTBRIDGE_EXEC, MCP_EXEC, FILE_EXEC, MEM_EXEC, AB_SCAN_EXEC)
- agentbridge close uses `"agentbridge/" + abTool` (sub-tool in name)
- mcp close uses `"mcp/" + mcpTool` (sub-tool in name)

**File 2**: `template/agent/extensions/logging/routing-trace.ts` (+ `~/.pi/agent/...`)
- `emitStep()` now lazy-starts a chain via `startChain({})` instead of silent return when `activeChain === null`
- Fixes BUG-002 as well: BM25S/classifier steps no longer silently dropped

**Post-fix**: Run `/reload` in pi to activate. Old trace files (routing-chains-*.jsonl) retain pre-fix data (gapped). New sessions have complete coverage.