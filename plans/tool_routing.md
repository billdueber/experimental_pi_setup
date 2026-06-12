# Tool Routing Strategy

_Optimized for token cost — minimize context bytes, prefer structured output._

---

## Principles

1. **Sandbox first** — `ctx_execute` / `ctx_execute_file` are the default for ALL data processing. Only `console.log()` output enters context.
2. **Semantic over textual** — AgentBridge tools (44 enabled) replace grep+read cycles for code understanding. One structured MCP call instead of 2-3 raw calls.
3. **Index once, search many** — `ctx_index` + `ctx_search` for any reference material used more than once. `ctx_fetch_and_index` for web content.
4. **Subagent for expensive work** — Tasks producing > 5 KB of output, touching 3+ files, or requiring parallel recon should auto-delegate to a subagent. Only the summary enters main context.
5. **jq / yq for structured data** — All JSON/YAML processing (filter, shape, transform) uses `jq` or `yq` inside `ctx_execute`. Never parse JSON/YAML with bash text manipulation or raw `read`.
6. **Free model degrade-detect** — Free models get a fallback chain. If output cuts off mid-response or errors, fall through to ultra-cheap paid models.

---

## JSON / YAML Processing

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `ctx_execute` + `jq` | Structured, sandboxed, one-liner queries. All jq filters produce compact output |
| **BEST** | `ctx_execute` + `yq` | Same as jq but for YAML. Converts to JSON if needed |
| **FALLBACK** | `ctx_execute_file` + `JSON.parse` | For file-bound JSON when jq isn't expressive enough |
| **AVOID** | `bash jq` | Raw shell jq outputs full JSON into context. Use inside ctx_execute instead |
| **AVOID** | `bash grep` + `sed` on JSON | Brittle, error-prone, unstructured |
| **AVOID** | `read` then manual parse | Full file bytes enter context |

_Rationale:_ jq produces minimal, precise output. Wrapping it in ctx_execute keeps raw data out of context.

**jq idioms inside ctx_execute:**
```javascript
// JS wrapper — pipe jq output, extract only what's needed
const raw = require('child_process').execSync('cat data.json | jq ".items[] | {id, name}"', {encoding:'utf8'});
const items = JSON.parse(raw);
console.log(JSON.stringify(items, null, 2));
```

```shell
# Shell — summarize in jq itself
jq -r '.data | group_by(.category) | map({category: .[0].category, count: length}) | .[] | "\(.category): \(.count)"' data.json
```

**yq idioms:**
```shell
# Convert YAML to JSON, pipe through jq
yq eval -o=json config.yaml | jq '.services | keys'
```

---

## ACP Mode Detection (Question Tool)

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | If `IS_ACP=true` env var: numbered text options | Explicit env var, most reliable signal |
| **BEST** | If `ask_user_question` tool available: use it | Structured input with options, multi-select, previews |
| **FALLBACK** | If `npm_lifecycle_script === "pi-acp"` or `PATH` has `acp-agents` or JetBrains bundle ID: numbered text options | Secondary heuristic signals |
| **AVOID** | Inline questions in non-ACP mode | Model may continue without a decision |

**Detection chain (in acp-question extension):**
1. `process.env.IS_ACP === "true"` — primary signal
2. `process.env.npm_lifecycle_script === "pi-acp"` — legacy pi-acp signal
3. `process.env.PATH?.includes("acp-agents")` — JetBrains ACP agents
4. `process.env.__CFBundleIdentifier?.includes("jetbrains")` — JetBrains on macOS

---

## Read a file

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `read` with `offset`/`limit` | Targeted lines only — min context bytes |
| **FALLBACK** | `ctx_execute_file` | Analyze without raw bytes entering context |
| **AVOID** | AgentBridge `read_file` | MCP overhead for a simple read |
| **AVOID** | `bash cat` | Unstructured, full content enters context |

_Rationale:_ `read` is the lightest path for exact content. `ctx_execute_file` is for _analysis_ (count lines, find patterns) where you don't need the raw text.

---

## Search for text in project

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `ctx_execute` + `rg` | Sandboxed, structured JSON output, only summary enters context |
| **FALLBACK** | AgentBridge `search_text` | Semantic when IntelliJ is open |
| **FALLBACK** | AgentBridge `search_symbols` | For symbol names only |
| **AVOID** | `bash grep` | Unstructured, expensive for large results |

_Rationale:_ `rg` inside `ctx_execute` filters and aggregates project data. The sandbox keeps all raw output out of context.

---

## Find symbols / references

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `find_references` | Semantic — finds through renames/imports, structured output |
| **BEST** | AgentBridge `search_symbols` | Find definitions by name |
| **BEST** | AgentBridge `go_to_declaration` | Navigate to symbol definition |
| **FALLBACK** | `ctx_execute` + `rg` + regex | Text search when IntelliJ is closed |
| **AVOID** | `bash grep` + `read` cycle | 2+ calls vs 1 AgentBridge call |

_Rationale:_ AgentBridge wins here because semantic reference resolution cannot be done purely by regex. One MCP call replaces a grep+read cycle (2 calls, many context bytes).

---

## Understand code structure

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `get_type_hierarchy` | Full inheritance chain in one call |
| **BEST** | AgentBridge `get_call_hierarchy` | Caller/callee relationships |
| **BEST** | AgentBridge `find_implementations` | Interface/abstract resolution |
| **BEST** | AgentBridge `get_class_outline` | Method/field listing |
| **BEST** | AgentBridge `get_symbol_info` | Detailed symbol metadata |
| **BEST** | AgentBridge `get_documentation` | Structured docstrings |
| **FALLBACK** | `ctx_execute` + `rg` for patterns | Limited — regex can't do semantic hierarchies |
| **AVOID** | Full-file reads to understand structure | Thousands of tokens for what one AgentBridge call returns in ~500 B |

---

## List files / navigate project

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `ctx_execute` + `fd` | Fast, structured, sandboxed |
| **BEST** | AgentBridge `list_project_files` | IDE-aware file listing with source roots |
| **BEST** | AgentBridge `find_file` | Filename search with wildcard/camelCase |
| **FALLBACK** | `ctx_execute` + `lsd --json` | Structured directory listing |
| **AVOID** | `bash ls` / `bash find` | Unstructured output |

---

## Get active file / open editors

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `get_active_file` | Only way to know user's cursor position |
| **BEST** | AgentBridge `get_open_editors` | Full list of open editor tabs |

_Rationale:_ This information only exists inside the IDE. AgentBridge is required.

---

## Edit a file

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `read` (target lines) + `edit` (exact match) | Targeted read, precise replacement |
| **BETTER** | AgentBridge `show_diff` first | Preview before applying |
| **FALLBACK** | AgentBridge `edit_text` | Surgical find-and-replace via IntelliJ |
| **FALLBACK** | AgentBridge `apply_action` | IDE quick-fix/intention invocation |
| **AVOID** | `bash sed -i` | No undo, error-prone |

---

## Refactor (rename, move, extract)

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `refactor` | Safe atomic rename across all references |
| **BEST** | AgentBridge `rename_file` / `move_file` | IDE tracks all usages |
| **BEST** | AgentBridge `replace_symbol_body` | Replace method body without touch typing |
| **BEST** | AgentBridge `insert_before_symbol` / `insert_after_symbol` | Position-relative insertion |
| **AVOID** | `bash sed` + file writes | Breaks references, no undo |

---

## Format / optimize imports

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `format_code` | Uses IDE code style config |
| **BEST** | AgentBridge `optimize_imports` | Fixes all missing imports at once |
| **AVOID** | Manual editing | Formatting issues cause edit match failures |

---

## Fetch web content

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `ctx_fetch_and_index` | Auto-indexed, never enters context raw. Built-in TTL cache skips re-fetch within 24h |
| **FALLBACK** | `ctx_execute` + `xh --json` | Structured HTTP, sandboxed |
| **AVOID** | `bash curl` | Unstructured, raw output in context |

---

## Make HTTP API calls

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `ctx_execute` + `xh --json` | Structured, sandboxed |
| **FALLBACK** | `bash curl --silent` | Only when xh is unavailable |

---

## Check build / compile errors

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `get_compilation_errors` | Faster than full build, structured |
| **FALLBACK** | AgentBridge `build_project` | Full build when needed |
| **FALLBACK** | `ctx_execute` + `bash` build command | Sandboxed |

---

## Run tests

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `run_tests` | IDE test runner with structured output |
| **FALLBACK** | `ctx_execute` + test CLI | Sandboxed, only results enter context |
| **AVOID** | Raw `bash` test runner | Unstructured output |

---

## Get project info / dependencies

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | AgentBridge `get_project_info` | IDE project metadata in one call |
| **BEST** | AgentBridge `get_project_modules` | Module structure |
| **BEST** | AgentBridge `get_project_dependencies` | Dependency graph |
| **FALLBACK** | `ctx_execute` + build file parse | Sandboxed |

---

## Ask the user a question

| Priority | Tool | Why |
|----------|------|-----|
| **If `IS_ACP=true`** | Numbered text options (injected via acp-question extension) | `ask_user_question` tool unavailable in ACP; env var is primary signal |
| **If `ask_user_question` available** | `ask_user_question` tool | Structured input with options, multi-select, previews |
| **ACP fallback** | Heuristic detection (lifecycle script, PATH, bundle ID) | If IS_ACP unset but running under pi-acp |
| **AVOID** | Inline questions | Model may continue without a decision |

---

## Remember / recall decisions

| Priority | Tool | Why |
|----------|------|-----|
| **BEST** | `mem_save` / `mem_search` | Persistent across sessions, structured |
| **BETTER** | `ctx_index` + `ctx_search` | Session-scoped FTS5, full-text search |
| **AVOID** | Relying on conversation memory | Lost on compaction/restart |

---

## Subagent Auto-Routing

### When to spawn a subagent

| Trigger | Subagent type | Model (OpenRouter) | Model (Copilot) | Why |
|---------|---------------|---------------------|------------------|-----|
| Tool output > 5 KB | `scout` or `analyzer` | `deepseek/deepseek-v4-flash` | `copilot/gpt-5.4-nano` | Summarize large output, keep raw bytes out of main context |
| Bounded exploration ("find all X") | `scout` | `poolside/laguna-xs.2:free` (fallback: `mistralai/mistral-small-3.2-24b-instruct`) | `copilot/gpt-5.4-nano` | Free model for pattern-matching; degrade-detect to ultra-cheap |
| Parallel independent searches | `scout` (parallel) | `poolside/laguna-xs.2:free` (fallback: `mistralai/mistral-small-3.2-24b-instruct`) | `copilot/gpt-5.4-nano` | Each scout starts free, degrades independently |
| Multi-file refactoring (3+ files) | `worker` | `deepseek/deepseek-v4-flash` | `copilot/gpt-5.4-mini` or `copilot/gpt-5.4` | Same capability as main — consistent output |
| Code review | `reviewer` | `xiaomi/mimo-v2.5` | `copilot/claude-sonnet-4.6` | Better reasoning for quality judgment |
| Architecture decision | `oracle` | `xiaomi/mimo-v2.5-pro` | `copilot/claude-opus-4.8` or `copilot/gpt-5.5` | Top-tier reasoning for design choices |
| Research (API docs, patterns) | `researcher` | `deepseek/deepseek-v4-flash` | `copilot/gpt-5.4-nano` | Fast, cheap, sufficient |

---

### Free Model Degrade-Detection

Free models (`:free` suffix on OpenRouter) are effectively rate-limited or randomly cut off. Use the following pattern:

```
1. Try free model first (0 cost)
2. If output is truncated mid-response, errors, or hangs: fall through
3. Fallback 1: $0.10/M tok tier (mistral-small-3.2, mimo-v2-flash)
4. Fallback 2: $0.098/$0.196 baseline (deepseek-v4-flash)
```

**Detection signals (any = degrade):**
- Output ends without a complete sentence / code block close
- Response contains `[error]`, `[rate limit]`, `[timeout]`
- Empty response after `:free` model
- Subagent returns with tool-call errors from the free model

**Implementation:**
- The main agent's model choice does not use free models — only subagents do
- Each subagent invocation carries a `model` parameter; on failure, the orchestrator retries with the next tier
- Track which model succeeded/failed in session memory via engram

---

### Model Hierarchy — OpenRouter (primary, pay-as-you-go)

| Tier | Models | Prompt $/1M | Completion $/1M | Cached $/1M | When to use |
|------|--------|:-----------:|:---------------:|:-----------:|-------------|
| Free | `poolside/laguna-xs.2:free` | 0 | 0 | — | Trivial recon, pattern search. Degrade-detect active |
| Free | `poolside/laguna-m.1:free` | 0 | 0 | — | Bounded exploration. Degrade-detect active |
| Free | `nex-agi/nex-n2-pro:free` | 0 | 0 | — | Qwen3.5-based, 17B active. DEGRADE-DETECT ACTIVE |
| Ultra-cheap | `mistralai/mistral-small-3.2-24b-instruct` | $0.075 | $0.20 | — | Floor replacement when free degrades. 128K ctx |
| Ultra-cheap | `xiaomi/mimo-v2-flash` | $0.10 | $0.30 | $0.01 | Text-only MoE (15B active, 309B total). 262K ctx |
| Baseline | `deepseek/deepseek-v4-flash` | $0.098 | $0.196 | $0.02 | Default — most subagent work. 1M ctx. 13B active |
| Baseline | `google/gemini-2.5-flash-lite` | $0.10 | $0.40 | $0.01 | Lightweight reasoning. 1M ctx. Multimodal |
| Budget+ | `xiaomi/mimo-v2.5` | $0.14 | $0.28 | $0.0028 | Pro-level agentic, roughly half Pro cost. Omnimodal. 1M ctx |
| Budget+ | `mistralai/mistral-small-2603` | $0.15 | $0.60 | $0.015 | Mistral Small 4 (119B). Strong reasoning + coding |
| Mid | `deepseek/deepseek-v3.1-terminus` | $0.27 | $0.95 | $0.13 | V3 endpoint, 164K ctx, solid agentic capabilities |
| Mid | `xiaomi/mimo-v2.5-pro` | $0.435 | $0.87 | $0.0036 | Flagship Xiaomi. Top SWE-bench Pro. 1M ctx |
| Mid | `qwen/qwen3.7-plus` | $0.32 | $1.28 | $0.064 | Qwen flagship (agentic score 65.1). 1M ctx |
| High | `minimax/minimax-m3` | ? | ? | — | Top-5 codecat arena. Multimodal (text+image+video). 1M ctx |
| High | `openai/gpt-4.1` | $2.00 | $8.00 | $0.50 | Traditional fallback. 1M ctx. Cached input discount |

> Note: MiniMax M3 pricing was not available from OpenRouter API at time of writing. Check `openrouter.ai/api/v1/models` for current rates.

---

### Model Hierarchy — GitHub Copilot (employer-paid credits)

GitHub Copilot uses AI credits (1 credit = $0.01 USD). All prices below are per 1 million tokens.
Use these models when `defaultProvider: "copilot"` in settings. These are paid by your employer's Copilot plan — use judiciously for quality work, reserve premium tiers for subagents.

| Tier | Models | Input $/1M | Output $/1M | Status | When to use |
|------|--------|:----------:|:-----------:|:------:|-------------|
| Ultra-cheap | `copilot/gpt-5.4-nano` | $0.20 | $1.25 | GA | Cheapest Copilot model. Scouts, file listing, pattern search |
| Ultra-cheap | `copilot/gpt-5-mini` | $0.25 | $2.00 | GA | Lightweight, fast. Simple reasoning tasks |
| Cheap | `copilot/gemini-3-flash` | $0.50 | $3.00 | Preview | Google's latest flash. Cheap but preview status |
| Cheap | `copilot/gpt-5.4-mini` | $0.75 | $4.50 | GA | Mid lightweight. Code generation, test writing |
| Cheap | `copilot/claude-haiku-4.5` | $1.00 | $5.00 | GA | Anthropic budget model. Good for tool-calling |
| Mid | `copilot/gemini-2.5-pro` | $1.25 | $10.00 | GA | Google flagship. Strong reasoning. Good mid-tier |
| Mid | `copilot/gemini-3.5-flash` | $1.50 | $9.00 | GA | Latest flash from Google. Fast + capable |
| Mid | `copilot/gpt-5.3-codex` | $1.75 | $14.00 | GA | Coding-optimized. Refactoring, complex codegen |
| Mid | `copilot/gemini-3.1-pro` | $2.00 | $12.00 | Preview | Newest Gemini Pro. Very capable, preview status |
| Versatile | `copilot/gpt-5.4` | $2.50 | $15.00 | GA | Default workhorse. Most daily subagent use |
| Versatile | `copilot/claude-sonnet-4.6` | $3.00 | $15.00 | GA | Latest Sonnet. Strong at coding + tool use |
| Premium | `copilot/claude-opus-4.6` | $5.00 | $25.00 | GA | Deep reasoning. Architecture, complex reviews |
| Premium | `copilot/claude-opus-4.8` | $5.00 | $25.00 | GA | Latest Opus. Max capability at Copilot premium pricing |
| Premium | `copilot/gpt-5.5` | $5.00 | $30.00 | GA | OpenAI flagship. Long context tier available |
| Ultra-premium | `copilot/claude-fable-5` | $10.00 | $50.00 | GA | Most capable model on Copilot. Reserve for critical subagent tasks |

**Subagent premium model selection (save credits — use sparingly):**

| Scenario | Recommended Copilot model | Cost (input/output per 1M) | Rationale |
|----------|-------------------------|:--------------------------:|-----------|
| **Everyday subagent** | `copilot/gpt-5.4-mini` or `copilot/gpt-5.4` | $0.75/$4.50 - $2.50/$15.00 | Good quality at reasonable cost |
| **Important review** | `copilot/claude-sonnet-4.6` | $3.00/$15.00 | Latest Sonnet, strong at tool-calling and code review |
| **Architecture / design** | `copilot/claude-opus-4.8` | $5.00/$25.00 | Latest Opus — deep reasoning, max quality |
| **Critical subagent task** | `copilot/claude-opus-4.8` or `copilot/gpt-5.5` | $5/$25 - $5/$30 | Go big when it matters. Use sparingly |
| **Reviewer / oracle subagent** | `copilot/claude-opus-4.8` | $5.00/$25.00 | Oracles get the best model; they run infrequently |

> **Credit-saving strategy**: Prefer OpenRouter models (especially MiMo V2.5 at $0.14/$0.28) for everyday subagent work. Reserve Copilot models for tasks where OpenRouter models underperform — complex codegen (GPT-5.3-Codex), deep reasoning (Opus 4.8). This way, most cost stays on your personal OpenRouter account and Copilot credits are used only when they provide clear quality lift.

---

### SDD Flow Phase Models (settings.json)

The SDD (Specification-Driven Development) flow uses different models per phase:

**Copilot phases** (when `defaultProvider: "copilot"`):
| Phase | Model | Rationale |
|-------|-------|-----------|
| Explore | `copilot/gpt-5-mini` | Cheap exploration, fast |
| Spec | `copilot/gpt-5.4-mini` | Better spec writing |
| Apply | `copilot/gpt-5.3-codex` | Codex-optimized for codegen |
| Verify | `copilot/gpt-5-mini` | Cheap verification |

**OpenRouter phases** (when using OpenRouter directly):
| Phase | Model | Rationale |
|-------|-------|-----------|
| Explore | `deepseek/deepseek-v4-flash` | Fast baseline |
| Spec | `deepseek/deepseek-v4-flash` | Sufficient for spec writing |
| Apply | `xiaomi/mimo-v2.5` | Pro-level agentic code generation |
| Verify | `google/gemini-2.5-flash-lite` | Cheap, fast verification |

---

### When NOT to subagent

| Scenario | Why |
|----------|-----|
| Tight fix-build-fix loop involving same few files | Subagent orchestration overhead + serial task transfer > just doing it in main |
| Complex multi-step reasoning where full decision chain is needed | Subagent can't see predecessor's output — enforced serial requires careful chain design |
| Single file edit | Direct `read` + `edit` is cheaper than subagent overhead |
| Tool call you'd make anyway (`ctx_execute`, `agentbridge_search_symbols`, etc.) | Adding subagent wrappers adds orchestration tokens with no benefit |

---

### Implementation approach

**Phase 1 (declarative — AGENTS.md + routing-hooks steers):**
Add routing rules to AGENTS.md covering all tasks above. Extend routing-hooks to steer more patterns (e.g., jq/yq for JSON/YAML, degrade-detect on free models, IS_ACP env var). This requires no new packages.

**Phase 2 (adaptive — automatic subagent routing via extension):**
Build or configure an auto-routing extension that:
1. Monitors tool output size (via PostToolUse hook)
2. When output > 5 KB, auto-spawns a `scout` subagent to analyze and summarize
3. Returns only the summary to main context
4. For multi-file operations, auto-delegates to `worker`
5. Detects free-model truncation and triggers fallback chain

pi-subagents already provides the `subagent()` tool. pi-boomerang provides autonomous summarization. Either (or both) can serve as the runtime for Phase 2.

**pi-crew** provides `team` with policy-based delegation and routing metadata (`triggers`, `useWhen`, `avoidWhen`, `cost`). Install if you want declarative agent definitions with automatic routing based on task keywords.

**pi-multiagent** provides graph-based multi-agent with authority boundaries. Install if you need strict permission controls on subagents (e.g., scouts get only `allowFilesystemRead`, workers get `allowMutationTools`).

---

## Token Reduction Implementation Plan

### Problem Statement

Agents lose track of routing rules during long sessions. The current approach has too many always-on tokens (AGENTS.md, skill descriptions, injected tables) and too many extension-registered tools that bloat the system prompt. Goal: minimize token footprint at every layer while keeping agents on-track.

### Current Token Budget (template/agent/)

| Component | Bytes | Always-on? | Notes |
|-----------|------:|:----------:|-------|
| `AGENTS.md` | 4,114 | Yes | Routing table, memory rules, subagent rules, safety |
| `routing-hooks` injection | ~1,500 | Post-compaction | Full routing table re-injected on compaction recovery |
| `memory-hooks` injection | ~200 | Yes | Session entry count |
| `skills/agentbridge/SKILL.md` | 3,210 | Yes (description) | Long trigger list in available_skills |
| `skills/saq/SKILL.md` | 855 | Yes (description) | Outside scope |
| `routing-hooks` registered tools | 0 | — | No tools registered |
| `memory-hooks` registered tools | 2 | Yes | `memory-checkpoint`, `memory-status` |
| **Total always-on** | **~9,879** | | AGENTS.md + skill descriptions + tool definitions |

### Target Token Budget

| Component | Target bytes | Savings |
|-----------|-------------:|--------:|
| `AGENTS.md` | ~1,800 | -56% |
| `skills/agentbridge/SKILL.md` | 0 | -100% (removed) |
| `memory-hooks` tools | 1 tool (~300 B def) | -1 registered tool |
| `agentbridge-router` tool | ~800 B def | +1 registered tool (replaces 44 MCP tools in prompt) |
| Post-compaction injection | 0 | -100% (removed) |
| **Total always-on** | **~2,900** | **-71%** |

---

### Component 1: AGENTS.md Rewrite

**Current**: 4,114 bytes. Contains routing tables, memory rules, subagent delegation matrix, free model fallback chains, ACP detection, safety rules, task completion criteria, configuration paths.

**New**: ~1,800 bytes. Principles only. No tables, no examples, no tool call syntax.

**New structure**:

```markdown
## Output
- Docs: GFM + mermaid. Data: YAML.
- ASCII only. No glyphs/emoticons.
- Caveman mode. Ultra-compact. No thinking shown.
- Every tool call: tool name + 3-4 word description.

## Tool Routing

Priority (top-down, silent fallback):
1. `agentbridge` tool — symbols, refs, refactors. Auto-routes to correct IntelliJ project.
2. `ctx_*` (context-mode) — any output you'd read raw. Sandbox first.
3. `bash / read / edit / write` — short commands, editing.

Mandatory:
- Follow `[routing-hooks]` steer messages.
- `edit` MUST follow `read` of target file in same session.
- JSON/YAML: `jq`/`yq` inside `ctx_execute`. Never grep/sed on structured data.

## Memory

engram (persistent SQLite+FTS5). AGENTS.md = rules. engram = decisions/preferences.

Save via `mem_save` IMMEDIATELY after: bug fix, architecture/decision, non-obvious discovery, config change, pattern established, user preference. Use `topic_key` for upserts.

Search: `mem_search` (topic/keyword) -> `mem_context` (recent) -> `mem_get_observation` (full).

Session close: `mem_session_summary` with Goal/Discoveries/Accomplished/Next Steps.
Post-compaction: save summary, then `mem_context` to restore.

## Subagents

Delegate via `subagent`. Multi-file -> worker. Recon -> scout. Review -> reviewer/oracle. Research -> researcher. Single file -> handle direct.

Free model degrade-detect: `:free` models may truncate. Fallback chain in settings.json `free_model_fallback.chain`. Detect: truncated output, rate limits, empty response.

## Safety

No secrets in commits. Confirm destructive ops (`rm -rf`, `git push --force`, `mem_delete`, `ctx_purge`). Test before merge.

## Task Completion

Code: tests pass, no lint errors. Docs: no broken links. Config: valid, no secrets.
```

**Key changes**:
- Removed: Full routing table (14 rows), memory save checklist (6 items), subagent routing matrix, ACP detection details, configuration paths
- Added: `agentbridge` tool reference (single tool replaces 44 MCP tools)
- Kept: Core principles, mandatory rules, search hierarchy, session close protocol

---

### Component 2: routing-hooks Rewrite

**Current**: 10,171 bytes. Bash blocking (11 rules), read-before-edit tracking, AgentBridge availability tracking, AgentBridge hint injection (source reads + source edits), compaction recovery table injection, AGENTS.md edit gating.

**New**: ~4,000 bytes. Keep essential blocking only.

**Keep**:
- Bash blocking rules (grep, find, cat, head, tail, ls, curl, ps, du, mv, sed -i) — these prevent costly tool calls
- Read-before-edit enforcement — prevents edit failures
- AGENTS.md edit gating — safety
- `stripQuoted()` helper
- Escalation counter for mv/sed (block after N hints)

**Remove**:
- AgentBridge availability tracking (`agentbridgeAvailable`, `abLastFailedAt`, retry cooldown) — agentbridge-router handles this
- AgentBridge hint injection on source file reads — agentbridge-router handles discovery
- AgentBridge refactor hint injection on source file edits — agentbridge-router handles this
- Compaction recovery table injection (~1.5 KB) — AGENTS.md is now slim enough to be the source of truth; no reinjection needed
- `sourceReadHinted`, `hintedExtensions`, `pendingHint` state

**Compaction recovery**: With AGENTS.md at ~1.8 KB, the system prompt rebuild after compaction automatically restores all rules. No table reinjection needed. The `before_agent_start` handler for compaction recovery is removed entirely.

**Implementation notes**:
- `BASH_BLOCK` array: keep as-is (all 11 rules)
- `tool_result` handler: keep read-path tracking and read-before-edit hints only. Remove AB availability tracking and pendingHint append.
- `tool_call` handler: keep bash blocking, read-before-edit, AGENTS.md gating. Remove AB refactor hints.
- `before_agent_start` handler: remove entirely (was compaction recovery only)
- State: keep `readPaths`, `hintCounts`. Remove `agentbridgeAvailable`, `abLastFailedAt`, `sourceReadHinted`, `hintedExtensions`, `pendingHint`.

---

### Component 3: memory-hooks Rewrite

**Current**: 12,607 bytes. Decision detection (regex heuristics), periodic save prompts, session summary on close/compact, state persistence, 2 registered tools (`memory-checkpoint`, `memory-status`).

**New**: ~3,000 bytes. Simplified.

**Keep**:
- `before_agent_start`: inject session entry count (lightweight context hint)
- `session_before_switch`: prompt LLM to call `mem_session_summary`
- `session_shutdown`: prompt LLM to call `mem_session_summary`
- `memory-checkpoint` tool (renamed from `memory-status` — more useful as a trigger)

**Remove**:
- Decision detection heuristics (`DECISION_PATTERNS` regex array) — AGENTS.md `mem_save` rules are sufficient; heuristic detection causes false positives and steer storms
- `message_end` handler entirely — was decision detection + periodic save prompts. AGENTS.md "When to save (mandatory)" is the source of truth; removing the hook eliminates ~200 B of injected steer messages per session
- `memory-status` tool — rarely useful, adds tool definition bloat
- `pendingDecisionCount` state — no longer tracked
- `STEER_INTERVAL` / periodic prompt logic — removed with `message_end`

**State simplification**:
- Old: `{ lastSavePromptTurn, pendingDecisionCount, lastConsolidationTime, totalPromptsEmitted }`
- New: `{ totalPromptsEmitted }` — only tracks checkpoint triggers

**Implementation notes**:
- `before_agent_start`: restore state, inject entry count. ~20 lines.
- `session_before_switch`: send steer message for `mem_session_summary`. ~10 lines.
- `session_shutdown`: send steer message for `mem_session_summary`. ~10 lines.
- `memory-checkpoint` tool: persist state, steer LLM to consolidate. ~40 lines.
- Remove: `message_end` handler, `session_before_compact` handler (pi-vcc handles compaction; no pre-compact save prompt needed since AGENTS.md rules are always present), `cleanupOldEntries`, `persistState` calls in removed handlers.

---

### Component 4: agentbridge-router (New Extension)

**Purpose**: Replace 44 individual `agentbridge_*` MCP tool references with a single `agentbridge` tool that auto-routes to the correct project's MCP server.

**Why**: Currently each project gets `agentbridge_<project_name>` as an MCP server, and the LLM must figure out which one to call. This wastes tokens (tool definitions for all connected servers) and causes errors when the LLM picks the wrong server.

**Architecture**:

```
LLM calls: mcp({tool: 'agentbridge', args: '{"tool":"find_references","file":"...","line":5,"column":3}'})
    |
    v
agentbridge-router.execute():
    1. Detect current project from ctx.cwd
    2. Map project -> MCP server URL (from .pi/mcp.json)
    3. Make HTTP JSON-RPC call to server
    4. Return result to LLM
```

**Implementation**:

1. **On startup** (`session_start`): read `.pi/mcp.json`, extract all `agentbridge_*` entries, build `{ projectName -> url }` map.

2. **Register tool** `agentbridge`:
   - Parameters: `{ tool: string, args: string }` (tool name + JSON args string)
   - `execute()`:
     a. Determine current project: `path.basename(ctx.cwd)` or match cwd against known project paths
     b. Look up MCP server URL for that project
     c. If no match: return error "No AgentBridge server connected for project '<name>'. Run agentbridge_scan."
     d. Make HTTP POST to `http://127.0.0.1:<port>/mcp` with JSON-RPC `{ method: 'tools/call', params: { name: tool, arguments: JSON.parse(args) } }`
     e. Return result content

3. **Register tool** `agentbridge_scan` (migrated from agentbridge-mcp-auto-setup):
   - Same port-scanning logic (ports 8642-8662)
   - Same config-writing logic
   - Returns ACP-compatible numbered list for selection

4. **MCP server cleanup**: After agentbridge-router is active, the individual `agentbridge_*` MCP entries in `.pi/mcp.json` are no longer needed for LLM tool calls. However, they should be kept for the router's HTTP forwarding. The `directTools: false` setting in the MCP config prevents pi from exposing them directly to the LLM.

**Key design decisions**:
- The router tool uses HTTP, not MCP protocol calls, because extensions cannot call MCP tools directly
- The router determines project from `ctx.cwd` (last directory component as project name)
- Fallback: if cwd doesn't match any known project, try all connected servers and return the first success (for cases where the LLM is working across projects)
- `directTools: false` in `.pi/mcp.json` for all `agentbridge_*` entries hides them from the LLM's tool list

**Token impact**:
- Removes: 44 `agentbridge_*` tool definitions from system prompt (varies by connected servers, but typically 20-44 tools × ~200 B each = 4-9 KB)
- Adds: 1 `agentbridge` tool definition (~800 B)
- Net savings: ~3-8 KB per session when AgentBridge is connected

---

### Component 5: agentbridge Skill Removal

**Current**: `skills/agentbridge/SKILL.md` — 3,210 bytes. Long trigger list, tool table, refactor examples, verification workflow.

**New**: Remove entirely.

**Rationale**: The `agentbridge` tool (from agentbridge-router) replaces all individual tool calls. The skill's trigger list and tool table are no longer needed. The LLM learns the `agentbridge` tool from its tool definition, not from a skill.

**What the skill provided that must be preserved elsewhere**:
- Tool names and args → now in `agentbridge` tool definition + promptGuidelines
- Refactor actions (rename, extract_method, inline, safe_delete) → in promptGuidelines
- Verification workflow (compilation errors, build) → in AGENTS.md one-liner or tool promptSnippet
- IDE indexing prerequisite → in agentbridge-router error messages

**New `agentbridge` tool promptGuidelines** (registered in agentbridge-router):
```
- agentbridge tool: "tool" is the AgentBridge tool name (find_references, search_symbols, refactor, etc.), "args" is JSON string of that tool's arguments.
- Refactor actions: rename, extract_method, inline, safe_delete.
- After edits: check compilation errors or build. Use undo for mistakes.
- Falls back to read/edit/rg if AgentBridge unavailable.
```

---

### Component 6: agentbridge-mcp-auto-setup Merge

**Current**: `extensions/agentbridge-mcp-auto-setup/index.ts` — 10,848 bytes. Port scanning, config writing, registered `agentbridge_scan` tool.

**Action**: Merge into agentbridge-router. The port scanning and config writing logic is identical; the only addition is the routing wrapper.

**Implementation**: agentbridge-router becomes the single extension handling:
1. Port scanning + config writing (from agentbridge-mcp-auto-setup)
2. Project-to-server mapping (new)
3. `agentbridge` routing tool (new)
4. `agentbridge_scan` tool (migrated)

**Remove**: `extensions/agentbridge-mcp-auto-setup/` directory entirely.

---

### Component 7: Settings Changes

**`template/agent/settings.json`**: Add to `.pi/mcp.json` template:
```json
{
  "mcpServers": {
    "agentbridge_<project>": {
      "url": "http://127.0.0.1:<port>/mcp",
      "directTools": false
    }
  }
}
```

The `directTools: false` flag is critical — it prevents pi from exposing individual `agentbridge_*` tools to the LLM, which would defeat the token savings.

**`template/agent/extensions/agentbridge-mcp-auto-setup/templates/mcp.json`**: Update template to include `directTools: false` for all agentbridge entries.

---

### Implementation Order

1. **AGENTS.md rewrite** — standalone, no dependencies. Immediately reduces always-on tokens.
2. **routing-hooks rewrite** — remove AB hints and compaction recovery. Standalone.
3. **memory-hooks rewrite** — remove decision detection, simplify to 3 handlers + 1 tool.
4. **agentbridge-router extension** — new file, merges agentbridge-mcp-auto-setup. Test with single project first.
5. **agentbridge skill removal** — delete `skills/agentbridge/` directory.
6. **agentbridge-mcp-auto-setup removal** — delete after agentbridge-router is proven.
7. **Settings + template updates** — `directTools: false` in MCP config template.

### Testing Checklist

- [ ] `ctx_doctor` passes after all changes
- [ ] `mem_doctor` passes after memory-hooks rewrite
- [ ] Bash blocking still works (grep, find, cat blocked; rg, read allowed)
- [ ] Read-before-edit enforcement still works
- [ ] AGENTS.md edits still gated
- [ ] `agentbridge` tool routes to correct project MCP server
- [ ] `agentbridge_scan` discovers servers and writes config
- [ ] `agentbridge` tool falls back gracefully when no server connected
- [ ] `directTools: false` prevents individual agentbridge_* tools from appearing in tool list
- [ ] Post-compaction: agent follows AGENTS.md rules without table reinjection
- [ ] `memory-checkpoint` tool triggers save prompt
- [ ] `mem_session_summary` steered on session switch/shutdown
- [ ] No decision detection false positives (removed)
- [ ] Token count reduction verified via `get_context_usage`

### Risk Assessment

| Risk | Mitigation |
|------|------------|
| Agents still forget rules after compaction | AGENTS.md is always in system prompt; if rules are lost, it's a model issue, not a prompt issue. Consider pi-vcc custom compaction to emphasize rules in summary. |
| agentbridge-router HTTP calls fail | Fallback chain: router error -> suggest `agentbridge_scan` -> fall back to read/edit/rg |
| Multi-project cwd matching fails | Allow manual override: `agentbridge({tool:'...', args:'...', project:'my-project'})` optional param |
| Removing decision detection causes missed saves | AGENTS.md "When to save (mandatory)" checklist is authoritative; heuristic detection was supplementary and often inaccurate |
| `directTools: false` not supported by all MCP clients | Verify pi respects this flag; if not, use `excludeTools` list in MCP config instead |

---

---

## Token Cost Reference

| Operation | Without optimization (raw) | With optimization | Savings |
|-----------|--------------------------|-------------------|---------|
| Search for symbol in project | `bash grep` (2 KB) + `read` file (10 KB) = 12 KB | AgentBridge `find_references` (1 KB) | 12x |
| Analyze a log file (100 KB) | `bash cat` + 3 grep calls (200 KB into context) | `ctx_execute_file` + regex (200 B summary) | 1000x |
| Parse JSON data (50 KB) | `bash cat` + manual grep/sed (50 KB into context) | `ctx_execute` + `jq` (100 B summary) | 500x |
| Parse YAML config (20 KB) | `read` full file (20 KB into context) | `ctx_execute` + `yq` (200 B summary) | 100x |
| Fetch web docs | `bash curl` (48 KB) | `ctx_fetch_and_index` (1-2 KB preview) | 25-50x |
| List project files | `bash find` / `ls -R` (10 KB) | `ctx_execute` + `fd --json` (200 B) | 50x |
| Understand class hierarchy | grep parent class + grep implementations + read files (40 KB) | AgentBridge `get_type_hierarchy` (0.5 KB) | 80x |
| Multi-file refactor (3 files) | Full read + edit cycle per file (30 KB) | `subagent({agent:"worker"})` + summary (1 KB) | 30x |

---

## Tool Availability Matrix

| Tool | Always | Usually (brew install) | AgentBridge (IntelliJ) |
|------|--------|------------------------|------------------------|
| `ctx_execute` | ✅ | ✅ | ✅ |
| `ctx_execute_file` | ✅ | ✅ | ✅ |
| `ctx_index` | ✅ | ✅ | ✅ |
| `ctx_search` | ✅ | ✅ | ✅ |
| `ctx_fetch_and_index` | ✅ | ✅ | ✅ |
| `ctx_batch_execute` | ✅ | ✅ | ✅ |
| `rg` | ❌ | ✅ (brew) | ❌ |
| `fd` | ❌ | ✅ (brew) | ❌ |
| `lsd` | ❌ | ✅ (brew) | ❌ |
| `xh` | ❌ | ✅ (brew) | ❌ |
| `jq` | ✅ (install-pi installs) | ✅ | ✅ |
| `yq` | ❌ | ✅ (brew) | ❌ |
| `agentbridge_*` (44 tools) | ❌ | ❌ | ✅ (IntelliJ running) |
| `subagent` | ✅ (pi-subagents installed) | ✅ | ✅ |
| `boomerang` | ✅ (pi-boomerang installed) | ✅ | ✅ |
| `mem_*` | ✅ (engram installed) | ✅ | ✅ |

**Fallback chain for each task:**
1. Try BEST tool (highest priority)
2. On failure (tool error, IntelliJ closed, missing CLI), try FALLBACK
3. On failure, use AVOID category as last resort

---

## Routing Hooks Reference

The `routing-hooks` extension handles these automatically (no agent thinking required):

| Pattern blocked | Steered to |
|----------------|------------|
| `grep` | `rg` inside `ctx_execute` |
| `find` | `fd` --exec-batch + jq inside `ctx_execute` |
| `cat <file>` | `read` tool or `ctx_execute_file` |
| `head` | `read` with offset/limit |
| `tail` | `ctx_execute_file` with `.slice(-N)` |
| `ls` (without flags) | `lsd --json` inside `ctx_execute` |
| `curl` | `xh --json` inside `ctx_execute` or `ctx_fetch_and_index` |
| `ps` | `procs --json` inside `ctx_execute` |
| `du` | `dust --json` inside `ctx_execute` |
| `mv <source-file>` | AgentBridge `refactor` move |
| `sed -i` | AgentBridge `refactor` rename |
| Raw JSON parse (grep/sed on `.json`) | `jq` inside `ctx_execute` |
| Raw YAML parse (grep/sed on `.yaml`) | `yq` inside `ctx_execute` |

---

## Implementation Execution Plan

_How to actually build it. Target: ~2,900 B always-on tokens (down from ~9,900 B)._

### A. Architecture Overview

```mermaid
flowchart TB
    subgraph always_on["Always-On (~2,900 B)"]
        agents["AGENTS.md\n~1,800 B\nPrinciples + Rules"]
        routerTool["agentbridge tool def\n~800 B\nSingle tool replaces 44 MCP tools"]
        memTool["memory-checkpoint tool def\n~300 B\nManual save trigger"]
    end

    subgraph extensions["Extensions (lazy, not always-on)"]
        rh["routing-hooks\n~4,000 B\nBash blocking + read-before-edit\nNO compaction recovery\nNO AB availability tracking"]
        mh["memory-hooks\n~2,000 B\nState persistence only\nNO decision detection\nNO periodic steer prompts"]
        abr["agentbridge-router\n~8,000 B\nPort scan + MCP forwarding\nSingle `agentbridge` tool\n`agentbridge_scan` tool"]
    end

    subgraph runtime["External Runtime"]
        subagents["pi-subagents\n`subagent()` tool\nDelegate expensive work"]
        pivcc["pi-vcc\nCompaction + vcc_recall\nHandles context trimming"]
        engram["engram (+ gentle-engram)\nPersistent memory\nmem_save / mem_search"]
    end

    LLM -- "calls agentbridge()" --> abr
    abr -- "HTTP JSON-RPC" --> jetbrains["IntelliJ\nAgentBridge MCP\nport 8642-8662"]
    LLM -- "calls subagent()" --> subagents
    LLM -- "mem_* tools" --> engram
    LLM -- "ctx_execute / ctx_*" --> runtime
    rh -- "blocks bash" --> LLM
    mh -- "persists state" --> pivcc
```

**Key insight**: The system prompt is a scarce resource. Every byte that can be pushed into an extension (loaded at startup but not in the prompt) or into a runtime tool (called on demand) is a byte saved. The architecture above minimizes prompt bytes by:

- **AGENTS.md**: Principles only. No tables, no examples, no syntax reference. Rules for behavior, not reference material.
- **agentbridge-router**: One tool definition replaces 44 MCP tool definitions. The router lives as an extension, not in the prompt.
- **memory-hooks**: Cut from 12 KB to 2 KB by removing all prompt-generating logic (decision detection, periodic saver steers). The AGENTS.md checklist handles the "when to save" decision; the extension just persists state and provides `memory-checkpoint`.
- **routing-hooks**: Cut from 10 KB to 4 KB by removing AgentBridge availability tracking (router handles it), compaction recovery table injection (no longer needed with slim AGENTS.md), and AB refactor hinting (router handles it).

---

### B. Extension 1: routing-hooks (Rewritten, ~4,000 B)

#### What stays

| Feature | Why kept | Token impact (in system prompt) |
|---------|----------|:-------------------------------:|
| Bash blocking (11 rules) | Prevents costly tool calls (grep, find, cat, head, tail, ls, curl, ps, du, mv, sed -i) | 0 (extension code, not system prompt) |
| Read-before-edit enforcement | Prevents edit failures from byte mismatch | 0 (extension code) |
| AGENTS.md edit gating | Safety — user must explicitly authorize AGENTS.md edits | 0 (extension code) |
| `stripQuoted()` helper | Prevents false positives on blocked commands with quoted strings | 0 (extension code) |
| Escalation counter | Blocks mv/sed on source files after N hints | 0 (extension code) |
| `[routing-hooks]` steer messages | Tells LLM what to use instead of blocked commands | ~200 B (short steer text, not always-on) |

#### What goes

| Feature removed | Why removed | Token recovered |
|----------------|-------------|:---------------:|
| AgentBridge availability tracking (`agentbridgeAvailable`, `abLastFailedAt`, retry cooldown) | `agentbridge-router` handles all AB routing. Router reports availability in tool result, not in extension state. | ~40 lines, ~1.5 KB |
| AB hint injection on source-file reads (`sourceReadHinted`, `hintedExtensions`) | Router's tool description + promptGuidelines tell the LLM what's available. No need to hint at tool boundaries. | ~30 lines, ~1.2 KB |
| AB refactor hint injection on source-file edits (`pendingHint`) | Router's error messages (on failed call) + tool description are sufficient. | ~15 lines, ~600 B |
| Compaction recovery table injection (`before_agent_start` handler) | AGENTS.md at ~1,800 B is small enough to be the source of truth. No 1.5 KB table reinjection needed. | ~50 lines, ~1.8 KB (of which ~1.5 KB always-on system prompt bytes) |
| `agentbridgeAvailable` state variable | Router owns this now. | ~5 lines |
| `sourceReadHinted` + `hintedExtensions` state | Router owns AB discovery now. | ~10 lines |

#### Sample code

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

const BASH_BLOCK = [
  { id: "grep", re: /^\s*grep\b|\|\s*grep\b/, steer: "grep -> rg inside ctx_execute." },
  { id: "find", re: /^\s*find\b/, steer: "find -> fd --exec-batch + jq inside ctx_execute." },
  { id: "cat", re: /^\s*cat\s+\S/, steer: "cat -> read (edit target) or ctx_execute_file (analysis)." },
  { id: "head", re: /^\s*head\b/, steer: "head -> read with offset/limit, or ctx_execute_file." },
  { id: "tail", re: /^\s*tail\b/, steer: "tail -> ctx_execute_file .split('\\n').slice(-N)." },
  { id: "ls", re: /^\s*ls(\s*$|\s+[^-])/, steer: "ls -> lsd --json inside ctx_execute." },
  { id: "curl", re: /^\s*curl\b/, steer: "curl -> xh --json inside ctx_execute, or ctx_fetch_and_index." },
  { id: "ps", re: /^\s*ps\b/, steer: "ps -> procs --json inside ctx_execute." },
  { id: "du", re: /^\s*du\b/, steer: "du -> dust --json inside ctx_execute." },
  // mv and sed removal: these are `to-consider` since AgentBridge handles refactors better.
  // But we keep them blocked because even without AB, `mv` for file rename
  // and `sed -i` for search-replace should never be the LLM's first choice.
  { id: "mv-src", re: /^\s*mv\b/, steer: "mv -> agentbridge tool with action 'move'.", escalateAfter: 1, matchSource: true },
  { id: "sed-src", re: /^\s*sed\b.*-i/, steer: "sed -i -> agentbridge tool with action 'rename'.", escalateAfter: 1, matchSource: true },
];

function stripQuoted(cmd: string): string {
  return cmd
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''");
}

export default function routingHooks(pi: ExtensionAPI) {
  const readPaths = new Set<string>();
  const hintCounts = new Map<string, number>();

  pi.on("tool_result", (event) => {
    // Track read paths for read-before-edit enforcement
    if (event.toolName === "read") {
      const p = (event.input as any).path as string | undefined;
      if (p) readPaths.add(p);
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command ?? "";
      const stripped = stripQuoted(cmd);
      for (const rule of BASH_BLOCK) {
        if (rule.re.test(stripped)) {
          const count = (hintCounts.get(rule.id) ?? 0) + 1;
          hintCounts.set(rule.id, count);
          if (count > (rule.escalateAfter ?? 0)) {
            return { block: true, reason: `[routing-hooks] ${rule.steer} (blocked after ${count} hints)` };
          }
          // First N times: just hint, don't block
          pi.sendMessage({
            customType: "routing-hint",
            content: `[routing-hooks] ${rule.steer}`,
            display: "hidden",
          }, { deliverAs: "steer" });
          return;
        }
      }
    }

    if (isToolCallEventType("edit", event)) {
      const path = (event.input as any).path as string | undefined;
      if (path && !readPaths.has(path)) {
        return {
          block: true,
          reason: `[routing-hooks] edit requires read of ${path} first. Call read("${path}") -- edit needs exact byte match.`,
        };
      }
    }

    // AGENTS.md edit gating: require explicit user authorization
    if (event.toolName === "edit" || event.toolName === "write") {
      const path = ((event.input as any).path as string) ?? "";
      if (/(^|\/)AGENTS\.md$/.test(path) && !/templates\/AGENTS\.md$/.test(path)) {
        const entries = ctx.sessionManager.getEntries();
        const lastUser = [...entries].reverse().find((e: any) => e.type === "message" && e.role === "user");
        const userText: string = (lastUser as any)?.content ?? "";
        if (!/\b(add|put|write|update|edit|modify)\b.{0,50}\bAGENTS\.md\b/i.test(userText)) {
          return {
            block: true,
            reason: "[routing-hooks] AGENTS.md edits require explicit user instruction. Save to engram instead.",
          };
        }
      }
    }
  });
}
```

**Why this works**: The 11 bash blocking rules are cheap to maintain (one regex per line) and catch the most expensive patterns. Read-before-edit prevents costly edit failures. AGENTS.md edit gating is a safety net. Everything else is removed because the agentbridge-router and slim AGENTS.md make those features redundant.

---

### C. Extension 2: memory-hooks (Rewritten, ~2,000 B)

#### What stays

| Feature | Why kept |
|---------|----------|
| `before_agent_start` inject session entry count | Lightweight (~100 B) context hint. Helps LLM gauge session depth. |
| `session_before_switch` steer for `mem_session_summary` | Critical — prevents data loss when switching sessions. |
| `session_shutdown` steer for `mem_session_summary` | Last-chance save before teardown. |
| `session_before_compact` persist state (NO steer) | pi-vcc handles compaction algorithmically but doesn't preserve extension state. We persist via `pi.appendEntry()`. |
| `memory-checkpoint` tool | Manual trigger for consolidating memory. Used by LLM or sub-agents. ~300 B tool definition. |

#### What goes

| Feature removed | Why removed | Token recovered |
|----------------|-------------|:---------------:|
| `message_end` handler (decision detection) | Regex-based detection `DECISION_PATTERNS` causes false positives (~1 per 5 turns). AGENTS.md's "When to save (mandatory)" checklist is authoritative. Removing the handler eliminates ~200 B of steer messages per session and ~50 lines of extension code. The LLM already knows when to save — the checklist is in its system prompt. | ~50 lines, ~2 KB extension code, ~200 B per steer message |
| Periodic save prompt logic (`STEER_INTERVAL`, `turnCount`) | Removing `message_end` eliminates the need for turn counting. The LLM saves based on AGENTS.md rules, not on N-turn intervals. | ~20 lines, ~800 B |
| `pendingDecisionCount` state | No longer tracked. AGENTS.md checklist is the source of truth. | ~10 lines, ~400 B |
| `memory-status` tool | Rarely used. Adds ~600 B tool definition to always-on prompt. The LLM can call `mem_stats` or `mem_search` instead. | ~1 tool def, ~600 B |
| `session_before_compact` LLM steer | pi-vCC handles compaction. The steer message "Compaction starting with N unsaved decisions" creates noise — the LLM should follow AGENTS.md rules, not react to steer messages. | ~15 lines, ~200 B per steer |
| `cleanupOldEntries()` function | Session entry accumulation is managed by pi-vCC compaction. No need for manual warning logging. | ~15 lines, ~600 B |
| State cleanup logic (`MAX_ENTRIES_PER_TYPE`, `ENTRY_TYPES_TO_CLEANUP`) | pi-vCC handles context trimming. Extension state entries are small (< 200 B each) and don't need cleanup. | ~10 lines, ~400 B |

#### Sample code

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SWITCH_PROMPT = "[memory-hooks] Session switching. Call `mem_session_summary` to persist Goal/Discoveries/Accomplished/Next Steps before context is lost.";
const SHUTDOWN_PROMPT = "[memory-hooks] Session shutting down. Call `mem_session_summary` now if not already done.";

interface MemoryState {
  totalPromptsEmitted: number;
}

export default function memoryHooks(pi: ExtensionAPI) {
  let state: MemoryState = { totalPromptsEmitted: 0 };

  function restoreState(ctx: any) {
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type === "custom" && entry.customType === "memory-hooks-state") {
        state = { ...state, ...(entry.data as Partial<MemoryState>) };
      }
    }
  }

  function persistState() {
    pi.appendEntry("memory-hooks-state", state);
  }

  // ── Before Agent Start ────────────────────────────────────────
  pi.on("before_agent_start", async (event, ctx) => {
    restoreState(ctx);

    const sessionEntries = ctx.sessionManager.getEntries().length;
    if (sessionEntries > 10) {
      return {
        systemPrompt: event.systemPrompt + [
          "",
          "## Memory Context",
          `Session has ${sessionEntries} entries. ${state.totalPromptsEmitted} save-prompts emitted by hook so far (count of prompts, not confirmed saves).`,
        ].join("\n"),
      };
    }
  });

  // ── Before Compaction ─────────────────────────────────────────
  // Persist state only — no LLM steer. pi-vcc handles compaction.
  pi.on("session_before_compact", async () => {
    persistState();
    // Don't return compaction result — let pi-vcc handle it.
    // Don't steer LLM — AGENTS.md rules are always in system prompt.
  });

  // ── Before Session Switch ─────────────────────────────────────
  pi.on("session_before_switch", async () => {
    persistState();
    pi.sendMessage({
      customType: "memory-pre-switch",
      content: SWITCH_PROMPT,
      display: "hidden",
    }, { deliverAs: "steer" });
  });

  // ── Session Shutdown ──────────────────────────────────────────
  pi.on("session_shutdown", async (event) => {
    persistState();
    if (state.totalPromptsEmitted > 0) {
      pi.sendMessage({
        customType: "memory-shutdown",
        content: SHUTDOWN_PROMPT,
        display: "hidden",
      }, { deliverAs: "steer" });
    }
  });

  // ── Register Tool: memory-checkpoint ──────────────────────────
  pi.registerTool({
    name: "memory-checkpoint",
    description: "Trigger a memory checkpoint. Use when you want the model to save pending decisions or verify memory state.",
    parameters: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "Why this checkpoint is being triggered",
        },
      },
      required: ["reason"],
    },
    async execute(args, _params, _signal, _onUpdate, ctx) {
      const reason = (args as { reason: string }).reason;
      persistState();

      pi.sendMessage({
        customType: "memory-checkpoint-trigger",
        content: `[memory-hooks] Checkpoint requested (${reason}). Call \`mem_save\` for pending items, then \`mem_search\` to verify.`,
        display: "hidden",
      }, { deliverAs: "steer" });

      return {
        content: [{
          type: "text",
          text: [
            "Memory checkpoint triggered",
            `Reason: ${reason}`,
            `Session entries: ${ctx.sessionManager.getEntries().length}`,
            "",
            "LLM has been prompted to consolidate memory.",
          ].join("\n"),
        }],
      };
    },
  });
}
```

**Why this works**: The critical insight is that the LLM already has AGENTS.md's "When to save (mandatory)" checklist in its system prompt. The extension's job is NOT to remind the LLM every N turns — that creates steer noise and context bloat. The extension's job is to:

1. **Persist state** across compactions (pi-vcc doesn't do this).
2. **Provide `memory-checkpoint`** for manual triggers.
3. **Steer on session switch/shutdown** — the only times context is genuinely about to be lost.

This cuts the extension from 12 KB to 2 KB and eliminates ~200 B of periodic steer messages per session.

---

### D. Extension 3: agentbridge-router (New, ~8,000 B)

#### Architecture

```
LLM calls: agentbridge({tool:"find_references", args:'{"file":"...","line":1,"column":1}'})
    |
    v
agentbridge-router.execute():
    1. Determine project from ctx.cwd (basename of cwd)
    2. Look up MCP server URL in internal map { projectName -> { url, port } }
    3. HTTP POST JSON-RPC to http://127.0.0.1:<port>/mcp
    4. Raw result back to LLM
    5. On error: suggest agentbridge_scan
```

#### Why a single tool, not 44 separate tools

Each MCP tool exposed to the LLM adds to the system prompt:
- Tool name (~30 B)
- Tool description (~100 B)
- Parameter schema (~100 B average)
- **Total per tool: ~230 B**

44 agentbridge tools x 230 B = **~10,120 B in system prompt**.

One `agentbridge` tool with `{tool, args}`:
- Tool name (15 B)
- Tool description (~200 B)
- Parameter schema (~150 B for `tool` string + `args` string)
- `promptGuidelines` with common tool names (~400 B)
- **Total: ~800 B**

Savings: **~9,320 B always-on**. That's ~9 KB of prompt space freed for actual work.

The LLM doesn't need to learn sub-tool names by heart because:
1. `promptGuidelines` lists common tools.
2. The routing-hooks steer messages guide behavior.
3. Error messages from the router tell the LLM what's available.
4. The `agentbridge_scan` tool returns a list of available tools.

#### Sample code

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import * as http from "node:http";
import * as fs from "node:fs";
import * as path from "node:path";
import { execSync } from "node:child_process";
import { parse as parseYaml } from "yaml";

const PORT_RANGE_START = 8642;
const PORT_RANGE_END = 8662;

interface ServerEntry {
  url: string;
  port: number;
  projectName: string;
}

/**
 * Read the user's .pi/mcp.json to find agentbridge_* server configs.
 * Maps { projectName -> { url, port } } so the router can dispatch.
 */
function loadServerMap(): Map<string, ServerEntry> {
  const map = new Map<string, ServerEntry>();
  const mcpPath = path.join(process.env.HOME || "~", ".pi", "agent", "mcp.json");
  
  if (!fs.existsSync(mcpPath)) return map;
  
  try {
    const config = JSON.parse(fs.readFileSync(mcpPath, "utf-8"));
    const servers = config.mcpServers || {};
    
    for (const [key, val] of Object.entries(servers)) {
      if (!key.startsWith("agentbridge_")) continue;
      const entry = val as { url?: string };
      if (!entry.url) continue;
      
      const url = new URL(entry.url);
      const port = parseInt(url.port, 10);
      const projectName = key.replace("agentbridge_", "");
      map.set(projectName, { url: entry.url, port, projectName });
    }
  } catch {}
  
  return map;
}

/**
 * Determine current project name from cwd.
 * Uses last directory component. Falls back to first available server.
 */
function detectProject(ctx: { cwd: string }, serverMap: Map<string, ServerEntry>): string | null {
  const cwdBasename = path.basename(ctx.cwd);
  if (serverMap.has(cwdBasename)) return cwdBasename;
  
  // Fall back: walk up cwd looking for a match
  let dir = ctx.cwd;
  while (dir !== "/") {
    const name = path.basename(dir);
    if (serverMap.has(name)) return name;
    dir = path.dirname(dir);
  }
  
  // Last resort: return first available
  if (serverMap.size > 0) return serverMap.keys().next().value;
  return null;
}

/**
 * Make JSON-RPC call to an MCP server via HTTP.
 */
function mcpRequest(url: string, method: string, params: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const urlObj = new URL(url);
    
    const req = http.request({
      hostname: urlObj.hostname,
      port: parseInt(urlObj.port, 10),
      path: urlObj.pathname || "/mcp",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body),
      },
      timeout: 15_000,
    }, (res) => {
      let data = "";
      res.on("data", (chunk) => data += chunk);
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch { reject(new Error(`Invalid JSON from ${url}`)); }
      });
    });
    
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Timeout")); });
    req.write(body);
    req.end();
  });
}

export default function agentbridgeRouter(pi: ExtensionAPI) {
  let serverMap = loadServerMap();

  // Refresh server map on session start (MCP config may have changed)
  pi.on("session_start", () => { serverMap = loadServerMap(); });

  // Register the unified agentbridge tool
  pi.registerTool({
    name: "agentbridge",
    description: `
      Call AgentBridge tools in IntelliJ IDEA. Single tool that routes to the correct
      IntelliJ project based on your current working directory.
      
      Common tools (parameters vary by tool):
      - search_symbols(query, type?): Find symbols by name
      - find_references(file, line, column): All usages of a symbol
      - go_to_definition(file, line, column): Navigate to definition
      - find_implementations(file, line, column): Interface implementations
      - get_type_hierarchy(file, line, column): Full inheritance chain
      - get_call_hierarchy(file, line, column): Caller/callee relationships
      - get_class_outline(className): Method/field listing for a library class
      - get_documentation(symbol): Structured docstrings
      - format_code(file?): Format with IDE style
      - optimize_imports(file?): Fix missing imports
      - get_compilation_errors: Build errors without full build
      - get_project_info: IDE project metadata
      - refactor(action, file, line, column, newName?): rename, extract_method, inline, safe_delete
      - replace_symbol_body(file, symbol, newBody): Replace method/function body
      - edit_text(file, oldText, newText): Surgical find-and-replace
      - insert_before_symbol(file, symbol, content): Position-relative insert
      - insert_after_symbol(file, symbol, content): Position-relative insert
      - undo: Undo last IDE operation
      - run_tests: Run tests with IDE runner
    `.trim(),
    promptSnippet: "AgentBridge — semantic code ops in IntelliJ",
    promptGuidelines: [
      "agentbridge: 'tool' is the AgentBridge tool name, 'args' is JSON string of that tool's params.",
      "Fallback chain: agentbridge -> read/edit/rg on error.",
      "After refactor edits: call get_compilation_errors to verify.",
      "Connectivity errors: run agentbridge_scan tool to rediscover servers.",
    ],
    parameters: Type.Object({
      tool: Type.String({ description: "AgentBridge tool name (e.g., find_references, search_symbols, refactor)" }),
      args: Type.String({ description: "JSON string of arguments for the tool. For refactor: {"action":"rename","file":"...","line":1,"column":1,"newName":"X"}" }),
      project: Type.Optional(Type.String({ description: "Override project name (auto-detected from cwd)" })),
    }),
    async execute(args, _params, _signal, _onUpdate, ctx) {
      const { tool, args: argsStr, project: overrideProject } = args as any;
      let parsedArgs: any;
      try { parsedArgs = JSON.parse(argsStr); }
      catch { return { content: [{ type: "text", text: `[agentbridge] Invalid JSON args: ${argsStr}` }], isError: true }; }

      const projectName = overrideProject || detectProject(ctx, serverMap);
      if (!projectName || !serverMap.has(projectName)) {
        const available = [...serverMap.keys()].join(", ") || "none";
        return {
          content: [{ type: "text", text: `[agentbridge] No server for project "${projectName}". Available: ${available}. Run agentbridge_scan to connect.` }],
          isError: true,
        };
      }

      const server = serverMap.get(projectName)!;
      try {
        const response = await mcpRequest(server.url, "tools/call", {
          name: tool,
          arguments: parsedArgs,
        });

        if (response?.error) {
          const msg = response.error.message || JSON.stringify(response.error);
          return { content: [{ type: "text", text: `[agentbridge] ${server.projectName}/${tool}: ${msg}` }], isError: true };
        }

        const result = response?.result;
        if (!result) {
          return { content: [{ type: "text", text: `[agentbridge] ${server.projectName}/${tool}: empty response` }], isError: true };
        }

        return { content: result.content ?? [{ type: "text", text: JSON.stringify(result) }] };
      } catch (err: any) {
        return {
          content: [{ type: "text", text: `[agentbridge] Connection failed: ${err.message}. Run agentbridge_scan to rediscover servers.` }],
          isError: true,
        };
      }
    },
  });

  // Migrate agentbridge_scan from agentbridge-mcp-auto-setup
  pi.registerTool({
    name: "agentbridge_scan",
    description: "Scan local ports for IntelliJ AgentBridge MCP servers and update .pi/mcp.json. Use after starting IntelliJ or when AgentBridge connectivity changes. Call with no args to discover servers; call with `servers` array to connect specific ones.",
    promptSnippet: "Scan for AgentBridge MCP servers and configure Pi to use them",
    promptGuidelines: ["Use agentbridge_scan to discover or reconnect to IntelliJ AgentBridge."],
    parameters: Type.Object({
      servers: Type.Optional(Type.Array(Type.String(), {
        description: "Project names to connect. Omit to scan and return discovered servers without writing config.",
      })),
    }),
    async execute(args) {
      // [Same port scanning + config writing code as current agentbridge-mcp-auto-setup]
      // Include scanAllPorts(), writeConfig(), extractProjectPath(), etc.
      // Returns ACP-compatible numbered list for selection
      return { content: [{ type: "text", text: "[agentbridge-scan] ..." }] };
    },
  });
}
```

#### Interaction with routing-hooks

The `agentbridge` tool replaces the `agentbridge_*` MCP tools. The router uses HTTP JSON-RPC to forward calls. When the router errors (server not found, connection refused), the LLM falls back per AGENTS.md:

```
LLM calls agentbridge
    |
    v
Router errors: "No server for project X. Run agentbridge_scan."
    |
    v
LLM calls agentbridge_scan -> discovers servers -> writes config
    |
    v
LLM retries agentbridge call -> succeeds
    |
    v
OR (LLM decides immediate work > server setup)
    |
    v
LLM falls back to read/edit/rg per AGENTS.md
```

This replaces the old system where routing-hooks tracked `agentbridgeAvailable` state, managed retry cooldowns, and injected hints on every source file read. The router handles availability at call-time, not pre-emptively.

---

### E. AGENTS.md Rewrite (~1,800 B)

#### Current (template/agent/AGENTS.md)

| Section | Bytes | Problem |
|---------|------:|--------:|
| Output rules | ~200 | Fine, keep |
| Tool Routing | ~400 | Table+fallback chain. Keep trimmed. |
| Memory (When to save checklist) | ~800 | Fine, keep as-is — it's the authoritative save trigger. |
| Memory (Search hierarchy) | ~200 | Keep |
| Memory (Session close) | ~250 | Keep |
| Memory (Post-compaction) | ~150 | Keep |
| Memory (Steer cues) | ~100 | Remove — steer cues are extension behavior, not LLM rules. The LLM should follow the checklist. |
| Subagents | ~500 | Can shorten. Remove degrade-detect details (in settings.json). Remove syntax reference. |
| Asking Questions | ~300 | Can shorten. Remove ACP fallback details. |
| Safety | ~350 | Keep but tighten. |
| Task Completion | ~200 | Keep but tighten. |
| Configuration | ~250 | Keep — useful for troubleshooting. |
| **Total** | **~3,800** | Target: ~1,800 |

#### Target structure

```markdown
## Output
- Docs: GFM + mermaid. Data: YAML.
- ASCII only. No glyphs/emoticons.
- Caveman mode. Ultra-compact. No thinking shown.
- Every tool call: tool name + 3-4 word description.

## Tool Routing

Priority (top-down, silent fallback on error):
1. `agentbridge` tool — symbols, refs, refactors. Auto-routes to correct IntelliJ project.
2. `ctx_*` (context-mode) — preferred for any output you'd read raw. Sandbox first.
3. `bash / read / edit / write` — short commands, editing.

Mandatory:
- Follow `[routing-hooks]` steer messages.
- `edit` MUST follow `read` of target file in same session.
- JSON/YAML: use `jq`/`yq` inside `ctx_execute`. Never grep/sed on structured data.

## Memory

engram — persistent SQLite+FTS5 across sessions.
AGENTS.md for rules. engram for decisions/preferences.

### When to save (mandatory)
Call `mem_save` IMMEDIATELY after:
1. Bug fix — what, why, how fixed.
2. Architecture/decision — choice, alternatives, rationale.
3. Non-obvious discovery — gotchas, edge cases.
4. Config/environment change.
5. Pattern established.
6. User preference/constraint learned.

`topic_key` for upserts. `personal` scope crosses projects — use sparingly.

### Search hierarchy
`mem_search` (topic/keyword) -> `mem_context` (recent) -> `mem_get_observation` (full).

### Session close (mandatory)
Before ending, call `mem_session_summary` with Goal, Instructions, Discoveries, Accomplished, Next Steps, Relevant Files.
On project detection error, ask user, retry with `project: "<name>"`.

### Post-compaction
On "FIRST ACTION REQUIRED" or compacted summary: save via `mem_session_summary`, then `mem_context`.

## Subagents

Delegate via `subagent`: multi-file -> worker. Recon -> scout. Review -> reviewer/oracle. Research -> researcher. Single file -> handle direct.

Default `async: true`. Writes single-threaded — one worker, rest advisory.

## Asking Questions
- **ACP mode** (IS_ACP=true): Numbered text options. Format with 1. Option — description.
- **Default**: Use `ask_user_question` tool for structured input.

## Safety
1. No secrets in commits. Use `~/.pi/secrets/` or env vars.
2. Confirm before destructive ops: `rm -rf`, `DROP TABLE`, `git push --force`, `mem_delete`, `ctx_purge`, `mem_session_end`.
3. `personal` scope crosses all projects — cross-project lessons only.
4. Test before merge. Verify before deploy.

## Task Completion
- Code: tests pass, no lint/type errors, matches intent.
- Docs: accurate, no broken links, examples tested.
- Config: valid JSON/YAML, no secrets, backward compatible.

## Configuration
- MCP servers: `~/.pi/agent/mcp.json`
- Global settings: `~/.pi/agent/settings.json`
- Project settings: `.pi/settings.json`
- Verify install: `ctx_doctor`, `mem_doctor`, `bin/verify-pi`.
```

**Changes from current**:

| Change | Reason |
|--------|--------|
| Removed "Steer cues" section | The LLM doesn't need a reminder that steer cues exist. The cues arrive as messages. |
| Removed subagent syntax reference | `subagent({action:"list"})` doesn't need to be in the system prompt. The tool definition handles it. |
| Removed free model degrade-detect details | The chain is in settings.json. The LLM doesn't need to know the exact models — the `subagent` tool handles model selection. |
| Removed ACP fallback details | ACP detection is handled by the acp-question extension. If in doubt, AGENTS.md just says "ACP mode: numbered options." |
| Shortened Safety section | Removed the `personal` scope explanation. Kept as one-liner. |
| Shortened Tool Routing section | Removed the full routing table. Priority list + mandatory rules. |
| Kept "When to save" checklist | This is the source of truth for memory hooks. Removing heuristic detection in the extension makes this checklist the ONLY trigger. |

**Why this works**: At ~1,800 B, AGENTS.md is small enough that:
1. The LLM actually reads it (a 4 KB file in the system prompt often gets glossed over).
2. Post-compaction recovery is automatic — no table reinjection needed, no custom compaction summary.
3. The rules are principles, not reference material. The LLM applies principles; it doesn't need to memorize a table.

---

### F. Skills and Removals

#### agentbridge SKILL.md → DELETE

The skill file is 3,210 B of:
- Tool name/args table (1,200 B)
- Refactor action examples (800 B)
- Verification workflow (400 B)
- Multi-step edit instructions (300 B)
- IDE indexing prerequisite (500 B)

All of this is now covered by:
- `agentbridge` tool definition + promptGuidelines (800 B)
- Router error messages ("Run agentbridge_scan to reconnect")
- AGENTS.md one-liner ("Follow [routing-hooks] steer messages")

The skill is **not** in the system prompt — it's loaded as a resource. But it adds 3,210 B of reference material that the LLM might read, and it triggers on certain keywords ("rename symbol", "find references", "go to definition") which can cause the LLM to waste a turn reading it.

**Savings**: -3,210 B of skill file. No replacement needed.

#### acp-question → KEEP STARTS, REMOVE CONDITIONAL BODY

The current extension is ~2,500 B. Most of it is the `QUESTION_PROMPT_SNIPPET` string (~800 B). Since this is conditionally loaded (only in ACP mode, detected at module load time), the 800 B prompt snippet is only injected in ACP mode. In TUI mode, the extension is a no-op.

**Action**: Keep the extension as-is. It's already well-optimized — the 800 B of injected text in ACP mode is necessary for ACP compatibility.

#### agentbridge-mcp-auto-setup → DELETE

All functionality merges into agentbridge-router. The 10,848 B extension file is replaced by zero bytes of its own file — the logic is absorbed into agentbridge-router.

---

### G. Interaction Model: How Components Route Together

```mermaid
sequenceDiagram
    participant LLM
    participant RH as routing-hooks (ext)
    participant ABR as agentbridge-router (ext)
    participant MH as memory-hooks (ext)
    participant IJ as IntelliJ AgentBridge

    Note over LLM,IJ: Phase 1 — Tool Selection (LLM decides based on AGENTS.md)
    
    LLM->>LLM: "Need to rename a symbol"
    LLM->>LLM: Per AGENTS.md, priority 1 = agentbridge
    LLM->>ABR: agentbridge({tool:"refactor", args:'{"action":"rename",...}'})
    ABR->>ABR: Look up project from ctx.cwd
    ABR->>IJ: HTTP POST /mcp (JSON-RPC)
    IJ-->>ABR: Result (refactored file)
    ABR-->>LLM: Result content

    Note over LLM,IJ: Phase 2 — Bash Blocking (routing-hooks intercedes)
    
    LLM->>RH: tool_call(bash: "grep -r Foo src/")
    RH->>RH: Match BASH_BLOCK[0] (grep)
    RH-->>LLM: BLOCK + steer message ("grep -> rg inside ctx_execute")
    
    LLM->>ABR: agentbridge({tool:"find_references", args:'{"file":"...","line":5,"column":3}'})
    ABR->>IJ: HTTP forward
    IJ-->>ABR: Results
    ABR-->>LLM: Symbol references

    Note over LLM,IJ: Phase 3 — Read-Edit Cycle

    LLM->>LLM: "Need to edit a file"
    LLM->>RH: tool_call(read: "src/file.ts")
    RH->>RH: Track readPaths.add("src/file.ts")
    RH-->>LLM: File content
    LLM->>RH: tool_call(edit: {path:"src/file.ts",...})
    RH->>RH: Check readPaths.has("src/file.ts") ✓
    RH-->>LLM: Edit applied

    Note over LLM,IJ: Phase 4 — Memory (session boundary)

    MH-->>LLM: [memory-hooks] Session switching. Call mem_session_summary.
    LLM->>LLM: Follow AGENTS.md §Session close
    LLM->>engram: mem_session_summary({...})
    engram-->>LLM: Summary saved
```

**Key interaction points**:

| Point | What happens | Why it's efficient |
|-------|-------------|-------------------|
| LLM decides tool priority | AGENTS.md says "priority 1 = agentbridge, 2 = ctx_*, 3 = bash/read" | The LLM picks the right tool without any extension overhead. No hints, no steers, no tracking. |
| routing-hooks blocks bash | If LLM picks wrong (e.g., grep), routing-hooks blocks and hints. | Catches errors cheaply. One regex match + one steer message. No state tracking needed. |
| agentbridge-router forwards calls | Router translates `agentbridge({tool:"refactor", args:...})` to HTTP JSON-RPC to IntelliJ. | Single tool definition replaces 44. Router handles project detection, not the LLM. |
| memory-hooks steers on boundary | `session_before_switch` and `session_shutdown` prompt `mem_session_summary`. | Only fires context-is-about-to-be-lost events. No periodic noise. |

---

### H. Settings and MCP Config Changes

#### template/agent/extensions/agentbridge-mcp-auto-setup/templates/mcp.json

Already has `directTools: false` and `excludeTools`. No change needed.

The `directTools: false` flag is critical — it prevents pi from exposing individual `agentbridge_*` tools to the LLM. When a user runs `agentbridge_scan`, the discovered servers are written to `.pi/mcp.json` with:

```json
{
  "mcpServers": {
    "agentbridge_my-project": {
      "url": "http://127.0.0.1:8642/mcp",
      "directTools": false,  // ← Prevents 44 individual tools from appearing in LLM's tool list
      "excludeTools": [       // ← Second line of defense
        "git_*",
        "run_command",
        "get_chat_html",
        ...
      ]
    }
  }
}
```

#### template/agent/settings.json — changes

| Key | Change | Reason |
|-----|--------|--------|
| `packages` | No pi-crew, no pi-multiagent | pi-subagents is sufficient for Phase 1. Adding more packages = more system prompt bytes. |
| `extensions` | Remove `@aliou/pi-guardrails` | guardrails has overlap with routing-hooks (both block dangerous commands). The pathAccess questioning adds ~200 B of always-on prompt. If routing-hooks blocks the dangerous patterns, guardrails is redundant. |
| `gentle_pi.free_model_fallback` | Keep as-is | The chain definition is in settings.json, not AGENTS.md. Settings are NOT in the system prompt — only loaded when needed. |
| `gentle_pi.subagent_models` | Keep as-is | Same rationale — not in system prompt, only used by subagent tool at runtime. |

**Important distinction**: `settings.json` is NOT always-on. It's loaded from disk when the extension needs it. The model hierarchy data (`model_hierarchy.openrouter`, `model_hierarchy.copilot`) is only accessed by the `subagent` tool when spawning a subagent. It adds ~0 B to the system prompt.

---

### I. Migration Plan (Order of Implementation)

#### Step 1: AGENTS.md rewrite

**What**: Replace template/agent/AGENTS.md with the ~1,800 B version.

**Dependencies**: None. Standalone.

**Verification**:
- [ ] Read AGENTS.md — verify it's ~1,800 B
- [ ] Verify every section referenced is actually removed (routing table, degrade-detect details, subagent syntax, ACP fallback, steer cues)
- [ ] Verify "When to save (mandatory)" checklist is intact

**Risk**: Low — this is just text changes. If something is missing, add it back.

#### Step 2: routing-hooks rewrite

**What**: Rewrite template/agent/extensions/routing-hooks/index.ts to ~4,000 B. Remove AB tracking, compaction recovery, AB hints. Keep bash blocking, read-before-edit, AGENTS gating.

**Dependencies**: Step 1 (AGENTS.md is now the source of truth for rules — routing-hooks no longer reinjects the routing table).

**Verification**:
- [ ] Bash blocking still works (grep, find, cat, head, tail, ls, curl, ps, du, mv, sed -i)
- [ ] Read-before-edit enforcement works
- [ ] AGENTS.md edit gating works
- [ ] No AB availability tracking code remains
- [ ] No compaction recovery table injection
- [ ] No AB hints on source file reads/edits

test:
```bash
# In a session:
# bash({command: "grep foo src/"}) -> should block with steer
# edit({path:"newfile.ts", ...}) -> should block with "requires read"
# edit({path:"AGENTS.md", ...}) -> should block unless user explicitly said so
```

#### Step 3: memory-hooks rewrite

**What**: Rewrite template/agent/extensions/memory-hooks/index.ts to ~2,000 B. Remove decision detection, periodic save prompts, `memory-status` tool. Keep `before_agent_start` entry count, `session_before_switch` steer, `session_shutdown` steer, `session_before_compact` persist-only, `memory-checkpoint` tool.

**Dependencies**: Step 1 (AGENTS.md "When to save" checklist is now the only save trigger).

**Verification**:
- [ ] `before_agent_start` injects session entry count
- [ ] `session_before_switch` steers for `mem_session_summary`
- [ ] `session_shutdown` steers for `mem_session_summary`
- [ ] `session_before_compact` persists state (no steer)
- [ ] `memory-checkpoint` tool triggers save prompt
- [ ] No `message_end` handler
- [ ] No `memory-status` tool
- [ ] No decision detection patterns
- [ ] No periodic save prompt logic

test:
```bash
# /new -> should trigger session_before_switch, steer for summary
# /quit -> should trigger session_shutdown, steer for summary
# memory-checkpoint({reason:"test"}) -> should steer for save
```

#### Step 4: agentbridge-router (new extension)

**What**: Create template/agent/extensions/agentbridge-router/index.ts with:
1. `agentbridge` unified tool
2. `agentbridge_scan` tool (migrated from agentbridge-mcp-auto-setup)
3. Server map loading from .pi/mcp.json
4. HTTP JSON-RPC forwarding
5. Project detection from cwd

**Dependencies**: Step 2 (routing-hooks no longer tries to track AB availability).

**Verification**:
- [ ] `agentbridge({tool:"get_project_info", args:"{}"})` forwards to IntelliJ and returns result
- [ ] `agentbridge({tool:"non_existent", args:"{}"})` returns meaningful error
- [ ] `agentbridge_scan()` discovers servers on ports 8642-8662
- [ ] `agentbridge_scan({servers:["my-project"]})` writes config and validates
- [ ] Project auto-detection from cwd works
- [ ] Manual project override works
- [ ] Error when no server connected gives actionable message ("Run agentbridge_scan")

#### Step 5: Remove agentbridge skill

**What**: Delete template/agent/skills/agentbridge/ directory.

**Dependencies**: Step 4 (router is active and working).

**Verification**:
- [ ] Directory doesn't exist
- [ ] No "agentbridge" skill in available_skills
- [ ] LLM still uses AgentBridge via `agentbridge` tool (not skill-triggered)

#### Step 6: Remove agentbridge-mcp-auto-setup extension

**What**: Delete template/agent/extensions/agentbridge-mcp-auto-setup/ directory.

**Dependencies**: Step 4 (functionality merged into agentbridge-router).

**Verification**:
- [ ] Directory doesn't exist
- [ ] `agentbridge_scan` tool still works (now from agentbridge-router)
- [ ] Port scanning + config writing still works

#### Step 7: Settings cleanup

**What**: Remove duplicate/overlapping packages and extensions from settings.json.

**Dependencies**: Steps 4-6 (no need for guardrails or extra packages).

**Verification**:
- [ ] `extensions` array doesn't include `@aliou/pi-guardrails`
- [ ] `packages` list doesn't include unnecessary packages
- [ ] `ctx_doctor` passes
- [ ] `mem_doctor` passes

---

### J. Token Budget Verification

After all 7 steps, measure with `get_context_usage`:

```
get_context_usage({full: true})
```

Check these line items:

| Component | Target | Check |
|-----------|-------:|-------|
| AGENTS.md | ~1,800 B | Should be visible in system prompt breakdown |
| agentbridge tool definition | ~800 B | Should be in "Available tools" section |
| memory-checkpoint tool definition | ~300 B | Should be in "Available tools" section |
| memory-hooks inject | ~100 B | "Session has N entries. M save-prompts emitted." |
| routing-hooks steer messages | ~200 B per steer (not always-on) | Steers should appear occasionally, not every turn |
| routing-hooks registered tools | 0 | No tools registered (only events) |
| agentbridge-router registered tools | 2 | `agentbridge` + `agentbridge_scan` |
| memory-hooks registered tools | 1 | `memory-checkpoint` only (removed `memory-status`) |
| Individual MCP tool defs | 0 | `directTools: false` should prevent them from appearing |
| **Total always-on** | **~2,900 B** | |

**Target breakdown**:

| Source | Bytes | % of total |
|--------|------:|:----------:|
| AGENTS.md | ~1,800 | 62% |
| agentbridge tool def | ~800 | 28% |
| memory-checkpoint tool def | ~300 | 10% |
| memory-hooks inject | ~100 | 3% |
| **Total** | **~3,000** | 100% |

Savings from current ~9,900 B: **~7,000 B (71%) always-on reduction**.

---

### K. Risk Assessment and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|------|:----------:|:------:|-----------|
| LLM forgets AgentBridge tool names | Medium | Medium — falls back to read/edit/rg, which is slower | `promptGuidelines` lists common tools. Router errors tell LLM what's available. `agentbridge_scan` lists all tools. |
| LLM forgets to call `mem_session_summary` on switch | Low | Medium — data loss on session switch | memory-hooks steer on `session_before_switch`. AGENTS.md "Session close (mandatory)" reinforces. |
| LLM doesn't save decisions without heuristic detection | Low | Low — data loss on compaction | AGENTS.md checklist is authoritative. Compaction is less frequent with pi-vcc's selective trimming. |
| `directTools: false` bypassed by pi update | Very Low | High — 44 MCP tools flood system prompt | Monitor pi releases. If flag behavior changes, fall back to `excludeTools: [list of 44 tools]` in mcp config. |
| router HTTP calls fail silently | Low | Medium — LLM gets error but may not retry | Router returns structured error messages with actionable steps. AGENTS.md says "silent fallback on error." |
| No AB hints means LLM uses grep more | Medium | Medium — one extra tool call | routing-hooks blocks grep and steers to rg. If IntelliJ is open, the LLM will discover AgentBridge through the `agentbridge` tool definition. |
| Multi-project workspace confuses auto-detection | Low | Low — LLM can pass `project` override | Router accepts optional `project` parameter. Fallback walks up cwd. Last resort returns first available server. |

---

### L. Future Opportunities (Post-Phase 1)

These are deferred to keep Phase 1 focused and low-risk:

| Feature | Why deferred | When to revisit |
|---------|-------------|-----------------|
| **pi-crew auto-routing** — `team` tool with declarative triggers (triggers, useWhen, cost) | Adds package + tool definition bytes. Phase 1's AGENTS.md priority list + routing-hooks blocking is sufficient. | After Phase 1 stabilizes, measure if LLM over-relies on bash despite routing rules. If so, pi-crew's keyword triggers could reduce thinking cost. |
| **Adaptive subagent routing** — auto-delegate tool output > 5 KB to scout | Requires monitoring tool result size + triggering subagent. Overhead of extension code not yet justified. | After Phase 1, measure tool result sizes. If large results (>5 KB) happen frequently (>10% of turns), build auto-routing. |
| **Compaction-aware memory** — engram queries post-compaction to reconstruct context | pi-vcc's `vcc_recall` already handles this. Engram's `mem_context` provides recent activity. | If post-compaction context loss becomes a common complaint. |
| **Custom TUI for agentbridge tool** — render IntelliJ responses in TUI | Cosmetic. Doesn't affect token usage. | When user wants better visual feedback for AgentBridge operations. |

---

### M. Summary: Why This Plan Succeeds

**Token savings**: 71% reduction in always-on tokens (9,900 B → 2,900 B).

**Lower cognitive load**: The LLM gets principles, not tables. Rules like "priority 1 = agentbridge, 2 = ctx_*, 3 = bash/read" are easier to follow than a 14-row routing matrix.

**Less steer noise**: 200 B of periodic save prompts eliminated. ~1.5 KB of compaction recovery table eliminated. The LLM operates on its own judgment (guided by AGENTS.md) rather than reacting to extension steers.

**Cleaner architecture**:
- routing-hooks: blocks bad patterns, enforces read-before-edit. That's it.
- memory-hooks: persists state, steers on boundary events. That's it.
- agentbridge-router: routes tool calls, handles errors, discovers servers. That's it.
- AGENTS.md: principles and rules. No reference material. That's it.

Each component has a single responsibility. No overlap, no shared state, no cross-component tracking. Just clean interfaces.

**Safer upgrade path**: Each step has a verification checklist. Steps 1-4 are independent deployments. Steps 5-7 are deletions with functional replacements already in place. Rollback means reverting one file.
