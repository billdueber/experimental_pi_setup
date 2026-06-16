# ADR-016: Per-Project AgentBridge MCP Naming Convention

## Status

Accepted

## Supersedes / Depends on

Depends on ADR-009 (Extension Separation), ADR-014 (IntelliJ Availability Detection)

## Date

2026-06-16

## Key Terms

- **MCP server key**: The key in `mcpServers` object in `.pi/mcp.json` that identifies an AgentBridge server endpoint
- **`<project>_ab`**: Proposed naming convention — MCP server key format `dromedary_ab`, `my-project_ab`, etc.
- **stale entry**: An MCP server key from a previous naming convention (`agentbridge` or `agentbridge_X`) that no longer matches current convention
- **per-project routing**: The ability for the `agentbridge` tool to select the correct IntelliJ project server based on cwd, rather than using a single "default" server

## Decision Drivers

- MUST resolve the confusing `[agentbridge] No server for "dromedary". Available: default.` error
- MUST support multiple IntelliJ projects open simultaneously (each on its own port)
- MUST NOT break existing projects — upgrade on next `agentbridge-scan`
- MUST be backward-compatible: `loadServerMap()` reads old `agentbridge` and `agentbridge_X` keys too
- SHOULD make the mapping obvious from the key name alone (which project this server serves)
- SHOULD avoid collision with MCP server keys from other tools (context-mode, engram, etc.)

## Context

### The problem

When a user works on a project named "dromedary" and runs `agentbridge-scan`, the config writer creates:

```json
{
  "mcpServers": {
    "agentbridge": {
      "url": "http://127.0.0.1:8642/mcp"
    }
  }
}
```

The `loadServerMap()` function maps key `agentbridge` → project name `"default"`:

```typescript
const pname = key === "agentbridge" ? "default" : key.replace("agentbridge_", "");
```

The `detectProject()` function tries to find a server matching the cwd basename ("dromedary") — it walks up from cwd looking for a key in the map. It finds "default" as fallback, but the agent sees:

```
[agentbridge] No server for "dromedary". Available: default.
```

The agent doesn't know "default" serves dromedary. The agent works around it by passing `project: "default"`, but the cognitive friction is real: every new project requires the agent to learn that "default" is the actual working server.

### When does this break?

- **Single project**: Confusing message but works (agent learns to use "default")
- **Multiple IntelliJ projects open**: Each gets a separate port. But `agentbridge-scan` overwrites the single `agentbridge` entry with the last-scanned project. The previous project's server entry is lost. If user switches cwd, the agent can't reach the other IntelliJ.
- **Team projects with same name in different dirs**: Impossible — but not a current concern.

### Prior convention history

The original `agentbridge_<name>` pattern supported per-project routing but was replaced by a single `agentbridge` entry to simplify the common case (one project at a time). The simplification traded correctness for simplicity — a tradeoff that now hurts multi-project workflows.

## Decision

**Use `<project>_ab` naming convention for AgentBridge MCP server keys.**

### Naming format

```
{directory_basename}_ab
```

Examples:
- Project at `~/devel/mlibrary/dromedary` → key `dromedary_ab`
- Project at `~/devel/ai/experimental_pi_setup` → key `experimental_pi_setup_ab`
- Project at `/Users/dueberb/work/my-java-app` → key `my-java-app_ab`

### `_ab` suffix rationale

- **Distinguishable from other MCP servers** — `context-mode`, `engram`, `agentbridge` are also MCP keys. The `_ab` suffix makes it obvious this is an AgentBridge endpoint.
- **Searchable** — `loadServerMap()` can filter on `/^.+_ab$/` or `/^agentbridge/` for backward compat.
- **No collision with existing keys** — no current MCP server uses `_ab` suffix.

### Changes needed

#### 1. `writeConfig()` — use project name in key

```typescript
function writeConfig(projectRoot: string, port: number, excludeTools: string[]): void {
  const configDir = path.join(projectRoot, ".pi");
  const configPath = path.join(configDir, "mcp.json");
  const projectName = path.basename(projectRoot);
  const serverKey = `${projectName}_ab`;

  // Remove stale entries (old "agentbridge" and "agentbridge_*")
  for (const key of Object.keys(config.mcpServers)) {
    if (isStaleAgentBridgeKey(key, serverKey)) {
      delete config.mcpServers[key];
    }
  }

  // Write with per-project key
  config.mcpServers[serverKey] = {
    url: `http://127.0.0.1:${port}/mcp`,
    directTools: false,
    excludeTools,
  };
}

function isStaleAgentBridgeKey(key: string, currentKey: string): boolean {
  return (
    key === "agentbridge" ||
    key.startsWith("agentbridge_") ||
    (key.endsWith("_ab") && key !== currentKey)
  );
}
```

#### 2. `loadServerMap()` — support `<project>_ab` + backward compat

```typescript
function loadServerMap(): Map<string, ServerEntry> {
  const map = new Map<string, ServerEntry>();
  // ... read mcp.json ...

  for (const [key, val] of Object.entries(config.mcpServers || {})) {
    if (!key.startsWith("agentbridge") && !key.endsWith("_ab")) continue;
    const entry = val as { url?: string };
    if (!entry?.url) continue;
    const u = new URL(entry.url);
    const port = parseInt(u.port, 10);

    // Extract project name:
    //   "agentbridge" -> "default"
    //   "agentbridge_dromedary" -> "dromedary"  (legacy)
    //   "dromedary_ab" -> "dromedary"
    let pname: string;
    if (key === "agentbridge") {
      pname = "default";
    } else if (key.startsWith("agentbridge_")) {
      pname = key.replace("agentbridge_", "");
    } else if (key.endsWith("_ab")) {
      pname = key.slice(0, -3);
    } else {
      continue; // shouldn't happen given filter
    }

    map.set(pname, { url: entry.url, port, projectName: pname });
  }

  return map;
}
```

#### 3. `detectProject()` — unchanged (already matches by project name)

No change needed. `detectProject()` already iterates `serverMap` keys looking for a match against cwd dirs. With `<project>_ab`, the map key will be "dromedary" (extracted pname), not "dromedary_ab".

#### 4. `agentbridge_scan` execute — include key name in response

Update the success message to show the server key name, not just the project name:

```typescript
const projectName = path.basename(projectRoot);
const serverKey = `${projectName}_ab`;
return {
  content: [{
    type: "text",
    text: `[agentbridge-scan] Connected to AgentBridge MCP server for project ` +
      `${projectName} on port ${found.port} (key: ${serverKey}).`,
  }],
};
```

#### 5. `agentbridge` tool error message — tell user the project basename

When `No server for "dromedary"` is shown, the message should hint at the expected key pattern:

```typescript
const expectedKey = `${projectName}_ab`;
return {
  content: [{
    type: "text",
    text: `[agentbridge] No server for "${projectName}". ` +
      `Expected key: "${expectedKey}". ` +
      `Available: ${available}. Run agentbridge_scan to configure.`,
  }],
};
```

### Flow: New project setup

1. User opens IntelliJ with project `dromedary`, starts AgentBridge on port 8642
2. User runs `/agentbridge-scan` in pi
3. `findMatchingServer()` scans ports, matches port 8642 to project root `~/devel/mlibrary/dromedary`
4. `writeConfig()` writes `dromedary_ab` entry to `.pi/mcp.json`
5. `loadServerMap()` reads `dromedary_ab`, extracts pname `"dromedary"`, stores in map
6. `detectProject()` finds cwd basename `"dromedary"` → matches map key `"dromedary"` → returns `"dromedary"`
7. `agentbridge` tool routes to `dromedary_ab` server

### Flow: Multiple projects

1. IntelliJ open with dromedary (port 8642) + experimental_pi_setup (port 8643)
2. User runs `/agentbridge-scan` in dromedary → writes `dromedary_ab` (port 8642)
3. User switches to experimental_pi_setup, runs `/agentbridge-scan` → writes `experimental_pi_setup_ab` (port 8643)
4. `.pi/mcp.json` now has both entries:
```json
{
  "mcpServers": {
    "dromedary_ab": { "url": "http://127.0.0.1:8642/mcp" },
    "experimental_pi_setup_ab": { "url": "http://127.0.0.1:8643/mcp" }
  }
}
```
5. `loadServerMap()` reads both. `detectProject()` picks the right one by cwd.
6. Agent never sees `No server for "dromedary"` again.

### Migration

Existing projects with `agentbridge` key in `.pi/mcp.json`:
- `loadServerMap()` reads `agentbridge` → pname `"default"` (backward compat)
- On next `agentbridge-scan`, `writeConfig()` removes stale `agentbridge` key and writes `<project>_ab`
- No data loss. No manual migration needed.

Existing projects with `agentbridge_dromedary` key (legacy per-project naming):
- `loadServerMap()` reads `agentbridge_dromedary` → pname `"dromedary"` (backward compat)
- On next `agentbridge-scan`, `writeConfig()` removes stale `agentbridge_dromedary` key and writes `dromedary_ab`
- No data loss.

## Alternatives Considered

### Keep single `agentbridge` key, fix error message

- **Wins**: Smallest change — just improve the error message to say `Available: default (serves all projects)`
- **Loses**: Doesn't fix multi-project support. Users still can't have two IntelliJ projects accessible.
- **Rejected because**: ADR-014 already sets up multi-project expectations. The naming convention is the foundation for that.

### Use fully-qualified path as key (e.g., `agentbridge-home-devel-mlibrary-dromedary`)

- **Wins**: Guaranteed unique across filesystems
- **Loses**: Ugly, hard to read in config files. Paths change when projects move.
- **Rejected because**: Directory basename is unique enough for a single user's workflow. Collision is extremely unlikely and recoverable (re-run scan).

### Remove `agentbridge` tool, use individual MCP tools directly

- **Wins**: Each project gets its own tools via MCP discovery. No routing layer needed.
- **Loses**: Agent sees 41 tools per project × N projects = 41N tools in context. Enormous bloat.
- **Rejected because**: The unified `agentbridge` tool with per-project routing is the right abstraction.

## Consequences

### Positive

- `No server for "dromedary"` error disappears — agent finds `dromedary_ab` by cwd basename
- Multi-project IntelliJ support becomes real — each project keeps its own server entry
- Key naming is self-documenting: `dromedary_ab` clearly means "dromedary's AgentBridge"
- Backward compatible with existing `agentbridge` and `agentbridge_X` keys
- Migration happens automatically on next `agentbridge-scan`

### Negative

- `.pi/mcp.json` grows with each project scanned (one entry per project)
- If the user renames a project directory, the old `_ab` entry becomes stale (removed on next scan in the new directory)
- Projects with identical basenames in different parent dirs collide (e.g., two `backend` projects) — last scan wins

### Neutral

- `isStaleAgentBridgeKey()` needs to iterate all keys on every `writeConfig()` call
- Project name extraction adds string manipulation to the hot path of `loadServerMap()`

## Open Questions

- Should `isStaleAgentBridgeKey()` also clean up `agentbridge` entries from global `~/.pi/agent/mcp.json`? (Current scope: per-project `.pi/mcp.json` only — global is managed separately.)
- Should `detectProject()` prefer exact basename match over `_ab` naming when both exist? (Current design: no collision — one key per project name.)

## Documentation Impact

- `template/agent/extensions/agentbridge-router/index.ts`:
  - `writeConfig()`: use `<project>_ab` key, add `isStaleAgentBridgeKey()`
  - `loadServerMap()`: parse `<project>_ab` keys, keep backward compat for `agentbridge` and `agentbridge_X`
  - `agentbridge` tool error message: show expected key pattern
  - `agentbridge_scan` success message: include server key name

- `plans/automatic_tool_routing/ROADMAP.md`: Add ADR-016 to index, add action register tasks 10.1-10.5