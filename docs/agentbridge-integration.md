# AgentBridge Integration

AgentBridge is a JetBrains IDE plugin that exposes 90+ native MCP tools for code intelligence — navigation, refactoring, testing, git, and more. It bridges AI coding agents to IntelliJ's PSI/VFS/refactoring engine.

Plugin: https://plugins.jetbrains.com/plugin/30415-agentbridge
GitHub: https://github.com/catatafishen/agentbridge

## Prerequisites

- JetBrains IDE installed (IntelliJ IDEA, WebStorm, PyCharm, RubyMine, etc.)
- AgentBridge plugin installed (plugin ID: 30415)
- IDE running with project open when pi starts

## IDE Configuration

1. Install AgentBridge from JetBrains Marketplace (Settings → Plugins → search "AgentBridge")
2. Open the AgentBridge tool window (View → Tool Windows → AgentBridge)
3. Select the OpenCode agent profile
4. Enable auto-start: Settings → Tools → AgentBridge → MCP Server → General → Auto-start on project open
5. Verify port is 8642 (default): Settings → Tools → AgentBridge → MCP Server → General → Port

## Pi Configuration

AgentBridge is configured in `.mcp.json` at the project root:

```json
{
  "mcpServers": {
    "agentbridge": {
      "url": "http://127.0.0.1:8642/mcp",
      "directTools": [
        "search_symbols", "find_references", "go_to_declaration",
        "find_implementations", "get_file_outline", "search_text",
        "refactor", "replace_symbol_body", "read_file", "write_file",
        "run_tests"
      ],
      "excludeTools": ["get_chat_html", "get_notifications", "set_theme", "list_themes"]
    }
  }
}
```

### directTools Rationale

11 tools are always loaded (~1,650-3,300 tokens in system prompt). The remaining ~80 tools are discovered on-demand via proxy (`mcp_search` / `mcp_list_tools`).

| Tool | Purpose | Why direct |
|------|---------|-----------|
| `search_symbols` | Semantic class/method/field lookup | Core navigation, constant use |
| `find_references` | All usages of a symbol | Refactoring safety |
| `go_to_declaration` | Jump to definition | Core navigation |
| `find_implementations` | Interface/abstract method impls | Code understanding |
| `get_file_outline` | File structure (classes, methods) | Understanding unfamiliar files |
| `search_text` | Text/regex search with context | Complements semantic search |
| `refactor` | Rename, safe-delete, move | IDE-aware refactoring |
| `replace_symbol_body` | Replace method/class body | No old-text matching needed |
| `read_file` | Read file via IDE VFS | Consistent with write path |
| `write_file` | Write via Document API | Undoable in IDE |
| `run_tests` | Run tests via IDE test runner | Structured results |

### excludeTools Rationale

These tools add noise with no agent value:
- `get_chat_html` — IDE chat panel content
- `get_notifications` — IDE notification center
- `set_theme` / `list_themes` — IDE appearance

## Tool Categories (90+ tools)

| Category | Examples | Discovery |
|----------|----------|-----------|
| Code Navigation | `search_symbols`, `find_references`, `go_to_declaration` | Direct |
| Code Intelligence | `find_implementations`, `get_call_hierarchy`, `get_type_hierarchy` | Proxy |
| Code Editing | `read_file`, `write_file`, `optimize_imports`, `format_code` | Direct/mixed |
| Refactoring | `refactor`, `replace_symbol_body`, `insert_before_symbol` | Direct/mixed |
| Search | `search_text`, `find_files_by_glob`, `find_files_by_name_keyword` | Direct/proxy |
| Git | `git_status`, `git_diff`, `git_log`, `git_commit`, `git_blame` | Proxy |
| Testing | `run_tests`, `list_tests`, `get_coverage` | Direct/proxy |
| Debugging | `set_breakpoint`, `step`, `evaluate`, `get_variable` | Proxy |
| Terminal | `run_in_terminal`, `list_terminals`, `read_terminal_output` | Proxy |
| Project | `get_project_info`, `list_run_configurations`, `get_problems` | Proxy |
| Documentation | `get_documentation`, `download_sources`, `create_scratch_file` | Proxy |
| Infrastructure | `http_request`, `run_command` | Proxy |

Proxy tools are discovered on-demand — the agent calls `mcp_search` or `mcp_list_tools` when it needs a tool not in the directTools list.

## Routing Rules

### Use AgentBridge for IDE-native work

- Symbol navigation and references
- Refactoring (rename, move, safe-delete)
- File reads/writes via IntelliJ Document API (undoable in IDE)
- Test running and coverage
- Code inspections and quick-fixes
- Import optimization and formatting

### Use context-mode for context-budget-safe analysis

- Web page fetches (`ctx_fetch_and_index` — indexed, no context flood)
- Large file analysis (`ctx_execute_file` — sandbox, only stdout enters context)
- Multi-command research (`ctx_batch_execute` — parallel, auto-indexed)
- Log/stack trace analysis (`ctx_execute` — code in sandbox)
- Retrieval from indexed knowledge base (`ctx_search`)

### Use bash for direct operations

- Short git commands (status, diff, log — < 20 lines output)
- Directory listings
- Simple file reads (< 200 lines)

### Fallback when AgentBridge unavailable

| AgentBridge Tool | Fallback |
|------------------|----------|
| `search_symbols` | `rg` in `ctx_execute` |
| `find_references` | `rg` in `ctx_execute` |
| `go_to_declaration` | `rg` + Read |
| `get_file_outline` | `ctx_execute_file` (parse structure) |
| `refactor` | Manual edit (error-prone) |
| `replace_symbol_body` | Edit tool |
| `read_file` | Read tool (< 200 lines) or `ctx_execute_file` (> 200 lines) |
| `write_file` | Edit/Write tool |
| `search_text` | `rg` in `ctx_execute` |
| `run_tests` | bash |

## Java-Only Tools

Some AgentBridge tools are gated by `com.intellij.modules.java` and only available in Java-capable IDEs:

- `build_project` — Java build system
- `get_class_outline` — Java class structure

In non-Java IDEs (RubyMine, WebStorm, etc.), use cross-IDE alternatives:
- `get_class_outline` → `get_file_outline` (works for any language)
- `build_project` → `run_command` (language-specific build tool)

## Troubleshooting

### AgentBridge not connecting

1. Verify JetBrains IDE is running with project open
2. Verify AgentBridge plugin is installed: Settings → Plugins → Installed → search "AgentBridge"
3. Verify MCP server is started: AgentBridge tool window → MCP Server tab → Status should be "Running"
4. Check port: `curl -sf http://127.0.0.1:8642/health` should return OK
5. Check `.mcp.json` has correct URL: `http://127.0.0.1:8642/mcp`

### Port 8642 in use

1. Check what's using the port: `lsof -i :8642`
2. Change AgentBridge port: Settings → Tools → AgentBridge → MCP Server → General → Port
3. Update `.mcp.json` to match the new port

### Tools not appearing

1. Verify `directTools` in `.mcp.json` lists the correct tool names
2. Proxy tools require the agent to discover them — they won't appear in the initial tool list
3. Check `excludeTools` isn't filtering tools you need

### Edits not appearing in IDE

AgentBridge writes go through IntelliJ's Document API. If edits aren't visible:
1. Check the file isn't read-only in the IDE
2. Verify the agent used `write_file` or `replace_symbol_body` (not a bash write)
3. Check IDE event log for errors

## Sources

- AgentBridge README: https://github.com/catatafishen/agentbridge/blob/master/README.md
- AgentBridge FEATURES: https://github.com/catatafishen/agentbridge/blob/master/FEATURES.md
- AgentBridge architecture: https://github.com/catatafishen/agentbridge/blob/master/MCP-ARCHITECTURE.md
- AgentBridge permissions: https://github.com/catatafishen/agentbridge/blob/master/docs/PERMISSIONS.md
- AgentBridge multi-IDE: https://github.com/catatafishen/agentbridge/blob/master/docs/MULTI-IDE-COMPATIBILITY.md
- JetBrains plugin page: https://plugins.jetbrains.com/plugin/30415-agentbridge
