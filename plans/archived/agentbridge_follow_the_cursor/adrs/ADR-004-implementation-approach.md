# ADR-004: Implementation Approach — Structured Data vs Steer-Only#

## Status#

Proposed#

## Supersedes / Depends on#

Depends on ADR-001 (trigger patterns), ADR-002 (cursor miss fallbacks)#

## Date#

2026-06-14#

## Key Terms#

- **structured data**: Resolution returns `{ file, symbol, line, type }` for downstream tool param population#
- **steer-only**: Resolution injects a steer message, agent re-parses and makes tool call#
- **tool param population**: Directly setting `args` in agentbridge tool call from resolved data#

## Decision Drivers#

- Must minimize latency (agent re-parsing steer = extra ~500ms for response)#
- Must be compatible with pi's tool call flow (can we modify `args` before the call?)#
- Should be debuggable (agent can see what was resolved)#
- Should handle resolution failure gracefully#

## Context#

Current Layer 1 Safety Gate blocks with `{ block: true, reason: "..." }`.#

New approach can either:#
1. Return structured data → routing-hooks populates tool `args` before the call#
2. Return steer message → agent sees hint, makes tool call with resolved context#

Challenge: Can pi extensions modify tool call `args` before the call executes? If not, steer-only is the only option.#

## Decision#

**Return structured data AND inject steer for debuggability.**#

### Approach#

```typescript#
// In routing-hooks Layer 1:#
if (hasMissingReferent(entries)) {#
  const resolved = await resolveVagueReferent(entries);#
  if (resolved) {#
    // Option A: Populate tool args directly (if extension can)#
    // Option B: Inject resolved context as steer + structured metadata#
    return {#
      resolved: { file: resolved.file, symbol: resolved.symbol, line: resolved.line },#
      steer: `[cursor-resolver] Resolved to ${resolved.symbol} in ${resolved.file}:${resolved.line}`#
    };#
  }#
  return { block: true, reason: "Cannot resolve referent" };#
}#
```

### If pi allows arg modification#

- Populate `args` directly: `args = JSON.stringify({ file: resolved.file, line: resolved.line, ... })`#
- Agent sees the tool call with correct params — no extra turn#

### If pi does NOT allow arg modification#

- Inject steer with resolved context#
- Agent makes tool call (may need to re-state the symbol)#
- Extra ~500ms for re-response#

## Alternatives Considered#

### Steer-only (no structured data)#

- **Wins**: Simple — no arg modification needed#
- **Loses**: Extra ~500ms latency (agent re-parses steer, makes tool call)#
- **Rejected because**: Latency matters for interactive flow. Structured data is faster.#

### Block until agent explicitly resolves#

- **Wins**: No complex resolution logic#
- **Loses**: Breaks flow — user has to move cursor or re-state context#
- **Rejected because**: Defeats the purpose of cursor-aware resolution.#

### Always ask user to confirm resolution#

- **Wins**: 100% accurate (user confirms)#
- **Loses**: Annoying for obvious cases ("this file" with cursor in file)#
- **Rejected because**: Ask ONLY on ambiguity (Rule 4: "I'm not sure").#

## Consequences#

### Positive#

- Faster for clear cases (structured data → no extra turn)#
- Debuggable (steer shows what was resolved)#
- Graceful fallback (steer-only if arg modification not possible)#

### Negative#

- Depends on pi extension API (can we modify `args`?) — needs validation#
- More complex than steer-only#
- If structured data is wrong → tool call with wrong params#

### Neutral#

- Steer message is injected as `[cursor-resolver]` — distinguishable from `[routing-hooks]` and `[bm25s-router]`#

## Open Questions#

- Can pi extensions modify tool call `args` before the call? (Needs validation with pi team)#
- Should we always inject steer (for debug) even if we populate args? (Recommended: yes)#

## Documentation Impact#

- `template/agent/extensions/routing-hooks/index.ts`: Implement `resolveVagueReferent()` returning structured data#
- `template/agent/AGENTS.md`: Document that "this X" triggers auto-resolution#
- `plans/agentbridge_follow_the_cursor/initial_investigation.md`: Update "Implementation Sketch" section#
