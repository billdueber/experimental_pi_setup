# ADR-005: IntelliJ Availability Detection#

## Status#

Proposed#

## Supersedes / Depends on#

Depends on ADR-001 (trigger patterns)#

## Date#

2026-06-14#

## Key Terms#

- **session flag**: `agentbridgeMCPAvailable` stored in `sessionManager` — set by `agentbridge-scan` on success#
- **intellij_down**: State where IntelliJ is not running or AgentBridge MCP server is not configured#
- **preference caching**: Remembering user's choice (use IntelliJ if available, or always use file-based refs)#

## Decision Drivers#

- Must NOT require IntelliJ to be running for every project#
- Must detect IntelliJ availability reliably (not just "port 8642 responds")#
- Should cache user preference (don't ask every time)#
- Should invalidate cache when `agentbridge-scan` is run and finds a server#
- Must be session-only (don't persist across sessions — user may switch projects)#

## Context#

The cursor-aware resolution needs IntelliJ running + AgentBridge MCP configured.#
But many users may not have IntelliJ running, or may be working on a project#
where IntelliJ is not the primary IDE.#

Current state: `agentbridge-scan` tool exists but doesn't set a session flag.#
Routing-hooks has no way to check if IntelliJ is available before attempting resolution.#

If we attempt resolution when IntelliJ is down:#
- `get_active_file` fails (~50ms timeout)#
- User gets "Cannot resolve referent" error#
- Bad experience — user doesn't know IntelliJ is the problem#

## Decision#

**Use session flag `agentbridgeMCPAvailable` (set by `agentbridge-scan`, read by cursor resolver).**#

### Flow#

```
1. User runs /agentbridge-scan (slash command)#
   → agentbridge-router extension calls `findMatchingServer()`#
   → If found: sets sessionManager.set("agentbridgeMCPAvailable", true)#
   → If not found: sets sessionManager.set("agentbridgeMCPAvailable", false)#

2. Cursor resolver checks flag before attempting resolution:#
   if (!sessionManager.get("agentbridgeMCPAvailable")) {#
     return {#
       steer: "[cursor-resolver] IntelliJ cursor context unavailable. " +#
         "Start IntelliJ + run /agentbridge-scan to enable cursor-aware resolution, " +#
         "or use file-based refs."#
     };#
   }#
```

### Preference Caching (Session-Only)#

```
// In agentbridge-router, after successful scan:#
sessionManager.set("agentbridgeMCPAvailable", true);#

// In cursor resolver:#
const mcpAvailable = sessionManager.get("agentbridgeMCPAvailable") ?? false;#
if (!mcpAvailable) {#
  // Steer (not block) — tell user to run /agentbridge-scan#
}#
```

**Why session-only?**#
- User may switch projects (different IntelliJ instances)#
- User may restart IntelliJ (invalidates flag)#
- Don't want to persist "IntelliJ unavailable" across sessions#

### Invalidation#

Flag is invalidated when:#
1. `agentbridge-scan` is run and finds NO server → sets flag to `false`#
2. Session ends → flag is not persisted#
3. (Future) IntelliJ shuts down → need a heartbeat check? (Post-MVP)#

## Alternatives Considered#

### Always attempt resolution (no flag)#

- **Wins**: Simple — no flag management#
- **Loses**: ~50ms timeout every time IntelliJ is down. User gets slow "cannot resolve" errors.#
- **Rejected because**: Latency + bad UX. Flag prevents unnecessary attempts.#

### Config file for preference (`~/.pi/agent/cursor-resolver.json`)#

- **Wins**: Persists across sessions#
- **Loses**: Stale state (user switches projects, flag is wrong). Violates "session-only" requirement.#
- **Rejected because**: User explicitly said "cached value does NOT survive across sessions".#

### Ask user every time IntelliJ is down#

- **Wins**: Always accurate (user confirms)#
- **Loses**: Annoying — user may not want IntelliJ for this project.#
- **Rejected because**: Preference caching (session-only) is better. Ask once per session, not every tool call.#

## Consequences#

### Positive#

- Fast check (~0.01ms to read session flag)#
- Graceful degradation (steer tells user to run /agentbridge-scan)#
- Session-only = correct for project switching#

### Negative#

- Flag may be stale (IntelliJ shuts down after /agentbridge-scan succeeds)#
  - Mitigated: Post-MVP add heartbeat check (ping AgentBridge MCP every 5 mins)#
- Depends on `sessionManager` API — needs validation that it works in pi extensions#
- If `agentbridge-scan` never run, flag is `undefined` → resolver attempts resolution → fails (~50ms)#

### Neutral#

- Only applies to "this X" triggers (cursor context). "that X" (history) doesn't need IntelliJ.#

## Open Questions#

- Should we add a heartbeat check (ping AgentBridge MCP periodically) to detect IntelliJ shutdown?#
- Should `agentbridge-scan` also set a flag for "AgentBridge tools available" (not just MCP configured)?#
- Can `sessionManager` be accessed from both `agentbridge-router` and `routing-hooks` extensions? (Need to verify shared session across extensions.)#

## Documentation Impact#

- `template/agent/extensions/agentbridge-router/index.ts`: Set session flag on successful scan#
- `template/agent/extensions/routing-hooks/index.ts`: Check session flag before resolution#
- `template/agent/AGENTS.md`: Document that /agentbridge-scan enables cursor-aware resolution#
- `plans/agentbridge_follow_the_cursor/initial_investigation.md`: Update "IntelliJ Availability" section#
