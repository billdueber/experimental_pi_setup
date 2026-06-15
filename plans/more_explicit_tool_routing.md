# Tool routing: task, purpose, intent

Investigate explicit tool routing organized around what the agent is
trying to accomplish: task (what the user asked for), purpose (why the
agent is acting right now), and intent (what specific operation it's
about to perform). Each layer constrains the one below it. Routing
happens at the intent-to-tool boundary, but the layers above provide
the context that makes routing decisions correct.

## The three layers

| Layer | Question | Example | Primary consumer |
|-------|----------|---------|-----------------|
| Task | What did the user ask for? | "Fix the login timeout bug" | Human |
| Purpose | Why is the agent acting now? | explore_codebase, find_root_cause, execute_edit, verify_safety | Agent reasoning |
| Intent | What operation is the agent performing? | "Find all callers of authenticate()", "Parse the error log", "Replace this method body" | Routing system |

The task constrains which purposes are relevant. The purpose guides
which intents to pursue and in what order. The intent selects the tool.

This document defines all three layers and their routing rules.

## How to save research

Research artifacts went into `plans/tool_routing/` (now archived at `plans/archived/tool_routing.md`). The active plan hub is `plans/automatic_tool_routing/`.
intermediary and final documents are needed to capture the research
and recommendations. Format, tone, and length are at the discretion
of the researching agent.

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
- pi-rtk-optimizer: silently rewrites bash/build output. Transparent
  to routing -- the agent never chooses "use rtk."
- bash / read / edit / write / shell: native pi tools.
- subagent (pi-subagents), mem_* (engram), agent_browser.

## What already exists

- **agentbridge-router** (template/agent/extensions/agentbridge-router/):
  Single-tool routing. Agent calls `agentbridge({tool:"...", args:"..."})`
  and the router forwards to the correct IntelliJ project. Replaced 44
  separate MCP tool definitions with 1 tool (~800 B vs ~10 KB).
- **routing-hooks** (template/agent/extensions/routing-hooks/):
  Blocks bash grep/find/cat/head/tail/ls/curl/ps/du and steers toward
  ctx_execute or agentbridge. Enforces read-before-edit.
- **tool_routing.md** (plans/archived/tool_routing.md): Existing priority tables
  and collision resolution. This document extends it, not replaces it.

## Note on rtk-optimizer

pi-rtk-optimizer silently rewrites build/test output at the terminal
layer before the agent sees it. It is transparent to routing decisions.
However: `build_project` (agentbridge) and `ctx_execute("npm run build")`
produce DIFFERENT output shapes (structured error objects vs compiler
stdout). This is a collision that routing rules must resolve.

---

## Layer 1: Task taxonomy

Canonical task types. When the agent receives a user request, it should
classify it into one of these types. Each type implies a default purpose
chain -- the sequence of purposes the agent should pursue.

| # | Task type | Description | Example user requests | Default purpose chain |
|---|-----------|-------------|----------------------|-----------------------|
| T1 | bug_fix | Something is broken; find why and fix it | "Login times out after 30s", "NullPointer on profile page" | explore_codebase -> find_root_cause -> plan_changes -> execute_edit -> verify_safety |
| T2 | feature_impl | Build something new | "Add OAuth login flow", "Create an export-to-CSV button" | gather_context -> plan_changes -> execute_edit -> verify_safety |
| T3 | refactor | Change structure without changing behavior | "Split this 800-line module", "Rename PaymentService to BillingService" | explore_codebase -> plan_changes -> execute_edit -> verify_safety |
| T4 | code_review | Evaluate existing code for quality, safety, correctness | "Review this PR", "Audit auth for security issues" | explore_codebase -> evaluate_quality -> produce_report |
| T5 | research | Answer a question or investigate without editing | "How does the caching layer work?", "Which modules depend on UserService?" | explore_codebase -> produce_report |
| T6 | config_change | Modify configuration or environment | "Update the ESLint config", "Add a new GitHub Actions workflow" | gather_context -> plan_changes -> execute_edit -> verify_safety |
| T7 | debug_test | Investigate a failing test or CI failure | "Why is CI red?", "Fix the flaky payment test" | gather_context -> find_root_cause -> plan_changes -> execute_edit -> verify_safety |
| T8 | delegate | Subdivide work across subagents | "Review all 12 auth files", "Generate docs for every module" | gather_context -> delegate_work -> collect_results |

The purpose chain is a default, not a straitjacket. The agent may skip
or insert purposes as the situation demands. But having the default
chain means the agent starts with a path, not from zero.

## Layer 2: Purpose taxonomy

Purposes are why the agent is acting. Each purpose maps to a
recommended tool chain -- the sequence of intents and tools best suited
to that purpose. The agent selects a purpose, then follows the chain.

| # | Purpose | Goal | Recommended tool chain |
|---|---------|------|----------------------|
| P1 | explore_codebase | Build a mental model of the relevant code | ctx_overview -> ctx_callgraph/agentbridge(get_type_hierarchy) -> targeted agentbridge(find_references) -> ctx_execute_file (analyze key files without context pollution) |
| P2 | find_root_cause | Identify why something is broken | agentbridge(get_compilation_errors) -> agentbridge(find_references, around the error site) -> ctx_execute_file (parse logs) -> ctx_grep (trace error propagation) |
| P3 | gather_context | Collect information needed before acting | mem_context -> ctx_session(action:"load") -> agentbridge(get_project_info) -> ctx_search (indexed docs) |
| P4 | plan_changes | Determine what edits are needed and in what order | agentbridge(find_references, for all affected symbols) -> agentbridge(get_call_hierarchy) -> ctx_graph(action:"impact") |
| P5 | execute_edit | Apply planned changes to the codebase | agentbridge(refactor/rename, extract_method) or agentbridge(edit_text) -> agentbridge(optimize_imports) -> agentbridge(format_code). Fallback: read+edit chain for files outside IDE reach. |
| P6 | verify_safety | Confirm changes compile, pass tests, don't break anything | agentbridge(get_compilation_errors) -> agentbridge(run_tests) -> agentbridge(get_coverage, if applicable). Fallback: ctx_execute("npm run build/test"). |
| P7 | evaluate_quality | Assess code for correctness, style, security | agentbridge(get_compilation_errors) -> agentbridge(get_problems) -> ctx_review -> ctx_smells |
| P8 | produce_report | Synthesize findings into a human-readable result | ctx_execute (aggregate data) -> Write/edit (draft report). No specific tool chain; agent discretion. |
| P9 | process_data | Transform, filter, or analyze structured output | ctx_execute+jq/yq (for JSON/YAML) -> ctx_execute_file (for large files) -> ctx_search (for indexed content). Never bash for output > 20 lines. |
| P10 | search_knowledge | Find information in memory or knowledge bases | ctx_search (session-indexed content) -> mem_search (cross-session engram) -> ctx_knowledge (structured project facts) -> ctx_fetch_and_index (external docs, if needed) |
| P11 | delegate_work | Subdivide work across subagents | subagent(agent:"worker", task:"...") or subagent(chain:[...]). Parallel for independent work; chain for sequential dependencies. |
| P12 | store_knowledge | Persist findings for future sessions | mem_save (structured observations: decisions, bugs, patterns) -> ctx_index (searchable content chunks) -> ctx_knowledge (typed project facts) |

## Layer 3: Intent collision table

When the agent has settled on a purpose and knows what operation it
needs, this table resolves which tool to use. Organized by purpose
category, not by tool name.

### explore_codebase intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 1 | Find all usages of a symbol | agentbridge/find_references vs ctx_grep vs bash rg | AB if connected + file indexed. ctx_grep for text patterns that aren't symbols. bash rg last resort. | P1, P2, P4 |
| 2 | Go to symbol definition | agentbridge/go_to_definition vs agentbridge/search_symbols vs ctx_grep | go_to_definition when you have file+line. search_symbols for name only. ctx_grep for non-symbol text. | P1, P2 |
| 3 | Understand class/interface hierarchy | agentbridge/get_type_hierarchy vs agentbridge/get_class_outline vs ctx_call{ctx_symbol} | get_type_hierarchy for inheritance. get_class_outline for method listing. ctx_symbol for cross-repo or when AB unavailable. | P1, P4 |
| 4 | Understand call relationships | agentbridge/get_call_hierarchy vs ctx_call{ctx_callgraph} vs ctx_grep | AB for IDE-quality caller/callee. ctx_callgraph for project-wide call graphs. ctx_grep for text-level patterns. | P1, P2, P4 |
| 5 | Get symbol documentation | agentbridge/get_documentation vs ctx_search (indexed docs) | AB for source-level docstrings. ctx_search for external docs or when AB unavailable. | P1, P3 |
| 6 | Understand project architecture | agentbridge/get_project_info vs ctx_call{ctx_architecture} vs ctx_call{ctx_overview} | ctx_overview for task-scoped project map (first). ctx_architecture for dependency graphs (second). AB get_project_info for IDE metadata (supplemental). | P1, P3 |
| 7 | Find related files | agentbridge/find_references vs ctx_call{ctx_graph, action:"related"} vs ctx_grep | AB for semantic references. ctx_graph for structural connections (imports, calls). ctx_grep for text co-occurrence. | P1, P4 |

### execute_edit intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 8 | Rename a symbol | agentbridge/refactor(rename) vs agentbridge/edit_text vs ctx_edit vs bash sed -i | AB refactor for cross-reference rename. edit_text/ctx_edit for local find-replace. sed never for source files. | P5 |
| 9 | Move a file/class | agentbridge/move_file vs agentbridge/refactor(move) vs bash mv | AB move_file for ref-aware move. AB refactor(move) for class moves across packages. bash mv for non-source files only. | P5 |
| 10 | Extract method | agentbridge/refactor(extract_method) vs manual edit | AB refactor. Manual edit only if AB unavailable. | P5 |
| 11 | Fix imports | agentbridge/optimize_imports vs agentbridge/apply_quickfix vs manual edit | optimize_imports for bulk import fixes. apply_quickfix for specific inspection-based fixes. Manual only if AB unavailable. | P5 |
| 12 | Format code | agentbridge/format_code vs agentbridge/optimize_imports vs ctx_edit | format_code for IDE-style formatting. optimize_imports for import-only. ctx_edit for non-IDE files. | P5 |
| 13 | Replace method body | agentbridge/replace_symbol_body vs agentbridge/edit_text vs read+edit | replace_symbol_body for exact body swap. edit_text for surgical find-replace. read+edit for files AB can't reach. | P5 |
| 14 | Insert code relative to symbol | agentbridge/insert_before_symbol vs agentbridge/insert_after_symbol vs read+edit | AB insert tools for position-relative insertion. read+edit when AB unavailable or for non-symbol positions. | P5 |

### File operation intents (all purposes)

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 15 | Read file contents | read vs ctx_read vs ctx_execute_file vs agentbridge/get_file_outline | read for exact content (edit target). ctx_read for cached reads. ctx_execute_file for analysis without raw bytes (P1, P2). get_file_outline for structure overview. | All |
| 16 | List project files | ctx_ls vs ctx_find vs agentbridge/find_file vs bash fd | ctx_ls for directory listing. ctx_find for glob patterns. AB find_file for IDE-aware search. bash fd for complex filters inside ctx_execute. | P1, P3, P4 |
| 17 | Search file contents | ctx_grep vs agentbridge/search_symbols vs bash rg | ctx_grep for text search (primary). AB search_symbols for symbol names only. bash rg inside ctx_execute for complex regex pipelines. | P1, P2, P4 |
| 18 | Edit a file | edit vs ctx_edit vs agentbridge/edit_text vs agentbridge/apply_action | edit for exact text replacement (primary). ctx_edit when read unavailable. AB edit_text for IDE-integrated edits. AB apply_action for IDE quickfixes. | P5 |
| 19 | Write a new file | write vs ctx_edit(create=true) vs manual | write for new files (primary). ctx_edit create as fallback. | P5, P8 |

### Build and diagnostics intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 20 | Check compilation errors | agentbridge/get_compilation_errors vs agentbridge/get_problems vs agentbridge/get_highlights | get_compilation_errors for build errors. get_problems for broader issues. get_highlights for inline warnings. Use get_compilation_errors first. | P2, P6, P7 |
| 21 | Run build | agentbridge/build_project vs ctx_execute("npm run build") vs bash make | AB build_project for IDE-integrated build with structured diagnostics. ctx_execute for sandboxed raw output. AB preferred when connected. Both go through rtk-optimizer but produce different output shapes. | P6 |
| 22 | Run tests | agentbridge/run_tests vs ctx_execute("npm test") vs bash pytest | AB run_tests for IDE test runner with structured output. ctx_execute for sandboxed output. AB preferred when connected. | P6 |
| 23 | Get test coverage | agentbridge/get_coverage vs ctx_execute("npm run coverage") | AB for IDE-integrated coverage. ctx_execute for raw coverage reports. | P6 |
| 24 | Fix an error | agentbridge/apply_quickfix vs agentbridge/apply_action vs manual read+edit | apply_quickfix for inspection-based fixes. apply_action for intention actions. Manual for errors AB doesn't recognize. | P5 |

### process_data intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 25 | Parse JSON file | ctx_execute+jq vs read+manual vs bash jq | ctx_execute+jq always. read+manual parse for tiny files (<50 lines). bash jq never (raw output in context). | P9 |
| 26 | Parse YAML file | ctx_execute+yq vs read+manual vs bash yq | ctx_execute+yq always. read+manual parse for tiny files. bash yq never. | P9 |
| 27 | Process large command output | ctx_execute vs ctx_execute_file vs bash | ctx_execute for new commands. ctx_execute_file for existing files. bash never for output > 20 lines. | P9 |
| 28 | Fetch web content | ctx_fetch_and_index vs agent_browser vs bash curl | ctx_fetch_and_index for docs/APIs (auto-indexed, cached). agent_browser for JS-rendered pages or interaction. bash curl never. | P3, P9 |

### search_knowledge intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 29 | Search indexed knowledge | ctx_search vs mem_search vs ctx_call{ctx_knowledge} | ctx_search for session-indexed content. mem_search for cross-session persistent memory. ctx_knowledge for structured project facts. | P10 |
| 30 | Store knowledge | ctx_index vs mem_save vs ctx_call{ctx_knowledge} | ctx_index for searchable content chunks. mem_save for structured observations. ctx_knowledge for typed project facts. | P12 |
| 31 | Get project context | ctx_call{ctx_overview} vs ctx_call{ctx_session, action:"load"} vs mem_context | ctx_overview for task-scoped project map. ctx_session for cross-session CCP memory. mem_context for recent engram observations. | P3, P10 |
| 32 | Understand code graph | ctx_call{ctx_graph} vs agentbridge/get_type_hierarchy vs agentbridge/get_call_hierarchy | ctx_graph for project-wide structural analysis. AB type_hierarchy for inheritance. AB call_hierarchy for callers/callees. Complementary, not competing. | P1, P4 |

### Project metadata intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 33 | Get project info | agentbridge/get_project_info vs agentbridge/get_project_modules vs agentbridge/get_project_dependencies vs ctx_call{ctx_architecture} | AB get_project_info for basic metadata. get_project_modules for module structure. get_project_dependencies for dep graph. ctx_architecture for dependency analysis. | P3 |
| 34 | Get IDE state | agentbridge/get_active_file vs agentbridge/get_open_editors vs agentbridge/get_indexing_status | Only AB can provide IDE state. No alternatives. | P3 |
| 35 | Get available actions | agentbridge/get_available_actions vs agentbridge/get_action_options vs agentbridge/get_highlights | get_available_actions for all actions at a position. get_action_options for radio/checkbox options. get_highlights for inline diagnostics. | P2, P4 |

### External data intents

| # | Intent | Candidates | Tiebreaker | Serves purpose |
|---|--------|-----------|------------|---------------|
| 36 | Access GitHub/GitLab/Jira | ctx_call{ctx_provider} vs ctx_fetch_and_index vs agent_browser | ctx_provider for registered provider queries. ctx_fetch_and_index for public URLs. agent_browser for authenticated/interactive access. | P3, P10 |
| 37 | Browse live web | agent_browser vs ctx_fetch_and_index | agent_browser for JS-rendered pages, clicking, filling forms. ctx_fetch_and_index for static docs/APIs. | P3, P10 |

---

## Research starting points

External references. For each: clone, read routing logic, extract
actionable patterns. Skip anything requiring infrastructure not in
this stack (training, fine-tuning, external scoring services).

| Source | URL | Type | What to extract |
|--------|-----|------|-----------------|
| ITR paper | https://arxiv.org/html/2602.17046v1 | Paper + Python repo | Budget-aware tool retrieval, confidence-gated fallbacks |
| ITR code | https://github.com/uriafranko/ITR | Python implementation | How they score tool relevance, fallback chain logic |
| Tool Forge paper | https://arxiv.org/html/2605.28000v1 | Paper + TS repo | Intent-scoped tool resolution, catalog routing |
| Tool Forge code | https://github.com/nextmoca/tool-forge | TypeScript implementation | MCP router, compact records, governance |
| pi-tool-router | https://github.com/jessenguyen22/pi-tool-router | Pi extension | Configurable strategies, pattern-matching routing rules |
| governed-skill-tree | https://github.com/cbcraftlab/governed-skill-tree | Skill architecture | Authority boundaries, intake pipeline, input-side safety gates |
| microresolve | https://github.com/gladius/microresolve | Rust/Python/Node library | Sub-millisecond intent classification, System-1 relay, online learning |
| agent-tool-router | https://github.com/dalek-ai/agent-tool-router | Python SDK | Centroid retrieval, Markov-2 history rerank, 14K-trace training dataset |
| lazy-tool | https://github.com/unabused-wichita77/lazy-tool | Go CLI | Local MCP tool discovery, search-before-invoke, prompt trimming |
| tool_routing.md | plans/archived/tool_routing.md | Local | Existing priority tables, collision resolution |

**Validation**: For each external repo, verify it exists before treating
it as authoritative. If 404 or empty, discard and proceed. Do not invent
content from missing references.

---

## Research plan

### Goal

Design task/purpose/intent-based tool routing. The three layers defined
above are the target architecture. Research validates, refines, and
implements them.

### Step 1: Fetch and index external sources

Do this before any ctx_search calls.

```
ctx_fetch_and_index(url="https://arxiv.org/html/2602.17046v1", source="arxiv-itr")
ctx_fetch_and_index(url="https://arxiv.org/html/2605.28000v1", source="arxiv-tool-forge")
```

For repos: verify existence, clone to raw_research/ at repo root, read routing logic.

```
mkdir -p raw_research
git clone https://github.com/jessenguyen22/pi-tool-router raw_research/pi-tool-router 2>/dev/null
git clone https://github.com/uriafranko/ITR raw_research/itr 2>/dev/null
git clone https://github.com/nextmoca/tool-forge raw_research/tool-forge 2>/dev/null
git clone https://github.com/cbcraftlab/governed-skill-tree raw_research/governed-skill-tree 2>/dev/null
git clone https://github.com/gladius/microresolve raw_research/microresolve 2>/dev/null
git clone https://github.com/dalek-ai/agent-tool-router raw_research/agent-tool-router 2>/dev/null
git clone https://github.com/unabused-wichita77/lazy-tool raw_research/lazy-tool 2>/dev/null
```

If any clone fails (404, empty repo), discard that source.

### Step 2: Extract patterns from external implementations

For each source, extract patterns we can adapt. Focus on:
- How they model task/purpose/intent (or equivalents)
- How they select tools based on purpose
- How they chain tools for multi-step purposes
- Confidence-gated fallback mechanisms

Search queries for each source:

**ITR (budget-aware tool retrieval)**:
```
ctx_search(queries=[
  "confidence-gated fallback tool selection",
  "budget-aware retrieval scoring",
  "tool relevance scoring implementation",
  "safety overlay always-on tools",
  "task decomposition or purpose recognition"
], source="arxiv-itr")
```

**Tool Forge (intent-scoped MCP routing)**:
```
ctx_search(queries=[
  "intent-scoped resolution router",
  "catalog routing compact records",
  "MCP tool context reduction",
  "purpose or task driven tool selection",
  "tool chain or multi-step routing"
], source="arxiv-tool-forge")
```

**pi-tool-router (pattern-matching routing)**:
```
ctx_search(queries=[
  "routing strategy priority cost capability",
  "query pattern matching rules",
  "tool selection confidence",
  "fallback chain implementation"
], source="pi-tool-router-repo")
```

**Record**: Only concrete patterns that can be adapted. For each:
(a) what it does, (b) how it applies to our three-layer model,
(c) what infrastructure it needs.

### Step 3: Task decomposition research (primary)

The core question: when the agent sees a user request, how does it
decompose the request into purposes? This is the gap the current
system doesn't address.

**Note**: Experiments designed but not executed in this session.
Produce experiment plans; do not run them.

**3a. Audit current behavior (design)**

Design experiments for the 8 task types (T1-T8). For each:
- What purposes did the agent pursue?
- In what order?
- Did any purpose go unrecognized (the agent performed the work but
  never "knew" it was in, say, explore_codebase mode)?
- What tools did the agent choose for each purpose?
- Did purpose context influence tool selection or did the agent pick
  tools mechanically?

**3b. Map common purpose sequences**

From the audit data, produce a frequency table:

| Task type | Common purpose sequences | Frequency | Tool selection quality |
|-----------|------------------------|-----------|----------------------|
| bug_fix | explore -> find_root_cause -> plan -> execute -> verify | 80% | Mixed (AB vs ctx_execute) |
| bug_fix | execute -> verify -> find_root_cause (backwards) | 15% | Poor (editing before understanding) |
| ... | ... | ... | ... |

**3c. Identify purpose-detection signals**

What signals does the agent emit that reveal its current purpose?
- Tool selection patterns (using ctx_overview suggests explore_codebase)
- Natural language ("let me understand how this works")
- Sequence position (first action after receiving a task is likely explore_codebase or gather_context)
- Error responses ("that didn't work, let me check the logs" suggests find_root_cause)

Extract a signal-to-purpose mapping. This is the detection layer that
sits between the agent and the routing system.

**3d. Validate purpose chains**

For each purpose chain defined in Layer 2 above:
- Does the chain match what agents naturally do?
- Do any chains have missing steps (e.g., verify_safety after execute_edit but no intermediate compile check)?
- Do any chains include unnecessary steps?

Adjust the purpose chains based on observed behavior.

### Step 4: Validate and expand the collision table

The 37 rows above are the starting point. During research:

1. **Add rows**: If research reveals new collision categories, add them.
2. **Remove rows**: If a collision is illusory (tools serve genuinely
   different purposes), remove it.
3. **Verify tiebreakers**: Do external repos suggest different
   tiebreakers? Do the tiebreakers hold up under testing?
4. **Add "serves purpose" coverage**: Every intent should be reachable
   from at least one purpose. If any intent is orphaned, either it's
   unnecessary or a purpose is missing.

### Step 5: Directive inventory and enforcement (condensed)

The collision table tells us which tool to pick. This step tackles how
to make the agent actually pick it. Five signal sources influence
tool selection:

1. **AGENTS.md text** -- routing principles in the system prompt
2. **Hook steer messages** -- routing-hooks injects hints when it
   blocks a bash command
3. **Tool promptGuidelines** -- per-tool guidance registered by
   extensions
4. **Skill descriptions** -- trigger phrases in available_skills
5. **Tool error messages** -- when a tool fails, its error suggests
   alternatives

Map current state, identify conflicts, measure token cost. The goal is
not to audit every directive exhaustively -- it's to ensure the three
layers are represented consistently across all signal sources. If
AGENTS.md says "use agentbridge for symbols" and hooks say "use rg in
ctx_execute for grep", there's a conflict that undermines intent-based
routing.

This section should be ~15% of total research effort, not the majority.

### Step 6: Propose implementation

Based on findings, propose how to implement the three-layer routing
system. Options include:
- AGENTS.md text (always-on principles)
- Hooks (bash blocking and steer messages)
- New extensions (purpose detection, tool chain injection)
- Skills (contextual routing guidance triggered by task type)

Document what changes are needed to existing code and what new code
is required.

### Step 7: Write findings and recommendations

Output goes into `plans/automatic_tool_routing/` (previously `plans/tool_routing/` — now archived). No prescribed format. The
researching agent produces whatever documents best capture the
findings and implementation recommendations.

---

## Success metrics

These measure whether routing improved, not just whether the agent
followed rules.

| Metric | Baseline | Target | How to measure |
|--------|----------|--------|----------------|
| Purpose-driven tool selection | Unknown | > 80% of tools match the purpose chain for the task | Manual review of 5 sessions |
| Task completion rate | Unknown | No task abandoned due to wrong tool selection | Review 10 sessions for abandonments |
| Context pollution from wrong tools | Unknown | < 5 raw bash reads with output > 100 lines | Count in 5 sessions |
| Purpose chain compliance | Unknown | > 70% of tasks follow the expected purpose sequence | Manual review of 5 sessions |
| Agentbridge usage when available | Unknown | > 80% of eligible intents | Count agentbridge vs fallback calls |
| ctx_execute usage for data processing | Unknown | > 90% of JSON/YAML/log tasks | Count ctx_execute+jq/yq vs bash jq |
| Always-on token footprint | ~9,900 B (archived tool_routing.md estimate) | < 3,000 B | get_context_usage after implementation |

**Measurement protocol**: Run 5 sessions with the same task mix
(small feature, bug fix, code review, research, refactor) before
and after implementing routing changes. Compare metrics.
