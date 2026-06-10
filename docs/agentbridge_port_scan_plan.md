# AgentBridge Port Scan Plan

Scan ports 8642-8662 for AgentBridge MCP servers on demand. Add all
discovered servers to local MCP config, ensuring current project is
present. Agentbridge defaults to
port 8642 and increments for each newly opened project, so that range will
cover 21 simultaneously open projects. Which should be enough.

## Overview

On first MCP tool call (lazy), probe `http://127.0.0.1:$PORT/mcp` for ports
8642-8662. Each responding server is an AgentBridge instance for an
IntelliJ project. Extract project info via `get_project_info`. Ensure
current project has a server (load into IntelliJ if running). Register all
servers as MCP connections.

## Detection Logic

```typescript
// Configurable port range (defaults shown)
const DEFAULT_PORT_RANGE = {start: 8642, end: 8662};

interface AgentBridgeScanConfig {
    portRange: { start: number; end: number };
    intellijTimeoutMs: number;  // default: 15000
    staleThresholdDays: number; // default: 7
}

interface AgentBridgeServer {
    port: number;
    projectPath: string;    // normalized absolute path
    projectName: string;    // derived from path (last segment)
    displayName: string;    // unique name (handles collisions)
    isCurrentProject: boolean;  // computed from cwd/git root
    ide: string;            // e.g., "IntelliJ IDEA 2026.1.2"
    plugin: string;         // e.g., "AgentBridge v1.179.27"
    lastSeen: string;       // ISO 8601 timestamp
}

interface CurrentProject {
    name: string;           // project name (e.g., "pi")
    path: string;           // project root path
    agentbridge: string;    // MCP server name (e.g., "agentbridge:pi")
}
```

### Path Normalization

Normalize paths before comparison to handle symlinks, trailing slashes,
case-insensitive filesystems:

```typescript
import {realpathSync} from 'fs';
import {resolve} from 'path';

function normalizePath(p: string): string {
    // Resolve symlinks, normalize slashes, lowercase for case-insensitive
    return realpathSync(resolve(p)).toLowerCase();
}
```

### Current Project Detection

Mark server as current if normalized `projectPath` matches either:

1. `process.cwd()` (current working directory)
2. Git root of cwd (if inside a repo)

```typescript
function isCurrentProject(serverPath: string): boolean {
    const cwd = normalizePath(process.cwd());
    const serverNormalized = normalizePath(serverPath);

    if (serverNormalized === cwd) return true;

    // Check git root
    try {
        const gitRoot = normalizePath(
            execSync('git rev-parse --show-toplevel', {encoding: 'utf8'}).trim()
        );
        return serverNormalized === gitRoot;
    } catch {
        return false;
    }
}
```

### Name Disambiguation

Handle duplicate project names by appending numeric suffix:

```typescript
function disambiguateName(baseName: string, existingNames: Set<string>): string {
    if (!existingNames.has(baseName)) return baseName;

    let counter = 2;
    while (existingNames.has(`${baseName}-${counter}`)) {
        counter++;
    }
    return `${baseName}-${counter}`;
}
```

## MCP Config Format

Project-local: `.pi/mcp.json` (pi reads this file at startup)

```json
{
  "mcp": {
    "servers": {
      "agentbridge:pi": {
        "type": "http",
        "url": "http://127.0.0.1:8642/mcp",
        "description": "AgentBridge: pi (current project)",
        "projectPath": "/Users/dueberb/devel/ai/pi",
        "lastSeen": "2026-06-10T12:00:00Z"
      },
      "agentbridge:dromedary": {
        "type": "http",
        "url": "http://127.0.0.1:8643/mcp",
        "description": "AgentBridge: dromedary project",
        "projectPath": "/Users/dueberb/devel/mlibrary/dromedary",
        "lastSeen": "2026-06-10T11:30:00Z"
      },
      "agentbridge:other-project": {
        "type": "http",
        "url": "http://127.0.0.1:8644/mcp",
        "description": "AgentBridge: other-project project",
        "projectPath": "/Users/dueberb/devel/mlibrary/other",
        "lastSeen": "2026-06-10T10:00:00Z"
      }
    }
  },
  "agentbridge": {
    "portRange": {
      "start": 8642,
      "end": 8662
    },
    "intellijTimeoutMs": 15000,
    "staleThresholdDays": 7
  }
}
```

Server naming: `agentbridge:{projectName}` (lowercase, hyphenated).
Duplicates get `-2`, `-3` suffix.

## Trigger Flow

Scan happens on session start (pi's `session_start` event) or via manual CLI command. Dynamic MCP server addition is not supported — config changes require pi reload.

```
Agent calls any MCP tool
  │
  ├─ Check in-memory cache (this session)
  │     ├─ Hit → use cached servers, proceed
  │     └─ Miss → run scan
  │
  ├─ Port scan (parallel, 500ms timeout per port)
  │     └─ 8642..8662 → POST /mcp { get_project_info }
  │
  ├─ Tag current project (isCurrentProject flag)
  │
  ├─ Store current project in session context
  │     └─ { name, path, agentbridge: "agentbridge:{name}" }
  │
  ├─ Check: is current project missing?
  │     ├─ Has .idea dir + IntelliJ running? → load into IntelliJ, rescan
  │     └─ Otherwise → warn user
  │
  ├─ For each server (including current):
  │     ├─ Add to in-memory MCP connections
  │     └─ Add to .pi/settings.json (persist)
  │
  └─ Proceed with original tool call
```

## Load Project into IntelliJ

### IntelliJ Application Detection

`open -a "IntelliJ IDEA"` fails if the app name differs (CE, Ultimate, Toolbox installs). Detect actual path:

```typescript
import { execSync, spawn } from 'child_process';
import { existsSync, unlinkSync } from 'fs';

function findIntelliJApp(): string | null {
  // 1. Use mdfind first (most reliable - finds versioned names like "IntelliJ IDEA 2026.1.2.app")
  try {
    const result = execSync(
      'mdfind "kMDItemCFBundleIdentifier == \"com.jetbrains.intellij\"" -onlyin /',
      { encoding: 'utf8', timeout: 5000 }
    ).trim();
    if (result) return result.split('\n')[0];
  } catch {}
  
  // 2. Fallback: check common installation paths
  const commonPaths = [
    '/Applications/IntelliJ IDEA.app',
    '/Applications/IntelliJ IDEA CE.app',
    '/Applications/IntelliJ IDEA Ultimate.app',
    `${process.env.HOME}/Applications/IntelliJ IDEA.app`,
    `${process.env.HOME}/Applications/IntelliJ IDEA CE.app`,
  ];
  
  for (const p of commonPaths) {
    if (existsSync(p)) return p;
  }
  
  // 3. Check JetBrains Toolbox
  try {
    const toolboxPath = `${process.env.HOME}/Library/Application Support/JetBrains/Toolbox/apps`;
    if (existsSync(toolboxPath)) {
      const result = execSync(`ls "${toolboxPath}" | grep -i idea | head -1`, { encoding: 'utf8' }).trim();
      if (result) {
        const appPath = execSync(
          `find "${toolboxPath}/${result}" -name "*.app" -type d | head -1`,
          { encoding: 'utf8' }
        ).trim();
        if (appPath) return appPath;
      }
    }
  } catch {}
  
  return null;  // Not found
}

function isIntelliJRunning(): boolean {
  try {
    execSync('pgrep -f "IntelliJ" || pgrep -f "idea"', { encoding: 'utf8' });
    return true;
  } catch {
    return false;
  }
}

async function openProjectInIntelliJ(projectPath: string): Promise<boolean> {
  const appPath = findIntelliJApp();
  if (!appPath) {
    console.error('IntelliJ not found on system');
    return false;
  }
  
  return new Promise((resolve) => {
    // Use spawn with detached for non-blocking behavior
    // Returns immediately; IntelliJ loads project in background
    const child = spawn('open', ['-a', appPath, projectPath], {
      detached: true,
      stdio: 'ignore'
    });
    child.unref();
    
    // Wait briefly to confirm command didn't fail immediately
    child.on('error', () => resolve(false));
    setTimeout(() => resolve(true), 100);
  });
}
```

### Automatic (on scan)

If current project has `.idea` directory but no AgentBridge server found:

1. Check if IntelliJ is running: `isIntelliJRunning()`
2. If NOT running: skip (don't launch, user may not want it)
3. If running: load project via `openProjectInIntelliJ(projectPath)`
4. Wait: poll ports 8642-8662 for up to `intellijTimeoutMs` (default 15s)
5. Rescan: repeat port scan
6. If found: add to config, proceed
7. If not found: warn user, proceed without current project server

### Manual (`agentbridge-load` command)

Explicitly load a directory into IntelliJ and scan:

```bash
agentbridge-load /path/to/project
# 1. Detect IntelliJ application path (findIntelliJApp)
# 2. Check if IntelliJ is running
# 3. If not: launch IntelliJ with the project
# 4. If running: open directory in existing instance
# 5. Wait for AgentBridge to initialize
# 6. Re-scan ports
# 7. Update config with new server
```

**Use cases**:

- Load a project that wasn't auto-detected
- Refresh config after opening new project manually
- Force re-scan when IntelliJ state changes

**Note**: `open -a` behavior varies:

- If project already open: focuses that window
- If not open: opens in new window (within running instance)
- If IntelliJ not running: starts new instance

## Implementation Structure

```
extensions/agentbridge-scan/
├── index.ts              # Extension setup + hook registration
├── scanner.ts            # Port scanning + detection + path normalization
├── config-manager.ts     # Read/write .pi/settings.json MCP config
├── disambiguation.ts     # Name collision handling
├── locking.ts            # File locking for atomic config writes
├── intellij.ts           # IntelliJ app detection + project loading
└── tests/
    ├── scanner.test.ts
    ├── config.test.ts
    ├── disambiguation.test.ts
    ├── locking.test.ts
    └── intellij.test.ts
```

### Key Functions

```typescript
// scanner.ts
async function scanForAgentBridgeServers(portRange?: {
    start: number,
    end: number
}): Promise<AgentBridgeServer[]>;

async function probePort(port: number): Promise<AgentBridgeServer | null>;

async function getProjectInfo(port: number): Promise<ProjectInfo | null>;

function normalizePath(p: string): string;

function isCurrentProject(serverPath: string): boolean;

// config-manager.ts
function getProjectMcpConfig(): McpConfig;
function addServerToConfig(config: McpConfig, server: AgentBridgeServer): void;
function isAlreadyConfigured(config: McpConfig, server: AgentBridgeServer): boolean;

// disambiguation.ts
function disambiguateName(baseName: string, existingNames: Set<string>): string;

// locking.ts
async function saveProjectMcpConfigAtomic(config: McpConfig): Promise<void>;

// intellij.ts
function findIntelliJApp(): string | null;
function isIntelliJRunning(): boolean;
async function openProjectInIntelliJ(projectPath: string): Promise<boolean>;

// Helper functions
function hasIntelliJProject(): boolean {
  const projectRoot = process.cwd();
  return existsSync(join(projectRoot, '.idea'));
}

async function loadProjectIntoIntelliJIfRunning(): Promise<void> {
  if (!hasIntelliJProject()) return;
  if (!isIntelliJRunning()) return;
  await openProjectInIntelliJ(process.cwd());
}

function detectServerFromTool(toolName: string): string | null {
  // Tool names like "agentbridge:projectname_toolname" or "mcp__agentbridge__toolname"
  const match = toolName.match(/^agentbridge:(.+?)_/) || toolName.match(/^mcp__agentbridge__(.+)$/);
  return match ? `agentbridge:${match[1]}` : null;
}
```

## Integration with Pi

**Important**: Pi's MCP servers are configured statically in `mcp.json`, not dynamically at runtime. The extension must:
1. Write discovered servers to `.pi/mcp.json` (project-local)
2. Prompt user to reload or restart pi for changes to take effect

```typescript
// State is managed via module-level variables (no session context API)
const extensionState = {
  scanCache: null as AgentBridgeServer[] | null,
  currentProject: null as CurrentProject | null,
  activeProject: null as string | null,
  mcpScanDone: false
};

// Get or create display name (handle collisions)
function getDisplayName(server: AgentBridgeServer, existingNames: Set<string>): string {
    if (server.isCurrentProject) return server.projectName;
    return disambiguateName(server.projectName, existingNames);
}

async function getAgentBridgeServers(): Promise<AgentBridgeServer[]> {
    if (extensionState.scanCache) return extensionState.scanCache;

    const servers = await scanForAgentBridgeServers();
    const config = getProjectMcpConfig();
    const existingNames = new Set(Object.keys(config.mcp.servers).map(k => k.replace('agentbridge:', '')));

    // Tag current project and assign display names
    for (const server of servers) {
        server.isCurrentProject = isCurrentProject(server.projectPath);
        server.displayName = getDisplayName(server, existingNames);
        existingNames.add(server.displayName);
    }

    // Store current project in extension state
    const current = servers.find(s => s.isCurrentProject);
    if (current) {
        extensionState.currentProject = {
            name: current.displayName,
            path: current.projectPath,
            agentbridge: `agentbridge:${current.displayName}`
        };
        extensionState.activeProject = current.displayName;
    }

    // If current project missing, try to load into IntelliJ
    if (!current && hasIntelliJProject()) {
        await loadProjectIntoIntelliJIfRunning();
    }

    // REPLACE all agentbridge servers (non-agentbridge servers untouched)
    // Remove existing agentbridge entries
    for (const [name, _] of Object.entries(config.mcp.servers)) {
        if (name.startsWith('agentbridge:')) {
            delete config.mcp.servers[name];
        }
    }
    
    // Add only verified servers from scan
    for (const server of servers) {
        addServerToConfig(config, server);
    }

    // Atomic write with file locking
    await saveProjectMcpConfigAtomic(config);

    // Note: MCP servers are configured in .pi/mcp.json
    // After writing config, prompt user: "Type /reload to connect new servers"
    // (Agents cannot force reload - would cause infinite restart loops)

    extensionState.scanCache = servers;
    return servers;
}

// Pi extension entry point
import { ExtensionAPI } from '@earendil-works/pi-coding-agent';

export default function (pi: ExtensionAPI) {
  // Scan on session start
  pi.on('session_start', async () => {
    await getAgentBridgeServers();
  });

  // Register CLI commands
  pi.registerCommand({
    name: 'agentbridge:scan',
    description: 'Scan for AgentBridge servers and update config',
    handler: async () => {
      extensionState.scanCache = null;  // Force rescan
      await getAgentBridgeServers();
      const count = extensionState.scanCache?.length || 0;
      return `Found ${count} AgentBridge servers. Type /reload to connect.`;
    }
  });

  pi.registerCommand({
    name: 'agentbridge:list',
    description: 'List configured AgentBridge servers',
    handler: () => {
      const servers = extensionState.scanCache || [];
      if (servers.length === 0) return 'No AgentBridge servers found.';
      return servers.map(s => 
        `- ${s.displayName} (port ${s.port}) - ${s.projectPath}`
      ).join('\n');
    }
  });

  pi.registerCommand({
    name: 'agentbridge:load',
    description: 'Load a project into IntelliJ and scan',
    handler: async (projectPath: string) => {
      if (!projectPath) return 'Usage: agentbridge:load /path/to/project';
      
      const isRunning = isIntelliJRunning();
      if (!isRunning) {
        return 'IntelliJ is not running. Start IntelliJ first.';
      }
      
      const success = await openProjectInIntelliJ(projectPath);
      if (!success) return 'Failed to open project in IntelliJ.';
      
      extensionState.scanCache = null;  // Force rescan
      await getAgentBridgeServers();
      return `Loaded project and scanned. Type /reload to connect.`;
    }
  });
}
```

## Config Persistence Rules

1. **Scan replaces all agentbridge servers**: After scan, only verified servers remain
2. **Non-agentbridge servers untouched**: Leave other MCP servers alone
3. **Track freshness**: Update `lastSeen` timestamp on each successful probe
4. **No staleness pruning needed**: Offline servers removed immediately by scan

```typescript
// pruneStaleServers removed - offline servers removed immediately by scan
```

## File Locking

Prevent corruption from concurrent pi instances:

```typescript
import {mkdirSync, writeFileSync, readFileSync} from 'fs';
import {join} from 'path';

const LOCK_DIR = join(process.env.HOME!, '.pi', 'locks');

async function saveProjectMcpConfigAtomic(config: McpConfig): Promise<void> {
    mkdirSync(LOCK_DIR, {recursive: true});
    const lockFile = join(LOCK_DIR, 'agentbridge-scan.lock');

    // Simple lock: write PID, retry if locked
    const maxRetries = 5;
    for (let i = 0; i < maxRetries; i++) {
        try {
            writeFileSync(lockFile, process.pid.toString(), {flag: 'wx'});  // exclusive create
            break;
        } catch {
            if (i === maxRetries - 1) throw new Error('Could not acquire config lock');
            await new Promise(r => setTimeout(r, 100));
        }
    }

    try {
        const configPath = join(process.cwd(), '.pi', 'mcp.json');
        writeFileSync(configPath, JSON.stringify(config, null, 2));
    } finally {
        try {
            unlinkSync(lockFile);
        } catch {
        }
    }
}
```

## Performance

- Parallel scanning: 21 ports × 500ms timeout = max ~500ms total
- Use `Promise.allSettled` for fault tolerance
- Cache discovered servers for session duration

## Edge Cases

1. **Port in use by non-AgentBridge**: Probe returns non-JSON-RPC → skip
2. **Multiple AgentBridge for same project**: Use first found, or merge if
   same path (same normalized path)
3. **Project name collision**: Two projects named "app" →
   `agentbridge:app-2` (disambiguation suffix)
4. **Project renamed/moved**: Path won't match old entry → new entry added,
   old entry eventually pruned
5. **IntelliJ not running**: No servers found for current project, warn user; existing agentbridge servers replaced with empty set
6. **Firewall blocking**: Timeout, skip silently
7. **Concurrent pi instances**: File locking prevents config corruption
8. **Symlinks in project path**: Path normalization resolves before
   comparison

## Session Context

Current project stored in session context for agent access:

```typescript
// After scan completes:
const currentProject = {
  name: "pi",
  path: "/Users/dueberb/devel/ai/pi",
  agentbridge: "agentbridge:pi"
};
```

Agent can reference `currentProject.agentbridge` for default project
operations like "find usages of X" without looking up each time.

## Active Project Tracking

When agent works across projects via AgentBridge, engram memories must be
tagged correctly.

**Problem**: `mem_current_project()` returns cwd ("pi"), not the project
being worked on via AgentBridge.

**Solution**: Auto-detect active project from AgentBridge tool calls.

```typescript
let activeProject = "pi";  // default

// Hook into AgentBridge tool calls:
onAgentBridgeToolCall(async (toolName, args) => {
    // Extract project from server name: "agentbridge:dromedary" → "dromedary"
    const serverName = args.server || detectServerFromTool(toolName);
    activeProject = extractProjectFromServer(serverName);
});

// When saving memories:
mem_save({
    project: activeProject,  // auto-set, not hardcoded
    ...
});
```

**Behavior**:

- Agent works on current project → `activeProject = "pi"`
- Agent calls `agentbridge:dromedary` tools → `activeProject = "dromedary"`
- Memory saves automatically tagged with correct project
- Agent doesn't need to specify `project` param each time

## Testing

### Unit Tests

- [ ] Port probe success/failure handling
- [ ] Project path matching (cwd + git root)
- [ ] Config read/write/update
- [ ] Stale server pruning

### Integration Tests

- [ ] Mock AgentBridge server on test port
- [ ] Full scan → config update flow
- [ ] Duplicate detection (don't re-add)
- [ ] Current project detection and inclusion

## CLI Commands

Manual triggers for discovery and debugging:

```bash
pi agentbridge:scan
# Output:
# Scanning ports 8642-8662...
# Found 3 AgentBridge servers:
#   - dromedary (port 8643) - /Users/dueberb/devel/mlibrary/dromedary
#   - other-project (port 8644) - /Users/dueberb/devel/mlibrary/other
#   - [current] pi (port 8642) - /Users/dueberb/devel/ai/pi
# Added 2 servers to .pi/settings.json

pi agentbridge:scan --load
# Same as above, but also loads current project into IntelliJ if running
# (won't launch IntelliJ if not already open)

pi agentbridge:list
# Shows currently configured AgentBridge servers:
#   agentbridge:dromedary → http://127.0.0.1:8643/mcp (last seen: 2m ago)
#   agentbridge:other-project → http://127.0.0.1:8644/mcp (last seen: 5m ago)

pi agentbridge:load /path/to/project
# 1. Check if IntelliJ is running
# 2. If not: launch IntelliJ with the project
# 3. If running: open directory in existing instance
# 4. Wait for AgentBridge to initialize (up to 15s)
# 5. Re-scan ports
# 6. Update config with new server
```

## Pi Integration Notes

- **MCP config location**: `.pi/mcp.json` (project-local) — pi reads this at startup
- **Dynamic MCP not supported**: Cannot add servers at runtime; must write config and reload
- **No PreToolUse hook**: Use `session_start` event or CLI command to trigger scan
- **Session state**: Use module-level variables, not session context API
- **Tool detection**: Manual triggering recommended over auto-detection
- **Reload**: After config changes, prompt user: "Type /reload to connect new servers"
- **Agent cannot reload**: Would cause infinite restart loops

## Decisions

- **Config location**: Project-scoped `.pi/mcp.json` (not settings.json — pi reads mcp.json)
- **Scan timing**: On session start or manual CLI command (not lazy — dynamic MCP not supported)
- **Auto-config**: Yes, auto-add all discovered servers (including current)
- **CLI**: Yes, `agentbridge:scan`, `agentbridge:list`, `agentbridge:load`
- **Naming**: Always `agentbridge:{projectName}` with disambiguation suffix
  for collisions
- **Session state**: Module-level variables (no session context API available)
- **Reload required**: After config changes, user must reload pi for MCP servers to connect
- **Replace behavior**: Scan replaces all agentbridge servers (offline servers removed immediately)
- **Path handling**: Normalize (resolve symlinks, lowercase) before
  comparison
- **Config safety**: Atomic writes with file locking for concurrent
  instances
- **Staleness**: Track `lastSeen`, prune after configurable threshold (
  default 7 days)
- **Port range**: Configurable in `agentbridge.portRange` (default
  8642-8662)
