# Tool Routing Checkpoint 1

```yaml
branch: tool-routing-governed
date: 2026-06-13
status: implemented, testable

goal: >
  Build a governed tool routing system organized around agent task,
  purpose, and intent — not just bash blocking. Three-layer architecture:
  task classification -> phase discipline -> tool selection.

what_was_built:
  routing_governance:
    - file: template/agent/AGENTS.md
      size_bytes: 6688
      changes:
        - added_intake_gate: classify input, detect missing referents
        - added_8_task_types: bug_fix, feature_impl, refactor, code_review, research, config_change, debug_test, delegate
        - added_10_phases: explore, decide, implement, validate, evaluate, produce_report, handoff, delegate, collect, archive
        - added_phase_tool_chains: every phase maps to concrete agentbridge + ctx_* tool chains
        - added_transition_rules: explore->decide (when uncertainty reduced), decide->implement (blocked when target context-inferred)
        - added_authority_boundaries: task_classification owns X not Y, phase_controller owns X not Y, tool_routing owns X not Y, safety overrides all
        - added_conflict_resolution_hierarchy: safety > phase > task_classification > tool_routing_priority
        - compressed_memory_section: 6-item checklist merged to one line
        - compressed_subagents: removed "one worker rest advisory" verbosity
        - removed_personal_scope_safety_rule: redundant
      preserved:
        - output_rules: GFM+mermaid, ASCII, caveman mode
        - tool_routing_priority: agentbridge > ctx_* > bash
        - mandatory_rules: follow steer messages, read-before-edit, jq/yq in ctx_execute
        - memory_rules: engram save checklist, search hierarchy, session close
        - safety: no secrets, confirm destructive ops, test before merge
        - configuration: MCP server paths, pi verification

  enforcement_hooks:
    - file: template/agent/extensions/routing-hooks/index.ts
      size_bytes: 11146
      layers:
        layer_1_safety_gate:
          - detects_missing_referent: matches "this", "that", "previous conclusion", "just continue"
          - triggered_on_mutating_tools: agentbridge(refactor, edit_text, replace_symbol_body, move_file, apply_action, apply_quickfix, rename_file, insert_before_symbol, insert_after_symbol) and native(edit, write)
          - blocks_with_message: "[routing-hooks] Missing referent — name the file, symbol, or object before mutating"
          - only_checks_short_messages: < 200 chars to avoid false positives on detailed explanations
        layer_2_phase_boundaries:
          - detects_phase_from_conversation: scans last 10 assistant messages for "Phase: explore", "current phase: implement", etc.
          - phase_tool_allowlists: explore(18 tools), decide(5), implement(14), validate(8), evaluate(4), handoff(0)
          - action_on_mismatch: steer_warning (advisory, not blocking) with list of allowed tools
        layer_3_tool_steering:
          - bash_blocking: grep, find, cat, head, tail, ls, curl, ps, du (hint forever), mv, sed -i (block after 1 hint)
          - phase_aware_steers: grep in explore -> agentbridge/find_references. grep elsewhere -> rg in ctx_execute
          - mv/sed: different steers in implement phase vs other phases
      preserved:
        - read_before_edit_enforcement
        - AGENTS_md_edit_gating: requires explicit user instruction
        - escalation_counter: mv/sed blocked after N hints

  pre_filter:
    tool_registry:
      file: scripts/tool_routing/tools.yaml
      size_bytes: 6306
      tools: 40
      structure: name, description, purposes[phase1, phase2]
      phase_coverage:
        explore_decide: 18 tools (search_symbols, find_references, find_implementations, get_call_hierarchy, get_type_hierarchy, get_class_outline, get_documentation, get_symbol_info, get_file_outline, get_active_file, get_open_editors, get_available_actions, get_project_info, get_project_modules, get_project_dependencies, get_indexing_status, git_diff, git_status)
        implement: 14 tools (refactor, replace_symbol_body, insert_before_symbol, insert_after_symbol, optimize_imports, format_code, rename_file, move_file, open_in_editor, apply_action, apply_quickfix, get_action_options, reload_from_disk, reload_project_model)
        validate_evaluate: 8 tools (get_compilation_errors, get_problems, get_highlights, get_coverage, build_project, read_build_output, git_diff, git_status)
    query_script:
      file: scripts/tool_routing/bm25s_query.py
      size_bytes: 2782
      backend: vrraj-bm25s-retriever (BM25S + PyStemmer)
      features:
        - phase_filtering: --phase implement
        - configurable_k: --k 3
        - score_output: --scores
        - json_output: [{tool, purposes, score?}]
      test_results:
        total_queries: 8
        correct: 6
        misses: 2
        misses_explanation: >
          "get type hierarchy" -> get_project_modules (description quality:
          "type hierarchy" lexically matches "project modules" more than
          "supertypes/subtypes"). "insert import" -> rename_file (description
          quality: rename_file description contains "import statements").
          Both fixable by improving tool descriptions in tools.yaml.
        correct_queries:
          - query: "find all callers of authenticate"
            result: get_call_hierarchy (0.68)
          - query: "rename PaymentService to BillingService"
            result: rename_file (0.39), refactor (0.31)
          - query: "check compilation errors after change"
            result: get_compilation_errors (0.90)
          - query: "find all usages of UserService class"
            result: find_references (0.61), find_implementations (0.19)
          - query: "format the auth module code"
            result: format_code (0.87)
          - query: "get code coverage for UserService"
            result: get_coverage (0.70)

  research_and_specs:
    - file: plans/tool_routing/findings.md
      size_bytes: 15812
      content: >
        Full research from 9 external sources. Collision table validation.
        Directive inventory with conflict analysis. Experiment designs.
        Implementation recommendations (7 numbered).
    - file: plans/tool_routing/prefilter_spec.md
      size_bytes: 7483
      content: >
        BM25S pre-filter design. Architecture diagram. Why BM25S over
        alternatives (centroid retrieval, band classification, vector search).
        Index format, scoring, integration options, phase-aware filtering,
        always-on tools, implementation phases, open questions.
    - file: plans/more_explicit_tool_routing.md
      size_bytes: 27461
      content: >
        The research plan that drove this work. Updated with all 9 external
        research sources. Three-layer architecture definition (task/purpose/intent).
        37-row collision table with purpose groupings. Research steps 1-7.
        Success metrics and measurement protocol.

  user_documentation:
    - file: docs/governed-routing-guide.md
      size_bytes: 7048
      content: >
        End-user guide. How to declare phases. What tools per phase.
        What happens when rules fire (3 layers with example messages).
        Task types and default flows. Quick reference troubleshooting table.

research_sources:
  external_repos:
    - name: governed-skill-tree
      url: https://github.com/cbcraftlab/governed-skill-tree
      key_contribution: authority boundaries, intake pipeline, input-side safety gates, 6-phase model, conflict resolution hierarchy, flat-skill-pile case study
    - name: microresolve
      url: https://github.com/gladius/microresolve
      key_contribution: 50µs System-1 intent classification, confidence bands, online learning, always-on safety overlay pattern
    - name: agent-tool-router
      url: https://github.com/dalek-ai/agent-tool-router
      key_contribution: centroid retrieval baseline (76.5% top-1 cold), Markov-2 history rerank, 14K-trace training dataset
    - name: bm25s-retriever
      url: https://github.com/vrraj/bm25s-retriever
      key_contribution: BM25S lexical routing for tools, no vector DB, deterministic + explainable, PyStemmer stemming
    - name: lazy-tool
      url: https://github.com/unabused-wichita77/lazy-tool
      key_contribution: local MCP tool discovery, search-before-invoke flow, SQLite+vector store
    - name: Tool Forge
      url: https://github.com/nextmoca/tool-forge
      key_contribution: 99.49% context reduction, intent-scoped routing, compact catalog records, profile-based access control, tool capsule concept
    - name: pi-tool-router
      url: https://github.com/jessenguyen22/pi-tool-router
      key_contribution: capability-based matching, multi-strategy selection, regex rule matching, TOOL_CAPABILITIES registry
    - name: ITR
      url: https://github.com/uriafranko/ITR
      key_contribution: budget-aware selection, confidence-gated fallback, safety overlay, hybrid retrieval (dense+sparse)
  indexed_papers:
    - arxiv-itr: https://arxiv.org/html/2602.17046v1 (42 sections, 45.6KB)
    - arxiv-tool-forge: https://arxiv.org/html/2605.28000v1 (19 sections, 47.7KB)
  cloned_to: raw_research/

architecture:
  three_layers:
    layer_1_task:
      name: Task classification
      owns: what kind of task this is, which phase chain leads
      does_not_own: phase, tool choice, implementation
      implementation: AGENTS.md task type table (8 types)
    layer_2_phase:
      name: Phase controller
      owns: current phase, next safe transition, missing preconditions
      does_not_own: task family, tool selection
      implementation: 6 phases in AGENTS.md + routing-hooks phase detection
    layer_3_tool:
      name: Tool routing
      owns: execution surface for current step, fallback, permissions
      does_not_own: task family, phase
      implementation: agentbridge priority + 37-row collision table + BM25S pre-filter
  enforcement_pipeline:
    1_safety_gate: block mutating tools when referent missing
    2_phase_boundaries: steer when tool doesn't match declared phase
    3_tool_steering: block bash, steer to agentbridge/ctx_*
    4_fallback: agentbridge -> read/edit/rg on connectivity error
  conflict_resolution:
    order: safety > phase > task_classification > tool_routing_priority
    safety_rule: >
      Stop when: referent missing, permission blocked, assumptions unverified,
      destructive without confirmation. Overrides all other directives.
    phase_rule: >
      Don't implement during explore. Don't explore during handoff.
      Don't decide against context-inferred targets.
    task_rule: use the right capability family for the task type
    tool_rule: agentbridge > ctx_* > bash

files_changed:
  modified:
    - template/agent/AGENTS.md: complete rewrite with governance
    - template/agent/extensions/routing-hooks/index.ts: v2 rewrite with 3-layer enforcement
    - plans/more_explicit_tool_routing.md: updated with all 9 research sources, repo clone paths
  created:
    - scripts/tool_routing/tools.yaml: 40-tool BM25S registry
    - scripts/tool_routing/bm25s_query.py: pre-filter query script
    - plans/tool_routing/findings.md: full research output
    - plans/tool_routing/prefilter_spec.md: pre-filter design spec
    - docs/governed-routing-guide.md: end-user guide
    - docs/tool_routing_checkpoint_1.md: this file

files_not_changed:
  - template/agent/extensions/agentbridge-router/index.ts: correct as-is, single-tool routing works
  - template/agent/extensions/memory-hooks/index.ts: outside tool routing scope
  - template/agent/skills/*: outside tool routing scope
  - plans/tool_routing.md: existing collision tables preserved as reference

next_steps:
  immediate:
    - sync_agents_md: copy template/agent/AGENTS.md to ~/.pi/agent/AGENTS.md for live use
    - fix_prefilter_misses: improve get_type_hierarchy and insert_after_symbol descriptions in tools.yaml
    - test_with_real_tasks: run bug_fix, refactor, and research tasks with governed agent
  deferred:
    - suppress_bm25s_debug_output: library prints debug to stdout, can't easily suppress
    - implement_prefilter_integration: hook into agentbridge tool calls, filter to top-k before agent selects
    - online_learning: track corrections when agent picks non-top-k tools, rebuild index
    - phase_aware_hook_testing: validate phase detection accuracy, missing referent false-positive rate
    - ultra_compress_agents_md: if token budget review needed, run ultra-compress on AGENTS.md
  consider:
    - migrate_to_profiles: Tool Forge pattern — task-type profiles that define permitted tool universes
    - history_aware_rerank: Markov-2 chain (agent-tool-router pattern) for tools based on prior calls
    - audit_extensions_for_governance: memory-hooks, ACP question, usage stats — do they respect authority boundaries?

open_questions:
  - phase_detection_accuracy: how often does phase detection from conversation work? needs empirical testing
  - missing_referent_false_positives: will the < 200 char + vague referent check catch legitimate "this" references?
  - bm25s_vs_centroid_retrieval: is lexical enough or does agent-tool-router's trained model outperform on pi tools?
  - phase_boundary_blocking: current implementation steers (advisory). Should it block for safety-critical phase violations?
  - always_on_tools: should agentbridge_scan, mem_save, ctx_search bypass all routing gates? ITR says yes.
```

## File inventory

```
template/agent/
  AGENTS.md                                  # governed routing principles
  extensions/routing-hooks/index.ts          # 3-layer enforcement (v2)

scripts/tool_routing/
  tools.yaml                                 # 40-tool BM25S registry with phases
  bm25s_query.py                             # BM25S pre-filter, phase-aware

plans/
  more_explicit_tool_routing.md              # research plan (updated)
  tool_routing/findings.md                   # full research from 9 sources
  tool_routing/prefilter_spec.md             # pre-filter design spec

docs/
  governed-routing-guide.md                  # end-user guide
  tool_routing_checkpoint_1.md               # this file

raw_research/                                # 8 cloned repos, 2 indexed papers
  governed-skill-tree/
  microresolve/
  agent-tool-router/
  bm25s-retriever/                          # (src not cloned, README indexed)
  lazy-tool/
  tool-forge/
  pi-tool-router/
  itr/
```

## Key decisions made

1. **Governance over rules**: adopted the governed-skill-tree model of authority boundaries, phase discipline, and input-side safety gates rather than adding more bash blocking rules.

2. **6 phases over 12 purposes**: the coarser phase model from governed-skill-tree (explore, decide, implement, validate, evaluate, handoff) replaces the original 12-purpose taxonomy. Every phase has explicit transition rules and tool allowlists.

3. **Agent self-declares phase**: hooks detect phase from conversation ("Phase: explore") rather than inferring from tool patterns. Simpler, more reliable, no detection heuristics.

4. **BM25S over vector/centroid/trained**: lexical retrieval with stemming is sufficient for tool routing when descriptions are well-written. Simpler, deterministic, no training, no embeddings.

5. **Steer, don't block (phase boundaries)**: phase violations produce advisory warnings, not blocks. Phase declarations may be stale. The safety gate (Layer 1) is the only blocking layer — missing referents + mutating tools.

6. **Safety overrides everything**: the conflict resolution hierarchy is non-negotiable. Safety checks (missing referent, destructive without confirmation) override phase, task classification, and tool routing priority.