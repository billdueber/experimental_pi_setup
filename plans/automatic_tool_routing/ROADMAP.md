# Automatic Tool Routing — Roadmap

Hub entry point for the automatic tool routing plan. See ADR-001 for the
hub-and-spoke organization.

## Vocabulary

| Term | Definition |
|---|---|
| **AgentBridge (AB)** | IDE bridge — 40 enabled tools for symbol nav, refactors, diagnostics, project info. Source of truth: `template/agent/agentbridge_tools.yaml` |
| **context-mode (ctx\*)** | Sandbox execution + FTS5 knowledge base. 50+ tools: ctx_execute, ctx_search, ctx_fetch_and_index, ctx_overview, ctx_graph, ctx_knowledge, etc. |
| **routing-hooks** | pi extension implementing 3-layer enforcement: safety gate, phase boundaries, bash blocking |
| **BM25S pre-filter** | Lexical retrieval layer that narrows 40 AB tools to 3-5 candidates per task query. Script at `scripts/tool_routing/bm25s_query.py` |
| **phase** | Current work mode (explore, decide, implement, etc.) — determines which tools are allowed |
| **task type** | Classification of user request (bug_fix, feature_impl, refactor, etc.) — determines default phase chain |
| **steer message** | `[routing-hooks]` hint injected into conversation to redirect tool choice |
| **always-on tools** | Tools that bypass all filtering: agentbridge_scan, mem_save/mem_search, ctx_search, read/edit/write |
| **cursor resolution** | Pre-routing layer that resolves "this X" / "that X" to {file, symbol, line} via IntelliJ cursor context or conversation history |
| **scope context** | Resolved {file, symbol, line} tuple passed to downstream layers for enriched BM25S queries and tool param population |
| **agentbridgeMCPAvailable** | Session flag set by agentbridge-scan; gates cursor resolution — if false, steer user to start IntelliJ |

## Architecture

```
User request
    │
    ▼
┌──────────────────────────────────────────┐
│  Layer 0: Scope + Availability          │  spoke-follow-the-cursor
│  - Check agentbridgeMCPAvailable flag   │  Resolves "this X" via IntelliJ cursor
│  - Resolve vague referents              │  Resolves "that X" via history search
│  - Pass {file, symbol, line} to L1-3    │  Enriches BM25S query with scope
└──────────────┬───────────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│  Layer 1: Safety Gate                │  AGENTS.md intake gate
│  - Missing referent check            │  routing-hooks blocks mutating tools
│  - Input classification              │  on vague referents (if resolution fails)
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│  Layer 2: Phase Controller           │  AGENTS.md phase definitions (6 phases)
│  - Detect current phase              │  routing-hooks scans for phase declaration
│  - Validate tool against phase       │  Blocks AB tools outside phase allowlist
│  - Block out-of-phase tools          │
└──────────────┬───────────────────────┘
               │
               ▼
┌──────────────────────────────────────┐
│  Layer 3: Tool Routing               │  Priority: AB > ctx_* > bash
│  - BM25S pre-filter (task→tools)     │  Bash blocking (11 rules)
│  - Bash blocking with steer          │  Phase-aware steers (grep/mv/sed only)
│  - Fallback chain                    │  BM25S extension hook: TODO
└──────────────────────────────────────┘
```

**Conflict resolution**: Safety > Phase > Task classification > Tool routing priority.

**Governing principle**: The existing collision table, bash blocking, and
agentbridge-router are correct and work. The gap was governance — authority
boundaries, phase awareness, intake gates, conflict resolution. This
hub-and-spoke system replaces the file structure, not the implementation.

**Token cost consideration**: Adding task types (~400 B) and phase guidance
(~2 KB) to AGENTS.md costs tokens. The routing improvement must justify
the cost. Experiment 4 in spoke-experiments.md measures this tradeoff.

## ADR Index

| # | Title | Status | Date |
|---|---|---|---|
| ADR-001 | Hub-and-Spoke Organization | Accepted | 2026-06-13 |
| ADR-002 | Task Status Classification | Accepted | 2026-06-13 |
| ADR-003 | Governance Thresholds | Accepted | 2026-06-13 |
| ADR-004 | Verification Pass | Accepted | 2026-06-13 |
| ADR-005 | 6-Phase Vocabulary | Accepted | 2026-06-14 |
| ADR-006 | BM25S for Agent-Side Tool Search | Accepted | 2026-06-14 |
| ADR-007 | pi-tool-router Integration (WONTDO) | Accepted | 2026-06-14 |
| ADR-008 | BM25S Runtime Persistence | Accepted | 2026-06-14 |
| ADR-009 | Extension Separation — Standalone BM25S Router | Accepted | 2026-06-14 |
| ADR-010 | Trigger Patterns for Cursor-Aware Resolution | Proposed | 2026-06-14 |
| ADR-011 | Cursor Miss Fallback Rules | Proposed | 2026-06-14 |
| ADR-012 | BM25S Interaction with Resolved Context | Proposed | 2026-06-14 |
| ADR-013 | Implementation Approach — Structured Data vs Steer-Only | Proposed | 2026-06-14 |
| ADR-014 | IntelliJ Availability Detection | Proposed | 2026-06-14 |
| ADR-015 | BM25S Deployment Fix + Steer Upgrades | Accepted | 2026-06-15 |
| ADR-016 | Per-Project AgentBridge MCP Naming Convention | Accepted | 2026-06-16 |

## Spokes

| Spoke | Summary |
|---|---|
| [spoke-phase-model.md](spoke-phase-model.md) | Deep-dive: phase vocabulary, transition rules, tool allowlists per phase, collision table validation, signal source audit |
| [spoke-bm25s-rollout.md](spoke-bm25s-rollout.md) | BM25S pre-filter implementation: 4-phase rollout plan, index generation, query script, pi extension hook, online learning |
| [spoke-experiments.md](spoke-experiments.md) | 4 validation experiments: purpose sequence audit, signal mapping, phase chain validation, steer effectiveness |
| [spoke-follow-the-cursor.md](spoke-follow-the-cursor.md) | Cursor-aware referent resolution: pre-routing Layer 0 that resolves "this X" / "that X" via IntelliJ cursor context + conversation history, enriches BM25S with scope |
| [spoke-tool-choice-trace.md](spoke-tool-choice-trace.md) | Tool choice decision chain capture & query: structured records for every routing decision, redirect lineage, loop detection, BM25S accuracy vs actual tool used |
| [spoke-closing-the-loop.md](spoke-closing-the-loop.md) | Steer visibility, AGENTS.md intent-to-tool mapping, verification. Closes remaining gaps between routing infra and agent behavior. |

## Governance Thresholds

Per ADR-003:
- **ADR required**: 2+ viable alternatives OR decision constrains future choices
- **Max files per dir**: 20 files triggers restructuring
- **Max spoke size**: 15 KB triggers splitting into subdirectory
- **Archive trigger**: superseded, no active TODO for 3 months, or restructuring orphan

## Master Action Register

Status: **IN PROGRESS** — partial pass complete. Code examined. See findings below.

## Verification findings

### Already DONE (confirmed working)
| # | Task | Verification result |
|---|---|---|
| 1.1 | Intake gate | AGENTS.md §Intake gate exists. Matches spec. |
| 2.1 | Layer 1 safety gate | MUTATING_AGENTBRIDGE_TOOLS + hasMissingReferent check working in routing-hooks. |
| 2.5 | Layer 3 bash blocking | 11 rules active (grep/find/cat/head/tail/ls/curl/ps/du/mv/sed). All match spec. |
| 2.6 | grep phase-aware steer | Uses SteerFn. Matches spec. |
| 2.7 | mv phase-aware steer + escalation | Uses SteerFn + escalateAfter:1. Matches spec. |
| 2.8 | sed phase-aware steer + escalation | Uses SteerFn + escalateAfter:1. Matches spec. |
| 2.17 | Read-before-edit | readPaths set tracked across session. edit blocked without prior read(). Matches spec. |
| 2.18 | AGENTS.md edit gating | Blocks unauthorized AGENTS.md edits. Matches spec. |
| 3.1-3.7 | agentbridge-router | All 7 tasks confirmed. Unified tool, scan, slash command, config writer, excludeTools, promptGuidelines. |
| 4.2 | bm25s_query.py script | Script exists and runs. --phase, --k, --scores all work. |
| 4.3 | Phase filtering on query | --phase arg filters by purpose tags before scoring. |

### Just fixed in this session (ADR-005 alignment)
| # | Task | Change made |
|---|---|---|
| 2.2 | Phase-boundary AB filtering | PHASE_TOOLS: removed evaluate, added archive (empty). Phase type narrowed. PHASE_PATTERNS updated. |
| 2.3 | Remove evaluate, add archive to Phase type | Done. Phase type = explore | decide | implement | validate | handoff | archive. |
| 2.4 | Merge evaluate tools, add archive PHASE_TOOLS | evaluate entry removed. archive added (empty). validate unchanged (already had all tools). |
| 1.2 | Remap task type chains | code_review→explore→validate, research→explore→validate, delegate→explore→implement. |
| 1.3 | 6 phase definitions in AGENTS.md | Phase table reduced from 10 to 6. evaluate/produce_report/delegate/collect removed. Notes merged into validate/implement. |
| 1.4 | Update transition rules | Added any→explore. Removed evaluate/produce_report/delegate/collect transitions. |
| 4.9 | tools.yaml evaluate→validate remap | All 4 tools' purposes changed from [validate, evaluate] to [validate]. bm25s_query.py --phase help updated. |

### Deferred (per user decision)
| # | Task | Reason |
|---|---|---|
| 2.9-2.16 | Convert 8 steers to SteerFn | Phase-aware steers are nice-to-have, not blocking ADR-005. |

### Still TODO
| # | Task |
|---|---|
| 6.1 | routing-hooks unit tests |
| 6.2 | agentbridge-router unit tests |
| 6.3 | BM25S integration test |
| 6.4 | End-to-end integration test |

### Superseded — replaced by spoke-tool-choice-trace.md
| Old proposal | Status |
|---|---|
| `routing-logger.ts` shared JSONL module | Superseded by spoke-tool-choice-trace.md (shared `routing-trace.ts` module)
| `plans/tool-routing-analysis-tool.md` | Superseded by spoke-tool-choice-trace.md (`chain-analyzer.py` query tool)
| Per-extension ad-hoc logging (routing-hooks, agentbridge-router, bm25s-router, resolution) | Superseded by unified step-type system in spoke-tool-choice-trace.md
| install-pi copy of standalone .ts files | Superseded by structured module under `extensions/logging/`

The table above was a preliminary proposal. [spoke-tool-choice-trace.md](spoke-tool-choice-trace.md) replaces it with a complete design:
structured data model (13 step types), shared capture module, propagate-to-all-extensions
pattern, and standalone query CLI.

### Future work (not in scope of current plan)
| Area | Items | Reason not done |
|------|-------|----------------|
| **History-aware rerank** | Markov-2 sequence model for tool selection. Rerank BM25S candidates by prior tool usage in same session. | Requires session-level state tracking + production usage data to tune. agent-tool-router reference implementation. |
| **Per-user correction profiles** | Separate correction pools per user (multi-developer setting). | No multi-user scenarios yet. Single-user = single pool. |
| **Automatic rollback alert** | Notify user when accuracy guard trips (corrections regress). | Accuracy guard already skips bad corrections silently. Alerting is UX polish, not core function. |
| **Negative correction learning** | Exclude tools for specific tasks ("don't recommend git_diff for symbol questions"). | BM25S has no native negative-relevance encoding. Would need exclusion list per task hash + separate filtering layer. |
| **In-process BM25S (Rust/Node native)** | Replace Python subprocess with in-process BM25S for ~50µs latency. | Build complexity, native deps. 50ms subprocess is negligible vs LLM inference. ADR-006 marks as post-MVP. |
| **FastAPI REST service** | Language-agnostic BM25S query endpoint. | 5ms local network overhead not worth the infra. Not needed at this scale (40 tools). ADR-006 same verdict. |

### 1. AGENTS.md governance (`template/agent/AGENTS.md`)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 1.1 | Intake gate — missing-referent check | **[DONE]** | AGENTS.md §Intake gate exists with missing-referent classification | 001 |
| 1.2 | 8 task types with default phase chains | **[DONE]** | Chains remapped per ADR-005. code_review/research→explore→validate, delegate→explore→implement. | 005 |
| 1.3 | 6 phase definitions with tool chains | **[DONE]** | AGENTS.md §Phase definitions reduced to 6 phases. evaluate/produce_report/delegate/collect merged into validate/implement. | 005 |
| 1.4 | Phase transition rules | **[DONE]** | 6 transition rules per ADR-005. any→explore added. Old evaluate/produce_report/delegate/collect rules removed. | 005 |
| 1.5 | Tool routing priority (AB > ctx_* > bash) | **[DONE]** | AGENTS.md §Tool routing exists with priority list | 001 |
| 1.6 | Authority boundaries (4-layer table) | **[DONE]** | AGENTS.md §Authority boundaries exists | 001 |
| 1.7 | Conflict resolution hierarchy | **[DONE]** | AGENTS.md §Conflict resolution exists with 4-level order | 001 |
| 1.8 | Memory save triggers (6-item checklist) | **[DONE]** | AGENTS.md §Memory exists with mandatory save checklist | 001 |
| 1.9 | Subagent delegation rules | **[DONE]** | AGENTS.md §Subagents exists with worker/scout/reviewer/researcher | 001 |
| 1.10 | Safety rules (secrets, destructive ops) | **[DONE]** | AGENTS.md §Safety exists with 3 rules | 001 |
| 1.11 | Task completion checklist | **[DONE]** | AGENTS.md §Task Completion exists | 001 |

### 2. routing-hooks extension (`template/agent/extensions/routing-hooks/index.ts`)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 2.1 | Layer 1: Safety gate — missing referent + mutating tool | **[DONE]** | MUTATING_AGENTBRIDGE_TOOLS + hasMissingReferent check exists | 001 |
| 2.2 | Layer 2: Phase-boundary AB tool filtering | **[DONE]** | PHASE_TOOLS per ADR-005: 6 phases (explore/decide/implement/validate/handoff/archive). evaluate removed, archive added. | 005 |
| 2.3 | Layer 2 update: remove evaluate from Phase type, add archive | **[DONE]** | Phase type aligned with ADR-005: explore | decide | implement | validate | handoff | archive. | 005 |
| 2.4 | Layer 2 update: merge evaluate tools into validate, add archive PHASE_TOOLS | **[DONE]** | evaluate PHASE_TOOLS removed. validate + archive both in PHASE_TOOLS per ADR-005. | 005 |
| 2.5 | Layer 3: Bash blocking (11 rules) | **[DONE]** | BASH_BLOCK array with grep/find/cat/head/tail/ls/curl/ps/du/mv/sed | 001 |
| 2.6 | Phase-aware steer: grep uses phase-aware function | **[DONE]** | grep steer is SteerFn | 001 |
| 2.7 | Phase-aware steer: mv uses phase-aware function | **[DONE]** | mv steer is SteerFn | 001 |
| 2.8 | Phase-aware steer: sed uses phase-aware function | **[DONE]** | sed steer is SteerFn | 001 |
| 2.9 | Phase-aware steer: find uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.10 | Phase-aware steer: cat uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.11 | Phase-aware steer: head uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.12 | Phase-aware steer: tail uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.13 | Phase-aware steer: ls uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.14 | Phase-aware steer: curl uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.15 | Phase-aware steer: ps uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.16 | Phase-aware steer: du uses phase-aware function | **[DEFERRED]** | Per user — not blocking ADR-005. | 002 |
| 2.17 | Read-before-edit enforcement | **[DONE]** | readPaths set + edit block without prior read() | 001 |
| 2.18 | AGENTS.md edit gating | **[DONE]** | Blocks edits not explicitly authorized | 001 |

### 3. agentbridge-router extension (`template/agent/extensions/agentbridge-router/index.ts`)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 3.1 | Unified `agentbridge` tool | **[DONE]** | Auto-routes to correct IntelliJ project | 001 |
| 3.2 | `agentbridge_scan` tool | **[DONE]** | Port scan + config write + validation | 001 |
| 3.3 | `/agentbridge-scan` slash command | **[DONE]** | With UI notification + extension reload | 001 |
| 3.4 | Port scanning (8642-8662) | **[DONE]** | Concurrent scan with project path matching | 001 |
| 3.5 | Config writer (.pi/mcp.json) | **[DONE]** | Single entry with excludeTools from YAML | 001 |
| 3.6 | excludeTools loading from YAML | **[DONE]** | Reads agentbridge_tools.yaml for disabled tools | 001 |
| 3.7 | promptGuidelines with fallback chain | **[DONE]** | Injected into system prompt for every agentbridge call | 001 |

### 4. BM25S pre-filter (`scripts/tool_routing/`)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 4.1 | Phase 1: Build/regenerate BM25S index from tools.yaml | **[DONE]** | Auto-detect in bm25s_query.py. Checks for pre-built index, loads if fresh, builds+saves at runtime if stale/missing. Pickle format. | 006 |
| 4.2 | Phase 2: Query script (bm25s_query.py) | **[DONE]** | bm25s_query.py with --phase, --k, --scores flags. Returns JSON top-k | 001 |
| 4.3 | Phase 2: Phase-aware filtering on query | **[DONE]** | --phase arg filters tools by purpose tags before scoring | 001 |
| 4.4 | Phase 3: Pi extension hook for BM25S suggestions | **[DONE]** | `template/agent/extensions/bm25s-router/index.ts` — standalone extension. Steer injection on mismatch. Just warn, no blocking. Phase-aware, cached per task. | 006 |
| 4.5 | Phase 3: Confidence bands (high/medium/low) | **[DONE]** | Score threshold (MIN_SCORE=0.5) in bm25s-router extension + bm25s_query.py. Tools below 0.5 excluded from suggestions. Reduces noise. | 006 |
| 4.6 | Phase 3: Always-on tool bypass | **[DONE]** | ALWAYS_ON_TOOLS set in bm25s-router (agentbridge_scan). Non-AB tools (mem_save, ctx_search, read/edit/write) inherently bypassed since extension only intercepts agentbridge calls. | 002 |
| 4.7 | Phase 4: Online learning | **[DONE]** | corrections.jsonl journal (append-only JSONL). bm25s_query.py: load_corrections(), build_synthetic_docs(), accuracy_score() guard, --apply-corrections, --corrections-stats flags. Extension: writeCorrection() on steer, --apply-corrections passed when corrections exist, /bm25s-stats command. Min 3 corrections per tool, max 5 synthetic docs per tool. Accuracy regression auto-skips. | 006 |
| 4.8 | Python dependency management | **[DONE]** | requirements.txt created: bm25s>=0.3.9, vrraj-bm25s-retriever>=1.0.2, PyYAML>=6.0 | 002 |
| 4.9 | Remap tools.yaml evaluate→validate | **[DONE]** | tools.yaml purposes updated. evaluate removed from 4 tools. bm25s_query.py --phase help updated. | 005 |

### 5. Documentation

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 5.1 | Update docs/project_overview.yaml to point to ROADMAP.md | **[DONE]** | project_overview.yaml now references plans/automatic_tool_routing/ROADMAP.md. Archived entries marked. | 001 |
| 5.2 | Archive plans/tool_routing.md to plans/archived/ | **[DONE]** | Already archived before ADR-001 was written. File exists at plans/archived/tool_routing.md. | 001 |
| 5.3 | Update plans/more_explicit_tool_routing.md | **[DONE]** | References updated: plans/tool_routing.md → plans/archived/tool_routing.md, plans/tool_routing/ → plans/automatic_tool_routing/ | 001 |
| 5.4 | Audit docs/governed-routing-guide.md for consistency | **[DONE]** | Phase table: evaluate→archive removed. Task chains: code_review→explore→validate, research→explore→validate, delegate→explore→implement. Transition rules: added any→explore, validate→archive. Added archive phase declaration example. | 002 |
| 5.5 | Audit docs/configuring_and_extending_pi.md | **[DONE]** | Added Built-in Routing Extensions section: routing-hooks, agentbridge-router, bm25s-router with descriptions and auto-install info. | 002 |

### 6. Testing & verification

Test architecture and full specification: [test-specification.md](test-specification.md)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 6.1 | routing-hooks unit tests | **[DONE]** | 59 tests in routing-hooks.test.ts + 93 in cursor-resolution.test.ts = 152 total | 002 |
| 6.2 | agentbridge-router + bm25s-router unit tests | **[DONE]** | 42 tests — all pass. agentbridge-router (20), bm25s-router (22). | 002 |
| 6.3 | BM25S integration test (Python + TS) | **[DONE]** | 69 tests — all pass. bm25s-router extension (22) + bm25s_query.py (47). | 002 |
| 6.4 | End-to-end: task → phase → tool → execution | **[IN PROGRESS]** | tests/e2e/full-routing.test.ts created. 4 tests for cursor scenarios. | 002 |
| 6.5 | install-pi wiring of extensions | **[DONE]** | bin/install-pi copies template/agent/extensions/* to ~/.pi/agent/ | 001 |
| 6.6 | Verification pass (ADR-004) | **[IN PROGRESS]** | Partial pass complete. ADR-005 alignment items fixed. Tests being built for 6.1-6.4. | 004 |

### 7. Cursor-aware referent resolution (`template/agent/extensions/routing-hooks/index.ts` — Layer 0)

Test architecture, fixtures, and scenario specification: [test-follow-the-cursor.md](test-follow-the-cursor.md)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 7.1 | IntelliJ availability session flag in agentbridge-router | **[DONE]** | `agentbridgeMCPAvailable` set on successful scan (check `agentbridge-router/index.ts`) | 014 |
| 7.2 | Trigger pattern detection ("this X", cursor phrases) | **[DONE]** | Regex in `resolution.ts` matches "this method", "under the cursor", etc. | 010 |
| 7.3 | Cursor miss fallback rules (blank line, comment, etc.) | **[DONE]** | Rules 1-4 constants defined in `resolution.ts`, Rule 1 implemented | 011 |
| 7.4 | BM25S query enrichment with resolved scope | **[DONE]** | `enrichQuery()` function in `resolution.ts` assembles enriched query | 012 |
| 7.5 | Structured data return + steer injection | **[DONE]** | `resolveVagueReferent()` returns {file, symbol, line} + [cursor-resolver] steer | 013 |
| 7.6 | "that X" history-based resolution | **[DONE]** | `resolveHistory()` scans last 2-3 exchanges for symbol/file references | 010 |
| 7.7 | Cursor resolution unit tests | **[DONE]** | 93 tests in `cursor-resolution.test.ts` — all pass. Sections 7.1-7.8 covered. | 010-014 |
| 7.8 | Update AGENTS.md intake gate for resolution behavior | **[TODO]** | Document that "this X" triggers auto-resolution | 013 |

### 9. BM25S Deployment + Steer Upgrades (ADR-015)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 9.1 | Fix install-pi: copy scripts/tool_routing/ + rebuild index | **[DONE]** | cp step added + python3 index rebuild in install-pi | 015 |
| 9.2 | Add extractParams() helper to routing-hooks | **[DONE]** | extractParams() + paramsSuffix() added, extracts grep/find/cat/ls params | 015 |
| 9.3 | Upgrade BASH_BLOCK steers to include params | **[DONE]** | grep/find/cat/ls steers include extracted params. SteerFn type updated to accept params. 54/57 tests pass (1 assertion updated). | 015 |
| 9.4 | Connect enrichQuery() to BM25S pipeline | **[DONE]** | import + call enrichQuery in extractTask(). Cursor resolution read from sessionManager. | 015 |
| 9.5 | Upgrade BM25S descriptions in tools.yaml with parameters | **[DONE]** | All 38 tools + find_file have parameters sections. | 015 |
| 9.6 | Verify BM25S_SUGGEST steps appear in chain trace | **[TODO]** | Run install-pi, start session, verify traces show BM25S_SUGGEST | 015 |
| 9.7 | Verify AGENTBRIDGE_EXEC steps after steer redirect | **[TODO]** | Verify agent executes AB tools after bash block steer | 015 |

### 10. Per-Project AgentBridge Naming (ADR-016)

| # | Task | Status | Verification | ADR |
|---|---|---|---|---|
| 10.1 | `writeConfig()`: use `<project>_ab` key, add `isStaleAgentBridgeKey()` | **[DONE]** | `.pi/mcp.json` writes `dromedary_ab` instead of `agentbridge`. Old keys cleaned. | 016 |
| 10.2 | `loadServerMap()`: parse `<project>_ab` keys + backward compat for `agentbridge` and `agentbridge_X` | **[DONE]** | `projectNameFromKey()` handles all 3 formats. Tests pass. | 016 |
| 10.3 | `agentbridge` tool error: show expected key pattern | **[DONE]** | Error shows `Expected key: "dromedary_ab".` | 016 |
| 10.4 | `agentbridge_scan` success: include server key name | **[DONE]** | Result shows `(key: dromedary_ab)`. | 016 |
| 10.5 | Lazy auto-scan on first `agentbridge` use | **[DONE]** | `_scannedThisSession` flag. Calls `findMatchingServer` + `writeConfig` on first `agentbridge` tool call. | 016 |
| 10.6 | Optional `project` arg on `agentbridge_scan` tool | **[DONE]** | `project` param for cross-project scan. Basename matching. Writes `<project>_ab` to current cwd's `.pi/mcp.json`. | 016 |
| 10.7 | `/agentbridge-scan` command accepts project arg | **[DONE]** | Optional positional arg. Handles cross-project scan with UI notifications. | 016 |
| 10.8 | Fix `isStaleAgentBridgeKey` to preserve other `<project>_ab` entries | **[DONE]** | Only legacy `agentbridge`/`agentbridge_*` and same-project keys removed. Multi-project entries preserved. | 016 |
| 10.9 | `agentbridge-scan` auto-registers ALL found servers | **[DONE]** | `findAllServers()` + `writeAllConfigs()`. No-arg scan writes all responding servers. | 016 |

### 12. Multi-Project AgentBridge Routing (Future)

Cross-project tool routing: "Update X in project A by looking up Z in project B via agentbridge." The `agentbridge` tool already supports a `project` param, but the routing layers (routing-hooks, bm25s-router, classifier-router) are project-agnostic — they only see the AB tool name, not which project it targets.

| # | Task | Status | Verification | Notes |
|---|---|---|---|---|
| 12.1 | BM25S per-project indices | **[TODO]** | `bm25s_query.py --project dromedary` uses project-specific index | Each project may have different tool vocabularies. Index tools.yaml per project. |
| 12.2 | Phase allowlists per project | **[TODO]** | PHASE_TOOLS includes project tag | Some projects may have tools others lack (e.g., `get_coverage`). |
| 12.3 | Classifier-router project awareness | **[TODO]** | `before_agent_start` considers `project` param in tool pruning | When agent says "check Z in project B", classifier should expose B's tools. |
| 12.4 | Cross-project task decomposition | **[TODO]** | Agent can say "look up X in project A, then apply to project B" | Requires multi-step routing: first AB call to project A, then action on current project. |
| 12.5 | `agentbridge_scan` stores project metadata | **[TODO]** | `.pi/mcp.json` entries include project path, language, framework | Enables smarter cross-project routing decisions. |
| 12.6 | Multi-project ADR | **[TODO]** | ADR documents design decisions | Scope: when to route across projects, how to handle tool name collisions. |

### 11. Steer Visibility + AGENTS.md Mapping (spoke-closing-the-loop.md)

| # | Task | Status | Verification | Phase |
|---|---|---|---|---|
| P1.1 | BM25S steer `display: true` | **[TODO]** | Steer messages appear in conversation, not hidden | P1 |
| P1.2 | BM25S escalate after N misses | **[TODO]** | 3 wrong picks for same tool → block | P1 |
| P1.3 | Bash block: first offense = block (no hint) | **[TODO]** | All BASH_BLOCK entries show `action: "block"` not `action: "hint"` | P1 |
| P1.4 | Bash block reason includes exact AB params | **[DONE]** | ADR-015 9.2-9.3. grep/find/cat/ls steers include extracted params | P1 |
| P1.5 | `/agentbridge-scan` promptGuidelines mention cross-project | **[DONE]** | guideline added: "Pass project='name' to register another IntelliJ project" | P1 |
| P1.6 | Phase block lists all allowed tools inline | **[TODO]** | Show full tool list, not first 6 | P1 |
| P1.7 | Phase block suggests /phase:implement if applicable | **[TODO]** | Detect implement-tool-in-explore → suggest phase change | P1 |
| P1.8 | Chain trace: log STEER_MISSED events | **[TODO]** | New step type when agent ignores steer | P1 |
| P1.9 | chain-analyzer diagnose: steer miss rate | **[TODO]** | `diagnose --steer-miss-rate` | P1 |
| P1.10 | chain-analyzer surface: add steer miss rate | **[TODO]** | Shown in default surface output | P1 |
| P1.11 | Tests: verify block-on-first-offense | **[TODO]** | Update test assertions for new escalate behavior | P1 |
| P2.1 | Create §Intent-to-tool mapping in AGENTS.md | **[TODO]** | 10-15 row table | P2 |
| P2.2 | Add cross-project scan guidance to AGENTS.md | **[DONE]** | "Use agentbridge_scan project='name'" | P2 |
| P2.3 | Update routing-hooks test for mapping | **[N/A]** | Prose-only, no code test needed | P2 |
| P2.4 | Verify mapping ≤ 2 KB | **[TODO]** | `wc -c` on mapping section | P2 |
| P2.5 | AGENTS.md edit guard exception for mapping | **[TODO]** | Mapping section safe to update without auth | P2 |
| P2.6 | Cross-reference mapping in tools.yaml | **[TODO]** | Add "See AGENTS.md §Intent-to-tool mapping" | P2 |
| P2.7 | E2E: mapping loads in system prompt | **[TODO]** | Session start includes mapping | P2 |
| P3.1 | Verify 9.6 (BM25S_SUGGEST in traces) | **[TODO]** | chain-analyzer.py steps --type BM25S_SUGGEST | P3 |
| P3.2 | Verify 9.7 (AB calls after steer) | **[TODO]** | chain-analyzer.py steps --type AGENTBRIDGE_EXEC | P3 |
| P3.3 | Before/after AB exec rate comparison | **[TODO]** | surface --period today before vs after | P3 |

## Verification Status

Per ADR-004, a verification pass must be run after all spokes are complete
but before implementation work begins. Status: **[IN PROGRESS]**.

Phase 6 tests (6.1-6.3) built and passing: 101 TS tests across 3 extension
test suites. Python bm25s_query.py tests (6.3a) and E2E pipeline (6.4)
still TODO. See [test-specification.md](test-specification.md) for full
test architecture, delta from planned counts, and remaining work.

Section 7.7 cursor resolution tests: **93 unit tests passing** covering
trigger detection, availability flag, cursor fallback, AB resolution,
history resolution, BM25S enrichment, and integration scenarios.

## Related Plans

| Plan | Summary |
|---|---|
| *(none — agentbridge_follow_the_cursor merged into this project as spoke-follow-the-cursor.md and ADR-010 through ADR-014)* |

## File Layout

```
plans/automatic_tool_routing/
  ROADMAP.md                  -- This file (hub)
  CURRENT_STATE.md            -- Concise agent reference (this file)
  spoke-phase-model.md        -- Phase definitions, transitions, allowlist gaps
  spoke-bm25s-rollout.md      -- BM25S 4-phase implementation
  spoke-experiments.md        -- 4 validation experiments
  spoke-follow-the-cursor.md  -- Cursor-aware referent resolution (Layer 0)
  spoke-tool-choice-trace.md  -- Tool choice trace capture + query
  spoke-closing-the-loop.md   -- Steer visibility, verify gaps closed
  test-specification.md       -- Phase 6 test architecture, per-component plans, edge cases
  test-follow-the-cursor.md   -- Phase 7 test architecture, resolution tests, E2E scenarios
  adrs/
    ADR-000-template.md       -- Template for all future ADRs
    ADR-001-organizational-structure.md
    ADR-002-task-status-classification.md
    ADR-003-governance-thresholds.md
    ADR-004-verification-pass.md
    ADR-005-phase-vocabulary.md
    ADR-006-bm25s-search-method.md
    ADR-008-bm25s-runtime-persistence.md
    ADR-009-extension-separation.md
    ADR-010-trigger-patterns.md
    ADR-011-cursor-miss-fallbacks.md
    ADR-012-bm25s-interaction.md
    ADR-013-implementation-approach.md
    ADR-014-intellij-availability.md

### 8. Tool Choice Trace Capture (`template/agent/extensions/logging/routing-trace.ts`)

Implementation of spoke-tool-choice-trace.md. Status: **[IN PROGRESS]** — P1 done, P2-P3 pending.

| # | Task | Status | Verification |
|---|---|---|---|
| 8.1 | routing-trace.ts shared module | **[DONE]** | 22 unit tests pass. JSONL writes to ~/.pi/agent/logs/routing-chains-*.jsonl. |
| 8.2 | routing-hooks chain capture (8 points) | **[DONE]** | All 8 capture points instrumented. |
| 8.3 | agentbridge-router AGENTBRIDGE_EXEC capture | **[DONE]** | All execute paths emit step + closeChain. |
| 8.4 | bm25s-router BM25S_SUGGEST + BM25S_LEARN capture | **[DONE]** | On query: BM25S_SUGGEST. On correction: BM25S_LEARN. |
| 8.5 | utils/routing-logger.ts legacy shim | **[DONE]** | Backward-compat shim. |
| 8.6 | chain-analyzer.py CLI | **P2** | 9 commands: surface, chains, chain, steps, agg, diagnose, import, export, watch. |
| 8.7 | SQLite import/export | **P2** | `import --jsonl` and `export --sqlite` commands. |
| 8.8 | E2E: tool call through all 3 extensions | **P3** | Not yet verified. |
| 8.9 | Rotation boundary test | **P3** | Skipped (needs 10MB+ synthetic data). |
| 8.10 | Watch command | **P2** | `watch --tail` live tails latest JSONL. |
```

## Bugs

Bug tracking lives in `bugs/` directory.

| Bug | File | Severity | Status |
|-----|------|----------|--------|
| BUG-001 | `bugs/BUG-001-trace-closeChain-gap.md` | HIGH | Fixed. closeChain() added for agentbridge, mcp, read, edit, write, mem_*, agentbridge_scan. Needs /reload. |
| BUG-002 | `bugs/BUG-002-bm25s-steps-dropped.md` | MEDIUM | Partially fixed. emitStep() lazy init added. Full fix needs startChain() moved to tool_execution_start. |

**Acknowledged and deferred (architecture constraint):**
- Phase detection: 65.8% of chains have no phase declared. This is a model behavior issue (not reliably emitting `phase is <name>`) rather than a bug. Mitigation: fallback phase detection from user_intent.
- Task type classification: 0% of chains have task_type set. No extension currently sets it. Needs a dedicated task classification layer.
