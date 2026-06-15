
## Extending Pi

Pi supports several extensibility types. Each has specific locations for automatic discovery.

### Skills

Self-contained capability packages loaded on-demand. Provide specialized workflows, scripts, and reference docs for specific tasks.

**Format:** Directory with `SKILL.md` (YAML frontmatter + markdown instructions)

```markdown
---
name: my-skill
description: What this skill does and when to use it. Be specific.
---

# My Skill

## Setup
Run once before first use:
\```bash
cd /path/to/skill && npm install
\```

## Usage
\```bash
./scripts/process.sh <input>
\```
```

**Discovery locations:**

| Scope | Location | Notes |
|-------|----------|-------|
| Global | `~/.pi/agent/skills/` | Direct `.md` files or `SKILL.md` in subdirs |
| Global | `~/.agents/skills/` | Subdirs with `SKILL.md` only (no root `.md`) |
| Project | `.pi/agent/skills/` | Direct `.md` files or `SKILL.md` in subdirs |
| Project | `.agents/skills/` | Walks up to git root; subdirs only |

**Auto-registered as:** `/skill:<name>` slash commands (disable with `enableSkillCommands: false`)

**Can include:** Helper scripts, reference docs, templates -- use relative paths from skill directory.

**Disable discovery:** `pi --no-skills` (explicit `--skill <path>` still loads)

### Extensions

TypeScript modules that extend pi's behavior. Subscribe to lifecycle events, register custom tools, add commands, and more.

These are "packages" in the `pi` world. See https://pi.dev/packages for
the marketplace and installation instructions.

You can also tell an agent to build you one if you feel like you want something bespoke.

**Format:** TypeScript file importing `ExtensionAPI` from `@earendil-works/pi-coding-agent`

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function myExtension(pi: ExtensionAPI) {
  // Register a custom tool
  pi.registerTool({
    name: "my-tool",
    description: "Does something useful",
    parameters: { type: "object", properties: {} },
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      return { content: [{ type: "text", text: "Result" }] };
    },
  });

  // Register a slash command
  pi.registerCommand({
    name: "my-command",
    description: "Run my custom workflow",
    async handler(ctx) { /* ... */ },
  });
}
```

**Discovery locations:**

| Scope | Location | Hot-reload |
|-------|----------|------------|
| Global | `~/.pi/agent/extensions/` | `/reload` |
| Project | `.pi/agent/extensions/` | `/reload` |
| Ad-hoc | `pi -e ./path.ts` | No (testing only) |

**Key capabilities:**

- **Custom tools** -- `pi.registerTool()` for LLM-callable tools
- **Custom commands** -- `pi.registerCommand()` for slash commands (`/my-command`)
- **Event interception** -- `pi.on(event, handler)` for lifecycle hooks
- **User interaction** -- `ctx.ui` (select, confirm, input, notify, custom TUI)
- **Session persistence** -- `pi.appendEntry()` for state across restarts

**Key lifecycle events:**

| Event | When | Common Use |
|-------|------|------------|
| `session_start` | Session begins | Initialize state, register dynamic tools |
| `before_agent_start` | Before LLM call | Inject system prompt context |
| `message_end` | After assistant message | Detect decisions, log usage |
| `session_before_compact` | Before compaction | Persist state, steer LLM to save |
| `session_shutdown` | Session ending | Final cleanup |
| `tool_call` | Before tool execution | Guardrails, logging |

**See:** [pi.dev/docs/latest/extensions](https://pi.dev/docs/latest/extensions) for full API reference and examples.

### Built-in Routing Extensions

The pi setup includes three routing extensions under `template/agent/extensions/`:

| Extension | File | Purpose |
|-----------|------|---------|
| **routing-hooks** | `extensions/routing-hooks/index.ts` | 3-layer governance: safety gate (blocks mutating tools on vague referents), phase boundaries (blocks AB tools outside declared phase), bash blocking (steers grep/cat/ls/curl toward ctx_execute/AB). Enforces read-before-edit and AGENTS.md edit gating. |
| **agentbridge-router** | `extensions/agentbridge-router/index.ts` | Unified `agentbridge` tool that auto-routes to the correct IntelliJ project. Replaces 44 separate MCP tools with one. Includes `agentbridge_scan` for port discovery and config writing. Loads `excludeTools` from `agentbridge_tools.yaml`. |
| **bm25s-router** | `extensions/bm25s-router/index.ts` | BM25S lexical pre-filter for large tool selection. Queries `bm25s_query.py` with the agent's current task and phase. Injects steer messages when the chosen tool is outside the top-k recommendations. Warn-only, never blocks. Phase-aware, task-cached, with always-on tool bypass and confidence threshold filtering. |

All three are auto-installed by `bin/install-pi` to `~/.pi/agent/extensions/`. Enable/disable via `.pi/agent/settings.json` or `~/.pi/agent/settings.json`.

### Commands (Slash Commands)

Custom slash commands registered by extensions via `pi.registerCommand()`. Appear in the `/` command palette.

```typescript
pi.registerCommand({
  name: "deploy",
  description: "Deploy to production",
  async handler(ctx) {
    await ctx.sendMessage({ content: "Deploying..." });
  },
});
```

**Builtin commands from packages:**

| Command | Source Package | Purpose |
|---------|---------------|---------|
| `/qq` | `pi-qq` | Ask side questions without polluting transcript |
| `/run` | `pi-subagents` | Run a subagent task |
| `/chain` | `pi-subagents` | Chain subagent tasks sequentially |
| `/parallel` | `pi-subagents` | Run subagents in parallel |
| `/reload` | Built-in | Hot-reload extensions and skills |

### MCP Servers

Model Context Protocol servers provide external tool integration (databases, APIs, IDE features).

**Configuration locations:**

| Scope | Location | Precedence |
|-------|----------|------------|
| Global | `~/.config/mcp/mcp.json` | Highest |
| Global | `~/.pi/agent/mcp.json` | ↓ |
| Project | `.mcp.json` | ↓ |
| Project | `.pi/agent/mcp.json` | Lowest |

**Format:**

```json
{
  "mcpServers": {
    "server-name": {
      "type": "stdio",
      "command": "my-mcp-server",
      "env": { "API_KEY": "${MY_API_KEY}" }
    },
    "http-server": {
      "url": "http://localhost:3000/mcp"
    }
  }
}
```

**Key settings:** `lifecycle` ("lazy"/"eager"/"keep-alive"), `idleTimeout`, `directTools` (true/string[]/false), `exposeResources`

### Packages

Installable npm or git packages that bundle extensions, skills, commands, and MCP servers.

```bash
pi install npm:<package-name>          # From npm registry
pi install npm:<package-name>@<ver>   # Specific version
pi install git:<owner>/<repo>         # From git
pi list                               # Show installed
pi outdated                           # Check updates
pi upgrade                            # Upgrade all
```

**Format:** `package.json` with `pi` metadata field:

```json
{
  "name": "my-pi-package",
  "pi": {
    "extensions": ["./index.ts"],
    "skills": ["./skills/"]
  }
}
```

**Settings arrays** in `~/.pi/agent/settings.json` also load resources:

```json
{
  "packages": ["my-pi-package"],
  "extensions": ["./local-extension.ts"],
  "skills": ["./my-skill/"],
  "prompts": ["./my-prompt.md"],
  "themes": ["./my-theme/"]
}
```

### Agent Definitions (Subagents)

Agent profiles for `pi-subagents`. Define specialized agents with custom tools, models, and behaviors.

**Location:** `.pi/agent/agents/` (project) or `~/.pi/agent/agents/` (global)

**Format:** Markdown files with YAML frontmatter:

```markdown
---
name: security-reviewer
description: Reviews code for security vulnerabilities
tools: [read_file, search_text, find_references]
model: claude-sonnet-4-20250514
thinking: true
maxSubagentDepth: 2
---

# Security Reviewer

You are a security expert. Review code for:
- Injection vulnerabilities
- Authentication bypasses
- Secrets in code
```

**Frontmatter keys:** `name`, `package`, `description`, `tools`, `extensions`, `model`, `fallbackModels`, `thinking`, `systemPromptMode`, `inheritProjectContext`, `inheritSkills`, `skills`, `maxSubagentDepth`

**Builtin agents:** scout, researcher, planner, worker, reviewer, oracle, context-builder, delegate
