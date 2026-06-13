# More explicit tool routing

Investigate more explicit tool routing based on intent,
collision resolution, and token optimization.

## How to save research

Research artifacts go into plans/more_explicit_tool_routing.yaml
as agent-readable yaml.

## Tools in scope

Everything below is available. Assume all are present at all times
unless noted.

- AgentBridge (via agentbridge-router extension -- single `agentbridge`
  tool that auto-routes to IntelliJ project). 40 enabled tools.
  See template/agent/agentbridge_tools.yaml, filter on `enabled: true`.
- context-mode: ctx_execute, ctx_execute_file, ctx_index, ctx_search,
  ctx_fetch_and_index, ctx_batch_execute, ctx_stats, ctx_doctor,
  ctx_purge, ctx_insight, ctx_upgrade.
- lean-ctx CLI tools: ctx_architecture, ctx_symbol, ctx_graph, ctx_knowledge,
  ctx_overview, ctx_session, ctx_provider, ctx_refactor, ctx_smells,
  ctx_callgraph, ctx_impact, ctx_routes, ctx_verify, ctx_analyze,
  ctx_profile, ctx_proof, ctx_review, ctx_benchmark, ctx_semantic_search,
  ctx_artifacts, ctx_compress, ctx_cache, ctx_retrieve, ctx_metrics,
  ctx_radar, ctx_dedup, ctx_cost, ctx_gain, ctx_heatmap, ctx_feedback,
  ctx_ledger, ctx_preload, ctx_fill, ctx_expand, ctx_pack, ctx_plan,
  ctx_control, ctx_compile, ctx_agent, ctx_share, ctx_task, ctx_handoff,
  ctx_workflow, ctx_index (lean-ctx version).
- pi-rtk-optimizer: silently rewrites bash tool output at the terminal
  layer. Transparent to routing -- the agent never chooses "use rtk."
  See "Note on rtk-optimizer" below.
- bash / read / edit / write: native pi tools.
- subagent (pi-subagents), mem_* (engram), agent_browser.

## What already exists

Before doing any research, understand the baseline:

- **agentbridge-router** (template/agent/extensions/agentbridge-router/):
  Already implements single-tool routing. The agent calls
  `agentbridge({tool:"find_references", args:"{...}"})` and the router
  forwards to the correct IntelliJ project via HTTP JSON-RPC. This
  replaced 44 separate MCP tool definitions with 1 tool (~800 B vs ~10 KB).
- **routing-hooks** (template/agent/extensions/routing-hooks/):
  Blocks bash grep/find/cat/head/tail/ls/curl/ps/du and steers toward
  ctx_execute or agentbridge. Enforces read-before-edit. Gates AGENTS.md edits.
- **tool_routing.md** (plans/tool_routing.md): Comprehensive priority
  tables for every task category. This is the implementation reference.
  The research plan below extends it, not replaces it.

## Note on rtk-optimizer

pi-rtk-optimizer silently rewrites build/test output at the terminal
layer before the agent sees it. It is transparent to routing decisions --
the agent never needs to choose "use rtk" vs "use something else."

However: `build_project` (agentbridge, returns IDE diagnostics processed
by rtk) and `ctx_execute("npm run build")` (raw terminal output, also
processed by rtk) produce DIFFERENT output shapes. The IDE version
returns structured error objects; the raw version returns compiler
stdout. This is not an rtk concern -- it's a collision between
agentbridge build tools and ctx_execute/bash build commands. The
collision table addresses this.

## Research starting points

External references to investigate. For each: clone, read routing logic,
extract actionable patterns. Skip anything requiring infrastructure not
in this stack (training, fine-tuning, external scoring services).

| Source | URL | Type | What to extract |
|--------|-----|------|-----------------|
| ITR paper | https://arxiv.org/html/2602.17046v1 | Paper + Python repo | Budget-aware tool retrieval, confidence-gated fallbacks |
| ITR code | https://github.com/uriafranko/ITR | Python implementation | How they score tool relevance, fallback chain logic |
| Tool Forge paper | https://arxiv.org/html/2605.28000v1 | Paper + TS repo | Intent-scoped tool resolution, catalog routing |
| Tool Forge code | https://github.com/nextmoca/tool-forge | TypeScript implementation | MCP router, how they achieve 99.49% context reduction |
| pi-tool-router | https://github.com/jessenguyen22/pi-tool-router | Pi extension | Configurable strategies, pattern-matching routing rules |
| tool_routing.md | plans/tool_routing.md | Local | Existing priority tables, collision resolution |

**Fetch order**: local files first (already available), then repos via
clone to /tmp, then papers via ctx_fetch_and_index.

**Validation**: For each external repo, verify it exists before treating
it as authoritative. If 404 or empty, discard and proceed without it.
Do not invent content from missing references.

## Collision table

This is the core work. For every pair (or triple) of tools that could
serve the same intent, name the collision and prescribe a tiebreaker.

The table is organized by **task category**, not by tool name. Each
row is one collision. The tiebreaker column describes the decision
criteria, not a mechanical switch.

### Code navigation and understanding

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 1 | Find all usages of a symbol | `agentbridge/find_references` vs `ctx_grep` vs `bash rg` | AB if IntelliJ connected and file is indexed. ctx_grep for text patterns that aren't symbols (comments, strings). bash rg last resort. |
| 2 | Go to symbol definition | `agentbridge/go_to_definition` vs `agentbridge/search_symbols` vs `ctx_grep` | go_to_definition when you have exact file+line. search_symbols when you have name only. ctx_grep for non-symbol text. |
| 3 | Understand class/interface hierarchy | `agentbridge/get_type_hierarchy` vs `agentbridge/get_class_outline` vs `ctx_call{ctx_symbol}` vs `ctx_execute_file` | get_type_hierarchy for inheritance chains. get_class_outline for method listing. ctx_symbol for cross-repo or when AB unavailable. ctx_execute_file for quick AST parse. |
| 4 | Understand call relationships | `agentbridge/get_call_hierarchy` vs `ctx_call{ctx_callgraph}` vs `ctx_grep` | AB for IDE-quality caller/callee. ctx_callgraph for project-wide call graphs. ctx_grep for text-level pattern matching. |
| 5 | Get symbol documentation | `agentbridge/get_documentation` vs `ctx_search` (indexed docs) | AB for source-level docstrings. ctx_search for external docs or when AB unavailable. |
| 6 | Understand project architecture | `agentbridge/get_project_info` vs `ctx_call{ctx_architecture}` vs `ctx_call{ctx_overview}` | AB for IDE project metadata. ctx_architecture for dependency graphs. ctx_overview for task-scoped project maps. Use all three for full picture. |
| 7 | Find related files | `agentbridge/find_references` vs `ctx_call{ctx_graph, action:"related"}` vs `ctx_grep` | AB for semantic references. ctx_graph for structural connections (imports, calls). ctx_grep for text co-occurrence. |

### Code editing and refactoring

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 8 | Rename a symbol | `agentbridge/refactor(rename)` vs `agentbridge/edit_text` vs `ctx_edit` vs `bash sed -i` | AB refactor for cross-reference rename. edit_text/ctx_edit for local find-replace. sed never for source files. |
| 9 | Move a file/class | `agentbridge/move_file` vs `agentbridge/refactor(move)` vs `bash mv` | AB move_file for ref-aware move. AB refactor(move) for class moves across packages. bash mv for non-source files only. |
| 10 | Extract method | `agentbridge/refactor(extract_method)` vs manual edit | AB refactor. Manual edit only if AB unavailable. |
| 11 | Fix imports | `agentbridge/optimize_imports` vs `agentbridge/apply_quickfix` vs manual edit | optimize_imports for bulk import fixes. apply_quickfix for specific inspection-based fixes. Manual only if AB unavailable. |
| 12 | Format code | `agentbridge/format_code` vs `agentbridge/optimize_imports` vs `ctx_edit` | format_code for IDE-style formatting. optimize_imports for import-only. ctx_edit for non-IDE files. |
| 13 | Replace method body | `agentbridge/replace_symbol_body` vs `agentbridge/edit_text` vs `read` + `edit` | replace_symbol_body for exact body swap. edit_text for surgical find-replace. read+edit for files AB can't reach. |
| 14 | Insert code relative to symbol | `agentbridge/insert_before_symbol` vs `agentbridge/insert_after_symbol` vs `read` + `edit` | AB insert tools for position-relative insertion. read+edit when AB unavailable or for non-symbol positions. |

### File operations

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 15 | Read file contents | `read` vs `ctx_read` vs `ctx_execute_file` vs `agentbridge/get_file_outline` | read for exact content (edit target). ctx_read for cached reads. ctx_execute_file for analysis without raw bytes. get_file_outline for structure overview. |
| 16 | List project files | `ctx_ls` vs `ctx_find` vs `agentbridge/find_file` vs `bash fd` | ctx_ls for directory listing. ctx_find for glob patterns. AB find_file for IDE-aware search with source roots. bash fd for complex filters inside ctx_execute. |
| 17 | Search file contents | `ctx_grep` vs `agentbridge/search_symbols` vs `bash rg` | ctx_grep for text search (primary). AB search_symbols for symbol names only. bash rg inside ctx_execute for complex regex pipelines. |
| 18 | Edit a file | `edit` vs `ctx_edit` vs `agentbridge/edit_text` vs `agentbridge/apply_action` | edit for exact text replacement (primary). ctx_edit when read tool unavailable. AB edit_text for IDE-integrated edits. AB apply_action for IDE quickfixes. |

### Build and diagnostics

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 19 | Check compilation errors | `agentbridge/get_compilation_errors` vs `agentbridge/get_problems` vs `agentbridge/get_highlights` | get_compilation_errors for build errors. get_problems for broader issues. get_highlights for inline warnings. Use get_compilation_errors first. |
| 20 | Run build | `agentbridge/build_project` vs `ctx_execute("npm run build")` vs `bash make` | AB build_project for IDE-integrated build with structured diagnostics. ctx_execute for sandboxed raw output. AB preferred when connected. |
| 21 | Run tests | `agentbridge/run_tests` vs `ctx_execute("npm test")` vs `bash pytest` | AB run_tests for IDE test runner with structured output. ctx_execute for sandboxed output. AB preferred when connected. |
| 22 | Get test coverage | `agentbridge/get_coverage` vs `ctx_execute("npm run coverage")` | AB for IDE-integrated coverage. ctx_execute for raw coverage reports. |
| 23 | Fix an error | `agentbridge/apply_quickfix` vs `agentbridge/apply_action` vs manual read+edit | apply_quickfix for inspection-based fixes. apply_action for intention actions. Manual for errors AB doesn't recognize. |

### Data processing

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 24 | Parse JSON file | `ctx_execute` + `jq` vs `read` + manual parse vs `bash jq` | ctx_execute+jq always. read+parse for tiny files (<50 lines). bash jq never (raw output in context). |
| 25 | Parse YAML file | `ctx_execute` + `yq` vs `read` + manual parse vs `bash yq` | ctx_execute+yq always. read+parse for tiny files. bash yq never. |
| 26 | Process large command output | `ctx_execute` vs `ctx_execute_file` vs `bash` | ctx_execute for new commands. ctx_execute_file for existing files. bash never for output > 20 lines. |
| 27 | Fetch web content | `ctx_fetch_and_index` vs `agent_browser` vs `bash curl` | ctx_fetch_and_index for docs/APIs (auto-indexed, cached). agent_browser for JS-rendered pages or interaction. bash curl never. |

### Knowledge and memory

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 28 | Search indexed knowledge | `ctx_search` vs `mem_search` vs `ctx_call{ctx_knowledge}` | ctx_search for session-indexed content. mem_search for cross-session persistent memory. ctx_knowledge for structured project facts. |
| 29 | Store knowledge | `ctx_index` vs `mem_save` vs `ctx_call{ctx_knowledge}` | ctx_index for searchable content chunks. mem_save for structured observations. ctx_knowledge for typed project facts. |
| 30 | Get project context | `ctx_call{ctx_overview}` vs `ctx_call{ctx_session, action:"load"}` vs `mem_context` | ctx_overview for task-scoped project map. ctx_session for cross-session CCP memory. mem_context for recent engram observations. |
| 31 | Understand code graph | `ctx_call{ctx_graph}` vs `agentbridge/get_type_hierarchy` vs `agentbridge/get_call_hierarchy` | ctx_graph for project-wide structural analysis. AB type_hierarchy for inheritance. AB call_hierarchy for callers/callees. Complementary, not competing. |

### Project metadata

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 32 | Get project info | `agentbridge/get_project_info` vs `agentbridge/get_project_modules` vs `agentbridge/get_project_dependencies` vs `ctx_call{ctx_architecture}` | AB get_project_info for basic metadata. get_project_modules for module structure. get_project_dependencies for dep graph. ctx_architecture for dependency analysis. |
| 33 | Get IDE state | `agentbridge/get_active_file` vs `agentbridge/get_open_editors` vs `agentbridge/get_indexing_status` | Only AB can provide IDE state. No alternatives. |
| 34 | Get available actions | `agentbridge/get_available_actions` vs `agentbridge/get_action_options` vs `agentbridge/get_highlights` | get_available_actions for all actions at a position. get_action_options for radio/checkbox options. get_highlights for inline diagnostics. |

### External data

| # | Intent | Candidates | Tiebreaker |
|---|--------|-----------|------------|
| 35 | Access GitHub/GitLab/Jira | `ctx_call{ctx_provider}` vs `ctx_fetch_and_index` vs `agent_browser` | ctx_provider for registered provider queries. ctx_fetch_and_index for public URLs. agent_browser for authenticated/interactive access. |
| 36 | Browse live web | `agent_browser` vs `ctx_fetch_and_index` | agent_browser for JS-rendered pages, clicking, filling forms. ctx_fetch_and_index for static docs/APIs. |

---

## Appendix 1: Suggested AGENTS.md text

The text below is from another agent's suggestion. It is NOT authoritative.
Evaluate against the collision table and tool_routing.md before adopting.

```
# Pi Routing & Token Optimization Guidelines

You are running inside a highly optimized environment equipped with
IntelliJ integration, structural context minimization, and evaluation
checkpoints. Adhere strictly to this hierarchy to save execution tokens
and eliminate hallucination.

## 1. IDE Operations (Priority 1)
- For ALL file writes, structural edits, and navigation loops inside
  the codebase, bypass standard terminal bash commands.
- Use the following IntelliJ native endpoints: replace_symbol_body,
  apply_quickfix, find_implementations, go_to_declaration.

## 2. File Ingestion & State History
- If you need structural layout overviews of large directories,
  prioritize lean-ctx graph queries to pull historical cross-session
  mappings cheaply.
- Do NOT use standard cat or broad read_file loops on deep objects.
  Let context-mode execute structural sandbox caching first.

## 3. Large Build Diagnostics
- When launching heavy tasks (build_project, get_coverage), the output
  is cleaned automatically by RTK at the terminal layer.
- If errors persist, send the output string to context-mode via
  ctx_execute_file to index the error stack trace into your active
  session database instead of printing massive logs to the immediate
  message text.
```

**Problems with this text**:
- Section 1 overstates agentbridge priority. agentbridge is not always
  best for "ALL file writes" -- `read` + `edit` is cheaper for simple
  text changes that don't need semantic awareness.
- Section 2 correctly identifies lean-ctx but doesn't explain when
  to use it vs ctx_search vs agentbridge.
- Section 3 is correct but narrow. Doesn't address non-build diagnostics.
- Missing: memory routing, subagent delegation, web content, data processing.

---

## Appendix B: Research Plan

### Goal

Extend the existing tool_routing.md collision resolution with:
1. Empirically-grounded routing patterns from external implementations.
2. Expanded collision coverage (36 intents, up from ~10 in the original plan).
3. Measurable success criteria.
4. lean-ctx integration as a first-class routing target.

**NOT a goal**: Build a new routing system. The agentbridge-router
extension, routing-hooks, and tool_routing.md already implement routing.
This research refines and extends them.

### Deliverables

1. `plans/more_explicit_tool_routing.yaml` -- machine-readable routing
   rules with collision resolutions from the table above, plus patterns
   extracted from external repos.
2. `plans/more_explicit_tool_routing_priority.md` -- prose priority
   hierarchy for AGENTS.md, incorporating lean-ctx and collision
   resolution guidance.

### Note on rtk-optimizer

pi-rtk-optimizer is transparent to routing. No routing rules are
emitted for it. However, collisions #20 and #21 (build/test) produce
different output shapes depending on whether agentbridge or ctx_execute
is used. The routing rules must account for this.

### Step 1: Fetch and index external sources

Do this before any ctx_search calls. You cannot search what isn't indexed.

For each source, if the fetch returns 404 or non-relevant content,
discard and proceed without it. Do not stall on dead links.

```
ctx_fetch_and_index(url="https://arxiv.org/html/2602.17046v1", source="arxiv-itr")
ctx_fetch_and_index(url="https://arxiv.org/html/2605.28000v1", source="arxiv-tool-forge")
```

For repos: verify existence, then clone to /tmp and read routing logic.

```
# pi-tool-router (pi extension, 2 stars, pattern-matching routing)
# Verified: exists as of 2026-06-12
git clone https://github.com/jessenguyen22/pi-tool-router /tmp/pi-tool-router 2>/dev/null
# Read: src/ directory for routing logic, docs/ for strategy definitions

# ITR (Python, budget-aware tool retrieval)
git clone https://github.com/uriafranko/ITR /tmp/itr 2>/dev/null
# Read: scoring logic, confidence-gated fallback implementation

# Tool Forge (TypeScript, MCP router, intent-scoped resolution)
git clone https://github.com/nextmoca/tool-forge /tmp/tool-forge 2>/dev/null
# Read: Router implementation, how they achieve 99.49% context reduction
```

If any clone fails (404, empty repo), discard that source and proceed.

### Step 2: Extract actionable patterns

After Step 1. For each source, look for patterns we can adapt.
Ignore anything requiring infrastructure not in this stack.

**From ITR (arxiv-2602 + repo)**:
```
ctx_search(queries=[
  "confidence-gated fallback tool selection",
  "budget-aware retrieval scoring",
  "tool relevance scoring implementation",
  "safety overlay always-on tools"
], source="arxiv-itr")
```
Look for: How they score tool relevance for a given context.
How they implement confidence thresholds. How they handle the
"always-on safety overlay" (tools that must always be available).

**From Tool Forge (arxiv-2605 + repo)**:
```
ctx_search(queries=[
  "intent-scoped resolution router",
  "catalog routing compact records",
  "MCP tool context reduction",
  "tool capsule routing metadata"
], source="arxiv-tool-forge")
```
Look for: How they route over catalog records instead of full schemas.
How they achieve 99.49% context reduction. MCP integration patterns.

**From pi-tool-router**:
```
ctx_search(queries=[
  "routing strategy priority cost capability",
  "query pattern matching rules",
  "tool selection confidence",
  "fallback chain implementation"
], source="pi-tool-router-repo")
```
Look for: How they define routing rules in config. How pattern matching
works. How fallback chains are implemented. What "strategies" mean
in practice.

**Record**: Only concrete patterns that can be adapted to our stack.
For each pattern, note: (a) what it does, (b) how it could apply to
our collision table, (c) what infrastructure it needs.

### Step 3: Validate and expand collision table

The collision table above (36 rows) is the starting point. During
research:

1. **Validate existing rows**: Do the external repos suggest different
   tiebreakers? Are there collisions we missed?
2. **Add rows**: If research reveals new collision categories (e.g.,
   lean-ctx vs agentbridge for architecture understanding), add them.
3. **Remove rows**: If a collision turns out to be illusory (the tools
   serve genuinely different purposes, not the same intent), remove it.

### Step 4: Write routing rules

Two formats, two files.

#### 4a. Machine-readable (for potential hook/skill expansion)

Each rule maps an intent to a tool with conditions:

```yaml
- id: "find-symbol-usages"
  intent: "find all usages of a symbol"
  primary: agentbridge/find_references
  when: "ab_available and symbol is a known identifier"
  fallback: ctx_grep
  fallback_when: "ab_unavailable or symbol is a text pattern, not identifier"
  terminal: bash/rg  # last resort, no further chain
  collision: 1  # references collision table row

- id: "parse-json"
  intent: "process JSON data"
  primary: ctx_execute+jq
  when: "always"
  fallback: read+manual
  fallback_when: "file < 50 lines and simple structure"
  terminal: null  # no further fallback
  collision: 24
```

Every rule must have:
- Exactly one primary tool
- At most one fallback
- At most one terminal (marked "no further fallback")
- A reference to the collision table row

No unbounded fallback chains.

#### 4b. Prose (for AGENTS.md)

Priority hierarchy with collision resolution in plain language.
Target: principles, not tables. The collision table is reference
material; the AGENTS.md text is behavioral guidance.

### Step 5: Write deliverables

#### 5a. plans/more_explicit_tool_routing.yaml

```yaml
tool_inventory:
  agentbridge:
    count: 40
    source: template/agent/agentbridge_tools.yaml
    categories: [symbol_nav, file_structure, diagnostics, edits, build_test, ide_state, git, metadata]
  context_mode:
    count: 11
    tools: [ctx_execute, ctx_execute_file, ctx_index, ctx_search, ctx_fetch_and_index,
            ctx_batch_execute, ctx_stats, ctx_doctor, ctx_purge, ctx_insight, ctx_upgrade]
  lean_ctx:
    count: 40+
    categories: [arch, debug, memory, batch, agent, util]
    note: "CLI-first, invoked via ctx_call or lean_ctx tool"
  native:
    tools: [bash, read, edit, write, shell]
  other:
    tools: [subagent, mem_*, agent_browser]

routing_rules:
  # From Step 4a

collision_table:
  # 36 rows from the table above, validated/expanded in Step 3

patterns_from_research:
  # Extracted from ITR, Tool Forge, pi-tool-router
  # Each with: source, pattern, applicability, adaptation_notes

hook_gaps:
  # Intents where current hooks don't enforce routing
  # Each with: intent, proposed_hook_action, priority

open_questions:
  # Questions that survived research
  # Each with: question, how_to_resolve
```

#### 5b. plans/more_explicit_tool_routing_priority.md

Prose AGENTS.md-ready text. Must:
- Reference lean-ctx as a routing target
- Include collision resolution for the top 10 most common collisions
- Be under 2,000 bytes (target for AGENTS.md inclusion)
- Not duplicate tool_routing.md content (reference it instead)

### Step 6: Evaluate existing implementations against findings

After research, assess whether the existing extensions need changes:

1. **routing-hooks**: Does the research suggest new bash patterns to
   block? New steers to add? Current blocks: grep, find, cat, head,
   tail, ls, curl, ps, du, mv, sed -i.
2. **agentbridge-router**: Does the research suggest changes to the
   routing logic? Error handling? Fallback behavior?
3. **New extension needed?**: If the research reveals a routing pattern
   that can't be implemented in AGENTS.md + existing hooks, document
   the extension spec.
4. **New skill needed?**: If collision resolution requires complex
   decision logic that the LLM can't handle from AGENTS.md alone,
   document the skill spec.

### Success metrics

These are measurable outcomes, not deliverable checkboxes.

| Metric | Baseline | Target | How to measure |
|--------|----------|--------|----------------|
| Wrong tool calls per session | Unknown | < 2 | Manual review of 5 sessions before/after |
| Agentbridge usage when available | Unknown | > 80% of eligible intents | Count agentbridge calls vs fallback calls in 5 sessions |
| ctx_execute usage for data processing | Unknown | > 90% of JSON/YAML/log tasks | Count ctx_execute+jq/yq calls vs bash jq in 5 sessions |
| Always-on token footprint | ~9,900 B (tool_routing.md estimate) | < 3,000 B | get_context_usage after implementation |
| Collision resolution accuracy | Unknown | > 90% correct tiebreaker | Manual review of 20 collision cases before/after |
| Lean-ctx adoption | 0 (not currently routed to) | > 5 calls/session for code understanding tasks | Count ctx_call{ctx_*} calls in 5 sessions |

**Measurement protocol**: Run 5 sessions with the same task mix
(small feature, bug fix, code review, research, refactor) before
and after implementing routing changes. Compare metrics.

### Definition of done

- Both output files exist with all sections populated
- Every collision in the table has a routing rule in the yaml
- External repos (ITR, Tool Forge, pi-tool-router) have been examined
  and patterns extracted (or discarded with reason)
- lean-ctx tools are in the tool inventory with routing rules
- Success metrics defined with measurement protocol
- rtk-optimizer disclaimer present and accurate
- Existing extensions assessed for needed changes (Step 6)
- Prose priority hierarchy is under 2,000 bytes
- No references to infrastructure not present in this stack
