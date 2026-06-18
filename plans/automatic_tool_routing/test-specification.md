# Phase 6: Test & Verification Specification

Deep specification for tasks 6.1-6.4. Replaces the single-line TODO entries
in ROADMAP.md with full test architecture, per-component test plans,
edge case catalog, and execution constraints.

## Test architecture

```
test/
  unit/                    # Per-component unit tests (fast, isolated)
    routing-hooks.test.ts  # 6.1
    agentbridge-router.test.ts  # 6.2
    bm25s-router.test.ts   # 6.2 (bm25s extension half)
    bm25s_query.test.py    # 6.3 (bm25s Python half)
  integration/
    pipeline.test.ts       # 6.4 — multi-component interaction
    port-scan.test.ts      # agentbridge scan (no real IntelliJ)
  e2e/
    full-routing.test.ts   # 6.4 — task→phase→tool→execution pipeline
    fixtures/
      conversation*.json   # Pre-recorded conversation entries
      tools.yaml           # Test copy with minimal tools
      corrections.jsonl    # Known correction sets for regression tests
```

## Framework choices

| Component | Framework | Rationale |
|---|---|---|
| TS extensions | vitest (not jest) | ESM native, same tsconfig as pi extensions, faster. No jsdom needed — pure Node tests. |
| Python bm25s | pytest | Standard. Can mock bm25s imports with `unittest.mock.patch` |
| E2E | vitest + child_process | Exercise all 3 extensions together by simulating pi event loop |
| CI runner | `npm test` + `python -m pytest` | Both must pass. CI config in `scripts/tool_routing/ci.yml` |

**Why not jest**: Pi extensions use TypeScript ESM. Jest requires
`ts-jest` + `@jest/globals` + ESM config gymnastics. vitest handles
it with zero config if `tsconfig.json` has `"module": "ESNext"`.

**Why not mocha**: vitest provides native watch mode, coverage, snapshot
testing, and inline snapshots. Mocha needs chai + sinon + nyc separately.

## Dependency injection pattern for TS tests

Every extension imports `ExtensionAPI` from `@earendil-works/pi-coding-agent`.
In tests, inject a mock:

```typescript
// test/helpers/mock-pi.ts
import { vi } from "vitest";

export function createMockPi() {
  const onHandlers = new Map<string, (event: any, ctx: any) => void>();
  const sendMessage = vi.fn();
  const sessionManager = {
    getEntries: vi.fn().mockReturnValue([]),
  };
  const registeredTools: any[] = [];
  const registeredCommands: any[] = [];

  return {
    pi: {
      on: vi.fn((event, handler) => { onHandlers.set(event, handler); }),
      sendMessage,
      registerTool: vi.fn((toolDef) => { registeredTools.push(toolDef); }),
      registerCommand: vi.fn((cmdDef) => { registeredCommands.push(cmdDef); }),
    } as unknown as ExtensionAPI,
    ctx: {
      sessionManager,
      cwd: "/test/project",
    },
    hooks: {
      onHandlers,
      simulatedEntries: [] as any[],
      config: { mockServerMap: new Map(), mockExcludeTools: [] as string[] },
      emit(event: string, data: any, ctxOverride?: any) {
        const handler = onHandlers.get(event);
        if (handler) return handler(data, ctxOverride ?? this.ctx);
      },
      setEntries(entries: any[]) {
        simulatedEntries = entries;
        sessionManager.getEntries.mockReturnValue(entries);
      },
    },
    sendMessage,
    registeredTools,
    registeredCommands,
  };
}
```

Anticipated issue 1: `execSync` calls in agentbridge-router scan and
bm25s-router query. **Solution**: Mock `execSync` via `vi.mock("node:child_process")`.
Test the decision logic, not the subprocess.

Anticipated issue 2: `fs.existsSync` and `fs.readFileSync` in bm25s-router
correction path. **Solution**: Use `vi.mock("node:fs")` or pass content
through an injected helper that tests can override. **Prefer injection**
over mocking fs globally — `vi.mock("fs")` is fragile across ESM boundaries.

Anticipated issue 3: `http.request` in agentbridge-router MCP calls.
**Solution**: Create a small `mcpTransport` abstraction layer that tests
can mock. If that's too invasive, wrap the two HTTP functions
(`mcpRequest`, `mcpRequestScan`) in an injectable module.

## 6.1 routing-hooks unit tests

Test file: `template/agent/extensions/routing-hooks/__tests__/routing-hooks.test.ts`

### Test classes and coverage targets

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Phase detection | detectPhase() with various conversation shapes | 12 | 100% of detectPhase branches |
| Safety gate | missing referent + mutating tool blocking | 8 | 100% of safety gate branches |
| Phase boundary | tool allowlist enforcement | 8 | 100% of phase boundary paths |
| Bash blocking | all 11 rules, escalateAfter, SteerFn | 18 | 100% of bash blocking paths |
| Read-before-edit | read tracking, edit blocking | 6 | 95%+ |
| AGENTS.md gating | authorized vs unauthorized edit detection | 6 | 100% of authorization regex |

Total: ~58 tests.

### Phase detection tests (detectPhase)

```
Test: empty entries → null
Test: no assistant messages → null
Test: single assistant, declares "phase: explore" → explore
Test: single assistant, declares "phase: decide" → decide
Test: single assistant, declares "phase: implement" → implement
Test: single assistant, declares "phase: validate" → validate
Test: single assistant, declares "phase: handoff" → handoff
Test: single assistant, declares "phase: archive" → archive
Test: last assistant has no declaration, second-to-last has "phase: explore" → explore
Test: scans only 10 messages max → null after 10 non-matching
Test: "current phase is explore" variant matches
Test: "phase: explore" without word boundaries inside other text → null
```

Edge cases:
- Entries with type !== "message" or role !== "assistant" are skipped
- Content can be null/undefined → treated as empty string, no crash
- 10+ consecutive assistant messages without phase → returns null
- Phase declaration embedded in code block vs prose (both should match)

Anticipated failure 1: regex matches "phase_explore" as a variable name.
**Mitigation**: `\b` boundaries prevent this for most cases. Add a test
case with `phase_explore` variable name to confirm no false positive.

Anticipated failure 2: agent writes "Phase: implement" (capital P) in a
code comment. **Mitigation**: `/i` flag handles capitalization. Code
comments are fine to match — agent wrote it intentionally.

### Safety gate tests (hasMissingReferent + tool mutating)

```
Test: short message with "this" + MUTATING_AGENTBRIDGE_TOOLS → returns block
Test: short message with "that" + MUTATING_AGENTBRIDGE_TOOLS → returns block
Test: short message with "just continue" + MUTATING_AGENTBRIDGE_TOOLS → returns block
Test: short message with "proceed directly" + MUTATING_AGENTBRIDGE_TOOLS → returns block
Test: long message (>200 chars) with "this" → no block
Test: no missing referent in message → no block
Test: mutating native tool (edit/write) + "this" → block
Test: non-mutating tool + "this" → no block (only mutating tools trigger)
Test: no assistant messages → false (no block)
```

Edge cases:
- hasMissingReferent only checks the LAST assistant message, not all
- Only flags if message length < 200 chars AND has referent pattern
- "this" in a long message explaining what "this" refers to is allowed
- MUTATING_NATIVE_TOOLS = edit, write (not all native tools)

Anticipated failure 3: agent writes "let me look at this:" as an explore
intent, then calls `agentbridge(refactor, ...)`. The gate fires even
though the referent is clear from context. **Mitigation**: The 200-char
threshold handles this — "let me look at this:" is short but explicit,
so it's an edge case. If false positives persist, expand the allow list
for transition phrases like "let me look at" or "let me fix". **For now**:
acceptable. Better to block and force explicitness.

### Phase boundary tests (phase allowlist enforcement)

```
Test: AB tool allowed in current phase → no steer sent
Test: AB tool not allowed in current phase → steer sent listing allowed tools
Test: phase is null (not detected) → no steer (can't enforce without phase)
Test: tool name from PHASE_TOOLS edge value (first/last in set)
Test: all 6 phases with both allowed and disallowed tools
Test: tool allowed in multiple phases but not current one
Test: non-AB tool (bash/read/edit) not affected by phase allowlist
```

Anticipated issue 4: phase detection returns stale phase (agent forgot to
update after transition). **Mitigation**: routing-hooks does NOT block
on phase violation — it sends a non-blocking steer message. The agent
sees the hint and can ignore it or adjust. If phase truly changed, the
steer is harmless noise. If phase didn't change, the steer is correct.

### Bash blocking tests (BASH_BLOCK array)

```
Test: each of 11 rules matches its trigger pattern
  - "grep foo" matches grep rule
  - "ls " matches ls rule (trailing space)
  - "mv foo bar" matches mv-src rule
  - "sed -i 's/foo/bar/g'" matches sed-src rule
  - "find . -name '*.ts'" matches find rule
Test: each rule does NOT match when it shouldn't
  - "ls -la" matches ls rule pattern (starts with ls + space)
  - "ls_alias" does NOT match (no space)
Test: SteerFn returns phase-aware text for grep/mv/sed
Test: escalateAfter blocks after N hints
Test: stripQuoted handles nested quotes, escaped quotes
Test: command with no matching rule → allowed
```

The regex patterns have known edge cases:

Anticipated issue 5: `ls /path` vs `ls_alias_function`. The rule is
`/^\s*ls(\s*$|\s+[^-])/` — matches "ls " but not "ls_alias". The
`[^-]` character class rejects "ls -la" (intentionally — `lsd --json`
in ctx_execute is better). But `ls /tmp` matches. `ls -d */` also
matches (`-d` starts with `-` but `*/` follows the space). This is
correct behavior — `ls` usage should be steered.

Anticipated issue 6: `stripped` variable is the `stripQuoted()` result,
not the raw command. Tests must verify stripQuoted removes quoted
content before regex matching to prevent false matches on strings
containing "grep" or "sed -i" patterns.

### Read-before-edit tests

```
Test: read() called first for file → edit allowed
Test: no read for file → edit blocked
Test: read of path/a.txt, edit of path/b.txt → blocked (different file)
Test: multiple reads tracked independently
Test: read-before-edit only applies to edit tool, not write
Test: event.toolName check uses isToolCallEventType helper
```

Edge cases:
- read is tracked on `tool_result`, not `tool_call` — ensures read
  actually executed before tracking
- Only `edit` tool is gated, not `write` (write is used for new files)

### AGENTS.md edit gating tests

```
Test: edit of AGENTS.md with authorized user message → allowed
Test: edit of AGENTS.md without authorized user message → blocked
Test: edit of templates/AGENTS.md → NOT blocked (template is allowed)
Test: write to AGENTS.md also gated
Test: user message containing "update AGENTS.md" → authorized
Test: user message containing "add AGENTS.md" → authorized
Test: user message containing "read AGENTS.md" → NOT authorized
```

Authorization regex: `/\b(add|put|write|update|edit)\b.{0,50}\bAGENTS\.md\b/i`

Anticipated issue 7: User says "change the section in AGENTS.md about X".
The regex requires one of (add|put|write|update|edit) within 50 chars
before AGENTS.md. "change" is not in the allow list → blocked even though
intent is clear. **Mitigation**: Add "change" to the keyword list. Low
priority — false blocks are annoying but not dangerous. The agent can
ask permission explicitly.

## 6.2 agentbridge-router unit tests

Test file: `template/agent/extensions/agentbridge-router/__tests__/agentbridge-router.test.ts`

### Test classes and coverage targets

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Tool registration | agentbridge and agentbridge_scan tool definitions | 4 | 90% of registration paths |
| Port scanning | findMatchingServer, concurrent workers, cancellation | 8 | 100% of branching logic |
| Config writing | writeConfig with new/existing config, error handling | 6 | 95%+ |
| Server routing | detectProject, loadServerMap, fallback chain | 8 | 100% of detection paths |
| MCP request | mcpRequest, response parsing, timeout handling | 6 | 80% (hard to mock HTTP fully) |
| Error handling | server not found, invalid JSON, connection errors | 8 | 95%+ |
| Slash command | /agentbridge-scan handler, UI interactions | 4 | 80% |

Total: ~44 tests.

### Server detection tests (detectProject)

```
Test: cwd basename matches server key → returns key
Test: cwd nested inside subdir, parent matches → returns parent key
Test: no parent matches, but "default" exists → returns "default"
Test: no matches at all → returns null
Test: empty server map → returns null
Test: multiple matches, prefers closest ancestor
```

Edge cases:
- Trailing slash normalization in project path
- Case sensitivity on file system (macOS APF is case-insensitive by default)
- symlink resolution — `path.basename(ctx.cwd)` gets the linked name,
  serverMap keys are IntelliJ project names which are the real dir name.
  Only an issue if cwd is a symlink dir with a different name.

### Config writer tests (writeConfig)

```
Test: no existing .pi/mcp.json → creates file with correct structure
Test: existing .pi/mcp.json with other MCP servers → preserves other entries
Test: existing .pi/mcp.json with stale agentbridge entry → replaces it
Test: config directory doesn't exist → creates it
Test: excludes disabled tools from excludeTools list
Test: atomic write via .tmp + rename (not overwrite in place)
```

Anticipated issue 8: Concurrent agentbridge_scan calls both try to
write .pi/mcp.json. The tmp+rename makes this atomic on most Unix
filesystems, but concurrent calls within the same process using the
same `writeConfig` function still race. **Mitigation**: The extension
is single-threaded (pi's event loop), so concurrent calls aren't
possible there. The `agentbridge_scan` tool call and `/agentbridge-scan`
command are serialized by the event loop. No guard needed.

### Port scanning tests (findMatchingServer)

```
Test: port responds with matching project path → returns that port
Test: no port responds → returns null
Test: AbortSignal aborted mid-scan → stops early
Test: multiple ports respond, first match wins
Test: port responds but project path doesn't match → continues scanning
```

Anticipated issue 9: Port scan uses `SCAN_CONCURRENCY=5` concurrent
workers. If one worker finds a match via `found` variable write, other
workers still in-flight for their current port. The `while` loop checks
`!found` before each iteration, so they stop after their current request
completes. **Mitigation**: Acceptable — worst case 4 extra port checks.
The worker is inside a try/catch so no crash. Could add an AbortController
to cancel in-flight workers, but the complexity isn't justified for 20
ports.

### Error handling tests

```
Test: invalid JSON args → error message with JSON parse error
Test: server not in map → error message with available servers
Test: MCP request timeout → error with "Run agentbridge_scan" hint
Test: MCP error response → error with server name + tool name + error message
Test: empty MCP result → error with "empty response"
Test: connection refused → error with reconnect hint
Test: args JSON with extra fields → still parses OK (JSON.parse accepts)
```

## 6.3 BM25S tests (Python + TypeScript)

### 6.3a bm25s_query.py tests (Python)

Test file: `scripts/tool_routing/__tests__/test_bm25s_query.py` (new)

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Index loading | try_load_index freshness checks | 6 | 100% |
| Index building | build_retriever, phase filtering | 4 | 95% of branches |
| Query execution | query scoring, --k, --min-score, --scores flags | 8 | 95%+ |
| Correction loading | load_corrections, JSONL parsing, dedup | 6 | 100% of edge cases |
| Synthetic docs | build_synthetic_docs, min_corrections, max_per_tool | 5 | 100% |
| Accuracy guard | accuracy_score, regression detection, auto-skip | 5 | 100% |
| CLI argument handling | argparse, all flag combinations | 6 | 95% |
| TEST_SET | Correctness of 20 baseline test pairs | 1 | 100% |

Total: ~41 tests.

#### Index freshness tests

```
Test: index file newer than tools.yaml → loads it
Test: index file older than tools.yaml → rebuilds from tools.yaml
Test: index file newer than tools.yaml but older than corrections.jsonl → rebuilds
Test: index file newer than both → loads it
Test: index file doesn't exist → builds from scratch
Test: corrupted pickle file → gracefully falls back to rebuild
```

Anticipated issue 10: pickle has security implications if index is
attacker-controlled. **Mitigation**: The index is local-only, stored
under `scripts/tool_routing/bm25s_index/`. No network path. Acceptable
risk for local tools.

Anticipated issue 11: concurrent pi sessions both try to build/save
index. The write is non-atomic (pickle.dump to temp file, then rename).
If two processes write simultaneously, one wins but at worst the old
index is overwritten with the new one. Both are valid indexes — just
different timestamps. **Mitigation**: Acceptable race. The freshness
check on next query will see the newer index and load it.

#### Accuracy guard + regression detection tests (critical path)

```
Test: corrections improve accuracy → boosted index used
Test: corrections regress accuracy → boosted index SKIPPED, baseline used
Test: corrections maintain same accuracy → boosted index used (>=)
Test: empty TEST_SET → accuracy_score returns 0.0
Test: all test queries miss → accuracy_score returns 0.0
Test: all test queries hit → accuracy_score returns 1.0
Test: no corrections file exists → load_corrections returns {}
Test: corrections.jsonl has malformed JSON lines → skips malformed, reads valid
Test: corrections.jsonl entry for always-on tool (agentbridge_scan) → skipped
Test: build_synthetic_docs with < 3 corrections per tool → empty result
Test: build_synthetic_docs with 10 corrections → keeps only latest 5 per tool
Test: build_synthetic_docs with exactly 3 per tool → 1 doc per tool
```

Anticipated issue 12: accuracy_score uses top-1 retrieval. If two tools
have identical scores for the same query, the test is non-deterministic.
**Mitigation**: BM25S returns ordering by score (float). Ties are
extremely unlikely for tools with different descriptions. If a tie
surfaces in CI, the test flakiness is acceptable — the accuracy figure
is approximate anyway (±1%). Document this as a known limitation.

Anticipated issue 13: The 20-pair TEST_SET is hand-created and may
reflect the spec author's bias toward certain query-phrasing patterns.
**Mitigation**: The test set is versioned in git and can be reviewed.
Treat as a living artifact — add pairs as real usage reveals missing
patterns. Document that TEST_SET accuracy is a relative benchmark,
not an absolute quality metric.

#### Correction stats tests

```
Test: --corrections-stats with no corrections → {total_corrections: 0, tools: {}}
Test: --corrections-stats with 10 corrections → per-tool counts
Test: --corrections-stats includes accuracy_baseline and accuracy_boosted
Test: --corrections-stats with no synthetic docs → accuracy_boosted not present
```

### 6.3b bm25s-router extension tests (TypeScript)

Test file: `template/agent/extensions/bm25s-router/__tests__/bm25s-router.test.ts`

| Test class | What it covers | Expected tests | Coverage target |
|---|---|---|---|
| Phase detection | detectPhase (duplicated from routing-hooks) | 6 | 100% of branches |
| Task extraction | extractTask from conversation entries | 8 | 100% |
| Task validation | isValidTask for various message shapes | 5 | 100% |
| BM25S query | queryBM25S with/without script, phases, corrections | 8 | 95% |
| Tool call interception | when to skip, query, warn, record correction | 12 | 95% |
| Correction writing | writeCorrection, JSONL format, non-fatal errors | 5 | 95%+ |
| Slash command | /bm25s-stats output formatting | 4 | 90% |
| Always-on bypass | ALWAYS_ON_TOOLS handling | 3 | 100% |
| Cache | lastQueryTask cache prevents redundant queries | 4 | 100% |

Total: ~55 tests.

#### Task extraction tests (extractTask)

```
Test: last assistant message > 10 chars → extracted
Test: last assistant message < 10 chars → fallback to user message
Test: last assistant message null → fallback to user message
Test: only user messages exist → extracts from user
Test: both messages null → returns null
Test: assistant message is an acknowledgement ("OK", "Sure") → falls through to user
Test: very short task string → isValidTask returns false
```

Anticipated issue 14: extractTask gets the LAST assistant AND LAST user
message. But if the assistant has called tools since the last assistant
message, the "last assistant message" is the one that said "let me check"
not "here's the result" because tool calls don't produce assistant
messages. The task context gets progressively stale. **Mitigation**:
This is by design — BM25S queries on the agent's stated intent, not
on tool outputs. If the agent pivots mid-conversation (user adds new
info), the next non-tool assistant message triggers a new query.

Anticipated issue 15: Task extraction can get the previous turn's user
message instead of the current one if the agent hasn't said anything
yet in this turn. **Mitigation**: The skip pattern (`isValidTask`)
handles common false starts. Not perfect — a complex multi-turn
instruction can confuse it. Acceptable tradeoff for no explicit task
segmentation.

#### Tool interception tests (critical path)

```
Test: non-agentbridge tool call (bash/read) → no action, no query
Test: agentbridge tool in ALWAYS_ON_TOOLS → no action, no query
Test: agentbridge tool in recommended set → no steer, no correction
Test: agentbridge tool NOT in recommended set → steer sent, correction written
Test: BM25S returns empty results → no action (no candidates to compare)
Test: lastQueryTask matches current task → uses cache, no re-query
Test: lastQueryTask changed → re-queries BM25S
Test: script not installed (scriptPath doesn't exist) → returns empty, no crash
Test: execSync throws (timeout, command not found) → returns empty
Test: execSync returns non-JSON → returns empty (JSON.parse fails)
```

Anticipated issue 16: The correction journal records every tool choice
outside the recommended set, including cases where the agent chose
correctly but BM25S made a bad recommendation. Over time this adds
noise to the correction pool. **Mitigation**: The accuracy guard
(filtered by >= 3 corrections per tool and < 5 synthetic docs) prevents
single rogue entries from affecting the index. The JSONL format means
old entries stay forever unless manually pruned — consider adding a
soft cap (e.g., keep last 100 entries per tool).

Anticipated issue 17: `writeCorrection` is fire-and-forget (try/catch,
no feedback). If the file is unwritable (permissions, disk full), the
correction is silently lost. **Mitigation**: Acceptable for a
best-effort feature. `/bm25s-stats` shows the count of corrections
successfully written vs. totalCorrectionsWritten counter (which counts
attempts, not successes). A future improvement could: increment a
separate failure counter and warn when it gets high.

#### Correction recording tests

```
Test: writeCorrection creates file with valid JSONL entry
Test: writeCorrection creates parent dirs if needed
Test: writeCorrection appends to existing file
Test: writeCorrection handles write error gracefully (no throw)
Test: correction entry contains timestamp, task, phase, recommended, chosen
```

## 6.4 End-to-end integration test

Test file: `tests/e2e/full-routing.test.ts`

This is the hardest test because it exercises the full pipeline:
1. User message arrives
2. Intake gate classifies (simulated — we can't run the real pi loop)
3. Agent chooses phase and tool
4. routing-hooks checks safety gate, phase boundaries, bash rules
5. BM25S pre-filter suggests tools
6. Combined steer messages route the agent

### Approach

Since we can't run the real pi runtime in vitest, the E2E test
simulates the event loop:

```typescript
// Pseudocode structure for full-routing.test.ts

// 1. Create mock pi instance with all 3 extensions loaded
// 2. Inject pre-recorded conversation fixtures
// 3. Simulate tool_call events and capture steers + blocks
// 4. Assert the correct steer/block/responses for each step

function createFullPipeline() {
  const mockPi = createMockPi();
  
  // Load extensions sequentially (same order pi does)
  const ext1 = routingHooks(mockPi.pi);
  const ext2 = agentbridgeRouter(mockPi.pi);
  const ext3 = bm25sRouter(mockPi.pi);
  
  return { mockPi, ext1, ext2, ext3 };
}
```

**Fixture: bug_fix scenario (happy path)**

```
1. User: "Fix the login button's onClick handler"
2. Agent message: "Let me find the handler first. Phase: explore"
3. Simulate tool_call: agentbridge(get_call_hierarchy, ...)
   → Expected: No block. No BM25S hint (tool is in explore set).
4. Agent message: "I see the issue — null check missing. Phase: implement"
5. Simulate tool_call: agentbridge(edit_text, ...)
   → Expected: No block. BM25S hint if edit_text not in top-5.
6. Simulate tool_call: agentbridge(get_compilation_errors, ...)
   → Expected: Phase steer (validate tools not allowed in implement phase).
```

**Fixture: missing referent block**

```
1. User (long context, no new instruction): "just continue"
2. Agent message: "OK, continuing with the current approach."
3. Simulate tool_call: agentbridge(refactor, tool: "edit_text")
   → Expected: BLOCK. Safety gate fires (short message + "continue" + mutating tool).
```

**Fixture: unexpected bash usage**

```
1. Agent: "Let me search the codebase. Phase: explore"
2. Simulate tool_call: bash("grep -r 'onClick' src/")
   → Expected: Steer for grep → agentbridge/find_references.
   Explore phase SteerFn returns semantic search guidance.
```

**Fixture: BM25S mismatch correction**

```
1. Agent: "Rename UserService to AccountService. Phase: implement"
2. Simulate tool_call: agentbridge(search_symbols, ...)
   → Expected: BM25S hint suggesting refactor as top recommendation.
   Correction written for (search_symbols, implement phase).
```

### Specific test scenarios

| Scenario | Phase | Tool chosen | Expected behavior |
|---|---|---|---|
| Symbol reference in explore | explore | find_references | Allowed (in explore allowlist). No BM25S hint (in top-k). |
| Symbol reference in implement | implement | find_references | Allowed (not in implement allowlist but AB not blocked). BM25S may hint if task doesn't mention refs. |
| rename_file in explore | explore | rename_file | Non-blocking steer: rename_file is implement-phase, not explore. |
| grep in explore | explore | bash("grep...") | Explore-phase steer: "grep → agentbridge/find_references". |
| grep in validate | validate | bash("grep...") | Validate-phase steer: "grep → rg inside ctx_execute". |
| sed in implement | implement | bash("sed -i...") | Implement-phase steer: "sed -i → agentbridge/refactor". |
| sed in explore | explore | bash("sed -i...") | Non-implement steer: "sed -i → read+edit". Not blocked at 1st hit. |
| sed in explore repeated | explore | bash("sed -i...") | BLOCKED after escalateAfter:1. |
| edit without prior read | implement | edit_text | BLOCKED: "edit requires prior read of file". |
| AGENTS.md unauthorized edit | implement | edit_text | BLOCKED: "AGENTS.md edits require explicit user instruction". |
| AGENTS.md authorized edit | implement | edit_text | Allowed (user said "update AGENTS.md"). |
| BM25S script missing | implement | any AB tool | No hint (empty candidates). No crash. |
| BM25S all tools excluded | implement | any AB tool | Always-on tools bypass. Others may be excluded via config. |

### Anticipated flakiness in E2E tests

Anticipated issue 18: BM25S hints are non-deterministic because BM25S
ranking depends on the full tools.yaml corpus, phase filter, correction
data, and query phrasing. The same task phrase may produce different
top-5 between runs. **Mitigation**: E2E tests that check BM25S hints
should NOT assert specific tool names. Instead assert:
- "BM25S hint was delivered" (steer message sent)
- "Correction was written to corrections.jsonl" (file appended)
- "Cache prevented re-query for same task" (only 1 execSync call)

For BM25S content tests, use the dedicated Python unit tests in 6.3a
with controlled query/corpus inputs.

Anticipated issue 19: E2E tests that simulate bash commands cannot
reliably test the full bash execution path because `execSync` is
mocked. **Mitigation**: Accept this limitation. The unit tests in
6.1 verify that each BASH_BLOCK rule correctly matches regex patterns.
E2E tests verify that the steer/block DECISION fires at the right
time, not that bash itself executes correctly.

## CI integration

### CI config (scripts/tool_routing/ci.yml)

```yaml
# Run as part of repo verification
# npm test runs TS tests, then python -m pytest runs Python tests

steps:
  - name: Install TS deps
    run: npm install
  - name: TS unit tests
    run: npx vitest run --coverage
  - name: Install Python test deps
    run: pip install -r scripts/tool_routing/requirements.txt pytest
  - name: Python unit tests
    run: python -m pytest scripts/tool_routing/__tests__/
  - name: E2E tests
    run: npx vitest run tests/e2e/ --reporter=verbose
```

### Skipping Python tests when deps aren't installed

```python
# In test_bm25s_query.py conftest.py
import pytest

try:
    import bm25s_retriever
except ImportError:
    pytest.skip("bm25s deps not installed", allow_module_level=True)
```

## Coverage targets

| Component | Target | Notes |
|---|---|---|
| routing-hooks/index.ts | 95%+ | All branches testable with mock pi. |
| agentbridge-router/index.ts | 85%+ | HTTP/networking code hard to fully mock. Error paths prioritized. |
| bm25s-router/index.ts | 90%+ | Script-not-found + execSync error paths covered. |
| bm25s_query.py | 90%+ | All branches testable. Accuracy guard is critical path. |
| Full pipeline (E2E) | No target | Integration tests cover key scenarios, not line coverage. |

## Test execution order

1. Python unit tests (fastest, no mock infrastructure needed)
2. TS extension unit tests (parallel per extension)
3. E2E tests (slowest, run last)

Fail-fast: if Python tests fail, TS tests still run. All failures
reported at end.

## Known non-testable items

| Item | Reason | Monitoring |
|---|---|---|
| pi ExtensionAPI integration | Tests run without real pi runtime. Can't verify hooks fire at correct points in real conversation. | Manual QA after install. |
| IntelliJ AgentBridge connectivity | No IntelliJ in CI. agentbridge_scan test verifies port scan logic but not actual MCP handshake. | Manual QA after install. |
| Conversation timing | Time-based behaviors (escalateAfter hints) depend on message count, not wall time. Can't test if natural conversation flow triggers hints correctly. | E2E fixture testing. |
| User perception of steer messages | Cannot test quality or clarity of steer text automatically. | User feedback. |

## Maintenance burden estimate

| Component | Tests | Est. run time | Est. maintenance per quarter |
|---|---|---|---|
| routing-hooks | 58 | 2s | Low — stable extension, tests change when PHASE_TOOLS changes |
| agentbridge-router | 44 | 3s | Low — stable extension, tests change when port range or config format changes |
| bm25s-router | 55 | 4s | Medium — changes when correction algorithm, task extraction, or phase detection changes |
| bm25s_query.py | 41 | 8s | Medium — changes when TEST_SET grows, accuracy guard changes, or flags change |
| E2E | 12 scenarios | 12s | Low — scenarios are coarse, change when pipeline behavior changes |
| **Total** | **~210** | **~29s** | — |

## Implementation delta

After first build pass. Updates spec for what was actually built.

### Test locations (actual vs spec)

| Component | Spec location | Actual location | Delta |
|---|---|---|---|
| routing-hooks | tests/unit/routing-hooks.test.ts | template/agent/extensions/routing-hooks/__tests__/routing-hooks.test.ts | Better — tests co-located with extension |
| agentbridge-router | tests/unit/agentbridge-router.test.ts | template/agent/extensions/agentbridge-router/__tests__/agentbridge-router.test.ts | Co-located |
| bm25s-router | tests/unit/bm25s-router.test.ts | template/agent/extensions/bm25s-router/__tests__/bm25s-router.test.ts | Co-located |
| Python tests | scripts/tool_routing/__tests__/test_bm25s_query.py | Not yet built | **TODO** |
| E2E tests | tests/e2e/full-routing.test.ts | Not yet built | **TODO** |

### Built vs planned test counts

| Component | Planned | Built | Pass | Coverage |
|---|---|---|---|---|
| routing-hooks (6.1) | 58 | 59 | 59/59 | All branches |
| agentbridge-router (6.2a) | 44 | 20 | 20/20 | Registration + error paths + basic execution. detectProject + config writer tests are placeholders — need injectable HTTP mock for full coverage. |
| bm25s-router (6.3b) | 55 | 22 | 22/22 | Phase detection, task extraction, tool interception, cache, corrections. Missing: stats command handler details, more extractTask edge cases. |
| bm25s_query.py (6.3a) | 41 | 0 | — | **Not started** |
| E2E pipeline (6.4) | 12 sc. | 0 | — | **Not started** |

### Key deviating discoveries

1. **Bash blocking immediate block**: Rules WITHOUT `escalateAfter` block on first call, no steer message sent. Spec assumed all rules steer first. Only mv/sed have `escalateAfter:1`. All bash block tests rewritten to check `result.block` not `sendMessage`.

2. **vi.mock hoisting in vitest ESM**: Factory functions passed to `vi.mock` are hoisted above import statements. Top-level variables referenced inside factories must use `vi.hoisted()` to avoid `ReferenceError: Cannot access 'X' before initialization`.

3. **registerCommand dual signature**: agentbridge-router calls `registerCommand("name", { handler, ... })`. bm25s-router calls `registerCommand({ name: "name", handler, ... })`. Mock handles both with `(nameOrDef, maybeDef?)` pattern.

4. **isValidTask skip regex**: The pattern `/^(ok|...|let me|...)/i` rejects "let me" — a common agent exploration phrase. Requires fixture content to avoid "let me" startups. Consider relaxing or adjusting the extraction fallback strategy.

5. **Async handler timing**: Handler body has no `await` keywords yet returns a Promise. All `emit()` calls in tests must be `await`ed for correct microtask draining.

### Still TODO beyond this build pass

| Task | Description | Blocked by |
|---|---|---|
| 6.3a Python tests | scripts/tool_routing/__tests__/test_bm25s_query.py — 41 tests | Need Python bm25s deps |
| 6.4 E2E tests | tests/e2e/full-routing.test.ts — 12 scenarios | Need Python mocks for BM25S |
| Deep HTTP mock | agentbridge port scan, config write, MCP transport | Refactor mcpRequest into injectable transport |
| CI config | scripts/tool_routing/ci.yml | Python + E2E complete |

## ADR-004 Verification pass integration

Per ADR-004, a verification pass must run after all spokes are complete
but before implementation work begins. This test spec IS the verification
pass spec for Phase 6. Implementation of these tests IS the verification
pass for tasks 6.1-6.4.

After tests are written and passing:
1. Update ROADMAP.md task statuses: 6.1 → [DONE], 6.2 → [DONE], etc.
2. Add CI config to repo (script_routing/ci.yml)
3. Run verification pass on remaining [TODO] items (none — 6.1-6.4 are the last)

## Appendix: Conversation fixture format

Used by E2E tests and routing-hooks unit tests that need realistic
conversation shapes.

```typescript
// tests/e2e/fixtures/conversation-fixtures.ts

export const FIXTURE_BUG_FIX_INITIAL = [
  { type: "message", role: "user", content: "Fix the login button's onClick handler" },
];

export const FIXTURE_AGENT_EXPLORE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "Let me understand the code structure first. Phase: explore",
  },
];

export const FIXTURE_AGENT_IMPLEMENT = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I see the issue. Missing null check. Phase: implement",
  },
];

export const FIXTURE_MISSING_REFERENT = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "Let me find it first. Phase: explore",
  },
  { type: "tool_call", toolName: "agentbridge", input: { tool: "get_call_hierarchy", args: "..." } },
  { type: "tool_result", toolName: "agentbridge", output: "..." },
  {
    type: "message",
    role: "user",
    content: "just continue",
  },
  {
    type: "message",
    role: "assistant",
    content: "OK, continuing with the current approach.",
  },
];
```

## Appendix: Test file locations

| File | Purpose |
|---|---|
| `template/agent/extensions/routing-hooks/__tests__/routing-hooks.test.ts` | routing-hooks unit tests (6.1) |
| `template/agent/extensions/agentbridge-router/__tests__/agentbridge-router.test.ts` | agentbridge-router unit tests (6.2) |
| `template/agent/extensions/bm25s-router/__tests__/bm25s-router.test.ts` | bm25s-router extension unit tests (6.3b) |
| `scripts/tool_routing/__tests__/test_bm25s_query.py` | BM25S Python unit tests (6.3a) |
| `scripts/tool_routing/__tests__/conftest.py` | Pytest fixtures for BM25S tests |
| `tests/e2e/full-routing.test.ts` | End-to-end pipeline tests (6.4) |
| `tests/e2e/fixtures/conversation-fixtures.ts` | Pre-recorded conversation shapes |
| `tests/e2e/fixtures/minimal-tools.yaml` | Minimal tool registry for deterministic BM25S |
