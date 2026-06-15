# Follow-the-Cursor: Test & Verification Specification

Test specification for task group 7 (cursor-aware referent resolution, Layer 0).
Complements the main [test-specification.md](test-specification.md) and shares its
framework choices, mock infrastructure, and fixture conventions.

## Test architecture

Cursor resolution code lives in `routing-hooks/index.ts` as a new pre-routing
Layer 0 function. Tests are co-located.

```
template/agent/extensions/routing-hooks/__tests__/
  routing-hooks.test.ts           -- Existing Phase 6.1 tests (59 tests)
  cursor-resolution.test.ts       -- NEW: Layer 0 resolution tests
  fixtures/
    trigger-patterns.ts           -- Test cases for trigger detection
    outline-responses.ts          -- Mock get_file_outline responses
    conversation-fixtures.ts      -- Extended fixtures with vague referents

tests/e2e/
  full-routing.test.ts            -- Extended with Layer 0 scenarios (Phase 6.4)
  fixtures/
    cursor-scenarios.ts           -- Pre-built scenarios for Layer 0 pipeline
```

## Framework choices

Same as test-specification.md:

| Component | Framework | Rationale |
|---|---|---|
| TS unit tests | vitest | ESM native, same tsconfig as pi extensions |
| E2E | vitest + child_process | Add Layer 0 scenarios to existing pipeline |

## Dependency injection additions

### Mocking IntelliJ AgentBridge calls

The cursor resolver calls `get_active_file` and `get_file_outline` via the
`agentbridge` tool. In the routing-hooks extension, these are wrapped in
a resolution module that tests can mock:

```typescript
// template/agent/extensions/routing-hooks/resolution.ts
// (new module extracted from Layer 0 logic)

export interface CursorResolution {
  file: string;
  symbol: string;
  type: "FILE" | "CLASS" | "METHOD" | "FUNCTION" | "FIELD" | "VARIABLE" | "INTERFACE" | "ENUM";
  line: number;
  source: "cursor" | "history";
}

export async function resolveActiveFile(): Promise<{ file: string; line: number } | null> {
  // Calls agentbridge/get_active_file
}

export async function resolveOutline(file: string, cursorLine: number): Promise<CursorResolution | null> {
  // Calls agentbridge/get_file_outline, applies fallback rules
}

export async function resolveHistory(entries: any[]): Promise<CursorResolution | null> {
  // Scans last 2-3 exchanges for symbol/file references
}
```

The `@earendil-works/pi-coding-agent` extension API does not expose AgentBridge
calls directly. Instead, the resolution module wraps `sendMessage` to produce
a tool call. In tests, inject a mock transport:

```typescript
// test/helpers/mock-resolution.ts
import { vi } from "vitest";

export function createMockResolution() {
  const activeFile = vi.fn();
  const outline = vi.fn();
  const history = vi.fn();

  return {
    // Mock transport for AgentBridge calls
    transport: {
      getActiveFile: activeFile,
      getFileOutline: outline,
      getSymbolInfo: vi.fn(),
    },
    // Injection point for the routing-hooks extension
    resolutionModule: {
      resolveActiveFile: activeFile,
      resolveOutline: outline,
      resolveHistory: history,
    },
    // Convenience: set up a realistic cursor outline
    setupCursorAtMethod(methodName: string, className: string, file: string, cursorLine: number) {
      activeFile.mockResolvedValue({ file, line: cursorLine });
      outline.mockResolvedValue({
        file,
        symbol: methodName,
        type: "METHOD",
        line: cursorLine,
        source: "cursor",
      });
    },
    setupCursorMiss(reason: string) {
      activeFile.mockResolvedValue({ file: "test.ts", line: 42 });
      outline.mockResolvedValue(null);
    },
    setupNoIntelliJ() {
      activeFile.mockRejectedValue(new Error("IntelliJ not running"));
      outline.mockRejectedValue(new Error("IntelliJ not running"));
    },
  };
}
```

### Session flag mocking

```typescript
// Extend mock-pi createMockPi() with:
sessionManager: {
  ...mockSessionManager,
  get: vi.fn((key: string) => {
    if (key === "agentbridgeMCPAvailable") return mockSessionManager.agentbridgeMCPAvailable;
    return undefined;
  }),
  set: vi.fn((key: string, value: any) => {
    if (key === "agentbridgeMCPAvailable") mockSessionManager.agentbridgeMCPAvailable = value;
  }),
}
```

### Anticipated injection issue 1: `sendMessage` transport

The cursor resolver doesn't call AgentBridge directly — it uses the
resolution module which wraps `sendMessage`. Mocking at the module level
is cleaner than mocking `sendMessage`. If the resolution module is not
extracted (merged inline into routing-hooks), tests must mock either:
- The agentbridge tool registration (fragile — the tool is registered
  by a different extension)
- `sendMessage` and catch the emitted tool call

**Recommendation**: Extract resolution.ts from the start. It's 3 small
async functions, and the extraction boundary simplifies both testing
and maintenance.

### Anticipated injection issue 2: `setTimeout` / debounce

If the history scanner ("that X" resolution) uses a debounce or timeout
between exchange scans, tests must either:
- Use `vi.useFakeTimers()` to advance time
- Make the scan synchronous (preferred — 2-3 exchanges scanned inline
  is fast enough; no debounce needed)

## 7.1 Trigger detection tests (detectTriggerPattern)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| "this X" matching | All SE types: file, class, method, function, variable, field, interface, enum, case, loop, block, line | 14 | 100% of regex branches |
| Cursor phrase matching | "under the cursor", "at cursor", "where the cursor is", variations | 6 | 100% |
| Non-triggers | Generic "this", "this is correct", "this will work" | 4 | 100% of non-trigger patterns |
| "that X" matching | "that method", "that file", "those classes", "those methods" | 6 | 100% |
| Plural forms | "those files", "those methods", "those functions" | 3 | First pass (may need tuning) |
| Message length threshold | Short message (<200 chars) vs long message (≥200 chars) | 2 | 100% |
| Code block avoidance | "this method" inside a code fence | 2 | 80% first pass |

Total: ~37 tests.

### "this X" tests

```
Test: "this method" → triggers resolution (type=METHOD)
Test: "this class" → triggers resolution (type=CLASS)
Test: "this file" → triggers resolution (type=FILE)
Test: "this function" → triggers resolution (type=FUNCTION)
Test: "this variable" → triggers resolution (type=VARIABLE)
Test: "this field" → triggers resolution (type=FIELD)
Test: "this interface" → triggers resolution (type=INTERFACE)
Test: "this enum" → triggers resolution (type=ENUM)
Test: "this case" → triggers resolution (type=CASE)
Test: "this loop" → triggers resolution (type=LOOP)
Test: "this block" → triggers resolution (type=BLOCK)
Test: "this line" → triggers resolution (type=LINE)
Test: "this   method" (multiple spaces) → does NOT trigger (single space only)
Test: "this method. It does X" → triggers (period after SE is fine)
```

### Cursor phrase tests

```
Test: "under the cursor" → triggers cursor resolution
Test: "under cursor" → triggers ("the" is optional)
Test: "at the cursor" → triggers cursor resolution
Test: "at cursor" → triggers
Test: "where the cursor is" → triggers
Test: "move the cursor" → does NOT trigger (no "under" / "at" / "where")
Test: "cursor position" → does NOT trigger (no location phrase)
```

### Non-trigger tests

```
Test: "this is correct" → does NOT trigger resolution
Test: "this will work" → does NOT trigger resolution
Test: "this should be fixed" → does NOT trigger resolution
Test: "I think this method is wrong" → TRIGGERS (still about a method, false positive)
```

Anticipated issue 3: "I think this method is wrong" triggers resolution
even though the user is opining, not referring to a specific method at the
cursor. **Mitigation**: Per ADR-010, this is an accepted false positive.
If the cursor is not near a method, Rule 4 applies ("I'm not sure").
If cursor IS near a method, resolution is probably what the user meant.

### "that X" tests

```
Test: "that method" → triggers history resolution
Test: "that file" → triggers history resolution
Test: "that class" → triggers history resolution
Test: "that interface" → triggers history resolution
Test: "those methods" → triggers (plural form)
Test: "those files" → triggers (plural form)
Test: "those classes" → triggers (plural form)
Test: "that" without <SE> → does NOT trigger (still handled by hasMissingReferent)
```

### Length threshold tests

```
Test: "fix this method" (12 chars) → triggers resolution (short message)
Test: (190-char message ending with "this method") → triggers resolution
Test: (210-char message ending with "this method") → skips resolution
  (long message is assumed to have enough context, no resolution needed)
```

Anticipated issue 4: 200-char threshold from existing safety gate.
If a user writes a 210-char message with "this method" at the end, the
safety gate also skips (existing behavior). The cursor resolver should
match this behavior — if the safety gate would skip, the resolver should
also skip. **Mitigation**: Share the threshold constant.

### Code block avoidance

```
Test: message is a code block with "this method" in a comment → does NOT trigger
Test: message explains a pattern with "use this method instead" → triggers (false positive)
```

Anticipated issue 5: Detecting "in code block" requires scanning for
``` markers. The trigger is purely regex — it can't distinguish code
blocks. **Mitigation**: Post-MVP improvement. Accept false positives.

## 7.2 IntelliJ availability flag tests (checkAvailability)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Flag true | agentbridgeMCPAvailable = true → proceed with resolution | 3 | 100% |
| Flag false | agentbridgeMCPAvailable = false → steer, no block | 3 | 100% |
| Flag undefined | No scan run yet → attempt resolution, fallback on fail | 3 | 100% |
| Flag set by scan | agentbridgeRouter sets flag on success | 3 | 95% |
| Flag invalidated | agentbridgeRouter sets flag false on scan failure | 2 | 100% |
| Cross-extension access | Both extensions read/write same flag | 2 | 90% (hard to test inter-extension) |

Total: ~16 tests.

### Flag true tests

```
Test: flag=true, "this method" → calls resolveActiveFile() (proceeds)
Test: flag=true, normal message (no trigger) → no resolution attempt (no cost)
Test: flag=true, "that method" → calls resolveHistory() (proceeds, doesn't need IntelliJ)
```

### Flag false tests

```
Test: flag=false, "this method" → returns steer "IntelliJ cursor context unavailable"
Test: flag=false, "this file" → returns steer (even "this file" blocked without IntelliJ)
Test: flag=false, "that method" → calls resolveHistory() (doesn't check flag)
```

### Flag undefined tests

```
Test: flag=undefined, "this method" → attempts get_active_file
Test: flag=undefined, get_active_file fails → fallback to blocking
Test: flag=undefined, get_active_file succeeds → proceeds with resolution
```

### Flag set tests (agentbridge-router side)

```
Test: agentbridge-scan finds server → sessionManager.set("agentbridgeMCPAvailable", true)
Test: agentbridge-scan finds NO server → sessionManager.set("agentbridgeMCPAvailable", false)
Test: agentbridge-scan error (network) → sets false (failed to verify)
```

Anticipated issue 6: The flag is set in agentbridge-router but READ in
routing-hooks. If `sessionManager` is not shared across extensions, the
flag won't work. **Mitigation**: Validate with pi team that
`sessionManager` is a shared singleton. If not, use a file-based flag
or environment variable as fallback. Tests should exercise fallback path.

### Flag invalidation tests

```
Test: agentbridge-scan runs, previous flag=true, no server found → flag=false
Test: agentbridge-scan runs, previous flag=false, server found → flag=true
```

## 7.3 Cursor miss fallback tests (resolveCursorPosition)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Rule 1: always resolve | "this file", "this line" always work | 4 | 100% |
| Rule 2: blank line above SE | Cursor on blank line, SE within 2 lines | 6 | 100% |
| Rule 3: comment block | Cursor in comment, SE within 5 lines, name match | 6 | 100% |
| Rule 4: everything else | Import, whitespace, EOF, unmatched | 6 | 100% |
| Rule 2 boundary | Exactly 2 lines, 3 lines (should fail) | 3 | 100% |
| Rule 3 boundary | Exactly 5 lines, 6 lines (should fail) | 3 | 100% |
| Combined | Multiple fallbacks in sequence | 3 | 95% |

Total: ~31 tests.

### Rule 1 tests (always resolve)

```
Test: user says "this file", cursor anywhere → resolves to active file
Test: user says "this line", cursor on any line → resolves to cursor line number
Test: user says "this file", IntelliJ not running → (handled by availability flag, not fallback)
Test: user says "this line", get_active_file returns null → "I'm not sure" (can't resolve)
```

### Rule 2 tests (blank line above SE)

```
Test: cursor on blank line 42, method starts at line 43 → resolves to method
Test: cursor on blank line 42, method starts at line 44 → resolves to method (≤2)
Test: cursor on blank line 42, method starts at line 45 → Rule 4 ("I'm not sure") (>2)
Test: cursor on blank line 42, class starts at line 43 → resolves to class
Test: cursor on blank line at end of file (no SE below) → Rule 4
Test: cursor on non-blank line 42, method starts at line 43 → direct match (not Rule 2)
```

### Rule 3 tests (comment block)

```
Test: cursor in comment on line 38, method `authenticate()` at line 43, comment contains "authenticate" → resolves
Test: cursor in comment on line 38, method `authenticate()` at line 44 → resolves (≤5)
Test: cursor in comment on line 38, method `authenticate()` at line 45 → Rule 4 (>5)
Test: cursor in comment, next SE is a class, not matching comment → Rule 4
Test: cursor in comment, comment contains "authenticates user" but next SE is unrelated → Rule 4
Test: cursor in comment with no SE below within 5 lines → Rule 4
```

### Rule 4 tests (everything else)

```
Test: cursor in import block → "I'm not sure"
Test: cursor in whitespace with no SE within 2 lines → "I'm not sure"
Test: cursor at EOF → "I'm not sure"
Test: cursor in string literal → "I'm not sure"
Test: outline returns empty → "I'm not sure"
Test: outline returns only one element but cursor is nowhere near it → "I'm not sure"
```

Anticipated issue 7: Rule 2 and 3 thresholds (2 lines, 5 lines) may need
tuning. Tests should cover boundary cases so threshold changes only update
test expectations, not add new tests. **Mitigation**: Constants for
thresholds (`BLANK_LINE_THRESHOLD = 2`, `COMMENT_THRESHOLD = 5`).

## 7.4 AB tool call resolution tests (resolveVagueReferent)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| get_active_file | Calls AB, returns file+line | 4 | 100% |
| get_file_outline | Calls AB, returns symbol boundaries | 4 | 100% |
| Symbol matching | Cursor line → containing symbol | 6 | 100% |
| Multi-antecedent | "this class and this method" → resolve both | 3 | 95% |
| Error handling | AB fails, returns partial, recovers | 6 | 95% |
| Latency budget | Round-trip counts per trigger type | 3 | 90% (assert mock call count) |

Total: ~26 tests.

### get_active_file tests

```
Test: AB returns {file: "test.ts", line: 42} → resolution proceeds
Test: AB returns {file: null} → null resolution (can't resolve)
Test: AB throws → null resolution (catch and return null)
Test: AB times out (simulate) → null resolution
```

### get_file_outline tests

```
Test: AB returns outline with class at line 40-80, cursor at 42 → resolves to class
Test: AB returns outline with method at line 41-60 inside class → resolves to method
Test: AB returns outline with nested class → resolves to innermost containing element
Test: AB returns empty outline → null resolution
```

### Symbol matching tests

```
Test: cursor at line 42, method spans 30-60 → resolves to method (by name & line)
Test: cursor at line 42, class spans 1-200, method spans 30-60 → resolves to METHOD (innermost)
Test: cursor at line 42, no SE contains line 42 → applies fallback rules
Test: cursor at line 5 (import), method at 30 → Rule 4 (import is not Rule 2/3 material)
Test: cursor at line 5 (import), no SE at all → Rule 4
Test: outline has multiple classes, cursor in one → resolves to that one
```

Anticipated issue 8: Nested classes. If class A has inner class B, and
cursor is in B, should resolve to B (innermost). Tests should confirm
innermost-first matching.

### Multi-antecedent tests

```
Test: "resolve this class and this method" → two resolution attempts, both succeed
Test: "resolve this class and this method" → two resolution attempts, first fails → partial result
Test: "this class and this method" → two resolution attempts, chain tool calls
```

### Error handling tests

```
Test: get_active_file fails → returns null, Layer 1 blocks as before
Test: get_file_outline returns partial (no class, only file outline) → resolves to file
Test: cursor in generated code (outline returns results) → resolves normally
Test: outline returns symbols but cursor line not in any → applies fallback rules
Test: get_active_file succeeds but get_file_outline fails → returns file-level resolution
Test: both AB calls fail → returns null, Layer 1 blocks
```

### Latency budget tests

```
Test: "this file" trigger → exactly 1 agentbridge call (get_active_file only)
Test: "this method" trigger → exactly 2 agentbridge calls (active_file + outline)
Test: "this symbol" trigger (ambiguous) → exactly 3 calls (+ get_symbol_info)
```

## 7.5 Structured data return tests

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Return shape | {file, symbol, line, type} returned | 3 | 100% |
| Steer injection | [cursor-resolver] steer always injected | 3 | 100% |
| Null resolution | Resolution fails → null, no steer | 3 | 100% |
| Arg modification | Args populated with resolved file/line (if API allows) | 3 | 80% (blocked on pi API) |

Total: ~12 tests.

### Return shape tests

```
Test: resolved result contains `file` (string)
Test: resolved result contains `symbol` (string)
Test: resolved result contains `line` (number)
Test: resolved result contains `type` ("METHOD" | "CLASS" | ...)
Test: resolved result has no unexpected keys
```

### Steer injection tests

```
Test: resolution succeeds → steer contains "[cursor-resolver] Resolved to" + symbol + file + line
Test: resolution succeeds → steer is distinguishable from [routing-hooks] and [bm25s-router]
Test: resolution fails → NO [cursor-resolver] steer injected
```

### Null resolution tests

```
Test: resolution returns null → block with "Cannot resolve referent" (matching Layer 1)
Test: resolution returns null but hasMissingReferent is false → no block (normal flow)
Test: resolution returns null because IntelliJ unavailable → steer to start IntelliJ
```

### Arg modification tests (blocked on pi API)

```
Test: (if API allows) resolved file placed in agentbridge call args
Test: (if API allows) resolved line placed in agentbridge call args
Test: (if API allows) resolved symbol placed in agentbridge call args
```

Anticipated issue 9: The pi ExtensionAPI may not allow pre-call argument
modification. Tests in 7.5 for arg modification should be structured as
conditional — run only if the API supports it. **Mitigation**: Use
`describe.skipIf` in vitest with a runtime check.

## 7.6 "that X" history resolution tests (resolveHistory)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Exchange scan | Scans last 2-3 exchanges for symbols | 6 | 100% |
| Tool call output | Parses tool call results for file/symbol refs | 6 | 100% |
| Explicit mentions | Plain-text mentions of symbols/files in assistant messages | 4 | 100% |
| Fallback to session | Fails exchange scan → broaden to full session | 4 | 100% |
| Exclusion scope | Rules for what NOT to count as a referent | 4 | 95% |
| Depth limits | 2 vs 3 exchange boundary | 3 | 100% |

Total: ~27 tests.

### Exchange scan tests

```
Test: last 3 exchanges contain agentbridge(find_references, {file: "test.ts", symbol: "UserService"}) → resolves to UserService
Test: last 3 exchanges contain 2 different symbols → resolves to most recent
Test: last 2 exchanges contain symbol mention → resolves (within depth)
Test: all exchanges have no symbol mentions → falls through to full session
Test: only 1 exchange exists → scans that one (no crash)
Test: 0 exchanges → returns null (no history)
```

### Tool call output parsing

```
Test: agentbridge returns result mentioning "File: AuthService.ts" → extracts file name
Test: agentbridge returns JSON with symbol field → extracts
Test: multiple tools in same exchange with different symbols → prefers most recently returned
Test: tool call result has no recognizable file/symbol → skips
Test: tool call failed (error result) → skips that result
Test: native tool (read, edit) returns content with file path → extracts (supplementary)
```

### Explicit mention tests

```
Test: assistant writes "the UserService class" → extracts UserService as symbol
Test: assistant writes "in auth.ts" → extracts auth.ts as file
Test: assistant writes "the method authenticate()" → extracts authenticate as symbol
Test: message contains no recognizable symbols → returns null for that message
```

### Fallback tests

```
Test: exchange scan fails → full session scan finds symbol → resolves
Test: full session scan also fails → returns null
Test: full session scan finds multiple symbols → resolves to most recent (in time)
Test: full session scan finds symbols from different sessions → prefers current session
```

Anticipated issue 10: Full session scan is expensive (many entries to
scan). **Mitigation**: Limit to last 50 entries (same as existing
detectPhase scan limit). If not found there, return null.

### Exclusion scope tests

```
Test: "the method in the previous example" → excluded ("in the previous example" is not a referent)
Test: "that" in "that is correct" → excluded (generic, not "that <SE>")
Test: "those" in a non-SE context → excluded
Test: conversation history mentions a symbol only in code output → NOT excluded (counts as ref)
```

### Depth limit tests

```
Test: symbol mentioned 4 exchanges ago → not found (outside 2-3 exchange window)
Test: symbol mentioned 3 exchanges ago → found (within window)
Test: symbol mentioned 2 exchanges ago → found (within window)
```

## 7.7 BM25S query enrichment tests

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Enriched query format | Correct string assembly | 6 | 100% |
| Resolution success path | Enriched query passed to BM25S | 3 | 100% |
| Resolution failure path | Original query passed (no enrichment) | 3 | 100% |
| "that X" enrichment | History scope also enriches | 3 | 95% |
| Cache key | Cache hit on same (query + scope) | 3 | 100% |
| Steer on failure | IntelliJ unavailable → steer injected | 2 | 100% |

Total: ~20 tests.

### Enriched query format tests

```
Test: "document this method" + resolved {symbol: "authenticate", file: "AuthService.ts"} → "document authenticate method in AuthService.ts"
Test: "find callers of this function" + {symbol: "validateToken", file: "auth.ts"} → "find callers of validateToken function in auth.ts"
Test: "fix this class" + {symbol: "LoginService", file: "login.ts"} → "fix LoginService class in login.ts"
Test: "debug this variable" + {symbol: "userCount", file: "stats.ts"} → "debug userCount variable in stats.ts"
Test: enriched query strips "this" from original (no "this" in output)
Test: enriched query handles resolved type=FILE (no type suffix needed) → "document App.ts"
```

### Resolution success path tests

```
Test: resolution succeeds → enriched query sent to BM25S query function
Test: resolution succeeds → BM25S receives enriched query (not original)
Test: resolution succeeds → BM25S returns results for enriched query
```

### Resolution failure path tests

```
Test: resolution fails (IntelliJ unavailable) → original query sent to BM25S
Test: resolution fails (history scan returns null) → original query sent to BM25S
Test: resolution fails → BM25S returns results for original query (no crash)
```

### "that X" enrichment tests

```
Test: "that method" resolved from history → enriched query with scope
Test: "that file" resolved from history → enriched query with scope
Test: "that X" resolution fails → original query (same as "this X" failure)
```

### Cache key tests

```
Test: same original query + same resolved scope → cache hit (no re-query)
Test: same original query + different resolved scope → cache miss (re-query)
Test: different original query + same scope → cache miss
```

Anticipated issue 11: The cache key includes resolved scope, which is a
string like "method authenticate in AuthService.ts". If scope is large
(multi-line paths), the key could be unwieldy. **Mitigation**: Use a
hash of `SHA256(originalQuery + "|" + scopeKey)` where scopeKey is
`{symbol}:{file}:{type}`.

## 7.8 Integration tests

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Layer 0 resolves → Layer 1 skips | Resolution provides {file, symbol, line}, Layer 1 does NOT block | 3 | 100% |
| Layer 0 fails → Layer 1 blocks | Resolution returns null, Layer 1 blocks as before | 3 | 100% |
| Layer 0 enriches BM25S | Enriched query reaches BM25S route | 2 | 95% |
| Full pipeline: vague referent | User: "fix this method" → resolved → tool call with correct params | 2 | 90% (E2E only) |
| Full pipeline: IntelliJ down | User: "fix this method" → steer to start IntelliJ → no block | 2 | 90% |
| Full pipeline: "that X" from history | User: "fix that method" → history finds symbol → resolves | 2 | 90% |

Total: ~14 tests.

### Layer 0 → Layer 1 handoff tests

```
Test: Layer 0 returns {file, symbol, line} → Layer 1 hasMissingReferent returns false (resolved)
Test: Layer 0 returns resolved → Layer 1 blocked check NOT triggered ("this" is now concrete)
Test: Layer 0 returns resolved → no steer message from Layer 1 (no blocking needed)
```

Anticipated issue 12: The existing `hasMissingReferent` checks the LAST
assistant message, not the current user message. If resolution enriches
the assistant message (injecting the resolved symbol), subsequent checks
find no referent. **Mitigation**: The resolution step happens in Layer 0,
BEFORE the safety gate reads the message. Layer 0 either:
- Replaces the vague referent in the message with the concrete symbol
  (via message injection)
- Returns a structured result that Layer 1 consults before blocking

Tests should validate whichever approach is chosen.

### Layer 0 failure → Layer 1 fallback tests

```
Test: Layer 0 returns null → Layer 1 process unchanged
Test: Layer 0 returns null, hasMissingReferent true → Layer 1 blocks
Test: Layer 0 returns null but hasMissingReferent false → Layer 1 passes through
```

### Full pipeline tests (E2E, in tests/e2e/)

Extend the existing E2E scenarios from test-specification.md:

**Scenario: Vague referent with IntelliJ available**

```
1. User: "Fix this method — it's returning null instead of the expected object"
2. Layer 0: detects "this method" trigger
3. Layer 0: checks agentbridgeMCPAvailable = true
4. Layer 0: calls get_active_file → returns {file: "UserService.ts", line: 42}
5. Layer 0: calls get_file_outline → returns method "getUser" at line 38-55
6. Layer 0: returns {file: "UserService.ts", symbol: "getUser", type: "METHOD", line: 42}
7. Layer 0: enriches user message: "Fix getUser method in UserService.ts"
8. Layer 1: checks mutated message → no referent → passes through
9. Layer 2: checks phase (explore) → allows find_references
10. Agent tool call: agentbridge(find_references, {file: "UserService.ts", line: 42})
    → Expected: tool call passes with resolved params
```

**Scenario: Vague referent with IntelliJ unavailable**

```
1. User: "Fix this method — it's returning null"
2. Layer 0: detects "this method" trigger
3. Layer 0: checks agentbridgeMCPAvailable = false (or undefined, failed)
4. Layer 0: injects steer: "[cursor-resolver] IntelliJ cursor context unavailable..."
5. Layer 1: short message + mutating tool? → blocks (existing safety gate)
   → Expected: steer + block (agent needs to clarify)
```

**Scenario: "that X" from history**

```
1. Previous exchanges: agent discussed "UserService" symbol
2. User: "Add a new method to that class"
3. Layer 0: detects "that class" trigger
4. Layer 0: scans history → finds "UserService"
5. Layer 0: returns {file: "UserService.ts", symbol: "UserService", type: "CLASS", source: "history"}
6. Rest of pipeline proceeds with enriched scope
   → Expected: no block, tool call with UserService context
```

**Scenario: Unresolvable "this method"**

```
1. User: "Fix this method" (but no cursor context, IntelliJ down, history empty)
2. Layer 0: detects trigger, all resolution paths fail
3. Layer 0: returns null
4. Layer 1: finds "this" in short message with mutating tool → blocks
   → Expected: block with "Missing referent. Can you specify which method?"
```

## Total test counts

| Test section | Expected tests | Key |
|---|---|---|
| 7.1 Trigger detection | 37 | Regex branches + non-triggers |
| 7.2 Availability flag | 16 | Session flag + cross-extension |
| 7.3 Cursor miss fallbacks | 31 | Rule 1-4 + boundary cases |
| 7.4 AB tool call resolution | 26 | get_active_file/outline + matching |
| 7.5 Structured data return | 12 | Return shape + steer + null |
| 7.6 History resolution | 27 | Exchange scan + fallback |
| 7.7 BM25S enrichment | 20 | Query format + cache + steer |
| 7.8 Integration | 14 | Layer 0→L1 handoff + E2E |
| **Total** | **~183** | All layers of resolution |

## Test execution order

1. **Trigger detection** (fastest, no mocks needed) — pure regex
2. **Availability flag** (needs sessionManager mock)
3. **Cursor miss fallback** (needs mock outline responses)
4. **AB tool call resolution** (needs mock transport) — core logic
5. **Structured data return** (needs mock resolution module)
6. **History resolution** (needs mock conversation entries)
7. **BM25S enrichment** (needs both resolution + BM25S mock)
8. **Integration tests** (slowest, needs full mock stack)

## Mock dependency graph

```
TriggerDetection ──[no mocks]──→ PASS
    │
    ▼
AvailabilityFlag ──[sessionManager]──→ PASS
    │
    ▼
CursorMissFallback ──[outlineResponses]──→ PASS
    │
    ▼
ABResolution ──[transport mock]──→ PASS
    │
    ├──→ StructuredData ──[resolution module]──→ PASS
    │
    ├──→ HistoryResolution ──[conversation fixtures]──→ PASS
    │
    └──→ BM25SEnrichment ──[resolution + BM25S]──→ PASS
                              │
                              ▼
                         Integration ──[full mock stack]──→ PASS
```

## Known non-testable items

| Item | Reason | Monitoring |
|---|---|---|
| Real IntelliJ cursor context | No IntelliJ in CI. Tests mock get_active_file/outline responses. | Manual QA after install |
| Cursor resolution accuracy in real IDE | Mock outlines are curated — real outlines may have inconsistent line numbers or nested class structures. | Prototype + manual testing (spoke Q1/Q2) |
| Multi-language PSI behavior | get_file_outline behavior varies across Java/TS/Python/Kotlin. Tests only cover the API shape, not language-specific symbols. | Multi-language test project |
| False positive rate in real usage | Tests validate regex boundaries but not real user phrasing patterns. | /bm25s-stats style corrections tracking (post-MVP) |
| pi Extension API arg modification | Tests conditional on API support — can't verify before pi team confirms. | Validate during implementation |
| Cross-extension sessionManager | sessionManager sharing between agentbridge-router and routing-hooks may not work as expected. | Validate during implementation |

## Implementation notes

### File creation plan

| File | Location | Contains |
|---|---|---|
| Trigger pattern fixtures | `extensions/routing-hooks/__tests__/fixtures/trigger-patterns.ts` | `this X` cases, cursor phrases, non-triggers, plural |
| Outline response fixtures | `extensions/routing-hooks/__tests__/fixtures/outline-responses.ts` | Pre-built outline shapes for fallback tests |
| Resolution module | `extensions/routing-hooks/resolution.ts` | 3 functions: resolveActiveFile, resolveOutline, resolveHistory |
| Main test file | `extensions/routing-hooks/__tests__/cursor-resolution.test.ts` | All 7.x unit tests |
| E2E cursor fixtures | `tests/e2e/fixtures/cursor-scenarios.ts` | 4 pipeline scenarios |
| Extended E2E | `tests/e2e/full-routing.test.ts` | Add 4 Layer 0 scenarios to existing 12 |

### Module extraction requirement

Resolution logic MUST be extracted into `resolution.ts` (not inlined in
routing-hooks/index.ts). Reasons:
1. Testable without loading the full extension
2. Can be mocked in integration tests
3. Clear interface boundary between Layer 0 and Layer 1
4. Follows the same pattern as the existing `detectPhase` helper

The resolution module exports:

```typescript
export async function resolveActiveFile(
  transport: AgentBridgeTransport
): Promise<{ file: string; line: number } | null>;

export async function resolveOutline(
  transport: AgentBridgeTransport,
  file: string,
  cursorLine: number,
  triggerType: SE_TYPE
): Promise<CursorResolution | null>;

export async function resolveHistory(
  entries: ConversationEntry[],
  depth: number
): Promise<CursorResolution | null>;

export function enrichQuery(
  originalQuery: string,
  resolution: CursorResolution | null
): string;

export function detectTriggerPattern(
  message: string
): { type: "cursor" | "history"; seType?: SE_TYPE } | null;

export function checkAvailability(
  sessionManager: SessionManager
): boolean;
```

## Coverage targets

| Module | Target | Notes |
|---|---|---|
| resolution.ts (all 6 exported functions) | 95%+ | Pure logic, no side effects, fully mockable |
| routing-hooks/index.ts Layer 0 section | 90%+ | Integration with existing Layer 1 code |
| agentbridge-router session flag set | 90%+ | Simple set() call, tested in 7.2 |
| bm25s-router enrichment accept | 85%+ | May need to verify enriched query reaches BM25S |
| E2E Layer 0 scenarios | No % target | 4 scenarios covering main resolution paths |

## Maintenance burden estimate

| Component | Tests | Est. run time | Est. maintenance per quarter |
|---|---|---|---|
| Trigger detection | 37 | 1s | Low — stable regex, changes only when SE set grows |
| Availability flag | 16 | 1s | Low — stable flag, invalidate on sessionManager API change |
| Cursor miss fallback | 31 | 2s | Low — stable rules, threshold changes only |
| AB resolution | 26 | 3s | Medium — may need tuning when real AB responses differ from mock |
| Structured data | 12 | 1s | Low — stable return shape |
| History resolution | 27 | 3s | Medium — may need tuning when real conversation shapes differ |
| BM25S enrichment | 20 | 2s | Low — stable query format |
| Integration | 14 | 8s | Medium — slowest, most complex |
| **Total** | **~183** | **~21s** | — |

Combined with existing ~210 tests: **~393 tests, ~50s run time**.