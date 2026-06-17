# Automatic Tool Routing — Current State

Concise ref for agents. ~6 KB. Read this first; dive spokes for depth.

## Architecture (4-Layer)

```
User request
    │
    ├── L0 Cursor Resolution  (spoke-follow-the-cursor.md)
    │       Resolves "this X" / "that X" via IntelliJ cursor + history
    ├── L1 Safety Gate         (routing-hooks/index.ts)
    │       Blocks: mutating tool + vague referent
    ├── L2 Phase Controller    (routing-hooks/index.ts)
    │       Allows only PHASE_TOOLS[phase] for agentbridge calls
    ├── L3 Classifier Router   (classifier-router/index.ts)
    │       BM25S pre-filter -> setActiveTools() pruning
    │       High confidence (>0.85): prune to top-1 tool
    │       Medium confidence (0.5-0.85): prune to top-3 tools
    │       Low confidence (<0.5): phase allowlist only
    └── L4 BM25S Validation    (bm25s-router/index.ts + BASH_BLOCK rules)
            Post-hoc: block (score>=0.85) or steer (score<0.85)
```

Priority: Safety > Phase > Classifier > BM25S validation.
Always-on tools bypass all layers (see below).

## Task Types → Default Phase Chains

| Type | Chain | ADR |
|------|-------|-----|
| bug_fix | explore → decide → implement → validate | ADR-005 |
| feature_impl | explore → decide → implement → validate | ADR-005 |
| refactor | explore → decide → implement → validate | ADR-005 |
| config_change | explore → decide → implement → validate | ADR-005 |
| debug_test | explore → decide → implement → validate | ADR-005 |
| code_review | explore → validate | ADR-005 |
| research | explore → validate | ADR-005 |
| delegate | explore → implement | ADR-005 |

Phase detection: scans last 10 assistant msgs for `/phase is <name>`.

## Phase Overview

| Phase | AB Tools Allowed | Docs |
|-------|-----------------|------|
| explore | 21 (search_symbols, find_references, ...) | spoke-phase-model.md |
| decide | 5 (get_type_hierarchy, get_call_hierarchy, ...) | spoke-phase-model.md |
| implement | 15 (refactor, replace_symbol_body, ...) | spoke-phase-model.md |
| validate | 11 (get_compilation_errors, git_diff, ...) | spoke-phase-model.md |
| handoff | 0 | spoke-phase-model.md |
| archive | 0 | spoke-phase-model.md |

Transition rules: spoke-phase-model.md §Transition rules.

## Key Decisions

| ADR | Title | Status | Impact |
|-----|-------|--------|--------|
| ADR-001 | Hub-and-Spoke Organization | Accepted | Current file layout. ROADMAP.md = hub, spokes = depth. |
| ADR-005 | 6-Phase Vocabulary | Accepted | Phase names, tool allowlists, transition rules. |
| ADR-006 | BM25S for Tool Search | Accepted | BM25S pre-filter active. MIN_SCORE=0.5. | 
| ADR-007 | pi-tool-router WONTDO | Accepted | No third-party router integration. |
| ADR-009 | Extension Separation | Accepted | BM25S lives in standalone `bm25s-router/` extension. |
| ADR-010 | Cursor Trigger Patterns | Proposed | Regex patterns for "this X" detection. |
| ADR-011 | Cursor Miss Fallbacks | Proposed | Fallback when cursor is on blank/comment. |
| ADR-012 | BM25S + Cursor Enrich | Proposed | Scope context enriches BM25S queries. |
| ADR-013 | Steer vs Structured | Proposed | L0 returns {file,symbol,line} + steer. |
| ADR-014 | IntelliJ Detection | Proposed | `agentbridgeMCPAvailable` session flag. |
| ADR-015 | BM25S Deploy + Steers | Accepted | install-pi copies scripts/, params in steers, cursor enrichment connected. |
| ADR-016 | Per-Project AB Naming | Accepted | MCP keys use `<project>_ab` format. backward compat. |
| ADR-017 | BM25S High-Confidence Block | Accepted | Block at score>=0.85, warn below. Progressive enforcement. |
| ADR-018 | Classifier Router (setActiveTools) | Accepted | BM25S tool pruning via pi.setActiveTools(). Strongest forcing mechanism. |
| ADR-019 | Multi-Project AB Scan | Accepted | Auto-registers ALL found servers. Preserves other _ab entries. |

Full list: `adrs/ADR-*.md`. All Accepted ADRs are implemented.

## Bugs Index

| Bug | File | Severity | Status |
|-----|------|----------|--------|
| BUG-001 | `bugs/BUG-001-trace-closeChain-gap.md` | HIGH | Fixed — closeChain() added for agentbridge, mcp, read, edit, write, mem_*, agentbridge_scan. Needs /reload. |
| BUG-002 | `bugs/BUG-002-bm25s-steps-dropped.md` | MEDIUM | Partially fixed — emitStep() lazy init added. Full fix needs startChain() moved to tool_execution_start. |

## Spoke Index

| Spoke | Covers |
|-------|--------|
| spoke-phase-model.md | Full phase allowlists, transition rules, collision validation |
| spoke-bm25s-rollout.md | 4-phase BM25S rollout: index, query, extension hook, online learning |
| spoke-experiments.md | 4 validation experiments: purpose audit, signal map, phase chains, steer effectiveness |
| spoke-follow-the-cursor.md | L0 cursor resolution: triggers, fallbacks, history, BM25S enrichment |
| spoke-tool-choice-trace.md | Decision chain capture (13 step types), routing-trace.ts, chain-analyzer.py CLI |
| spoke-closing-the-loop.md | Steer visibility, AGENTS.md intent-to-tool mapping, verification gaps |

## Files & Locations

| Component | Location | Spec |
|-----------|----------|------|
| AGENTS.md governance | `template/agent/AGENTS.md` | Task types, phases, transitions, authority |
| Phase definitions | `spoke-phase-model.md` §Phase definitions | PHASE_TOOLS allowlists |
| routing-hooks extension | `template/agent/extensions/routing-hooks/` | L1 safety, L2 phase check, L3 bash block |
| bm25s-router extension | `template/agent/extensions/bm25s-router/` | BM25S pre-filter, corrections, steers, BLOCK |
| classifier-router extension | `template/agent/extensions/classifier-router/` | BM25S tool pruning via setActiveTools |
| agentbridge-router extension | `template/agent/extensions/agentbridge-router/` | Unified AB tool, scan (registers ALL servers), per-project naming |
| routing-trace module | `template/agent/extensions/logging/routing-trace.ts` | Chain capture (13 step types) |
| Tool registry | `scripts/tool_routing/tools.yaml` | AB tool names, descriptions, purposes |
| BM25S query script | `scripts/tool_routing/bm25s_query.py` | Python BM25S, corrections, accuracy guard |
| Query CLI | `scripts/tool_routing/chain-analyzer.py` | Analyze routing traces |
| Tests | `template/agent/extensions/*/__tests__/` | Vitest (+ `scripts/*/__tests__/` for Python) |

## Always-On Tools (bypass all 4 layers)

| Tool | Source |
|------|--------|
| agentbridge_scan | bm25s-router ALWAYS_ON_TOOLS |
| read / edit / write | Inherent — non-AB, non-bash |
| mem_save / mem_search / mem_context | Inherent — non-AB, non-bash |
| ctx_search / ctx_execute / ctx_execute_file | Inherent — non-AB, non-bash |

## Online Learning / Correction System

BM25S corrections pipeline in `bm25s_query.py`:
- **Correction journal**: `corrections.jsonl` (append-only), min 3 corrections/tool before synthetic doc creation
- **Accuracy guard**: regression check skips bad corrections silently
- **Extension hook**: `bm25s-router/index.ts` writes `BM25S_LEARN` via `writeCorrection()` on steer, passes `--apply-corrections` flag
- **Max synthetic docs**: 5 per tool to prevent overfit

## Key Constants (in code)

| File | Key | Value |
|------|-----|-------|
| routing-hooks/index.ts | PHASE_TOOLS | 6-phase allowlist |
| routing-hooks/index.ts | BASH_BLOCK | 11 rules (grep, find, cat, head, tail, ls, curl, ps, du, mv, sed) — all escalateAfter:0, immediate block with actionable steer (grep/find/cat/ls include exact `agentbridge()` or `ctx_execute()` call with sanitized params; others use `read`/`ctx_execute` alternatives) |
| bm25s-router/index.ts | MIN_SCORE | 0.5 threshold (warn path) |
| bm25s-router/index.ts | BLOCK_THRESHOLD | 0.85 (hard block when top-1 score exceeds this) |
| bm25s-router/index.ts | ALWAYS_ON_TOOLS | agentbridge_scan only |
| classifier-router/index.ts | HIGH_CONFIDENCE | 0.85 (prune to top-1) |
| classifier-router/index.ts | MEDIUM_CONFIDENCE | 0.5 (prune to top-3) |
| classifier-router/index.ts | ALWAYS_ON_TOOLS | 28 tools (read, edit, write, mem_*, ctx_*, etc.) |
| bm25s_query.py | TEST_SET | 20 labeled (query -> expected_tool) pairs |

## Verification Status (condensed)

| Area | Status | Tests | Notes |
|------|--------|-------|-------|
| AGENTS.md governance (1.x) | DONE | — | All 11 tasks verified |
| routing-hooks (2.x) | DONE | 152 | L1-L3 + cursor resolution |
| agentbridge-router (3.x) | DONE | 20 | Unified tool, scan, naming |
| bm25s-router (4.x) | DONE | 26 | Pre-filter, corrections, steers, BLOCK |
| bm25s_query.py Python (4.x) | DONE | 47 | Index, query, corrections |
| classifier-router (5.x) | DONE | 16 | setActiveTools pruning, confidence levels |
| E2E routing (6.4) | IN PROGRESS | 4 | More scenarios needed |
| Steer visibility (11.x) | IN PROGRESS | — | P1 items 1-11: 3 DONE, 8 TODO |
| Trace surface metrics | FIXED | — | BUG-001 resolved: closeChain added for all tool types. Run /reload. BUG-002 partial: lazy init done, startChain ordering still pending. |

Full register: ROADMAP.md §Master Action Register.

## Running Analysis

```bash
# Quick health
python3 scripts/tool_routing/chain-analyzer.py surface --period today

# Everything else: chain-analyzer.py --help
```

## Interpreting Tests

- **Bash block**: first offense = immediate block with actionable steer (grep/find/cat/ls show exact `agentbridge()` call; others show `ctx_execute()` or `read()` alternative). No hint phase — all rules are escalateAfter:0.
- **BM25S correction**: min 3/tool before synthetic doc. Accuracy guard blocks regressions.

## Maintenance Protocol

Keep this doc correct. Update after any of these events:

1. **Code constant change**: After changing PHASE_TOOLS, BASH_BLOCK, MIN_SCORE, or ALWAYS_ON_TOOLS in routing-hooks or bm25s-router, update §Key Constants.
2. **New ADR**: After accepting an ADR, add a row to §Key Decisions. Remove if WONTDO.
3. **Spoke created/archived**: After create/archive, update §Spoke Index.
4. **Task type or phase chain**: After changing AGENTS.md §Task types or §Phase definitions, update both tables.
5. **Always-on tools**: After adding/removing a bypass tool, update §Always-On Tools.
6. **Verification status**: After completing a TODO task in ROADMAP.md, update §Verification Status.

**Stale detection**: If any §Key Constants value differs from the code file it references, this doc is stale — refresh it.

## Pi Extension Auto-Discovery

From [`docs/extensions.md`](https://github.com/earendil-works/pi-coding-agent/blob/main/docs/extensions.md):

Extensions in `~/.pi/agent/extensions/` (global) and `.pi/extensions/` (project-local)
are **auto-discovered**. No explicit registration in `settings.json` is needed.

| Location | Scope |
|----------|-------|
| `~/.pi/agent/extensions/*.ts` | Global (all projects) |
| `~/.pi/agent/extensions/*/index.ts` | Global (subdirectory) |
| `.pi/extensions/*.ts` | Project-local |
| `.pi/extensions/*/index.ts` | Project-local (subdirectory) |

Discovery walks one level deep. Subdirectories are checked for:
1. `package.json` with `pi.extensions` field → loads declared entry points
2. `index.ts` or `index.js` → loads that file

Additional paths via `settings.json` `extensions` array are additive — they do NOT
replace auto-discovery. The `extensions: []` in `settings.json` means "no extra paths."

Source: `dist/core/extensions/loader.js` `discoverAndLoadExtensions()` and
`discoverExtensionsInDir()`.

## Archive References

- `plans/archived/tool_routing.md` — Old plan before ADR-001
- `plans/archived/tool_routing/findings.md` — External research analysis
- `adrs/ADR-000-template.md` — ADR template
- `bugs/` — Bug tracking (BUG-001, BUG-002)