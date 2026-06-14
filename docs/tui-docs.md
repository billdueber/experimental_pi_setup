# TUI Documentation

## Packages

### pi-boomerang

Token-efficient autonomous task execution with automatic context summarization. Lets the agent work on long tasks without consuming excessive context.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/boomerang <task>` | Execute task autonomously; replaces turn history with summary |
| Slash command | `/boomerang /scout "task"` | Chain templates together |
| Slash command | `/boomerang auto on` | Enable auto-boomerang mode |
| Hotkey | `Ctrl+Alt+B` | Toggle auto-boomerang |
| Slash command | `/boomerang-cancel` | Cancel mid-task without summary |

### pi-qq

Ask side questions in pi without polluting the main transcript.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/qq <question>` | Ask side question in isolated context |
| Hotkey | `Alt+Q` | Trigger qq command |

### @pi-vault/pi-usage

Pi extension that displays aggregated usage statistics across all sessions.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/usage` | Show token/cost breakdown by provider/model |

### @mrclrchtr/supi-context

Detailed context usage report via slash command.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `get_context_usage` | Get detailed context window analysis |
| Slash command | `/supi-context` | TUI-only manual trigger for context usage |

### @the-forge-flow/ultra-compress-pi

Level-based runtime output compression and markdown file compression.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/caveman` | Toggle compression on/off |
| Slash command | `/caveman lite` | Professional, no-fluff mode |
| Slash command | `/caveman full` | Classic compression |
| Slash command | `/caveman ultra` | Maximum compression |
| Slash command | `/caveman off` | Disable |
| Slash command | `/caveman config` | Open settings dialog |

### gentle-engram

Persistent memory for Pi agents — one local-or-cloud brain shared across sessions, compactions, and MCP agents.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `mem_save` | Save observation to persistent memory |
| Tool | `mem_search` | Search memory by topic/keyword |
| Tool | `mem_update` | Update existing memory |
| Tool | `mem_delete` | Delete memory observation |
| Tool | `mem_context` | Get recent context |
| Tool | `mem_stats` | Get memory statistics |
| Tool | `mem_timeline` | Get observation timeline |
| Tool | `mem_get_observation` | Retrieve full observation |
| Tool | `mem_session_summary` | Save session summary |
| Tool | `mem_session_start` | Start session tracking |
| Tool | `mem_session_end` | End session tracking |
| Tool | `mem_suggest_topic_key` | Get topic key suggestion |
| Tool | `mem_save_prompt` | Save prompt to memory |
| Tool | `mem_review` | Review memory observations |
| Tool | `mem_compare` | Compare two observations |
| Tool | `mem_current_project` | Get current project |
| Tool | `mem_doctor` | Diagnose memory system |
| Tool | `mem_capture_passive` | Capture passive memory |

### @sting8k/pi-vcc

Algorithmic conversation compactor for pi — transcript-preserving structured summaries, no LLM calls.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `vcc_recall` | Search session history |

### context-mode

MCP plugin that saves 98% of your context window. Sandboxed code execution, FTS5 knowledge base, and intent-driven search.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `ctx_execute` | Run code in sandboxed subprocess |
| Tool | `ctx_execute_file` | Process file in sandbox without polluting context |
| Tool | `ctx_index` | Store content in searchable knowledge base |
| Tool | `ctx_search` | Query indexed knowledge base |
| Tool | `ctx_fetch_and_index` | Fetch URL and index content |
| Tool | `ctx_batch_execute` | Run multiple commands, auto-indexed |
| Tool | `ctx_shell` | Run shell commands |
| Tool | `ctx_read` | Read file contents |
| Tool | `ctx_ls` | List directory contents |
| Tool | `ctx_find` | Find files by glob |
| Tool | `ctx_grep` | Search file contents |
| Tool | `lean_ctx` | Run lean-ctx CLI directly |
| Tool | `ctx_call` | Invoke lean-ctx tools by name |
| Tool | `ctx_edit` | Edit file via search-replace |
| Tool | `ctx_expand` | Retrieve firewalled output |
| Tool | `ctx_graph` | Unified code graph operations |
| Tool | `ctx_knowledge` | Persistent project knowledge |
| Tool | `ctx_overview` | Task-relevant project map |
| Tool | `ctx_provider` | External context providers |
| Tool | `ctx_session` | Cross-session memory |
| Tool | `ctx_stats` | Context consumption statistics |
| Tool | `ctx_doctor` | Context-mode diagnostics |
| Tool | `ctx_upgrade` | Update context-mode |
| Tool | `ctx_purge` | Purge knowledge base |
| Tool | `ctx_insight` | Open analytics dashboard |

### pi-mcp-adapter

MCP (Model Context Protocol) adapter extension for Pi coding agent.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/mcp` | Interactive MCP panel and onboarding |
| Slash command | `/mcp setup` | Guided MCP configuration setup |
| Slash command | `/mcp tools` | List all MCP tools |
| Slash command | `/mcp reconnect` | Reconnect all servers |
| Slash command | `/mcp reconnect <server>` | Reconnect specific server |
| Slash command | `/mcp logout <server>` | Clear OAuth credentials |
| Slash command | `/mcp-auth` | OAuth server picker UI |
| Slash command | `/mcp-auth <server>` | OAuth setup for specific server |

### pi-lean-ctx

Pi extension for lean context — aggressive pruning of non-essential transcript content.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `lean_ctx` | Run lean-ctx CLI commands |

### @vanillagreen/pi-qol

Quality-of-life extension for Pi: compact statusline, multiline input, session naming and search, scheduled prompts, notifications, and permission gate.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/search` | Browse previous sessions |
| Slash command | `/context` | Show context usage breakdown |
| Slash command | `/handoff <goal>` | Draft focused prompt for new session |
| Slash command | `/schedule 20m <message>` | Schedule delayed prompt |
| Slash command | `/rename` | Rename current session |

### @vanillagreen/pi-extension-manager

Package manager and settings editor for Pi packages installed by vstack, npm, git, or local path.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/extensions` | Open package manager UI |
| Slash command | `/extensions:settings` | Open settings editor |
| Slash command | `/extensions:enable` | Recovery command to enable package |

### pi-chrome

Chrome browser automation extension for Pi — Chrome DevTools Protocol bridge with security-conscious permissions.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/chrome onboard` | Initial setup (opens chrome://extensions) |
| Slash command | `/chrome authorize` | Authorize Chrome access |
| Slash command | `/chrome revoke` | Revoke Chrome access |
| Slash command | `/chrome doctor` | Verify connection |
| TUI-only tools | `chrome_*` | CDP operations (tab, navigate, screenshot, etc.) |

### pi-caveman

Token-efficient output compression — cuts ~75% of output tokens while keeping technical accuracy.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/caveman` | Toggle compression mode |
| Slash command | `/caveman lite` | Professional compression |
| Slash command | `/caveman full` | Full caveman mode |
| Slash command | `/caveman ultra` | Maximum compression |
| Slash command | `/caveman wenyan-lite` | Semi-classical Chinese compression |
| Slash command | `/caveman wenyan` | Full 文言文 compression |
| Slash command | `/caveman wenyan-ultra` | Extreme 文言文 |
| Slash command | `/caveman micro` | Experimental minimized mode |
| Slash command | `/caveman off` | Disable compression |

### @fitchmultz/pi-stash

Editor draft stashing extension for Pi — stash in-progress text, send something else, restore afterward.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/stash` | Stash current editor text |
| Slash command | `/stash-list` | List stashed drafts |
| Hotkey | `Ctrl+Shift+S` | Stash current editor |
| Hotkey | `Ctrl+Shift+R` | Restore stashed text |

### @neilurk12/pi-clean-footer

Clean footer extension for Pi — smart model names, git status, context usage, and cost display.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Slash command | `/footer toggle` | Toggle footer visibility |
| Slash command | `/footer refresh` | Refresh footer display |

---

## Extensions

### agentbridge-router

Unified tool for AgentBridge MCP calls. Single tool replaces 44 MCP tool definitions.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `agentbridge` | Call any AgentBridge tool (search_symbols, find_references, go_to_definition, etc.) |
| Tool | `agentbridge_scan` | Scan ports and auto-configure .pi/mcp.json |
| Slash command | `/agentbridge-scan` | Manual scan with notifications and reload |

### memory-hooks

Automatic memory management for pi sessions.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `memory-checkpoint` | Manual checkpoint for memory consolidation |

### pi-usage-tool

Registers a tool for aggregated usage statistics.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `get_usage_stats` | Get token/cost breakdowns by time period |

### supi-context-tool

Registers a tool for context window analysis.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Tool | `get_context_usage` | Get detailed context window usage analysis |

---

## Skills

### saq

Summarize and Aggressive questioning/critique mode.

| Interface | Invocation | Description |
|-----------|------------|-------------|
| Skill trigger | `/skill:saq` | Apply SAQ mode to next response only |
| Behavior | Single-use | Summarizes, critiques, and asks questions about the task before taking action |