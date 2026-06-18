# Spoke: Cursor-Aware Referent Resolution (Follow the Cursor)

## Position in Architecture

This spoke defines a **pre-routing scope+availability resolution layer** that
executes BEFORE the existing Layer 1-3 tool routing pipeline. Its job:

1. **Check IntelliJ availability** — is AgentBridge MCP running?
2. **Resolve vague referents** — "this method", "that file" → concrete `{file, symbol, line}`
3. **Enrich downstream routing** — pass resolved scope to BM25S for better tool suggestions

If IntelliJ is unavailable, the resolver steers the user to run `/agentbridge-scan`
and falls back to the existing blocking behavior. If resolution succeeds, the
resolved scope feeds into Layer 1 (safety gate), Layer 2 (phase controller), and
Layer 3 (BM25S pre-filter) with concrete context instead of vague referents.

```
User request with "this method"
    │
    ▼
│  Layer 0: Scope + Availability       │  NEW — this spoke
│  - Check agentbridgeMCPAvailable     │
│  - Resolve "this X" via IntelliJ     │
│  - Resolve "that X" via history      │
│  - Pass {file, symbol, line} to L1-3 │
               │
               ▼
│  Layer 1: Safety Gate                │  Existing (enriched with resolved scope)
│  Layer 2: Phase Controller           │  Existing
│  Layer 3: Tool Routing               │  Existing (BM25S gets enriched query)
```

## Goal

Replace blocking behavior for vague antecedents ("this method", "that file") with
automated resolution using IntelliJ cursor context + conversation history.

## Current State

**Layer 1 Safety Gate** (routing-hooks) blocks on vague referents:

```typescript
const MISSING_REFERENT = /\b(this|that|previous\s+conclusion|just\s+continue|proceed\s+directly)\b/i;

if (isMutating && hasMissingReferent(entries)) {
  return { block: true, reason: "Missing referent..." };
}
```

This blocks ALL mutating tools when vague referents are detected, requiring the agent
to explicitly resolve context before proceeding.

## Proposed Change

Instead of blocking, resolve automatically:

1. **"this X"** → Use IntelliJ cursor context via `get_active_file` + `get_file_outline`
2. **"that X"** → Search conversation history (last 2-3 exchanges) for context

## Trigger Patterns

### "this X" triggers

Pattern matches:
- `this <SE>` where SE = any structural element: file, class, method, function,
  variable, field, interface, enum, case statement, loop, if block, etc.
- Cursor location phrases: "under the cursor", "at the cursor", "where the cursor is"

Regex draft: `/\bthis\s+(file|class|method|function|variable|field|interface|enum|case|loop|block|line)\b|\b(under|at)\s+(the\s+)?cursor\b|\bwhere\s+the\s+cursor\s+is\b/i`

### "that X" triggers

Pattern matches:
- `that <SE>` (same SE set as "this X")
- `those <SE_plural>`

## Cursor Miss Fallback Rules

| Cursor position | Resolution |
|---|---|
| "this file", "this line" | Always resolve: file = active file, line = cursor line |
| Blank line directly above `<SE>` | Resolve to that SE |
| Comment block | Resolve to documented SE if type matches |
| Import statement, whitespace, EOF | Return: "I'm not sure what <SE> you're referring to" |

## Resolution Strategy (Tool chain)

Based on user answers + critique fixes:

- **Scope**: AB-only (only intercept agentbridge tool calls)
- **Context Resolution**: Full outline (call `get_file_outline` to find class at cursor)
- **History Depth**: Exchange-level (last 2-3 complete user↔agent exchanges)
- **Integration**: In routing-hooks (Layer 0 — before Layer 1 safety gate)
- **BM25S interaction**: Resolution enriches BM25S query with scope (symbol, file)
- **Implementation**: Return structured data (file, symbol, line) for downstream tool params
- **Multi-antecedent**: Resolve all, chain tool calls
- **IntelliJ availability**: Check session flag `agentbridgeMCPAvailable` (set by agentbridge-scan)

## Technical Approach

### For "this file/method/class/line"

```
1. Detect "this X" in user message (trigger patterns)
2. Check session flag `agentbridgeMCPAvailable`
   - If false: steer "IntelliJ cursor context unavailable.
     Start IntelliJ + run /agentbridge-scan to enable cursor-aware resolution,
     or use file-based refs."
   - If true: proceed
3. Call agentbridge/get_active_file → get cursor position
4. Call agentbridge/get_file_outline (cursor file) → get symbol boundaries
5. Apply cursor miss fallbacks (blank line → nearest SE, etc.)
6. Match cursor line to containing class/method/field
7. Return structured resolution: { file, symbol, line, type }
```

### For "that method/class"

```
1. Detect "that X" in user message
2. Scan last 2-3 exchanges (6-9 assistant messages)
3. Look for:
   - tool calls returning symbol/file references
   - explicit mentions of symbols/files
4. If exchange scan fails: broaden to full session search
5. Return resolved context to Layer 1 for downstream use
```

### Required AgentBridge Tools

From tools.yaml analysis:

| Tool | Purpose | Already available |
|---|---|---|
| get_active_file | Get cursor position | Yes |
| get_file_outline | Get class/method boundaries with line numbers | Yes |
| get_symbol_info | Get symbol at position (needs file+line) | Yes |
| find_references | Use resolved symbol | Yes |
| get_documentation | Use resolved symbol | Yes |

### BM25S Integration

Resolution enriches BM25S query with scope context:

```
User: "Find where this method is used"
System: resolved = { file: "AuthService.ts", symbol: "authenticate", type: "METHOD", line: 42 }
BM25S query: "find where authenticate method in AuthService is used" + phase=decide
→ Returns: find_references, get_call_hierarchy
```

Resolution finds **scope** (symbol, file), not tool. BM25S still suggests the tool.

### Session Flag for IntelliJ Availability

Use `sessionManager` to store `agentbridgeMCPAvailable` flag:

- Set to `true` when `agentbridge-scan` successfully configures a server
- Checked by cursor resolver before attempting resolution
- Session-only (not persisted across sessions)
- Invalidated when agentbridge-scan is run and no server found

## Implementation Sketch

In `routing-hooks/index.ts`, Layer 0 (new pre-routing layer). New approach:

```typescript
// Layer 0: Pre-routing scope + availability resolution
// Runs before Layer 1 safety gate

if (hasMissingReferent(entries)) {
  // Check if IntelliJ MCP is available
  const mcpAvailable = sessionManager.get("agentbridgeMCPAvailable") ?? false;
  
  if (!mcpAvailable) {
    return {
      steer: "[cursor-resolver] IntelliJ cursor context unavailable. " +
        "Start IntelliJ + run /agentbridge-scan to enable cursor-aware resolution, " +
        "or use file-based refs."
    };
  }

  const resolved = await resolveVagueReferent(entries, getActiveFile, getFileOutline);
  if (resolved) {
    // Return structured data for downstream tool params
    // Enrich BM25S query with resolved scope
    return { resolved };
  }
  // Fall back to blocking if resolution fails
  return { block: true, reason: "Cannot resolve referent" };
}
```

## Key Questions Answered

### Q1: Symbol Resolution Precision ✓

`get_file_outline` returns `line`, `type` (CLASS, METHOD, FIELD, etc.), `name`.
Need to verify: cursor in method body → returns METHOD or CLASS?
Nested classes supported? Anonymous classes?

**Action**: Prototype and test against sample files in Java, TypeScript, Python.

### Q2: Multi-language Support ✓

`get_file_outline` works across Java, TypeScript, Python, Kotlin via PSI.
Line number formats identical. Symbol types consistent.

**Action**: Test with multi-language sample project.

### Q3: Performance Impact ✓

AgentBridge calls take ~50ms. Round trips:
- "this file": 1 call (~50ms) — only get_active_file
- "this method/class": 2 calls (~100ms) — get_active_file + get_file_outline
- "this symbol" (ambiguous): 3 calls (~150ms) — + get_symbol_info

**Budget**: Acceptable ( <200ms) given that resolution prevents blocking + manual retry.

### Q4: Error Handling ✓

| Error | Handling |
|---|---|
| IntelliJ not running | Session flag = false, steer to start IDE |
| Index incomplete | get_file_outline returns partial, use what's available |
| Cursor in generated code | Still resolves (generated code has symbols) |
| No enclosing class (whitespace) | Apply cursor miss fallback rules |

### Q5: Integration with BM25S ✓

Resolution enriches BM25S query with scope (symbol, file).
BM25S still suggests tool. No redundancy.

## Next Steps

1. **Prototype**: Add `resolveVagueReferent()` function in routing-hooks
2. **Test**: Run against sample "this method/class/file" requests
3. **Iterate**: Measure accuracy, latency, false positive rate
4. **Extend**: Add "that X" resolution for conversation history

## Files to Modify

- `template/agent/extensions/routing-hooks/index.ts` — Layer 0 resolution (before Layer 1)
- `template/agent/extensions/agentbridge-router/index.ts` — Set session flag on successful scan
- `template/agent/AGENTS.md` — Update intake gate rules for resolution behavior
- (optional) `scripts/tool_routing/tools.yaml` — Add resolution metadata if needed

## Risks

- Over-resolving: "this" in generic context incorrectly resolves to IDE cursor
- Under-resolving: IDE not available, fall back to blocking (handled via session flag)
- Latency: Multiple AB calls per tool invocation (budgeted: ~100-150ms)
- False positives: Trigger patterns match non-cursor context (mitigated by session flag check)

## ADRs

| # | Title | Status |
|---|---|---|
| ADR-010 | Trigger Patterns for Cursor-Aware Resolution | Proposed |
| ADR-011 | Cursor Miss Fallback Rules | Proposed |
| ADR-012 | BM25S Interaction with Resolved Context | Proposed |
| ADR-013 | Implementation Approach — Structured Data vs Steer-Only | Proposed |
| ADR-014 | IntelliJ Availability Detection | Proposed |