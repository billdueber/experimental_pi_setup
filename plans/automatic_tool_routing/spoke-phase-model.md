# Spoke: Phase Model

Deep-dive on phase definitions, transition rules, tool allowlists, and
external validation of the routing system.

Per ADR-005: 6 phases (explore, decide, implement, validate, handoff, archive).
evaluate/produce_report/delegate/collect merge into the 6.

## Vocabulary

| Term | Definition |
|---|---|
| **phase** | Current work mode — determines which tools are allowed and which transitions are safe |
| **phase allowlist** | Set of agentbridge tools permitted in a given phase (defined in routing-hooks PHASE_TOOLS) |
| **phase chain** | Default sequence of phases for a task type (e.g., bug_fix: explore → decide → implement → validate) |
| **transition rule** | Precondition gate between phases — blocks transition when precondition not met |
| **phase declaration** | Agent self-declares phase in conversation: "phase: implement" — detected by routing-hooks regex |

## Phase vocabulary

Per ADR-005, the routing system uses exactly 6 phases:

| Phase | PHASE_TOOLS | Tool chain |
|---|---|---|
| explore | 21 AB tools | ctx_overview → agentbridge(f/references, get_type_hierarchy, get_call_hierarchy) → ctx_execute_file |
| decide | 5 AB tools | ctx_callgraph → agentbridge(get_type_hierarchy) → mem_save |
| implement | 15 AB tools | agentbridge(refactor, edit_text, ...) → agentbridge(optimize_imports, format_code). Fallback: read+edit |
| validate | 11 AB tools | agentbridge(get_compilation_errors) → agentbridge(run_tests) → ctx_execute(aggregate) → write. Includes evaluate + produce_report sub-activities. |
| handoff | (empty) | mem_session_summary → ctx_search |
| archive | (empty) | mem_session_summary → mem_session_end |

**Dropped phases merge**:

| Dropped | Merged into | Rationale |
|---|---|---|
| evaluate | validate | Same tool chain (compilation errors, problems, highlights, coverage). validate covers both correctness and quality. |
| produce_report | validate → write step | Report writing is the final step of validate. Adds no unique tool chain. |
| delegate | implement | Subdivision is the first step of multi-part changes. |
| collect | implement | Gathering subagent results is a mid-implement task. |

## Phase definitions

### explore

**Purpose**: Gather context, inspect structure, reduce ambiguity.

**Tool chain**: ctx_overview → agentbridge(find_references, get_type_hierarchy, get_call_hierarchy) → ctx_execute_file

**Allowlist (21 AB tools)**: search_symbols, find_references, find_implementations, find_super_methods, go_to_declaration, get_call_hierarchy, get_type_hierarchy, get_class_outline, get_documentation, get_symbol_info, get_file_outline, get_active_file, get_open_editors, get_available_actions, get_project_info, get_project_modules, get_project_dependencies, get_indexing_status, git_diff, git_status, read_build_output

**Blocked when**: Nothing — explore is always safe.

### decide

**Purpose**: Choose direction, classify risks, lock scope.

**Tool chain**: ctx_callgraph → agentbridge(get_type_hierarchy) → mem_save

**Allowlist (5 AB tools)**: get_type_hierarchy, get_call_hierarchy, get_class_outline, get_project_info, get_project_dependencies

**Blocked when**: Target is context-inferred ("this", "the previous conclusion"); impact scope unknown; assumptions carrying the plan.

### implement

**Purpose**: Edit files, execute bounded changes. Includes subagent delegation and collection.

**Tool chain**: agentbridge(refactor, edit_text, replace_symbol_body, insert_before/after_symbol) → agentbridge(optimize_imports, format_code). Fallback: read+edit chain. For multi-component changes: subagent delegating to worker agent(s).

**Allowlist (15 AB tools)**: refactor, replace_symbol_body, insert_before_symbol, insert_after_symbol, optimize_imports, format_code, rename_file, move_file, apply_action, apply_quickfix, get_action_options, get_available_actions, reload_from_disk, reload_project_model, open_in_editor

**Blocked when**: Target missing or ambiguous; no approval for destructive changes; phase not yet decided.

### validate

**Purpose**: Compile, test, inspect regressions. Assess quality, correctness, security. Produce report.

**Tool chain**: agentbridge(get_compilation_errors) → agentbridge(run_tests) → ctx_execute(aggregate data) → write/edit. Optional: ctx_review → ctx_smells for quality assessment.

**Allowlist (11 AB tools)**: get_compilation_errors, get_problems, get_highlights, get_coverage, build_project, read_build_output, git_diff, git_status, run_tests (via agentbridge which auto-routes to IDE runner)

**Sub-activities**:
- **Correctness check**: get_compilation_errors, build_project
- **Quality assessment** (formerly evaluate): get_problems, get_highlights, get_coverage, ctx_review, ctx_smells
- **Report writing** (formerly produce_report): ctx_execute(aggregate) → write

### handoff

**Purpose**: Compress status for next session or worker.

**Tool chain**: mem_session_summary → ctx_search

**Allowlist**: No agentbridge tools needed. mem_session_summary + ctx_search only.

### archive

**Purpose**: Close out when complete.

**Tool chain**: mem_session_summary → mem_session_end

**Allowlist**: No agentbridge tools needed. mem_session_summary + mem_session_end only.

## Transition rules

All transitions are explicit gates — not automatic.

| From | To | Precondition |
|---|---|---|
| explore | decide | Main uncertainty reduced enough to choose a bounded path |
| decide | implement | Target is named explicitly. NOT context-inferred. Stop: name the missing object. |
| implement | validate | Meaningful artifact exists to check |
| any | explore | New information invalidates current understanding |
| validate | handoff | Pausing, context is long, or another window continues |
| validate | archive | Requested goal is complete enough to stop |

**Implicit transitions** (no declaration needed, part of parent phase):
- validate internal: correctness → quality assessment → report writing
- implement internal: delegate → collect (within a single multi-component change)

**Hard blocks**:
- **Do not skip decide → implement without deciding.** If you don't know
  what to build, you're still in explore.
- **Do not implement during explore.** Editing during explore means phase
  is wrong — declare "phase: implement" first.
- **Do not explore during handoff.** Compress and go.

## Routing-hooks phase detection

The extension scans the last 10 assistant messages for phase declarations:

```
/phase\s*(is\s*|:)?\s*explore/i
```

Per ADR-005, the Phase type narrows to:
```
type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";
```

evaluate/produce_report/delegate/collect are NOT in the type. If the agent
declares one of these, routing-hooks treats it as an alias for the parent
phase without warning.

**Limitation**: Regex is brittle. If the agent writes "now we explore" instead
of "phase: explore", detection fails. Future improvement: use conversation
context (first action → likely explore) as fallback.

## Collision table validation

The original 37-row collision table (archived in plans/archived/tool_routing/findings.md)
was validated against external research. Key findings that justify the current
allowlist structure:

### Rows confirmed by external patterns

| Row group | Purpose | External validation | Allowlist impact |
|---|---|---|---|
| 1-7 | explore_codebase | pi-tool-router capability-based matching + ITR hybrid retrieval confirm AB tools should lead | explore allowlist lists 21 AB tools, ctx_* as secondary |
| 8-14 | execute_edit | pi-tool-router priority strategy confirms AB refactor should have highest priority | implement allowlist has 15 AB edit tools |
| 25-28 | process_data | ITR's 95% token reduction confirms ctx_execute+jq/yq primary, bash never | AGENTS.md "JSON/YAML: jq/yq inside ctx_execute. Never grep/sed on structured data" |
| 29-32 | search_knowledge | ITR budget-aware + Tool Forge compact records confirm search should scope to budget | mem_search/ctx_search available in all phases |

### Rows needing adjustment

| Row | Original tiebreaker | Corrected | Reason |
|---|---|---|---|
| 6 | understand project architecture — AB get_project_info first | ctx_overview (task-scoped map) first, then ctx_architecture, then AB get_project_info | Tool Forge two-level selection model: task-scoped overview before IDE metadata |

### Pi-specific rows (no external validation)

Rows 33-37 (project metadata, IDE state, available actions, external data
providers) are pi-specific. External sources don't model IDE integration.
These remain correct as-is.

### Applied to current system

The allowlists in this spoke and in routing-hooks PHASE_TOOLS already
reflect these validations. The ordering in AGENTS.md tool chains
(e.g., "ctx_overview → agentbridge(get_type_hierarchy)") matches the
Row 6 correction. No further changes needed.

## Signal source audit

The routing system has multiple signal sources that guide tool selection.
This section documents them, their conflicts, and gaps.

### Current signal sources

| Source | Guidance | Content | Conflict |
|---|---|---|---|
| AGENTS.md Tool Routing | "1. agentbridge 2. ctx_* 3. bash/read/edit/write" | Priority list | None — this is the authority |
| routing-hooks grep steer | "grep → rg inside ctx_execute" | Phase-aware function | Partial: steer says ctx_execute, AGENTS.md says agentbridge > ctx_* for symbols |
| routing-hooks find steer | "find → fd inside ctx_execute" | Static string | Same partial conflict as grep |
| routing-hooks mv steer | "mv → agentbridge/move_file" | Phase-aware function | No conflict — aligns with AB priority |
| routing-hooks sed steer | "sed -i → agentbridge/refactor" | Phase-aware function | No conflict |
| routing-hooks cat/head/tail/ls/curl/ps/du steers | "X → Y inside ctx_execute" | Static strings | No phase awareness |
| agentbridge promptGuidelines | Fallback chain: AB → read/edit/rg on error | Static | Error path only, no conflict |
| skill trigger lists | ~3 KB of triggers across 6 skills | Lists | Context bloat only |

### Grep/find conflict

Routing-hooks steers grep/find to ctx_execute+rg. AGENTS.md says
agentbridge > ctx_* for symbol-level tasks. Conflict: if the agent uses
grep to find symbol usage, hooks steer to ctx_execute+rg even though
agentbridge/find_references is better.

**Resolution from findings.md**: Steer messages should be purpose-aware.
If purpose is explore (needs semantic symbol resolution), steer to
agentbridge/find_references. If purpose is process_data (needs text
filtering), steer to ctx_execute+rg.

This is partially implemented: grep has a phase-aware SteerFn that gives
different advice for explore/decide vs other phases. Remaining 8 bash
rules still use static strings (ROADMAP.md tasks 2.9-2.16).

### Missing directive coverage

The following phase/sub-activity combinations have NO corresponding
directive in any signal source:

| Phase | Sub-activity | Missing directive |
|---|---|---|
| explore | — | No explore-specific guidance beyond the generic priority list |
| validate | evaluate sub-activity | No guidance that quality assessment uses ctx_review → ctx_smells |
| any | search_knowledge | Covered by memory-hooks but not in routing signal sources |
| implement | delegate | Covered by AGENTS.md subagents section but not in routing-hooks |
| implement | collect | No guidance on gathering subagent output |

## External influences

The routing system was informed by external research from the following
sources (details in plans/archived/tool_routing/findings.md):

| Source | Key contribution | Where reflected |
|---|---|---|
| governed-skill-tree | Organ-based governance, authority boundaries, intake pipeline, 6-phase controller, conflict hierarchy | AGENTS.md authority table, conflict resolution, intake gate, ADR-005 |
| bm25s-retriever | BM25S lexical retrieval for tool search, explainable scores, no GPU | spoke-bm25s-rollout.md, ADR-006 |
| pi-tool-router | Capability-based matching pattern, priority scoring | Collision table validation (confirming AB-first approach) |
| ITR | Always-on safety overlay concept, budget-aware selection | Always-on tool list in ROADMAP, spoke-bm25s |
| Tool Forge | Compact records, two-level selection (profile + intent) | Row 6 correction (ctx_overview before AB) |
| agent-tool-router | Centroid retrieval baseline (76.5% top-1), Markov-2 rerank | Phase 4 online learning design, BM25S fallback path |
| lazy-tool | Search-then-invoke vs invoke-then-correct pattern | BM25S architecture (inverted the model) |
| microresolve | Bandit-inspired correction tracking, confidence bands | Phase 3 confidence band design |

## Open questions

### Q6: Skill role in routing

Should skills provide phase-specific tool guidance ("when the agent is
exploring, use these tools"), or should routing stay centralized in
routing-hooks? Currently implicit: routing-hooks owns all routing.

**Concern**: If skills start injecting tool preferences via steer messages
or custom tool chains, the conflict resolution hierarchy (Safety > Phase >
Task > Tool priority) needs updating to include skill guidance. The current
5th position in the recommendation was "domain-specific skill guidance" —
but routing-hooks doesn't model this.

**Open**: Deferred until a skill explicitly requires routing authority.
When that happens, create an ADR to place it in the hierarchy.

### Phase detection robustness

Can the agent reliably self-declare phase, or do we need a hook that
detects phase from tool patterns? See spoke-experiments.md Experiment 2
for the measurement. If regex misses >30% of transitions, add a fallback
based on first-tool-called patterns.

## Action register

Tasks scoped to this spoke, referenced from ROADMAP.md master register:

| ROADMAP # | Task | Status |
|---|---|---|
| 2.3 | Remove evaluate from Phase type, add archive | **[TODO]** |
| 2.4 | Merge evaluate tools into validate, add archive PHASE_TOOLS | **[TODO]** |
| 2.9-2.16 | Convert 8 static steer strings to SteerFn | **[TODO]** |
| — | Fix phase detection fallback when regex misses | **[TODO]** |
| — | Add phase detection robustness measurement (Experiment 2) | **[TODO]** |