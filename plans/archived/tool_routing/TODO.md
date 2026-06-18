# Tool Routing: Implementation Status & TODO

## Inventory of what exists

- `template/agent/AGENTS.md` (6.7 KB) -- governance rules, phase definitions
- `template/agent/extensions/routing-hooks/index.ts` (11.9 KB) -- 3-layer enforcement
- `template/agent/extensions/agentbridge-router/index.ts` (18.7 KB) -- unified tool + auto-scan
- `template/agent/extensions/memory-hooks/index.ts` (5.3 KB) -- session boundary hooks
- `template/agent/agentbridge_tools.yaml` (185 KB) -- 135 tools, 40 enabled, full metadata
- `scripts/tool_routing/bm25s_query.py` (2.8 KB) -- BM25S pre-filter (standalone)
- `scripts/tool_routing/tools.yaml` (6.4 KB) -- 40-tool registry for BM25S indexing
- `plans/tool_routing/findings.md` (31 KB) -- external research
- `plans/tool_routing/prefilter_spec.md` (7.5 KB) -- BM25S design spec

## Legend

- **[DONE]** -- code/guide exists and is complete
- **[PARTIAL]** -- exists but incomplete or has gaps
- **[TODO]** -- not started
- **[WONTDO]** -- decided against

---

## 1. AGENTS.md governance (template/agent/AGENTS.md)

| Item | Status | Notes |
|------|--------|-------|
| Intake gate (missing-referent check) | **[DONE]** | ~200 B preamble before routing |
| Task types with default phase chains | **[DONE]** | 8 types: bug_fix, feature_impl, refactor, code_review, research, config_change, debug_test, delegate |
| Phase definitions with tool chains | **[DONE]** | 10 phases: explore, decide, implement, validate, evaluate, produce_report, handoff, delegate, collect, archive |
| Transition rules between phases | **[DONE]** | explore->decide, decide->implement gates, etc. |
| Tool routing priority | **[DONE]** | agentbridge > ctx_* > bash |
| Authority boundaries | **[DONE]** | 4-layer ownership table |
| Conflict resolution hierarchy | **[DONE]** | safety > phase > task > tool_priority |
| Memory save triggers | **[DONE]** | 6-item mandatory checklist |
| Subagent delegation | **[DONE]** | worker/scout/reviewer/oracle/researcher |
| Safety rules | **[DONE]** | destructive ops, secrets |
| Task completion checklist | **[DONE]** | tests, lint, intent |

## 2. routing-hooks extension (template/agent/extensions/routing-hooks/index.ts)

| Item | Status | Notes |
|------|--------|-------|
| Layer 1: Safety gate (missing referent + mutating tool) | **[DONE]** | Blocks refactor/edit_text/write/replace_symbol_body on vague referents |
| Layer 2: Phase-boundary agentbridge tool filtering | **[DONE]** | Phase type: explore/decide/implement/validate/evaluate/handoff only |
| Layer 2 gap: produce_report/delegate/collect/archive | **[PARTIAL]** | These 4 phases from AGENTS.md have no agentbridge tool allowlists in the extension |
| Layer 3: Bash blocking (11 rules) | **[DONE]** | grep, find, cat, head, tail, ls, curl, ps, du, mv, sed |
| Phase-aware steer messages | **[PARTIAL]** | Only grep, mv, sed use phase-aware steer functions. find, cat, head, tail, ls, curl, ps, du use static strings |
| Read-before-edit enforcement | **[DONE]** | edit blocked without prior read() in session |
| AGENTS.md edit gating | **[DONE]** | blocks edits not explicitly authorized |
| Phase detection from conversation | **[DONE]** | Regex scans last 10 assistant messages for "phase: explore" style declarations |
| Escalation (hint → block after N repeats) | **[DONE]** | mv, sed escalate after 1 hint; others block immediately |

## 3. agentbridge-router extension (template/agent/extensions/agentbridge-router/index.ts)

| Item | Status | Notes |
|------|--------|-------|
| Unified `agentbridge` tool | **[DONE]** | Auto-routes to correct IntelliJ project |
| `agentbridge_scan` tool | **[DONE]** | Port scan + config write + validation |
| `/agentbridge-scan` slash command | **[DONE]** | With UI notification + extension reload |
| Port scanning (8642-8662) | **[DONE]** | Concurrent scan with project path matching |
| Config writer (.pi/mcp.json) | **[DONE]** | Single entry with excludeTools from YAML |
| excludeTools loading from YAML | **[DONE]** | Reads agentbridge_tools.yaml for disabled tools |
| promptGuidelines with fallback chain | **[DONE]** | Injected into system prompt for every agentbridge call |

## 4. BM25S pre-filter (scripts/tool_routing/)

| Item | Status | Notes |
|------|--------|-------|
| **Phase 1: Index generation** | **[TODO]** | No build script to assemble BM25S index from tools.yaml. Python script loads YAML and builds retriever at runtime (each call). |
| **Phase 2: Query script** | **[DONE]** | `bm25s_query.py` with --phase, --k, --scores flags. Returns JSON top-k. |
| **Phase 2: phase filtering** | **[DONE]** | `--phase` arg filters tools by purpose tags before scoring |
| **Phase 3: Pi extension hook** | **[TODO]** | No extension intercepts agentbridge tool calls and injects BM25S suggestions. This is the biggest missing piece. |
| **Phase 3: Confidence bands** | **[TODO]** | No high/medium/low bands with different intervention levels |
| **Phase 3: Always-on tools** | **[TODO]** | agentbridge_scan, mem_save, ctx_search, read/edit/write should bypass filter. Concept in spec, not implemented. |
| **Phase 4: Online learning** | **[TODO]** | No correction tracking, no periodic rebuild |
| Python dependency management | **[TODO]** | No requirements.txt or package.json for scripts/tool_routing/ |

## 5. Extensions registration

Extensions in `template/agent/extensions/` are **auto-loaded** by pi once placed by `bin/install-pi`. The `extensions` array in `settings.json` is populated by the install process, not manually. No action needed.

Extensions present: routing-hooks, agentbridge-router, memory-hooks, pi-usage-tool, supi-context-tool.

## 6. Documentation gaps

| Item | Status | Notes |
|------|--------|-------|
| `plans/tool_routing.md` → archive | **[TODO]** | Superseded by findings.md + prefilter_spec.md. Still referenced by project_overview.yaml (marked ACTIVE) and more_explicit_tool_routing.md. |
| `docs/project_overview.yaml` update | **[TODO]** | plans:tool_routing status should be ARCHIVED, point to split files |
| `plans/more_explicit_tool_routing.md` update | **[TODO]** | References plans/tool_routing.md for collision tables — should point to findings.md |
| `docs/governed-routing-guide.md` audit | **[TODO]** | Verify it matches current AGENTS.md and extensions |
| `docs/configuring_and_extending_pi.md` audit | **[TODO]** | Ensure it documents the routing extensions |
| packages.yaml role | **[CLARIFIED]** | Source of truth for `pi install`. Controls which packages (bm25s, etc.) are available as tool surfaces. Not a routing file itself. |

## 7. Testing & verification

| Item | Status | Notes |
|------|--------|-------|
| routing-hooks unit tests | **[TODO]** | No tests exist |
| agentbridge-router unit tests | **[TODO]** | No tests exist |
| BM25S integration test | **[TODO]** | bm25s_query.py works manually, no CI check |
| End-to-end: task → phase → tool → execution | **[TODO]** | No integration test |
| install-pi wiring of extensions | **[TODO]** | Need to verify extensions get loaded post-install |

## 8. Prioritized action items

### P0 — Ship-blocking

1. **[TODO]** BM25S extension hook — build the pi extension that runs BM25S query on agentbridge tool calls and injects top-k steer messages (prefilter_spec.md Phase 3).

### P1 — Correctness gaps

3. **[PARTIAL]** Add produce_report/delegate/collect/archive phase allowlists to routing-hooks Phase type and PHASE_TOOLS.
4. **[PARTIAL]** Convert find, cat, head, tail, ls, curl, ps, du steer messages from static strings to phase-aware functions (matching pattern of grep/mv/sed).
5. **[TODO]** Add always-on tool bypass to BM25S filter (agentbridge_scan, mem_save, ctx_search, read/edit/write).

### P2 — Polish

6. **[TODO]** Update docs/project_overview.yaml to reflect actual status.
7. **[TODO]** Archive plans/tool_routing.md (after updating its references).
8. **[TODO]** Update plans/more_explicit_tool_routing.md to reference findings.md not plans/tool_routing.md.
9. **[TODO]** Add requirements.txt or similar for BM25S Python deps.

### P3 — Future

10. **[TODO]** BM25S online learning: track corrections, rebuild index (prefilter_spec.md Phase 4).
11. **[TODO]** Tests for routing-hooks, agentbridge-router, BM25S query.
12. **[TODO]** Audit docs/governed-routing-guide.md for consistency.