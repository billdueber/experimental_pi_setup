# BUG-002: BM25S and Classifier Steps Silently Dropped

**Status**: Partially fixed (2026-06-17) — lazy init added to emitStep(), but full fix requires moving startChain() to tool_execution_start. See §Fix Applied.
**Severity**: Medium
**Affects**: bm25s-router extension, classifier-router extension, trace analysis

## Description

BM25S pre-filter and classifier-router (setActiveTools) are loaded as pi extensions
(auto-discovered from `~/.pi/agent/extensions/` — see docs §Extension Locations).
But they never produce `BM25S_QUERY`, `BM25S_RESULT`, `CLASSIFIER_ACTION`, or similar
step types in any trace chain. Two overlapping bugs cause this.

## Bug 2a: Handler Ordering — startChain() Called Too Late

### Root Cause

In `~/.pi/agent/extensions/routing-hooks/index.ts`, `startChain()` is called **inside**
the `pi.on("tool_call")` handler:

```typescript
pi.on("tool_call", async (event, ctx) => {
    // ── P0: Start chain trace ──
    startChain({ ... });
    emitStep({ type: "REQUESTED_TOOL", ... });
    // ... gates follow
```

All extensions subscribe to the same `pi.on("tool_call")` event. The pi runtime invokes
handlers in extension load order (determined by filesystem directory listing order).

When BM25S or classifier-router run their handlers BEFORE routing-hooks, their
calls to `emitStep()` hit `activeChain === null` and are **silently dropped**:

```typescript
// routing-trace.ts
export function emitStep(step: Step): void {
    if (!activeChain) return;  // ← silent drop when called before startChain
    activeChain.steps.push({ ...step, ts: step.ts || utcNow() });
}
```

### Evidence

Zero BM25S or CLASSIFIER step types found in any of the 494 closed chains.
The `bm25s_query.py` correction journal (`corrections.jsonl`) does not exist,
suggesting BM25S has never written a correction record.

## Bug 2b: closeChain Never Fires for Successful Non-bash Calls

Even if BM25S and classifier steps WERE emitted (because handler ordering placed
routing-hooks first), the chain is never closed for successful agentbridge calls.
The `closeChain()` bug (BUG-001) means ALL steps in those chains — including
BM25S/classifier steps — are lost when `startChain()` overwrites `activeChain`.

## Fix

### Fix 2a: Guarantee startChain() Before All Handlers

Two options:

**Option A** (preferred): Move `startChain()` to a separate event or lifecycle point
that fires before any `tool_call` handlers run. For example, `tool_execution_start`
fires before `tool_call`:

```typescript
pi.on("tool_execution_start", async (event, ctx) => {
    startChain({ ... });
    emitStep({ type: "REQUESTED_TOOL", tool_name: ..., args_snapshot: ... });
});
```

Then `tool_call` handlers can freely call `emitStep()` without worrying about order.

**Option B**: Keep `startChain()` in `tool_call` but add a guard at the top of
`emitStep()` that lazily creates a chain if none exists:

```typescript
export function emitStep(step: Step): void {
    if (!activeChain) {
        startChain({});  // lazy start, minimal metadata
    }
    activeChain.steps.push({ ...step, ts: step.ts || utcNow() });
}
```

Option A is cleaner because it separates chain initialization from enforcement logic.

### Fix 2b: Apply BUG-001 closeChain Fix

The fix for BUG-001 (adding close handlers for agentbridge, mcp, read, edit, write,
mem_* tools) must be applied alongside Fix 2a. Without it, BM25S steps may survive
into the chain but the chain is still never persisted.

### Files to Edit

- `template/agent/extensions/routing-hooks/index.ts` (move startChain to
  tool_execution_start or add lazy init)
- `template/agent/extensions/logging/routing-trace.ts` (add lazy startChain to emitStep
  if Option B chosen)

## Verification

After fix:
1. `BM25S_QUERY` step types appear in trace chains for tool calls that trigger BM25S
2. `CLASSIFIER_PRUNE` or similar step types appear
3. `corrections.jsonl` accumulates entries as corrections are applied
4. chain-analyzer surface metrics include BM25S/classifier activity

## Related

- BUG-001: closeChain gap — same chain lifecycle bug
- spoke-bm25s-rollout.md: BM25S architecture
- FORCED_TOOL_SELECTION.md: classifier-router design
- CURRENT_STATE.md §Online Learning / Correction System: corrections pipeline

## Fix Applied (2026-06-17, via BUG-001)

**Partial fix applied via `logging/routing-trace.ts` lazy init**:

`emitStep()` now lazy-starts a chain when `activeChain === null`:

```typescript
export function emitStep(step: Step): void {
  if (!activeChain) {
    startChain({});  // lazy start — no longer silent drop
  }
  activeChain.steps.push({ ...step, ts: step.ts || utcNow() });
}
```

**However**: When routing-hooks' `startChain()` runs later (with full metadata),
it creates a **new** `activeChain` with `steps: []`, overwriting the lazy chain.
BM25S/classifier steps emitted before routing-hooks' `startChain()` are still lost.

**Correct fix (still pending)**: Move `startChain()` to `pi.on("tool_execution_start")`
in routing-hooks so the chain exists before any `tool_call` handler runs.

**Partial benefit**: Lazy init helps when `emitStep()` is called with NO subsequent
`startChain()` call — e.g., inline logging, non-AB-tool contexts.

## Fix Applied (2026-06-18)

**Full fix applied via `tool_execution_start` handler in routing-hooks/index.ts**:

`pi.on("tool_execution_start")` now starts the chain before any `tool_call` handlers run:

```typescript
pi.on("tool_execution_start", (event) => {
  const entries = pi.sessionManager.getEntries();
  const phase = detectPhase(entries);
  startChain({
    phase: phase ?? undefined,
    user_intent: entries.length > 0
      ? String(entries[entries.length - 1]?.content ?? "").slice(0, 200)
      : undefined,
  });
});
```

The `startChain()` call was removed from `pi.on("tool_call")` handler. REQUESTED_TOOL
is still emitted in `tool_call` to record the requested tool after safety checks.

This guarantees the chain exists before bm25s-router/classifier-router handlers run,
ensuring BM25S_SUGGEST and other steps are captured.