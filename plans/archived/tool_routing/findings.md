# Tool Routing Research: Findings and Recommendations

## Summary

The task/purpose/intent model from the plan is viable and well-supported
by external research. The current pi infrastructure already has most of
the pieces — what's missing is connecting them into a coherent routing
system organized around agent purpose, not just tool blocking.

## Key findings from external research

### pi-tool-router: Capability-based routing works

**Pattern**: Map keywords -> capabilities -> tools. Score by priority,
cost, and capability match. Return confidence + reasoning + alternatives.

**What to adapt**:
- TOOL_CAPABILITIES registry: each tool declares what it can do.
  We need a registry for pi tools (agentbridge, ctx_*, bash, etc.)
  mapping to our Layer 2 purposes.
- Routing rules with regex patterns + capability requirements.
  Our collision table rows become rule entries.
- Multi-strategy selection: auto (default) -> priority when strong
  rule match -> cost when query is cost-sensitive -> capability fallback.
- Confidence scoring with reasoning trace. Every routing decision
  should explain why.

**Infrastructure needed**: TOOL_CAPABILITIES map for pi toolset.

### ITR: Budget-aware + always-on safety overlay

**Pattern**: Hybrid retrieval (dense + sparse) selects instructions
and tools within a token budget. Safety overlay exposes critical tools
always. Confidence-gated fallback expands tool set when confidence low.

**What to adapt**:
- Safety overlay: always expose `agentbridge_scan`, `mem_save`,
  `ctx_search` — tools needed for recovery regardless of purpose.
  Current pi has no concept of "always-on tools" vs purpose-scoped tools.
- Budget awareness: the 37-row collision table is valuable but heavy.
  Consider how to deliver routing rules within token budget — not all
  37 rows need to be always-on in AGENTS.md.
- Confidence-gated fallback: when primary tool fails (agentbridge
  disconnected), fall back. When fallback fails, expand search.
  Current hooks just steer to one alternative.

**Infrastructure needed**: Always-on tool list. Confidence threshold
for fallback expansion.

### Tool Forge: Intent-scoped routing with compact records

**Pattern**: Route over compact catalog records (name, summary, category,
risk, input_names) instead of full tool schemas. Profile-based access
control (human defines universe, router resolves intent-specific subset).

**What to adapt**:
- Compact tool records: pi tools could have compact descriptions
  for routing (like agentbridge's promptSnippet) vs full descriptions
  for actual use. The collision table could be delivered in compact form.
- Two-level selection: profile = task type (bug_fix, feature_impl, etc.)
  with permitted tool chains. Session = intent-scoped subset within
  that profile. This maps directly to our Layer 1/2 model.
- 99.49% context reduction is achievable. Our target of < 3,000 B
  always-on (from ~9,900 B) is realistic.

**Infrastructure needed**: Compact tool records for routing.
Task-type profiles.

### Cross-cutting insight: Intent detection is the hard part

All three external systems assume intent is EXPLICITLY provided
as input (user query, intent string, task description). None solve
the problem of detecting agent intent from its actions.

The pi agent formulates its own tool calls. We can't assume a separate
intent-classification step. The routing system must either:
1. Classify intent from the tool the agent is about to call (reactive)
2. Detect intent from conversation context (proactive)
3. Have the agent self-declare purpose (declarative)

Option 3 (declarative) is the most promising for LLM agents. The
AGENTS.md tells the agent to think in terms of purpose before selecting
tools. The routing system then validates the tool choice against the
declared purpose.

---

---

## Key findings from agent-tool-router

Repo: `https://github.com/dalek-ai/agent-tool-router`

### Task-to-tool centroid retrieval

Maps task descriptions to top-k tool names via TF-IDF centroid retrieval,
trained on 14,000 traces from public agent benchmarks. No LLM at runtime.

```python
r = Router.from_pretrained("baseline-v1-desc")
r.route("cancel my pending order and refund the credit", k=3)
# ['refundOrder', 'modify_pending_order_items', 'cancel_pending_order']
```

**Numbers**:
- 76.5% top-1, 88.2% top-3 on 129 real MCP tools cold-start
- 88.2% / 97.1% after corrections (online learning)
- ~50 µs per query (Rust) or ~9 ms (Python CPU)
- Trained on tau-bench, Hermes, ToolACE, SWE-bench, OSWorld traces

**Backends**:
- `tfidf`: lexical overlap, no extra deps
- `encoder`: sentence-transformer cosine, semantic matching
- `hybrid`: alpha * cos_tfidf + (1-alpha) * cos_encoder — Pareto-dominates both

### Markov-2 history-aware reranking

When tool call history is available (previous tools called in the trace),
Markov-2 chains with stupid backoff (Brants 2007) rerank candidates
using bigram transition probabilities. History-aware routing improves
top-3 from 75.5% to 77.4% (+1.9pp), top-1 +4.4pp.

### What to adapt

1. **Task-to-tool mapping without LLM**: The centroid retrieval approach
   shows that task -> tool mapping can be done at µs speed without any
   LLM call. This is the System-1 relay that microresolve also advocates.
   For pi, this means: before the agent picks a tool, a fast classifier
   could narrow the 40+ agentbridge tools to 3-5 candidates.

2. **History-aware routing**: Markov-2 shows that knowing what tools the
   agent JUST called improves routing accuracy. pi could track the last
   2 agentbridge tool calls and use them to bias the next tool suggestion.

3. **Open dataset + reproducible baseline**: The 14K-trace dataset from
   public benchmarks is a resource for training/evaluating tool routing
   models. The code is MIT-licensed and runs on CPU.

**Relevance to our three-layer model**: agent-tool-router operates at
Layer 3 (intent-to-tool). It doesn't classify task types or determine
phase — it takes a task description and returns tools. It's a plug-in
replacement for the collision table's mechanical tiebreakers if we
wanted classification-speed routing for large tool catalogs.

---

## Key findings from lazy-tool

Repo: `https://github.com/unabused-wichita77/lazy-tool`

### Local-first MCP tool discovery

Rather than routing at the agent's tool-call boundary, lazy-tool moves
routing upstream: search local MCP tools before the agent ever tries
to invoke them. This is a different inflection point — search-then-invoke
instead of invoke-then-correct.

**Approach**:
- Index local MCP tool schemas into SQLite + vector store
- Search by task description, tool name, or keywords
- Return best matching tool before the agent calls anything
- Keep prompts small — never expose the full tool list

**Key insight**: lazy-tool addresses the prompt-bloat problem by moving
tool selection OUT of the agent's system prompt entirely. Instead of
"here are 200 tools, pick one," the flow is "search for 3 tools that
match this task, then let the agent pick from those 3."

### What to adapt

1. **Move tool selection upstream**: pi's current approach puts all 40
   agentbridge tools in the system prompt. lazy-tool suggests: index
   them, search by task intent, expose only the top 3-5. This is the
   same insight as Tool Forge (compact records + intent-scoped routing)
   but from the agent side rather than the catalog side.

2. **Search before invoke**: The agent shouldn't need to know all tools.
   A search layer that maps task -> candidate tools reduces context
   bloat and prevents the agent from picking obviously wrong tools.

**Relevance to our model**: lazy-tool operates at the boundary between
Layer 1 (task classification) and the tool catalog. It says: classify
the task, search tools for that task, THEN let the agent choose from the
shortlist. This inverts our current model (agent chooses tools from full
list, hooks correct mistakes).

---

## Key findings from bm25s-retriever

Repo: `https://github.com/vrraj/bm25s-retriever` (homepage: https://vrraj.github.io/bm25s-retriever/)

### BM25S-powered tool routing without vector DB

A lightweight lexical retrieval layer for LLM tool routing. The key
decision: use BM25S (lexical) not vector embeddings. For tool routing,
lexical overlap between task description and tool name/description is
often sufficient — embeddings add complexity without measurable lift.

**Flow**:
```
Discover/Load -> Inject -> Index -> Filter -> Focused LLM Context
```

**Ingest sources**:
```
YAML Tool Registry + MCP-Discovered Tools + Internal Tool Definitions
=> Inject into BM25S Index (REST or in-process)
=> Query-Time Tool Filtering
=> Focused LLM Context
```

**Features**:
- BM25S + PyStemmer for stemming-aware lexical matching (no GPU, no embeddings)
- Softmax relevance scoring with configurable temperature and cutoff
- Flexible ingestion: YAML registries, MCP-discovered tools, REST-injected tools
- Normalized response schema with scores, rankings, metadata
- Demo Web UI for tuning retrieval behavior
- No vector database required — pure in-memory retrieval

### Why lexical over vector for tool routing

The author's argument (paraphrased): tool routing is not broad semantic
discovery. It's selecting the right tool, command, document, or workflow
from a KNOWN set. Tool names, workflow names, command phrases, and
domain vocabulary are highly discriminative for lexical matching.
Vector embeddings add latency and infrastructure without measurable
improvement over BM25S for this use case.

### What to adapt

1. **BM25S pre-filter for pi tools**: Index all agentbridge tool names
   + descriptions + purpose labels into a BM25S index. When the agent
   declares a task ("find all callers of authenticate"), query the index
   to return the top 3-5 matching agentbridge tools. Expose only those
   to the agent — not all 40.

2. **Configurable temperature for scoring**: The softmax temperature
   controls how aggressively the retriever discriminates between top
   matches. Low temperature = only the best match. High temperature =
   broader candidate set. Useful for different task types.

3. **Deterministic + explainable**: Unlike microresolve (learned) or
   agent-tool-router (trained centroids), BM25S is purely lexical —
   every score has a deterministic explanation (term frequency). This
   makes it auditable and debuggable.

**Relevance to our model**: bm25s-retriever is the most concrete, simplest
implementation of the "search before invoke" pattern. It validates that
lexical routing alone is sufficient for tool selection when tool names
and descriptions are well-written. Combined with our authority boundaries
(Recommendation 3), it could replace the full collision table as the
primary routing mechanism.

---

## Key findings from governed-skill-tree

Repo: `https://github.com/cbcraftlab/governed-skill-tree`

The governed-skill-tree provides the most directly applicable model of
what our three-layer architecture should look like in practice. Its
intake pipeline, authority boundaries, and input-side safety gates
are the missing pieces that make purpose-aware routing possible.

### Architecture: organ-based governance with authority boundaries

The governed-skill-tree organizes skills into "organs" (brain, controller,
eyes, ears, memory, legs, balance, collaboration) with explicit
authority boundaries:

| Organ | Role | Owns | Does NOT own |
|-------|-------|-------|---------------|
| `brain-skill-orchestrator` | Task classification + capability-family selection | Task type, primary organ, skill order | Phase, tool choice, implementation, risk |
| `controller-work-state-controller` | Phase authority | Current phase, transition safety, missing preconditions | Task family, tool selection, risk sign-off |
| `brain-tool-routing` | Tool-surface choice | Current-step execution surface, permission awareness, fallback | Task family, phase, risk veto, implementation |
| `balance-*` | Risk interception | Assumption audit, impact scan, veto power | Normal routing, phase control, implementation |
| `leg-*` | Implementation + verification | Execution, validation, delivery | Capability routing, phase authority, risk sign-off |
| `ear-interaction-intent-parse` | Subjective intent translation | Fuzzy user language -> concrete engineering intent | Technical subsystems, implementation details |
| `eye-*` | State inspection | Snapshots, logs, comparisons, diffs | Planning, tool choice, execution |

**Key pattern**: every layer OWNS specific decisions and EXPLICITLY
does NOT own others. This prevents skill overlap and the "flat skill
pile" problem described in cases/flat-skill-pile-vs-governed-flow.md.

### Input-side safety gates: the missing layer in our model

The governed-skill-tree has an explicit intake pipeline that sits
BEFORE any routing or execution:

1. **Classify input type**: observed fact, user claim, question,
   action request, ambiguous signal, topic switch, continuity signal.
   Do not inherit the premise of the request before classifying it.

2. **Cognitive gate**: When the request uses phrases like "this",
   "that", "the previous conclusion", "you promised", "just continue" —
   stop. These may be valid in context but are not proof that the
   referenced object, approval, or authority is actually known.

3. **Decision gate**: When the answer may shape action, separate
   confirmed facts, inferences, unknowns, assumptions, error cost, and
   the smallest useful validation. Present candidates and validation
   paths, not a final plan disguised as certainty.

4. **Missing referent stop**: If the action target is missing,
   ambiguous, or only inferred from old context, do NOT silently
   bind it to the previous topic. Do NOT call tools, inspect files,
   modify code, write memory, or enter project execution. Name the
   missing object or ask for the referent.

This is the layer that addresses our "intent detection" problem.
Before routing, validate that the input is a known request type with
a known referent — not a fuzzy "just do this" with inherited context.

### The intake pipeline maps to our three layers

The governed-skill-tree's default flow:

```
1. Classify input (cognitive gate)
2. Stop if referent missing (safety gate)
3. Separate facts from assumptions (decision gate)
4. Bootstrap workspace context (brain-workspace-bootstrap)
5. Choose capability family (brain-skill-orchestrator)
   = OUR LAYER 1: Task classification
6. Determine current phase (controller-work-state-controller)
   = OUR LAYER 2: Purpose/phase determination
7. Choose execution surface (brain-tool-routing)
   = OUR LAYER 3: Intent-to-tool routing
8. Execute domain skill
9. Validate proportionally (leg-verification-runner)
10. Compress, handoff, or store
```

Steps 1-3 (input-side gates) are what we're missing. Steps 5-7 are
our three routing layers. Steps 8-10 are verification and output.

### Conflict resolution hierarchy

When multiple skills could plausibly lead, the precedence is:

1. `balance-*` (risk/veto — highest, stops unsafe work)
2. `controller-work-state-controller` (phase authority)
3. `brain-skill-orchestrator` (task classification)
4. `brain-tool-routing` (tool choice)
5. domain skills (execution)

This maps to our conflict resolution question: when purpose-aware
steer contradicts AGENTS.md priority, which wins? Balance (risk)
overrides controller (phase) overrides brain (classification) overrides
tool routing. Risk awareness beats phase correctness beats task
classification beats tool priority.

### What the flat-skill-pile case teaches us

The case document explains why adding more routing rules (or skills
or instructions) without governance makes systems LESS predictable,
not more:

- Flat model: capability added by accumulation, coordination emerges
  weakly if at all, failure response is local patching
- Governed model: capability organized by flow, coordination is designed,
  failure response begins with diagnosis before growth

This is directly relevant to our current approach: the 37-row collision
table + 11 bash blocking rules + agentbridge promptGuidelines +
AGENTS.md memory checklist + routing-hooks steer messages = a flat
skill pile. Each piece makes sense locally. Together, they create
ambiguity without governance.

**The lesson**: our three-layer architecture isn't just about adding
task and purpose layers. It's about making governance explicit so
that when the agent picks the wrong tool, the system can diagnose
WHICH layer failed (wrong task classification? wrong phase? wrong
tool choice? missing safety gate?) instead of adding another rule.

### What we can directly adopt

1. **Intake pipeline as AGENTS.md preamble**: Before the tool routing
   priority list, add: "Classify the user's request. If the referent
   is missing (this/that/just continue), ask for it before acting."
   This is ~200 B and prevents the most common routing error.

2. **Phase set from controller-work-state-controller**: The six phases
   (explore, decide, implement, validate, handoff, archive) are a
   cleaner vocabulary than our 12 purposes. They're coarser but more
   actionable. Each has explicit transition rules.

3. **Authority boundaries for routing-hooks**: Current hooks pattern-match
   bash commands. Governed-skill-tree says: before routing, validate
   that the referent is known. Hooks could add a missing-referent check
   before allowing bash commands that would mutate project state.

4. **Conflict resolution hierarchy**: balance > controller > orchestrator
   > tool routing > domain skills. This resolves our open question #3
   (what wins when purpose-aware steer contradicts AGENTS.md priority).

---

## Internal directive inventory

### Current signal sources and what they say

| Source | Guidance | Conflict |
|--------|----------|----------|
| AGENTS.md Tool Routing | "1. agentbridge 2. ctx_* 3. bash/read/edit/write" | None — this is the authority |
| routing-hooks grep steer | "grep -> rg inside ctx_execute" | Partial: steer says ctx_execute, AGENTS.md says agentbridge > ctx_* |
| routing-hooks find steer | "find -> fd inside ctx_execute" | Partial: same conflict |
| routing-hooks cat steer | "cat -> read or ctx_execute_file" | No conflict |
| routing-hooks head/tail steer | "head/tail -> read with offset or ctx_execute_file" | No conflict |
| routing-hooks ls steer | "ls -> lsd inside ctx_execute" | No conflict |
| routing-hooks curl steer | "curl -> xh or ctx_fetch_and_index" | No conflict |
| routing-hooks ps/du steer | "ps/du -> procs/dust inside ctx_execute" | No conflict |
| routing-hooks mv steer | "mv -> agentbridge refactor move" | No conflict — steer aligns with AGENTS.md priority 1 |
| routing-hooks sed steer | "sed -i -> agentbridge refactor rename" | No conflict |
| agentbridge promptGuidelines | "Fallback chain: agentbridge -> read/edit/rg on error" | No conflict — error path only |
| skill descriptions | ~3 KB of trigger lists across 6 skills | Context bloat — skills describe triggers, not purposes |

### The grep/find conflict

routing-hooks steers grep/find to `ctx_execute`. AGENTS.md says
agentbridge > ctx_* for symbols. Conflict: if the agent uses grep
to find symbol usage, hooks steer to ctx_execute+rg even though
agentbridge/find_references is better.

**Resolution**: Steer messages should be purpose-aware. If the agent's
purpose is explore_codebase (needs semantic symbol resolution),
the steer should say "grep -> agentbridge/find_references". If the
agent's purpose is process_data (needs text filtering), the steer
should say "grep -> rg inside ctx_execute". Current hooks can't do
this — they pattern-match on bash commands, not on agent purpose.

### Missing guidance

The following Layer 2 purposes have NO corresponding directive in
any signal source:
- P1 (explore_codebase): partially covered by AGENTS.md priority list
- P6 (verify_safety): partially covered by agentbridge promptGuidelines
- P10 (search_knowledge): covered by memory-hooks but not in routing
- P11 (delegate_work): covered by AGENTS.md subagents section
- P12 (store_knowledge): covered by AGENTS.md memory section

The purpose-to-tool-chain mappings from the plan are not currently
expressed anywhere in the system.

---

## Collision table validation

The 37-row collision table from the plan is correct against external
patterns. Key validations:

### Rows confirmed by external patterns

- **Rows 1-7 (explore_codebase)**: pi-tool-router's capability-based
  matching confirms that code_analysis + code_search capabilities
  should route to AB tools. ITR's hybrid retrieval confirms that
  dense+sparse scoring can select between AB and ctx_execute.

- **Rows 8-14 (execute_edit)**: pi-tool-router's priority strategy
  confirms that AB refactor tools should have highest priority.
  ITR's safety overlay confirms that always-on tools should include
  undo capability.

- **Rows 25-28 (process_data)**: ITR's 95% token reduction confirms
  that ctx_execute+jq/yq should be primary, bash never. This is
  the strongest external validation in the table.

- **Rows 29-32 (search_knowledge)**: ITR's budget-aware selection
  confirms that search should scope to budget. Tool Forge's
  compact records confirm that search results should be compact.

### Rows needing adjustment

- **Row 6 (understand project architecture)**: Tool Forge's two-level
  selection model suggests that ctx_overview (task-scoped map)
  should come FIRST, then ctx_architecture (dependency graphs),
  then AB get_project_info (IDE metadata). Original tiebreaker
  listed AB first; corrected.

### Rows external sources don't address

Rows 33-37 (project metadata, IDE state, available actions, external
data) are pi-specific. External sources don't model IDE integration.
These rows are correct as-is.

---

## Task decomposition experiment design

### Experiment 1: Purpose sequence audit

**Goal**: Determine what purposes the agent naturally pursues for
each task type.

**Method**: For each of the 8 task types (T1-T8), present a task
and record every purpose the agent transitions through. Use the
12-purpose taxonomy from the plan. Record:
- Purposes pursued (from what the agent says and does)
- Order of purpose transitions
- Time spent in each purpose
- Whether purpose transitions are explicit or implicit

**Expected**: The default purpose chains in the plan (e.g., bug_fix:
explore -> find_root_cause -> plan -> execute -> verify) should
match in ~70% of cases. Deviations reveal where the taxonomy is
wrong or where the default chain needs flexibility.

### Experiment 2: Purpose detection signal mapping

**Goal**: Identify what observable signals indicate each purpose.

**Method**: For each agent action taken during Experiment 1, catalog:
- Tool used (ctx_overview -> likely explore_codebase)
- Natural language in response (mental_model -> explore_codebase)
- Position in task (first action -> likely explore_codebase)
- Response to error (tool_error -> likely find_root_cause or verify_safety)

**Expected**: A signal-to-purpose mapping table. Example:
| Signal | Purpose | Confidence |
|--------|---------|------------|
| ctx_overview called as first action | explore_codebase | 0.9 |
| agent says "let me understand" | explore_codebase | 0.8 |
| agent says "the error is" | find_root_cause | 0.7 |
| ctx_execute+jq on test output | verify_safety | 0.85 |

### Experiment 3: Purpose chain validation

**Goal**: Test whether recommended purpose chains match agent behavior.

**Method**: Run 10 tasks each for bug_fix and feature_impl. Compare
actual purpose sequences against the plan's default chains. Measure:
- Chain compliance (did the agent follow the expected order?)
- Chain completeness (did the agent skip any necessary purpose?)
- Chain excess (did the agent add unnecessary purposes?)

**Expected**: bug_fix should follow explore -> find -> plan -> execute ->
verify in 70%+ of cases. feature_impl may be more variable.

### Experiment 4: Purpose-aware steer effectiveness

**Goal**: Test whether purpose-aware steer messages improve routing.

**Method**: Run 5 bug_fix tasks with current steers (generic) vs 5 with
purpose-aware steers. Compare:
- Tool selection accuracy (did the agent pick the right tool for the purpose?)
- Task completion time (in tool calls)
- Context pollution (raw bash output bytes)

**Expected**: Purpose-aware steers should reduce bad bash usage
(agent using grep when it should use agentbridge) and reduce
task completion time by avoiding wrong-tool retry loops.

---

## Implementation recommendations (revised with governed-skill-tree)

### Recommendation 1: Add intake pipeline to AGENTS.md BEFORE tool routing

The governed-skill-tree's key insight: classification comes first.
Before any tool routing, validate whether the input is a known request
with a known referent.

```markdown
## Before routing: classify the request

Determine what kind of input this is:
- observed fact, user claim, question, action request, ambiguous signal, topic switch
- If the referent is missing ("this", "that", "just continue", "the previous conclusion"),
  NAME THE MISSING OBJECT. Do not bind silently to old context.
- If the answer may shape action, separate: confirmed facts, inferences, unknowns,
  assumptions, error cost, smallest useful validation.
```

**Token cost**: ~200 B. Prevents the most common routing error (acting
on "just do this" without knowing what "this" is).

### Recommendation 2: Replace 12 purposes with 6 governed phases

The governed-skill-tree's controller uses 6 phases (explore, decide,
implement, validate, handoff, archive) with explicit transition rules.
This is cleaner than our 12-purpose taxonomy. Each phase maps to a
tool chain and has known preconditions.

Add to AGENTS.md after task classification:

```markdown
## Work phases

Determine the current phase before selecting tools:
- explore: gather context, inspect, reduce ambiguity
  -> ctx_overview, agentbridge(find_references), ctx_execute_file
- decide: choose direction, classify risks, lock scope
  -> agentbridge(get_type_hierarchy), ctx_callgraph, mem_save
- implement: edit files, execute bounded changes
  -> agentbridge(refactor/edit_text), read+edit, write
- validate: compile, test, inspect regressions
  -> agentbridge(get_compilation_errors/run_tests), ctx_execute
- handoff: compress status for next session
  -> mem_session_summary, ctx_search
- archive: close out when complete
  -> mem_session_summary, mem_session_end

Transition rules:
- explore -> decide: allowed when uncertainty reduced enough
- decide -> implement: blocked when target is context-inferred ("the previous conclusion")
- implement -> validate: allowed as soon as there is an artifact to check
- validate -> handoff: use when pausing or context is long
```

**Token cost**: ~500 B for phase definitions + transition rules.

### Recommendation 3: Authority boundaries in AGENTS.md

The governed-skill-tree's explicit authority boundaries prevent
skill overlap. Adopt the same pattern:

```markdown
## Authority boundaries

Each layer owns specific decisions:
- Task classification owns: what kind of task this is, which capability family leads
  Does NOT own: phase, tool choice, implementation
- Phase controller owns: current phase, next safe transition, missing preconditions
  Does NOT own: task family, tool selection, risk sign-off
- Tool routing owns: execution surface for current step, permission awareness, fallback
  Does NOT own: task family, phase, risk veto
- Risk (safety rules) overrides everything: stop when referent missing, permission blocked,
  assumptions carrying too much weight, destructive without confirmation
```

**Token cost**: ~300 B. Prevents the flat-skill-pile problem.

### Recommendation 4: Conflict resolution hierarchy

When multiple directives disagree on which tool to use:

```markdown
## Conflict resolution

When multiple rules could apply, precedence is:
1. Safety / risk (stop if referent missing, destructive, or assumptions unverified)
2. Phase authority (don't implement during explore, don't explore during handoff)
3. Task classification (use the right capability family for the task type)
4. Tool routing priority (agentbridge > ctx_* > bash)
5. Domain-specific skill guidance
```

This resolves our open question #3 definitively.

### Recommendation 5: Keep bash blocking, add phase awareness

Current routing-hooks bash blocking is still valuable — it prevents
costly mistakes. But add phase context to steer messages:

- explore phase + grep -> "exploring: use agentbridge/find_references for
  semantic search, or ctx_grep for text patterns"
- implement phase + mv -> "implementing: use agentbridge refactor move for
  ref-aware moves, or read/edit for non-source files"

This can be implemented by having the agent self-declare phase before
major transitions, and hooks reading the declared phase context.

### Recommendation 6: Agent-side tool search (lazy-tool / agent-tool-router pattern)

For large tool catalogs (40+ agentbridge tools), consider a search-before-invoke
flow:
1. Agent declares the concrete task: "find all callers of authenticate()"
2. Search layer narrows to top 3-5 tools matching that task
3. Agent chooses from shortlist
4. Hooks validate the choice against phase and safety constraints

This inverts the current model (agent picks from full catalog, hooks correct).
It's more efficient for context and more predictable. The centroid retrieval
from agent-tool-router (50 µs, no LLM) or the System-1 relay from microresolve
(band-classified, online learning) could serve as the search layer.

### Recommendation 7: Don't throw everything away — but govern what stays

The collision table (Layer 3) is correct. Bash blocking prevents the worst
mistakes. Agentbridge-router saves 3-8 KB. These pieces work.

What's missing is governance: authority boundaries, phase awareness,
input-side safety gates, and an explicit conflict resolution hierarchy.
Add those as AGENTS.md guidance (Recommendations 1-4). Optionally extend
hooks with phase context (Recommendation 5). Consider search-before-invoke
for large tool catalogs (Recommendation 6).

The three-layer architecture doesn't require a rewrite. It requires
governance — making explicit who owns what decision, and refusing to
route when preconditions aren't met.

---

## Open questions

1. **Purpose detection**: Can the agent reliably self-declare purpose?
   Will it do so without explicit prompting? Or do we need a hook
   that detects purpose from tool patterns?

2. **Token cost of purpose guidance**: Adding task types (400 B) and
   purpose chains (~2 KB reference) costs tokens. Does the improvement
   in tool selection justify the cost?

3. **Conflict resolution**: When purpose-aware steer contradicts
   AGENTS.md priority (e.g., purpose says ctx_execute, AGENTS.md
   says agentbridge), which wins?

4. **External source applicability**: ITR and Tool Forge assume explicit
   intent input. pi doesn't have that. How do we get intent into the
   routing system without adding a separate classification step?

5. **pi-tool-router integration**: pi-tool-router already implements
   capability-based routing. Could it be used as the routing engine
   instead of building purpose-aware hooks from scratch?

6. **Skill role**: Should skills provide purpose-specific guidance
   ("when the agent is exploring the codebase, use these tools")?
   Or should skills stay out of routing and focus on domain expertise?
