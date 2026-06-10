# Pi Packages: Description and Configuration

This document covers every package installed by the Pi setup, what it does, how it's configured, and how it's driven (passive, hooks, AGENTS.md, skills). Packages are listed in the order they appear in `bin/install-pi`.

These were picked by...errr...Bill...with very little knowledge behind it.
I've used context-mode in other setups and it's a must-have
to help reduce token usage. The others
are based on research and preference, not extensive experience, but all
with a goal of either significantly improving DX or reducing token usage.

There is a large ecosystem of pi "packages" at https://pi.dev/packages,
and of course any SKILL can be used with pi or any other harness.

See also:
- `setup/pi/pi.plan.md` -- full implementation plan with analysis and alternatives
- `template/agent/AGENTS.md` -- the generated agent behavioral config
- `template/agent/settings.json` -- the source-of-truth package list
- `docs/gui.md` -- pi-studio GUI (separate install, not covered here)

---

## Table of Contents

1. [@the-forge-flow/ultra-compress-pi](#the-forge-flowultra-compress-pi)
3. [@mrclrchtr/supi-extras](#mrclrchtrsupi-extras)
4. [pi-boomerang](#pi-boomerang)
5. [pi-qq](#pi-qq)
6. [pi-subagents](#pi-subagents)
7. [@pi-vault/pi-usage](#pi-vaultpi-usage)
8. [@mrclrchtr/supi-context](#mrclrchtrsupi-context)
9. [@juicesharp/rpiv-ask-user-question](#juicesharprpiv-ask-user-question)
10. [gentle-engram](#gentle-engram)
11. [@aliou/pi-guardrails](#alioupi-guardrails)
12. [@narumitw/pi-statusline](#narumitwpi-statusline)
13. [@sting8k/pi-vcc](#sting8kpi-vcc)
14. [context-mode](#context-mode)
15. [pi-mcp-adapter](#pi-mcp-adapter)
16. [AgentBridge Skill](#agentbridge-skill)

---

## @the-forge-flow/ultra-compress-pi

**Type:** Utility / Compression | **Token cost:** Zero (local MCP tool) | **Driven by:** Hooks + AGENTS.md recommendations

Ultra-compress is a helper package that provides aggressive, lossless (or tunable lossy) compression for large tool outputs and archived session artifacts. It exposes an MCP tool `ultra_compress` with subcommands to compress, decompress, and summarize large payloads. When integrated with context-mode and hooks, it can transparently compress large outputs before they enter the index or conversation, reducing token usage and storage footprint.

### What it does

- Provides `ultra_compress` MCP tool for compress/decompress/summarize
- Offers tunable compression profiles (lossless, lossy-light, lossy-aggressive)
- Integrates with context-mode hooks to compress large fetched pages or long command outputs before indexing
- Can produce compact summaries suitable for FTS5 indexing when full payloads are unnecessary

### Configuration

**settings.json**: None required. Optional fields (when present) can adjust default compression profile and size thresholds:

```json
{"ultraCompress": {"defaultProfile": "lossless", "thresholdBytes": 10240}}
```

**Environment variables**

- `ULTRA_COMPRESS_PROFILE` — default compression profile
- `ULTRA_COMPRESS_THRESHOLD` — size in bytes above which outputs are auto-compressed

### How it's driven

- Hooks (e.g., `tool_result` and `session_start`) can call `ultra_compress` to reduce payloads
- AGENTS.md recommendations can enable automatic compression for long reads, web fetches, or test logs
- Users can call the MCP tool directly for manual compression tasks

---

## @mrclrchtr/supi-extras

**Type:** Utility / UX | **Token cost:** Zero (UI enhancements) | **Driven by:** Passive (aliases) + slash commands

SuPi extras — command aliases, skill shorthand, tab spinner, /supi-stash prompt stash with TUI overlay, and other small utilities that improve the Pi user experience.

### What it does

- Command aliases: shorthand for common commands (`/s` for `/status`, `/h` for `/help`, etc.)
- Skill shorthand: quick skill activation syntax
- Tab spinner: visual feedback during long operations
- `/supi-stash`: Save and recall prompts with TUI overlay (like a clipboard for prompts)
- Other small UX improvements

### Configuration

**Self-configuring.** No settings.json fields required. Optional customization:

```json
{
  "supiExtras": {
    "aliases": {
      "s": "status",
      "h": "help"
    },
    "spinner": true
  }
}
```

### Slash commands

| Command | Description |
|---------|-------------|
| `/supi-stash` | Open prompt stash TUI (save/recall prompts) |
| `/supi-stash save <name>` | Save current prompt to stash |
| `/supi-stash load <name>` | Load prompt from stash |
| Command aliases | `/s`, `/h`, etc. (configurable) |

### How it's driven

**Passive for aliases and spinner.** User-initiated for `/supi-stash`. No AGENTS.md configuration. No hooks that affect agent behavior.

---

## pi-boomerang

**Type:** Orchestration / Autonomous | **Token cost:** Varies (context collapse mechanism) | **Driven by:** Slash commands + AGENTS.md task delegation

Token-efficient autonomous task execution with context collapse. Allows the agent to work on long-running tasks while periodically collapsing intermediate context to maintain a compact working memory.

### What it does

- Executes multi-step tasks autonomously
- Periodically collapses context to prevent token overflow
- Maintains task continuity across context resets
- Returns to user with final result or when blocked
- Tracks progress and intermediate states

### Configuration

**settings.json**:

```json
{
  "boomerang": {
    "collapseThreshold": 50000,
    "maxIterations": 20,
    "checkpointInterval": 5
  }
}
```

| Field | Values | Default | Description |
|-------|--------|---------|-------------|
| `collapseThreshold` | tokens | `50000` | Context size at which to trigger collapse |
| `maxIterations` | number | `20` | Max autonomous iterations before returning |
| `checkpointInterval` | number | `5` | Save state every N iterations |

### Slash commands

| Command | Description |
|---------|-------------|
| `/boomerang <task>` | Start autonomous task execution |
| `/boomerang status` | Check status of running task |
| `/boomerang stop` | Halt autonomous execution |

### How it's driven

**User-initiated** via `/boomerang` command. **AGENTS.md** can define task types suitable for autonomous execution:
- Multi-file refactors spanning dozens of files
- Large-scale migrations
- Batch processing operations
- Research + implementation cycles

---

## pi-qq

**Type:** UI | **Token cost:** Zero (user-initiated, no model-facing tools) | **Driven by:** Slash command

Side-channel question command. Lets the user ask the same model a one-off question without polluting the main conversation transcript.

This is not a sub-agent. Just for a quick side note on what's going on.

### What it does

- User types `/qq <question>` to ask the model something
- Answer appears in an overlay
- The question and answer never enter the main transcript
- Uses the same model as the main conversation

### Configuration

**Self-configuring.** No settings.json fields, no environment variables, no manual setup.

### Slash commands

| Command | Description |
|---------|-------------|
| `/qq <question>` | Ask a side question to the same model |
| `/qq-history` | See history of quick questions |

### How it's driven

**User-initiated only.** The `/qq` command is typed by the user. The agent never triggers it. No hooks, no AGENTS.md configuration needed.

AGENTS.md documents when to suggest `/qq` to the user:
- Quick lookups: "what's the syntax for X?"
- Clarifications: "does this function handle null?"
- Second opinions: "is there a better approach?"

**Note:** This package replaces the deprecated `@juicesharp/pi-btw` package.

---

## pi-subagents

**Type:** Orchestration | **Token cost:** Context fork per agent (independent) | **Driven by:** Slash commands + AGENTS.md dispatch rules + hooks

The native Pi subagent system. Provides parallel fan-out to builtin agents, worktree isolation, structured output validation, and background execution with status/interrupt/resume.

### What it does

- Runs specialized subagents that fork the conversation context
- Supports sequential chains and parallel fan-out
- Each agent runs in isolation (optionally with git worktree)
- Agents can have their own model, tools, and system prompt
- Background execution with status polling, interrupt, and resume

### Builtin agents

| Agent | Purpose | Typical duration |
|-------|---------|-----------------|
| scout | Fast codebase recon, file finding | <5 min |
| researcher | Web/docs research, external knowledge | <15 min |
| planner | Implementation plans, multi-step tasks | <10 min |
| worker | Implementation, parallel execution | <30 min |
| reviewer | Code review, quality checks | <10 min |
| oracle | Second opinion, architectural advice | <5 min |
| context-builder | Large context gathering, summarization | <15 min |
| delegate | General delegation, unknown scope | varies |

### Configuration

#### Agent definition files

Custom agents are defined in `.pi/agent/agents/*.md` with YAML frontmatter:

```markdown
---
name: my-agent
package: local
description: Does something specific
tools: ["Read", "Edit", "Bash"]
extensions: ["@aliou/pi-guardrails"]
model: gpt-4.1
fallbackModels: ["claude-sonnet-4"]
thinking: true
systemPromptMode: replace
inheritProjectContext: true
inheritSkills: true
skills: ["pi_caveman"]
maxSubagentDepth: 2
---

You are a specialized agent that...
```

#### Frontmatter keys

| Key | Type | Default | Description |
|-----|------|---------|-------------|
| `name` | string | required | Agent identifier |
| `package` | string | `"local"` | Package source |
| `description` | string | required | What the agent does |
| `tools` | string[] | inherited | Tools available to the agent |
| `extensions` | string[] | inherited | Extensions loaded |
| `model` | string | inherited | Model to use |
| `fallbackModels` | string[] | none | Fallback models if primary fails |
| `thinking` | boolean | `false` | Enable thinking/reasoning mode |
| `systemPromptMode` | `"append"`, `"replace"` | `"append"` | How to combine with parent prompt |
| `inheritProjectContext` | boolean | `true` | Inherit project context files |
| `inheritSkills` | boolean | `true` | Inherit loaded skills |
| `skills` | string[] | none | Additional skills to load |
| `maxSubagentDepth` | number | `3` | Max nesting depth for sub-subagents |

### Slash commands

| Command | Description |
|---------|-------------|
| `/run <agent> <task>` | Run a single agent on a task |
| `/chain <agent1> <agent2> ...` | Run agents sequentially (output of each feeds next) |
| `/parallel <agent1> <agent2> ...` | Run agents in parallel |
| `/run-chain <task>` | Auto-select and chain agents based on task |
| `/subagents-doctor` | Check agent health and configuration |

### How it's driven

**Slash commands** are the primary interface. The user (or AGENTS.md dispatch rules) triggers agents via `/run`, `/chain`, `/parallel`, or `/run-chain`.

**AGENTS.md** contains a full "Subagents" section defining:
- Which agent to use for which task type (dispatch rules)
- When to use subagents vs direct execution
- Max duration per agent type

**Hooks:**
- `session_start` -- registers builtin agents
- `before_agent_start` -- configures agent-specific tools and models

### Dispatch rules (from AGENTS.md)

- Single file edit -> direct (no subagent)
- Multi-file refactor -> planner -> worker(s)
- Research question -> researcher
- Code review -> reviewer
- Architecture decision -> oracle
- Unknown scope -> scout first, then decide

---

## @pi-vault/pi-usage

**Type:** Analytics (display-only) | **Token cost:** Zero | **Driven by:** Slash command (user-initiated)

Aggregated usage statistics across all local Pi sessions. Tracks per-provider and per-model metrics. Purely user-facing -- no model-facing tools, no hooks that affect behavior.

### What it displays

Per-provider and per-model:
- Sessions count
- Messages count
- Cost
- Total tokens
- Input tokens
- Output tokens
- Cache reads
- Cache writes

Period switching: Today / This Week / Last Week / All Time.

### Configuration

**Self-configuring.** No settings.json fields, no environment variables. Install and it works. Collects data from provider responses automatically.

### Slash commands

| Command | Description |
|---------|-------------|
| `/usage` | Open usage dashboard (cached, fast) |
| `/usage:refresh` | Force live provider refresh, then open dashboard |

### How it's driven

**User-initiated.** The `/usage` command opens the dashboard on demand. Data collection is passive (happens on every provider response), but viewing is explicit.

No AGENTS.md configuration. No hooks that affect agent behavior.

---

## @mrclrchtr/supi-context

**Type:** Utility / Diagnostics | **Token cost:** Zero (slash command UI) | **Driven by:** Slash command + AGENTS.md recommendations

Adds a `/supi-context` command to Pi that inspects how the current session is spending its context window. Useful for debugging context consumption, token budgeting, and verifying compaction behavior.

### What it shows

- Model name and active context window size
- Total token usage (approximate) broken down into categories: system prompt, user messages, assistant messages, tool calls, tool results, other, autocompact buffer, and free space
- Visual usage bar and per-category counts
- Per-instruction-file token cost and origin (project vs global)
- Active skill token usage and injected context snippets
- Compaction notes when older turns were summarized
- Provider extension info from shared context-provider registry

### Configuration

No explicit settings required. It reads runtime state (context stats) from active session and from context-mode / supi-core hooks when available. Add to AGENTS.md recommendations to suggest running `/supi-context` when audits of token usage are needed.

### Slash commands

| Command | Description |
|---------|-------------|
| `/supi-context` | Display detailed context window breakdown |

### How it's driven

**User-initiated** via `/supi-context`. **AGENTS.md** can recommend when to use it:
- Before expensive operations
- When debugging token overruns
- To verify compaction effectiveness
- When switching models

---

## @juicesharp/rpiv-ask-user-question

**Type:** UI | **Token cost:** ~150-300 per call | **Driven by:** Passive (agent-invoked tool)

Structured user questioning tool. When the agent needs user input from a set of options, it uses this tool to present a rich dialog instead of a raw text prompt.

### What it does

- Presents multi-question dialogs with tab navigation
- Side-by-side preview pane for each option
- Per-option notes/descriptions
- Multi-select checkboxes
- Submit review tab
- Localized UI (Deutsch, English, Espanol, Francais, and more)
- 182KB package

### Configuration

**Self-configuring.** No settings.json fields, no environment variables, no manual setup. Install and it works.

### MCP tool

`ask_user_question` -- the agent calls this when it needs structured user input.

Schema:

```ts
ask_user_question({
  questions: [{
    question: string,       // The question text
    header: string,         // Short label (max 30 chars)
    options: [{
      label: string,        // Display text (1-5 words)
      description: string,  // Explanation of choice
      preview?: string      // Optional preview content
    }],
    multiSelect?: boolean   // Allow selecting multiple choices (default: false)
  }]
})
```

When `multiSelect` is false (default), the user selects one option. When true, the user can select multiple. A "Type your own answer" option is added automatically unless `custom` is explicitly disabled.

### How it's driven

**Passive.** The tool is available to the agent whenever it needs structured user input. No hooks, no slash commands, no AGENTS.md configuration. The agent decides when to use it based on the nature of the question.

---

## gentle-engram

**Type:** Memory | **Token cost:** ~150-300 per MCP tool call | **Driven by:** MCP tools + hooks + AGENTS.md memory triggers

Session-level memory system. Stores decisions, preferences, and lessons learned during the session in SQLite with FTS5 search. Connects to the Engram Go binary (4.1k stars, MIT license) which provides MCP, HTTP, and TUI interfaces.

### What it does

- Captures and stores session-level decisions, preferences, and lessons
- Full-text search (FTS5) over stored memories
- Session summary generation
- Memory relevance judgment
- Health diagnostics
- The Engram Go binary is installed automatically when you `pi install npm:gentle-engram`

### Scope comparison

| | gentle-engram | Engram (full) |
|---|---|---|
| **Scope** | Session-level | Long-term |
| **Content** | Decisions, preferences, lessons | Documents, relationships, knowledge graphs |
| **Access** | MCP tools (`mem_*`) | MCP tools (`remember`, `recall`, `forget`) |
| **Trigger** | Automatic (hooks) + manual | Manual (explicit ingestion) |

### Configuration

No settings.json fields beyond being listed in the `packages` array. The Engram binary manages its own storage.

### MCP tools

| Tool | Description |
|------|-------------|
| `mem_search` | Search stored memories with FTS5 |
| `mem_context` | Get relevant context for the current conversation |
| `mem_save` | Save a memory/decision with metadata |
| `mem_session_summary` | Get a summary of the current session |
| `mem_judge` | Evaluate the relevance of a memory |
| `mem_doctor` | Check memory system health |

### Slash commands

| Command | Description |
|---------|-------------|
| `/memory-checkpoint` | Force consolidation with a reason |

### How it's driven

**Hooks (automatic behavior):**

| Hook | Behavior |
|------|----------|
| `session_start` | Connect to gentle-engram, verify Engram binary is running |
| `session_before_compact` | Trigger gentle-engram consolidation checkpoint |
| `after_provider_response` | Capture decisions/preferences from the response |

**AGENTS.md** defines:
- What to remember (priority table: high/medium/low)
- When to checkpoint (session end, project switch, after bug fix, user says "remember this", before destructive ops)
- Capture triggers (significant decisions, debugging breakthroughs, user corrections)

**Priority table (from AGENTS.md):**

| Priority | Capture | Examples |
|----------|---------|----------|
| High | Always | User preferences, architecture decisions, bug fixes with root cause, project conventions, tool/library choices with reasons |
| Medium | If convenient | Dead-ended explorations, config changes, test results |
| Low | Skip | Routine file reads, standard errors, obvious next steps |

---

## @aliou/pi-guardrails

**Type:** Safety | **Token cost:** Zero (event interceptor, no model-facing tools) | **Driven by:** Hooks + settings.json config + AGENTS.md override protocol

Three Pi extensions for safety: file protection policies, path access control, and dangerous command detection. Operates as an event interceptor -- it never exposes tools to the model. Instead, it hooks into `tool_call` events to intercept and evaluate actions before they execute.

### What it does

Three sub-extensions in one package:

1. **guardrails** -- file protection policies, settings, onboarding, examples
2. **path-access** -- controls file access outside the current working directory. Modes: `allow` (permit all), `block` (deny all), `ask` (prompt user)
3. **permission-gate** -- detects and confirms/blocks dangerous shell commands. Catches: recursive deletes, privileged ops, disk formatting, broad permission changes

### Configuration

#### settings.json

```json
{
  "extensions": ["@aliou/pi-guardrails"],
  "guardrails": {
    "pathAccess": {
      "mode": "ask",
      "allowPaths": [".pi/", "setup/pi/"]
    },
    "permissionGate": {
      "autoDeny": ["rm -rf /", "mkfs", "dd if="]
    }
  }
}
```

#### Fields

| Field | Values | Default | Description |
|-------|--------|---------|-------------|
| `extensions` | `["@aliou/pi-guardrails"]` | -- | Must be listed to activate |
| `guardrails.pathAccess.mode` | `"allow"`, `"block"`, `"ask"` | `"ask"` | How to handle access outside CWD |
| `guardrails.pathAccess.allowPaths` | `string[]` | `[]` | Paths always allowed (relative to CWD) |
| `guardrails.permissionGate.autoDeny` | `string[]` | `["rm -rf /", "mkfs", "dd if="]` | Patterns that are always denied without prompting |

### How it's driven

**Hooks (automatic interception):**

| Hook | Behavior |
|------|----------|
| `tool_call` | Intercepts every tool call. Checks path-access rules. Checks permission-gate patterns. Prompts user if in `ask` mode. |
| `before_agent_start` | Injects guardrails context into the system prompt so the model knows the rules |

**AGENTS.md** defines the override protocol:
1. Read the confirmation prompt carefully
2. Select "Allow for session" for repeated legitimate access
3. Select "Allow once" for one-off exceptions
4. **Never** select "Always allow" for destructive operations

### Token cost

Zero. The guardrails operate as event interceptors, not as model-facing tools. They add no tokens to the context window.

---

## @narumitw/pi-statusline

**Type:** UI (display-only) | **Token cost:** Zero | **Driven by:** Passive (renders automatically)

Rich footer statusline that replaces the default Pi footer. Purely display -- no model-facing tools, no hooks that affect agent behavior, no configuration beyond theme selection.

### What it displays

- Current model and thinking level
- Git branch and project directory
- Active tool (when a tool is running)
- Context usage percentage
- Token totals and estimated cost
- Clock

Extension statuses from other packages appear on a compact line below the main statusline.

### Configuration

#### Environment variable

| Variable | Values | Default | Description |
|----------|--------|---------|-------------|
| `PI_STATUSLINE_PRESET` | `classic`, `tokyo-night`, `ansi` | `tokyo-night` | Statusline theme preset |

Set in your shell profile:

```bash
export PI_STATUSLINE_PRESET="tokyo-night"
```

### How it's driven

**Passive.** The statusline renders on every turn automatically. No user action required. No AGENTS.md configuration. No hooks that affect behavior. No slash commands.

---

## @sting8k/pi-vcc

**Type:** Compaction / Context Management | **Token cost:** Zero (algorithmic, no LLM calls) | **Driven by:** Hooks + settings.json config

Algorithmic conversation compactor for Pi. Produces transcript-preserving structured summaries without making LLM calls. Achieves 35-99% context reduction through lossless structural compression.

### What it does

- Compacts conversation history algorithmically (no LLM cost)
- Preserves full transcript integrity
- Maintains structured summaries by turn
- Supports multiple compression strategies
- Integrates with Pi's native compaction system
- 35-99% reduction in context window usage

### Configuration

#### settings.json

```json
{
  "vcc": {
    "enabled": true,
    "strategy": "aggressive",
    "minTurnsBeforeCompact": 10,
    "targetReduction": 0.7
  }
}
```

| Field | Values | Default | Description |
|-------|--------|---------|-------------|
| `enabled` | `true`, `false` | `true` | Enable/disable VCC compaction |
| `strategy` | `"conservative"`, `"balanced"`, `"aggressive"` | `"balanced"` | Compression strategy |
| `minTurnsBeforeCompact` | number | `10` | Minimum turns before triggering compaction |
| `targetReduction` | `0.0` to `1.0` | `0.7` | Target reduction fraction (0.7 = 70% reduction) |

### How it's driven

**Hooks (automatic):**

| Hook | Behavior |
|------|----------|
| `session_before_compact` | Intercept Pi's compaction request, apply VCC algorithm |
| `session_after_compact` | Verify compaction results, update metrics |

**AGENTS.md** can reference VCC behavior:
- No LLM cost for compaction
- Full transcript preserved in VCC format
- Use `/vcc-recall` to search compacted history

### Slash commands

| Command | Description |
|---------|-------------|
| `/vcc-recall <query>` | Search compacted history with regex or keywords |

---

## context-mode

**Type:** Infrastructure | **Token cost:** ~200 proxy overhead + per-tool varies | **Driven by:** MCP tools + AGENTS.md routing rules + hooks

Output reduction and context control system. The core philosophy: raw bytes should never enter conversation memory. Process data in a sandbox, return only the derived answer. Uses SQLite+FTS5 backend for knowledge base indexing and semantic search.

### What it does

- Runs code in sandboxed subprocesses (JS, TS, Python, Ruby, Rust, Perl, Go, Shell)
- Processes files without loading raw bytes into conversation context
- Fetches web content, indexes it in FTS5, returns only previews
- Provides unified knowledge base search with BM25 ranking
- Tracks context consumption statistics

### Configuration

#### settings.json (via pi-mcp-adapter)

context-mode is configured as an MCP server in `.mcp.json` or `~/.pi/agent/settings.json`:

```json
{
  "mcpServers": {
    "context-mode": {
      "type": "stdio",
      "command": "context-mode",
      "env": {
        "CONTEXT_MODE_STORAGE": "sqlite",
        "CONTEXT_MODE_FTS": "fts5"
      }
    }
  }
}
```

#### Environment variables

| Variable | Value | Description |
|----------|-------|-------------|
| `CONTEXT_MODE_STORAGE` | `sqlite` | Storage backend (only `sqlite` is supported) |
| `CONTEXT_MODE_FTS` | `fts5` | Full-text search engine (only `fts5` is supported) |

### MCP tools

| Tool | Description | Token cost |
|------|-------------|------------|
| `ctx_execute` | Run code in sandboxed subprocess. Only `console.log()` output enters context. | ~200 proxy |
| `ctx_execute_file` | Read file into sandbox, run code over it. Only printed output enters context. | ~200 proxy |
| `ctx_fetch_and_index` | Fetch URL, convert to markdown, index in FTS5, return previews only. | ~200 proxy |
| `ctx_search` | Search unified knowledge base with BM25 + trigram matching. | ~200 proxy |
| `ctx_index` | Store content in FTS5 knowledge base for later retrieval. | ~200 proxy |
| `ctx_batch_execute` | Run multiple commands in one call, auto-index output, return search results. | ~200 proxy |
| `ctx_stats` | Return context consumption statistics for current session. | ~200 proxy |
| `ctx_purge` | Delete indexed content. Destructive -- requires `confirm: true`. | ~200 proxy |
| `ctx_doctor` | Diagnose context-mode installation, return status report. | ~200 proxy |

### Slash commands

| Command | Description |
|---------|-------------|
| `/ctx-stats` | Display context consumption statistics |
| `/ctx-doctor` | Diagnose context-mode installation |
| `/ctx-upgrade` | Update context-mode to latest version |
| `/ctx-purge` | Wipe/reset knowledge base (destructive, requires `confirm: true`) |

### How it's driven

**AGENTS.md** contains extensive routing rules:

**Always route through context-mode:**
- File reads > 200 lines
- Grep/ripgrep results > 50 matches
- Log file analysis
- Large command output (> 2 KB)
- Web page fetches for research
- Multi-file analysis

**Use direct tools:**
- Single file edits (need exact bytes)
- Short commands (< 20 lines output)
- Git operations (status, diff, log)
- Directory listings
- File writes

**Token budget limits (from AGENTS.md):**

| Operation | Max tokens | Action if exceeded |
|-----------|------------|-------------------|
| Single tool output | 5,000 | Truncate via context-mode |
| File read | 2,000 lines | Use `ctx_execute_file` |
| Grep results | 50 matches | Use rg in `ctx_execute` |
| Web fetch | 50 KB | Use `ctx_fetch_and_index` |

**Red flags (always route through context-mode):**
- Stack traces, hex dumps, binary data
- Full file diffs
- Test suite results
- Build logs

**Hooks:**
- `session_start` -- initialize context-mode FTS5 index
- `tool_result` -- process large outputs through context-mode for reduction

### The Think-in-Code philosophy

context-mode enforces a core principle: **program the analysis, don't compute it by reading raw data into conversation.** Instead of reading a 700 KB log file into context and then analyzing it, write a script that processes the log in the sandbox and prints only the 3 KB summary. The 700 KB never enters conversation memory; only the 3 KB summary does.

---

## pi-mcp-adapter

**Type:** Infrastructure | **Token cost:** ~200 for proxy + 150-300 per exposed MCP tool | **Driven by:** Passive infrastructure (consumed by other packages and AGENTS.md routing rules)

The native MCP (Model Context Protocol) support for vanilla Pi. Without this package, Pi cannot connect to any MCP server. It provides a proxy tool that routes calls to configured MCP servers, conserving context via lazy server connection.

### What it does

- Provides the MCP proxy tool that Pi uses to communicate with MCP servers
- Automatically reads MCP config from multiple locations (see precedence below)
- Supports lazy, eager, and keep-alive server lifecycle modes
- Can expose individual MCP server tools as direct Pi tools (bypassing the proxy)
- Handles MCP UI integration and compatibility imports

### Configuration

#### MCP config file locations (checked in order)

1. `~/.config/mcp/mcp.json` -- global user config
2. `<Pi agent dir>/mcp.json` -- Pi agent directory
3. `.mcp.json` -- project root (shared across hosts, checked into git)
4. `.pi/mcp.json` -- project Pi directory

#### MCP server definition format

```json
{
  "mcpServers": {
    "<server-name>": {
      "type": "stdio",
      "command": "<binary>",
      "args": ["<arg1>", "<arg2>"],
      "env": {
        "KEY": "value"
      }
    }
  }
}
```

#### Per-server settings

| Field | Values | Default | Description |
|-------|--------|---------|-------------|
| `lifecycle` | `"lazy"`, `"eager"`, `"keep-alive"` | `"lazy"` | When to start the server. Lazy = on first tool call. Eager = on session start. Keep-alive = always running. |
| `idleTimeout` | milliseconds | varies | How long to keep a lazy server alive after last use |
| `directTools` | `true`, `false`, `string[]` | `false` | Expose MCP tools directly as Pi tools (bypasses proxy). `true` = all tools, `string[]` = specific tool names. Costs 150-300 tokens per exposed tool. |
| `exposeResources` | `boolean` | `false` | Whether to expose MCP resources as Pi tools |

#### Environment variables

None for pi-mcp-adapter itself. Environment variables for MCP servers are passed through the `env` field in the server definition.

### How it's driven

**Passive infrastructure.** pi-mcp-adapter is consumed by other packages (context-mode, gentle-engram) and by AGENTS.md routing rules. The agent never calls pi-mcp-adapter directly.

AGENTS.md references it indirectly through the MCP Servers section and context-mode routing rules. The routing rules in AGENTS.md determine when the agent should use MCP tools vs direct tools.

### Our setup's MCP config

In `.mcp.json`:

```json
{
  "mcpServers": {
    "agentbridge": {
      "type": "http",
      "url": "http://localhost:8642/mcp"
    }
  }
}
```

context-mode is configured separately (see above).

---


---


---

## AgentBridge Skill

**Type:** Skill (not a package) | **Token cost:** Zero (loaded on-demand) | **Driven by:** Skill auto-loading on task keywords

A skill file deployed from `template/agent/skills/agentbridge/SKILL.md` to `~/.pi/agent/skills/agentbridge/`. Provides comprehensive documentation for all AgentBridge MCP tools.

### What it does

- Auto-loaded when tasks involve symbol operations, refactoring, or IDE-native code intelligence
- Documents 14 primary tools (search, find, refactor, replace, move, etc.)
- Provides refactor action catalog (rename, extract_method, inline, safe_delete)
- Documents verification workflow and multi-step edit patterns

### Deployment

Deployed by `bin/install-pi` from `template/agent/skills/agentbridge/` to `~/.pi/agent/skills/agentbridge/`. No npm install required — it's a markdown skill file.

### How it's driven

**Skill auto-loading.** Pi discovers skills from `~/.pi/agent/skills/*/SKILL.md` and loads them when the task description matches trigger keywords in the skill's `description` frontmatter.

---

## Summary

### By type

| Type | Packages | Token cost |
|------|----------|------------|
| **Infrastructure** | pi-mcp-adapter, context-mode | ~200 proxy + per-tool |
| **Orchestration** | pi-subagents, pi-boomerang | Context fork / collapse |
| **Memory** | gentle-engram | ~150-300 per tool call |
| **Safety** | @aliou/pi-guardrails | Zero |
| **Compaction** | @sting8k/pi-vcc | Zero (algorithmic) |
| **Compression** | @the-forge-flow/ultra-compress-pi | Zero (local) |
| **UI (interactive)** | @juicesharp/rpiv-ask-user-question, pi-qq | ~150-300 / Zero |
| **Utility** | @mrclrchtr/supi-context, @mrclrchtr/supi-extras, @pi-vault/pi-usage | Zero |

### By driver mechanism

| Mechanism | Packages |
|-----------|----------|
| **Passive infrastructure** | pi-mcp-adapter |
| **Slash commands only** | pi-qq, @pi-vault/pi-usage, @mrclrchtr/supi-context |
| **Slash commands + autonomous** | pi-boomerang |
| **MCP tools + AGENTS.md routing** | context-mode |
| **MCP tools + hooks + AGENTS.md** | gentle-engram |
| **Hooks + settings.json + AGENTS.md** | @aliou/pi-guardrails, @sting8k/pi-vcc |
| **Hooks + AGENTS.md** | @the-forge-flow/ultra-compress-pi |
| **Slash commands + hooks + AGENTS.md** | pi-subagents |
| **Agent-invoked tool (passive)** | @juicesharp/rpiv-ask-user-question |
| **Passive + slash commands** | @mrclrchtr/supi-extras |

### Configuration touchpoints

| Touchpoint | Packages configured there |
|------------|--------------------------|
| `template/agent/settings.json` `packages` array | All 15 |
| `template/agent/settings.json` `extensions` array | @aliou/pi-guardrails |
| `template/agent/settings.json` `guardrails` object | @aliou/pi-guardrails |
| `template/agent/settings.json` `vcc` object | @sting8k/pi-vcc |
| `template/agent/settings.json` `boomerang` object | pi-boomerang |
| `template/agent/settings.json` `supiExtras` object | @mrclrchtr/supi-extras |
| `template/agent/settings.json` `ultraCompress` object | @the-forge-flow/ultra-compress-pi |
| `PI_STATUSLINE_PRESET` env var | @narumitw/pi-statusline |
| `CONTEXT_MODE_STORAGE` / `CONTEXT_MODE_FTS` env vars | context-mode |
| `ULTRA_COMPRESS_PROFILE` / `ULTRA_COMPRESS_THRESHOLD` env vars | @the-forge-flow/ultra-compress-pi |
| `.pi/agent/agents/*.md` | pi-subagents (custom agent definitions) |
