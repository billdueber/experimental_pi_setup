# ADR-009: Extension Separation — Standalone BM25S Router

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-007 (pi-tool-router Integration WONTDO). Depends on ADR-006 (BM25S as search method).

## Date

2026-06-14

## Key Terms

- **routing-hooks**: Governance extension. Safety gate, phase boundaries, bash blocking. Reads current phase, enforces tool allowlists.
- **agentbridge-router**: Routing extension. Unified `agentbridge` tool, auto-project-route, port scanning.
- **bm25s-router**: Search extension. BM25S pre-filter, correction journal, steer injection on tool mismatch.
- **Extension coupling**: When two extensions share internal state (phase, session entries, tool registry) — either via shared module or by one calling into the other's internals.

## Decision Drivers

- Must enable/disable each routing layer independently (governance vs search vs tool routing)
- Must not duplicate large amounts of code between extensions
- Must not create circular dependencies (routing-hooks imports bm25s-router or vice versa)
- Phase detection must be consistent across all extensions (same regex patterns, same vocabulary)

## Context

Three pi extensions handle tool routing in the pi setup:

1. **routing-hooks** (`extensions/routing-hooks/`) — 3-layer governance: safety gate, phase boundaries, bash blocking with steer. ~350 lines.
2. **agentbridge-router** (`extensions/agentbridge-router/`) — Unified AB tool that auto-routes to the correct IntelliJ project. ~250 lines.
3. **bm25s-router** (`extensions/bm25s-router/`) — BM25S pre-filter with steer injection and correction journal. ~200 lines.

All three need the current phase to function correctly. routing-hooks blocks out-of-phase AB tools. bm25s-router passes `--phase` to the BM25S query script.

The question: should bm25s-router be a standalone extension (current design) or merged into routing-hooks to share phase detection and session state?

The pi-tool-router option (a single monolithic routing extension) was already rejected in ADR-007.

## Decision

**Standalone extension. Duplicate phase detection (15 lines of regex). Never share internal state.**

Each extension imports `ExtensionAPI` independently. No shared module. No cross-import. Phase detection is duplicated verbatim across routing-hooks and bm25s-router (15 lines of pure regex with no side effects).

### Pattern for phase detection (appears in both extensions):

```typescript
type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";

const PHASE_PATTERNS: Array<{ phase: Phase; re: RegExp }> = [
  { phase: "explore",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*explore\b/i },
  // ... 5 more patterns
];

function detectPhase(entries: any[]): Phase | null {
  let scanned = 0;
  for (let i = entries.length - 1; i >= 0 && scanned < 10; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "assistant") {
      scanned++;
      const text: string = e.content ?? "";
      for (const { phase, re } of PHASE_PATTERNS) {
        if (re.test(text)) return phase;
      }
    }
  }
  return null;
}
```

### Extension boundaries

| Concern | Owned by | How shared |
|---------|----------|-----------|
| Phase detection | Each extension | Duplicated (15 lines, pure function, no deps) |
| Tool allowlists per phase | routing-hooks | Not shared — bm25s-router only needs tool names + purposes from BM25S |
| Bash blocking rules | routing-hooks | Not shared — bm25s-router never touches bash |
| BM25S query + correction journal | bm25s-router | Not shared — routing-hooks never queries or steers for BM25S |
| agentbridge tool routing | agentbridge-router | Not shared — routing-hooks and bm25s-router intercept existing AB calls, don't register AB tools |

## Alternatives Considered

### Merged into routing-hooks

- **Pro**: Single `detectPhase()` call. No duplication. Shared state for `totalHintsInjected`, `totalQueriesSkipped`. One file to maintain.
- **Con**: routing-hooks becomes a monolith: governance + bash blocking + BM25S query + correction journal + stats command. ~600 lines, three distinct concerns. Cannot disable BM25S without disabling governance. Cannot fix BM25S bug without touching routing-hooks. Bug in routing-hooks safety gate takes down BM25S search.
- **Verdict**: **Rejected**. Separation of concerns outweighs 15 lines of duplicated code. A ~600-line extension with three responsibilities violates single-responsibility principle and makes testing harder.

### Shared utility module (`template/agent/lib/detectPhase.ts`)

- **Pro**: Single source of truth for phase detection. One file to update when phase vocabulary changes (ADR-005). No duplication.
- **Con**: pi extension discovery doesn't support shared utility modules — they must be imported by an extension's `index.ts`. Each extension's `import` statement must resolve a relative path, which breaks when the extensions are installed independently. Would require a pi package (`package.json` with `pi.extensions`) or symlink hack.
- **Verdict**: **Rejected**. The infrastructure cost of a shared module (package.json, npm link, or file copy in install-pi) is not justified for 15 lines of pure-function code that changes once per ADR cycle.

### Rejected in ADR-007: pi-tool-router monolith

- **Pro**: Single extension does everything. Never duplicated.
- **Con**: **Already rejected** in ADR-007. pi-tool-router's strategy system (configurable routing per project) was overengineered for 40 tools. Our layered approach (governance → search → tool routing) is simpler and each layer is independently testable.
- **Verdict**: Already rejected. Included here for completeness.

## Consequences

### Positive

- Each extension is independently enable/disable-able via `settings.json`:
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
- Each extension is independently testable (6.1 routing-hooks tests, 6.2 agentbridge-router tests, 6.3 BM25S tests).
- Bug in routing-hooks safety gate doesn't affect BM25S search. Bug in BM25S correction journal doesn't affect phase enforcement.
- Phase vocabulary changes (ADR-005) require updating both files, but the diff is mechanical — search-and-replace on the same patterns.

### Negative

- 15 lines of `detectPhase()` duplicated across routing-hooks and bm25s-router. On phase vocabulary changes (e.g., adding a new phase), both files must be updated.
- No centralized stats dashboard. `totalHintsInjected` and `totalQueriesSkipped` live in bm25s-router. routing-hooks has separate counters. A unified `/routing-stats` command would need to query both extensions.
- Developers discovering the codebase must read three extensions instead of one. Mitigation: the `Built-in Routing Extensions` table in `configuring_and_extending_pi.md` documents each extension's purpose.

### Neutral

- The 15-line duplication is the only shared code. All other logic is genuinely extension-specific (phase tools, bash rules, BM25S query, correction journal).
- A future `@pi-extensions/routing-utils` npm package could consolidate `detectPhase()` if a third routing extension emerges. Until then, duplication is pragmatic.
- `install-pi` copies all three extensions independently to `~/.pi/agent/extensions/`. No special ordering or dependency logic needed.

## Open Questions

- If a fourth routing extension is ever needed (e.g., MCP tool router), and it also needs phase detection, a shared utility package should be re-evaluated. The 15-line threshold becomes a 30-line codebase with 3x duplication — worth the package infra at that point.

## Documentation Impact

- `docs/configuring_and_extending_pi.md`: The Built-in Routing Extensions table already documents all three. Add note about independent enable/disable via `settings.json`.
- `plans/automatic_tool_routing/ROADMAP.md`: Add ADR-009 to the ADR Index.
- `template/agent/extensions/bm25s-router/index.ts`: Comment referencing ADR-009 for separation rationale.
- `template/agent/extensions/routing-hooks/index.ts`: Comment referencing ADR-009 for duplication rationale.