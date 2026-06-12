# Plan: Fix agentbridge_scan Flow

## Goal
Implement proper ACP-compatible agentbridge_scan flow.

Current implementation in `template/agent/extensions/agentbridge-mcp-auto-setup/index.ts`

## Current State
- Tool returns markdown bullet list, not numbered ACP question format
- Port scan is sequential (up to 10.5s for 21 ports)
- Dead code exists (commented-out auto-scan, orphaned `scanAndConfigure`)
- Project names with special characters are unsanitized in MCP server keys

## Changes

### 1. ACP output format
Replace the current markdown bullet-list response with an ACP-compliant numbered list.

```text
Discovered N IntelliJ AgentBridge server(s).

1. project-name (port 8642)
2. other-project (port 8643)

Type numbers or names separated by commas to connect.
```

Use `template/agent/extensions/acp-question/` for reference.

### 2. Concurrency in port scan
Replace the sequential `for` loop with batched `Promise.all`.

- Use concurrency limit of 5 (keep 500ms per-port timeout)
- Same `catch { continue }` error handling
- Net scan time: ~1.5s instead of ~10.5s

### 3. Dead code removal
- Remove the commented-out `pi.on("session_start", ...)` block
- Remove the orphaned `scanAndConfigure()` function (no longer used)

### 4. Sanitize project names
In `writeConfig()`, sanitize the MCP server key (`agentbridge_<projectName>`):

- Replace all non-alphanumeric, non-hyphen, non-underscore characters with underscores
- Example: `my.project (dev)` → `agentbridge_my_project_dev`

## Files to Modify
- `template/agent/extensions/agentbridge-mcp-auto-setup/index.ts`

## Testing Notes
- Test scan with no servers running
- Test scan with 1+ servers
- Test config merge (existing .pi/mcp.json)
- Test project names with dots, spaces, special chars
- Test false-positive port (non-AgentBridge service on range) — silently ignored (correct)
- Malformed agentbridge_tools.yaml crash — correct behavior, no guard needed