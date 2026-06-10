# Pi.dev Setup


## Prerequisites

**Required:**

| Tool | Install |
|------|---------|
| Node.js 20+ | https://nodejs.org |
| npm | ships with Node.js |
| gh | https://cli.github.com |

**Recommended (structured output):**

| Tool | Replaces | Install |
|------|----------|---------|
| rg (ripgrep) | grep | https://github.com/BurntSushi/ripgrep#installation |
| jq | — | https://jqlang.github.io/jq/ |
| lsd | ls | https://github.com/lsd-rs/lsd#installation |
| fd | find | https://github.com/sharkdp/fd#installation |
| xh | curl | https://github.com/ducaale/xh#installation |
| procs | ps | https://github.com/dalance/procs#installation |
| dust | du | https://github.com/bootandy/dust#installation |
| yq | — | https://github.com/mikefarah/yq#installation |
| mlr (miller) | — | https://github.com/johnkerl/miller#installation |
| dasel | — | https://github.com/TomWright/dasel#installation |
| qsv | — | https://github.com/jqnatividad/qsv/releases |
| tokei | wc -l | https://github.com/XAMPPRocky/tokei#installation |
| scc | wc -l | https://github.com/boyter/scc#installation |
| hyperfine | time | https://github.com/sharkdp/hyperfine#installation |

All recommended tools are optional. Agents fall back to standard alternatives if a tool is not installed. Install via `brew install <tool>` on macOS or see links above for other platforms.

## Repository Layout

```
template/              # single source of truth — mirrors ~/.pi/agent/
  agent/
    AGENTS.md          # → ~/.pi/agent/AGENTS.md
    settings.json      # → ~/.pi/agent/settings.json
    mcp.json           # → ~/.pi/agent/mcp.json
    packages           # → used by bin/install-pi + bin/verify-pi
    acp_intellij.json  # → ~/.jetbrains/acp.json (when enabled)
    skills/            # → ~/.pi/agent/skills/
    extensions/        # → ~/.pi/agent/extensions/
bin/                   # install, verify, upgrade scripts
docs/                  # additional documentation
plans/                 # planning documents
```

## Quick Start

```bash
# Full setup
bin/install-pi

# Verify
bin/verify-pi

# Start pi
pi
```

## What's Installed

### Packages (17 required)
| Package                         | Purpose                                                                                   |
|---------------------------------|-------------------------------------------------------------------------------------------|
| @the-forge-flow/ultra-compress-pi | Aggressive compression for large outputs (lossless/lossy profiles)                      |
| @mrclrchtr/supi-extras          | Command aliases, skill shorthand, tab spinner, /supi-stash prompt stash                   |
| pi-boomerang                    | Token-efficient autonomous task execution with context collapse                           |
| pi-qq                           | Side-channel questions (/qq), no transcript pollution                                     |
| pi-subagents                    | Parallel fan-out subagents                                                                |
| @pi-vault/pi-usage              | Aggregated usage statistics across sessions                                               |
| @mrclrchtr/supi-context         | /supi-context command: inspect session context usage, token breakdown, compaction details |
| @juicesharp/rpiv-ask-user-question | Structured user interaction                                                            |
| gentle-engram                   | Session-level memory (SQLite + FTS5 via Engram)                                           |
| @aliou/pi-guardrails            | File protection + permission gates                                                        |
| @narumitw/pi-statusline         | Rich footer statusline (model, git, context, tokens, cost)                                |
| @sting8k/pi-vcc                 | Algorithmic compaction (zero LLM cost, 35-99% reduction)                                  |
| context-mode                    | Output reduction/context control                                                          |
| pi-mcp-adapter                  | MCP proxy + lazy loading                                                                  |

### Providers
- **Primary**: GitHub Copilot (OAuth, no API key)
- **Secondary**: OpenRouter (API key, many models)

### Memory Systems
- **gentle-engram**: Session decisions, preferences (SQLite + FTS5 via Engram Go binary)
  - Binary: `engram` (installed via Homebrew or binary download)
  - Server: `engram serve` (HTTP API on port 7437)
  - Config: `pi-engram init` sets up MCP configuration
- **pi-hindsight**: Cross-session project memory (automatic recall/retain)
  - Packages: `@luxusai/pi-hindsight` + `@vectorize-io/hindsight-all`
  - First-time setup: run `/hindsight` inside pi
  - Server: Embedded (no Docker)
  - Memory profile: Project + User, mid budget, router mode

### MCP Servers
- **context-mode**: Output reduction, web fetch+indexing, sandboxed analysis
- **AgentBridge** (optional): IDE-native code intelligence via JetBrains plugin (port 8642). Requires running JetBrains IDE with AgentBridge plugin. See [AgentBridge Integration](docs/agentbridge-integration.md).

### Skills
Skills are deployed from `template/agent/skills/` to `~/.pi/agent/skills/` by `bin/install-pi`.
- **agentbridge**: Auto-loaded when tasks involve symbol operations or refactoring. Documents all AgentBridge MCP tools and refactor workflows.

### Extensions
Extensions are deployed from `template/agent/extensions/` to `~/.pi/agent/extensions/` by `bin/install-pi`.
- **memory-hooks**: Session memory triggers (decision detection, checkpoint cues)
- **routing-hooks**: Tool routing enforcement (bash redirect, read-before-edit, AGENTS.md gate)

## Scripts

| Script | Purpose |
|--------|---------|
| `bin/install-pi` | Full setup orchestrator |
| `bin/verify-pi` | Post-install verification |

### install-pi Options

```bash
bin/install-pi                  # Full install
bin/install-pi --force          # Overwrite existing settings
bin/install-pi --skip-secrets   # Skip secret management
bin/install-pi --dry-run        # Preview without changes
```

## Configuration Files

| File | Location | Purpose |
|------|----------|---------|
| `~/.pi/agent/settings.json` | Global | Pi settings (providers, packages) |
| `.mcp.json` | Project | MCP server definitions |
| `AGENTS.md` | Project | Agent behavioral config (user-editable, preserved on reinstall) |

## Manual Setup


### OpenRouter (optional)

```bash
# Option 1: Environment variable
export OPENROUTER_API_KEY="your-key"

# Option 2: File-based
echo "your-key" > ~/.pi/secrets/openrouter.key
chmod 600 ~/.pi/secrets/openrouter.key
```

### GitHub Copilot

GitHub Copilot is the primary provider (OAuth, no API key required).

**Step 1: Ensure GitHub is authenticated**

```bash
gh auth login --hostname github.com --git-protocol https
gh auth status
```

**Step 2: Authenticate Copilot in Pi**

Start pi, then run the `/login` slash command and select GitHub Copilot:

```bash
pi
# Inside pi:
/login
# Select "GitHub Copilot" and follow the OAuth flow
```

Tokens are stored in `~/.pi/agent/auth.json` and auto-refresh.

**Troubleshooting:**

- Run `gh auth status` to check GitHub authentication
- Ensure your account has Copilot enabled (https://github.com/settings/copilot)
- If you get "model not supported", enable it in VS Code: Copilot Chat -> model selector -> select model -> "Enable"
- To re-authenticate: `/logout` then `/login` inside pi


```bash
```

## Upgrading

```bash
# Upgrade packages
bin/upgrade-pi


# Preview changes
bin/upgrade-pi --dry-run
```

## Troubleshooting

- Ensure Python 3.10+ and pip are installed: `python3 --version`

- Default model `qwen/qwen3-235b-a22b-2507` on OpenRouter may throttle on free tier.
- Fix 1: Add credits at https://openrouter.ai/settings/credits
- Fix 2: Switch to a model with higher limits:
  ```bash
  LLM_MODEL=openai/gpt-4.1-mini
  ```
- Fix 3: Use a dedicated provider (OpenAI, Anthropic) by changing `LLM_ENDPOINT` and `LLM_API_KEY`.

### `pi install npm:<pkg>` fails
- Verify the package exists: `npm view <package-name>`
- Common issue: `rpiv-ask-user-question` is scoped as `@juicesharp/rpiv-ask-user-question`
- If a package is missing, check the [pi.plan.md](pi.plan.md) for the full list and install manually: `pi install npm:<full-package-name>`

```bash
# Check status

# Stop and restart

# Check if port is occupied by something else
lsof -i :1789
```

### `gh auth login` fails
- GitHub Copilot requires a GitHub.com account with Copilot enabled.
- Run `gh auth status` to check current state.
- If behind a proxy: `gh auth login --hostname github.com --git-protocol https`

### AGENTS.md not generated
- `install-pi` copies from `template/agent/AGENTS.md` to the git root.
- Manual: `cp template/agent/AGENTS.md $(git rev-parse --show-toplevel)/AGENTS.md`

### MCP servers not loading
- Check `.mcp.json` is in the project root (not `setup/pi/`).
- Verify JSON syntax: `python3 -c "import json; json.load(open('.mcp.json'))"`

### Settings.json validation
```bash
python3 -c "import json; json.load(open('$HOME/.pi/agent/settings.json')); print('OK')"
```

## Documentation

- [AgentBridge Integration](docs/agentbridge-integration.md) - IDE-native MCP tools via JetBrains
- [Rollout Plan](docs/rollout-plan.md) - Phased deployment strategy
- [Risk Register](docs/risk-register.md) - Known risks and mitigations
- [Verification Checklist](docs/verification-checklist.md) - Detailed verification steps

## Plan

See [pi.plan.md](pi.plan.md) for the full implementation plan.
