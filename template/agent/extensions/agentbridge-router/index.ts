/**
 * agentbridge-router - Unified tool for AgentBridge MCP tool calls.
 *
 * Provides a single `agentbridge` tool that routes to the correct IntelliJ
 * project's MCP server. Also provides `agentbridge_scan` for one-click
 * auto-setup: scans ports, matches the project path, writes .pi/mcp.json
 * with directTools:false and excludeTools from agentbridge_tools.yaml.
 *
 * Slash command `/agentbridge-scan` triggers manual scan with notifications
 * and automatic reload of extensions to pick up new config.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as http from "node:http";
import { parse as parseYaml } from "yaml";
import { log, logToolCall } from "../../utils/routing-logger";
import { emitStep, closeChain, getActiveChainId } from "../../logging/routing-trace";

const PORT_RANGE_START = 8642;
const PORT_RANGE_END = 8662;
const PORT_TIMEOUT_MS = 500;
const SCAN_CONCURRENCY = 5;

interface ServerEntry {
  url: string;
  port: number;
  projectName: string;
}

// ── Lazy auto-scan flag (per-session) ─────────────────────────
let _scannedThisSession = false;

// ── Helpers ─────────────────────────────────────────────────────

function getProjectRoot(): string {
  try {
    return execSync("git rev-parse --show-toplevel", {
      encoding: "utf-8",
      timeout: 5000,
    }).trim();
  } catch {
    return process.cwd();
  }
}

/** Check if an MCP server key is a stale AgentBridge entry (old naming).
 *  Legacy "agentbridge" and "agentbridge_X" keys are stale.
 *  "<project>_ab" keys are NOT stale — they represent other projects.
 *  The current project's key IS stale (about to be replaced).
 *
 *  Exported for testing. */
export function isStaleAgentBridgeKey(key: string, currentKey: string): boolean {
  // Legacy naming: bare "agentbridge" or "agentbridge_something"
  if (key === "agentbridge") return true;
  if (key.startsWith("agentbridge_")) return true;
  // Current naming: "<project>_ab" — only stale if it's the SAME project
  // (i.e., we're about to overwrite it with a fresh entry)
  if (key === currentKey) return true;
  return false;
}

/** Extract project name from an MCP server key. */
function projectNameFromKey(key: string): string {
  if (key === "agentbridge") return "default";
  if (key.startsWith("agentbridge_")) return key.replace("agentbridge_", "");
  if (key.endsWith("_ab")) return key.slice(0, -3);
  return key;
}

/** Load existing agentbridge entries from .pi/mcp.json (upward search + global fallback). */
function loadServerMap(): Map<string, ServerEntry> {
  const map = new Map<string, ServerEntry>();
  const mcpCandidates = [
    path.join(process.cwd(), ".pi", "mcp.json"),
    path.join(os.homedir(), ".pi", "agent", "mcp.json"),
  ];
  const globalPath = path.join(os.homedir(), ".pi", "agent", "mcp.json");

  for (const mcpPath of mcpCandidates) {
    if (!fs.existsSync(mcpPath)) continue;
    try {
      const config = JSON.parse(fs.readFileSync(mcpPath, "utf-8"));
      for (const [key, val] of Object.entries(config.mcpServers || {})) {
        // Accept: "agentbridge", "agentbridge_X" (legacy), "<project>_ab" (new)
        if (!key.startsWith("agentbridge") && !key.endsWith("_ab")) continue;
        const entry = val as { url?: string };
        if (!entry?.url) continue;
        const u = new URL(entry.url);
        const port = parseInt(u.port, 10);
        const pname = projectNameFromKey(key);
        map.set(pname, { url: entry.url, port, projectName: pname });
      }
    } catch {
      /* skip malformed */
    }
  }

  if (map.size === 0 && fs.existsSync(globalPath) && !mcpCandidates.includes(globalPath)) {
    try {
      const config = JSON.parse(fs.readFileSync(globalPath, "utf-8"));
      for (const [key, val] of Object.entries(config.mcpServers || {})) {
        if (!key.startsWith("agentbridge") && !key.endsWith("_ab")) continue;
        const entry = val as { url?: string };
        if (!entry?.url) continue;
        const u = new URL(entry.url);
        const port = parseInt(u.port, 10);
        const pname = projectNameFromKey(key);
        map.set(pname, { url: entry.url, port, projectName: pname });
      }
    } catch {
      /* skip */
    }
  }

  return map;
}

/** Map cwd to an agentbridge server name. */
function detectProject(
  ctx: { cwd: string },
  serverMap: Map<string, ServerEntry>
): string | null {
  const cwdBasename = path.basename(ctx.cwd);
  if (serverMap.has(cwdBasename)) return cwdBasename;

  let dir = ctx.cwd;
  while (dir !== "/") {
    const name = path.basename(dir);
    if (serverMap.has(name)) return name;
    dir = path.dirname(dir);
  }

  if (serverMap.has("default")) return "default";
  if (serverMap.size > 0) return serverMap.keys().next().value;
  return null;
}

/** Parse ~/.pi/agent/agentbridge_tools.yaml and return names of disabled tools. */
function loadExcludeTools(): string[] {
  const yamlPath = path.join(os.homedir(), ".pi", "agent", "agentbridge_tools.yaml");
  if (!fs.existsSync(yamlPath)) return [];
  try {
    const content = fs.readFileSync(yamlPath, "utf-8");
    const doc = parseYaml(content) as {
      tools?: Array<{ name?: string; enabled?: boolean }>;
    };
    if (!doc?.tools) return [];
    return doc.tools
      .filter((t) => t.name && t.enabled === false)
      .map((t) => t.name!);
  } catch {
    return [];
  }
}

// ── HTTP JSON-RPC ───────────────────────────────────────────────

function mcpRequest(url: string, method: string, params: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const urlObj = new URL(url);
    const req = http.request(
      {
        hostname: urlObj.hostname,
        port: parseInt(urlObj.port, 10),
        path: urlObj.pathname || "/mcp",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: 15_000,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Error("Invalid JSON response"));
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Timeout"));
    });
    req.write(body);
    req.end();
  });
}

function mcpRequestScan(port: number, method: string, params: any): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(body),
        },
        timeout: PORT_TIMEOUT_MS,
      },
      (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(data));
          } catch {
            reject(new Error("Invalid JSON response"));
          }
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Timeout"));
    });
    req.write(body);
    req.end();
  });
}

// ── Port scanning ───────────────────────────────────────────────

/** Extract the Path field from a get_project_info response. */
function extractProjectPath(response: any): string | null {
  const text = response?.result?.content?.[0]?.text;
  if (!text) return null;
  const match = text.match(/Path:\s*(.+)/);
  return match ? match[1].trim().replace(/\/+$/, "") : null;
}

/** Scan port range, find the server whose project path matches. Support cancellation.
 *  If projectBasename is set, match against path.basename of server's project root.
 *  Otherwise match projectRoot against full path.
 *  Returns {port, projectRoot} on match, null if not found. */
async function findMatchingServer(
  projectRoot: string | null,
  signal?: AbortSignal,
  projectBasename?: string
): Promise<{ port: number; projectRoot: string } | null> {
  const normalizedRoot = projectRoot ? projectRoot.replace(/\/+$/, "") : null;
  const ports: number[] = [];
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) ports.push(p);

  let index = 0;
  let found: { port: number; projectRoot: string } | null = null;

  async function worker(): Promise<void> {
    while (index < ports.length && !found) {
      if (signal?.aborted) return;
      const port = ports[index++];
      try {
        const response = await mcpRequestScan(port, "tools/call", {
          name: "get_project_info",
          arguments: {},
        });
        const projectPath = extractProjectPath(response);
        if (!projectPath) continue;
        if (projectBasename) {
          if (path.basename(projectPath) === projectBasename) {
            found = { port, projectRoot: projectPath };
            return;
          }
        } else if (normalizedRoot && projectPath === normalizedRoot) {
          found = { port, projectRoot: projectPath };
          return;
        }
      } catch {
        // port not responding or no AgentBridge
      }
    }
  }

  const workers = Array.from({ length: SCAN_CONCURRENCY }, () => worker());
  await Promise.all(workers);
  return found;
}

async function validateConnection(port: number): Promise<boolean> {
  try {
    const response = await mcpRequestScan(port, "tools/list", {});
    return !!response?.result;
  } catch {
    return false;
  }
}

// ── Config writer ───────────────────────────────────────────────

/** Write/update .pi/mcp.json with a <project>_ab entry.
 *  If projectBasename is set (cross-project scan), writes to current cwd's .pi/mcp.json.
 *  Cleans up stale agentbridge entries on write. */
function writeConfig(
  projectRoot: string,
  port: number,
  excludeTools: string[],
  projectBasename?: string
): void {
  const configDir = path.join(projectRoot, ".pi");
  const configPath = path.join(configDir, "mcp.json");
  const tmpPath = configPath + ".tmp";

  let config: any = { mcpServers: {} };
  if (fs.existsSync(configPath)) {
    try {
      config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (!config.mcpServers) config.mcpServers = {};
    } catch {
      config = { mcpServers: {} };
    }
  }

  // Derive server key: use projectBasename if cross-project scan, else basename of projectRoot
  const serverBasename = projectBasename || path.basename(projectRoot);
  const serverKey = `${serverBasename}_ab`;

  // Remove stale agentbridge entries:
  //   - Legacy "agentbridge" and "agentbridge_X" naming
  //   - Same-project entry (about to be replaced)
  //   - PRESERVES other <project>_ab entries (multi-project support)
  for (const key of Object.keys(config.mcpServers)) {
    if (isStaleAgentBridgeKey(key, serverKey)) {
      delete config.mcpServers[key];
    }
  }

  // Write entry with per-project key
  config.mcpServers[serverKey] = {
    url: `http://127.0.0.1:${port}/mcp`,
    directTools: false,
    excludeTools,
  };

  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + "\n");
  fs.renameSync(tmpPath, configPath);
}

/** Scan all ports and return ALL responding AgentBridge servers. */
async function findAllServers(
  signal?: AbortSignal
): Promise<Array<{ port: number; projectRoot: string; projectName: string }>> {
  const ports: number[] = [];
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) ports.push(p);

  const found: Array<{ port: number; projectRoot: string; projectName: string }> = [];
  let index = 0;

  async function worker(): Promise<void> {
    while (index < ports.length) {
      if (signal?.aborted) return;
      const port = ports[index++];
      try {
        const response = await mcpRequestScan(port, "tools/call", {
          name: "get_project_info",
          arguments: {},
        });
        const projectPath = extractProjectPath(response);
        if (projectPath) {
          const projectName = path.basename(projectPath);
          found.push({ port, projectRoot: projectPath, projectName });
        }
      } catch {
        // port not responding or no AgentBridge
      }
    }
  }

  const workers = Array.from({ length: SCAN_CONCURRENCY }, () => worker());
  await Promise.all(workers);
  return found;
}

/** Write entries for ALL found servers to .pi/mcp.json.
 *  Preserves existing non-agentbridge MCP entries.
 *  Removes stale legacy entries but keeps other <project>_ab entries. */
function writeAllConfigs(
  configDir: string,
  servers: Array<{ port: number; projectName: string }>,
  excludeTools: string[]
): string[] {
  const configPath = path.join(configDir, "mcp.json");
  const tmpPath = configPath + ".tmp";

  let config: any = { mcpServers: {} };
  if (fs.existsSync(configPath)) {
    try {
      config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (!config.mcpServers) config.mcpServers = {};
    } catch {
      config = { mcpServers: {} };
    }
  }

  // Remove legacy agentbridge entries only (not <project>_ab)
  for (const key of Object.keys(config.mcpServers)) {
    if (key === "agentbridge" || key.startsWith("agentbridge_")) {
      delete config.mcpServers[key];
    }
  }

  // Write entries for all found servers
  const keys: string[] = [];
  for (const server of servers) {
    const serverKey = `${server.projectName}_ab`;
    config.mcpServers[serverKey] = {
      url: `http://127.0.0.1:${server.port}/mcp`,
      directTools: false,
      excludeTools,
    };
    keys.push(serverKey);
  }

  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + "\n");
  fs.renameSync(tmpPath, configPath);
  return keys;
}

// ── Extension definition ────────────────────────────────────────

export default function agentbridgeRouter(pi: ExtensionAPI) {

  // ── agentbridge tool ─────────────────────────────────────────
  pi.registerTool({
    name: "agentbridge",
    description: [
      "Call AgentBridge tools in IntelliJ IDEA. Single tool that routes to the correct",
      "IntelliJ project based on your current working directory.",
      "",
      "Common tools (parameters vary by tool):",
      "- search_symbols(query, type?): Find symbols by name",
      "- find_references(file, line, column): All usages of a symbol",
      "- go_to_definition(file, line, column): Navigate to definition",
      "- find_implementations(file, line, column): Interface implementations",
      "- get_type_hierarchy(file, line, column): Full inheritance chain",
      "- get_call_hierarchy(file, line, column): Caller/callee relationships",
      "- get_class_outline(className): Method/field listing",
      "- get_documentation(symbol): Structured docstrings",
      "- format_code(file?): Format with IDE style",
      "- optimize_imports(file?): Fix missing imports",
      "- get_compilation_errors: Build errors without full build",
      "- get_project_info: IDE project metadata",
      "- refactor(action,file,line,col,newName?): rename, extract_method, inline, safe_delete",
      "- replace_symbol_body(file,symbol,newBody): Replace method body",
      "- edit_text(file,oldText,newText): Surgical find-and-replace",
      "- insert_before_symbol(file,symbol,content): Position-relative insert",
      "- insert_after_symbol(file,symbol,content): Position-relative insert",
      "- undo: Undo last IDE operation",
      "- run_tests: Run tests with IDE runner",
      "- move_file(sourcePath,targetPath): Ref-aware file move",
    ].join("\n"),
    promptSnippet: "AgentBridge -- semantic code ops in IntelliJ",
    promptGuidelines: [
      "agentbridge: 'tool' is AgentBridge tool name, 'args' is JSON string of tool params.",
      "Fallback chain: agentbridge -> read/edit/rg on connectivity error.",
      "After refactor edits: call get_compilation_errors to verify.",
      "Connectivity errors: run agentbridge_scan tool to rediscover servers.",
    ],
    parameters: Type.Object({
      tool: Type.String({
        description:
          "AgentBridge tool name (e.g., find_references, search_symbols, refactor, get_project_info)",
      }),
      args: Type.String({
        description:
          'JSON string of arguments for the tool. ' +
          'Example: {"file":"src/main.rs","line":10,"column":5}',
      }),
      project: Type.Optional(
        Type.String({
          description:
            "Override project name (auto-detected from cwd if omitted)",
        })
      ),
    }),
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const { tool, args: argsStr, project: overrideProject } = params as {
        tool: string;
        args: string;
        project?: string;
      };
      const startTime = Date.now();

      logToolCall(tool, { args: argsStr?.slice(0, 200), project: overrideProject }, null);

      let parsedArgs: any;
      try {
        parsedArgs = JSON.parse(argsStr);
      } catch {
        emitStep({
          type: "AGENTBRIDGE_EXEC",
          tool_name: tool,
          args: argsStr?.slice(0, 200),
          success: false,
          error: "invalid JSON args",
          duration_ms: Date.now() - startTime,
        });
        closeChain(tool, false);
        log("ab", "error", tool, null, "invalid JSON args", { argsStr: argsStr?.slice(0, 200) });
        return {
          content: [
            {
              type: "text",
              text: `[agentbridge] Invalid JSON args: ${argsStr}`,
            },
          ],
          isError: true,
        };
      }

      // ── Lazy auto-scan: first agentbridge call silently discovers server ──
      if (!_scannedThisSession) {
        _scannedThisSession = true;
        const lazyRoot = getProjectRoot();
        const lazyFound = await findMatchingServer(lazyRoot, signal);
        if (lazyFound) {
          try { writeConfig(lazyRoot, lazyFound.port, loadExcludeTools()); } catch {}
        }
        // fall through to normal routing — freshMap below picks up new entry
      }

      const freshMap = loadServerMap();
      const projectName = overrideProject || detectProject(ctx, freshMap);
      if (!projectName || !freshMap.has(projectName)) {
        const available =
          [...freshMap.keys()].join(", ") || "none (run agentbridge_scan)";
        const expectedKey = projectName ? `${projectName}_ab` : null;
        const hint = expectedKey
          ? ` Expected key: "${expectedKey}".`
          : "";
        log("ab", "error", tool, null, "no server for project", {
          projectName,
          available,
        });
        return {
          content: [
            {
              type: "text",
              text:
                `[agentbridge] No server for "${projectName}".${hint}` +
                ` Available: ${available}. Run agentbridge_scan to configure.`,
            },
          ],
          isError: true,
        };
      }

      const server = freshMap.get(projectName)!;
      log("ab", "call", tool, null, `routing to ${server.projectName}`, {
        project: server.projectName,
        port: server.port,
        url: server.url.replace(/\/mcp$/, ""),
      });

      try {
        const response = await mcpRequest(server.url, "tools/call", {
          name: tool,
          arguments: parsedArgs,
        });

        if (response?.error) {
          const msg = response.error.message || JSON.stringify(response.error);
          emitStep({
            type: "AGENTBRIDGE_EXEC",
            tool_name: tool,
            args: argsStr?.slice(0, 200),
            project: server.projectName,
            port: server.port,
            success: false,
            error: msg.slice(0, 200),
            duration_ms: Date.now() - startTime,
          });
          closeChain(tool, false);
          log("ab", "error", tool, null, `AB error: ${msg.slice(0, 200)}`);
          return {
            content: [
              {
                type: "text",
                text: `[agentbridge] ${server.projectName}/${tool}: ${msg}`,
              },
            ],
            isError: true,
          };
        }

        const result = response?.result;
        if (!result) {
          emitStep({
            type: "AGENTBRIDGE_EXEC",
            tool_name: tool,
            args: argsStr?.slice(0, 200),
            project: server.projectName,
            port: server.port,
            success: false,
            error: "empty response",
            duration_ms: Date.now() - startTime,
          });
          closeChain(tool, false);
          log("ab", "error", tool, null, "empty response from AB");
          return {
            content: [
              {
                type: "text",
                text: `[agentbridge] ${server.projectName}/${tool}: empty response`,
              },
            ],
            isError: true,
          };
        }

        emitStep({
          type: "AGENTBRIDGE_EXEC",
          tool_name: tool,
          args: argsStr?.slice(0, 200),
          project: server.projectName,
          port: server.port,
          success: true,
          error: null,
          duration_ms: Date.now() - startTime,
        });
        closeChain(tool, true);
        log("ab", "pass", tool, null, `AB call succeeded`);
        return {
          content:
            result.content ?? [
              { type: "text", text: JSON.stringify(result) },
            ],
        };
      } catch (err: any) {
        emitStep({
          type: "AGENTBRIDGE_EXEC",
          tool_name: tool,
          args: argsStr?.slice(0, 200),
          project: server?.projectName ?? null,
          port: server?.port ?? null,
          success: false,
          error: `connection failed: ${err.message?.slice(0, 200)}`,
          duration_ms: Date.now() - startTime,
        });
        closeChain(tool, false);
        log("ab", "error", tool, null, `connection failed: ${err.message?.slice(0, 200)}`);
        return {
          content: [
            {
              type: "text",
              text: `[agentbridge] Connection failed: ${err.message}. Run agentbridge_scan to rediscover.`,
            },
          ],
          isError: true,
        };
      }
    },
  });

  // ── agentbridge_scan tool (auto-configure, no user input) ────
  pi.registerTool({
    name: "agentbridge_scan",
    label: "AgentBridge Scan",
    description:
      "Scan local ports for the IntelliJ AgentBridge server matching the current project " +
      "and auto-configure .pi/mcp.json. If 'project' is provided, scan for a server " +
      "matching that project name (by basename) and add it to current project's config.",
    promptSnippet:
      "Scan for AgentBridge MCP servers and configure Pi to use them",
    promptGuidelines: [
      "Use agentbridge_scan to discover or reconnect to IntelliJ AgentBridge.",
      "Pass project='name' to register an AgentBridge server for another IntelliJ project.",
    ],
    parameters: Type.Object({
      project: Type.Optional(
        Type.String({
          description:
            "Project dir basename (e.g. 'dromedary'). Scan for a server matching " +
            "this project instead of current cwd. Entry written to current project's .pi/mcp.json.",
        })
      ),
    }),
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const { project: targetProject } = params as { project?: string };

      if (targetProject) {
        // Cross-project scan: match by basename, write to current cwd's .pi/mcp.json
        log("ab", "call", "agentbridge_scan", null,
          "cross-project scan started", { targetProject });
        const found = await findMatchingServer(null, signal, targetProject);
        if (!found) {
          if (signal?.aborted) {
            return { content: [{ type: "text", text: "[agentbridge-scan] Scan cancelled." }] };
          }
          log("ab", "error", "agentbridge_scan", null,
            "no server found for project", { targetProject });
          return {
            content: [{
              type: "text",
              text: `[agentbridge-scan] No AgentBridge server found for project "${targetProject}" ` +
                `on ports ${PORT_RANGE_START}-${PORT_RANGE_END}. ` +
                `Make sure IntelliJ is running with that project open.`,
            }],
          };
        }
        const excludeTools = loadExcludeTools();
        try {
          const cwdRoot = getProjectRoot();
          writeConfig(cwdRoot, found.port, excludeTools, targetProject);
        } catch (err: any) {
          log("ab", "error", "agentbridge_scan", null,
            "config write failed", { error: err.message });
          return {
            content: [{ type: "text", text: `[agentbridge-scan] Failed: ${err.message}` }],
          };
        }
        log("ab", "pass", "agentbridge_scan", null,
          `cross-project scan done: ${targetProject} on port ${found.port}`, { targetProject, port: found.port });
        return {
          content: [{
            type: "text",
            text: `[agentbridge-scan] Connected to AgentBridge MCP server for project ` +
              `"${targetProject}" on port ${found.port} (key: ${targetProject}_ab).`,
          }],
        };
      }

      // Full scan: find ALL responding servers, register all of them
      log("ab", "call", "agentbridge_scan", null, "full scan started");
      const allFound = await findAllServers(signal);

      if (signal?.aborted) {
        return { content: [{ type: "text", text: "[agentbridge-scan] Scan cancelled." }] };
      }

      if (allFound.length === 0) {
        log("ab", "error", "agentbridge_scan", null, "no servers found");
        return {
          content: [{
            type: "text",
            text: `[agentbridge-scan] No AgentBridge servers found on ports ${PORT_RANGE_START}-${PORT_RANGE_END}. ` +
              `IntelliJ may not be running or AgentBridge may not be enabled.`,
          }],
        };
      }

      const excludeTools = loadExcludeTools();
      const configDir = path.join(getProjectRoot(), ".pi");
      let keys: string[];
      try {
        keys = writeAllConfigs(configDir, allFound, excludeTools);
      } catch (err: any) {
        log("ab", "error", "agentbridge_scan", null, "config write failed", { error: err.message });
        return {
          content: [{ type: "text", text: `[agentbridge-scan] Failed: ${err.message}` }],
        };
      }

      log("ab", "pass", "agentbridge_scan", null,
        `full scan done: ${allFound.length} servers found`, { count: allFound.length, keys });
      const summary = allFound.map(s => `${s.projectName} (port ${s.port})`).join(", ");
      return {
        content: [{
          type: "text",
          text: `[agentbridge-scan] Found ${allFound.length} server(s): ${summary}. Keys: ${keys.join(", ")}.`,
        }],
      };
    },
  });

  // ── /agentbridge-scan command (reload + notify) ───────────────
  pi.registerCommand("agentbridge-scan", {
    description:
      "Scan for all AgentBridge MCP servers and auto-configure .pi/mcp.json. " +
      "Without args: registers ALL found servers. With arg: registers one specific project.",
    getArgumentCompletions: () => null,
    handler: async (args, ctx) => {
      const targetProject = (args || "").trim() || null;

      if (targetProject) {
        // Single-project scan
        ctx.ui.setStatus("agentbridge-scan", `Scanning for ${targetProject}...`);
        const found = await findMatchingServer(null, ctx.signal, targetProject);
        if (!found) {
          if (ctx.signal?.aborted) {
            ctx.ui.notify("[agentbridge-scan] Scan cancelled.", "info");
            return;
          }
          ctx.ui.notify(
            `[agentbridge-scan] No server found for project "${targetProject}" ` +
            `on ports ${PORT_RANGE_START}-${PORT_RANGE_END}.`,
            "warning"
          );
          return;
        }
        const excludeTools = loadExcludeTools();
        try {
          const cwdRoot = getProjectRoot();
          writeConfig(cwdRoot, found.port, excludeTools, targetProject);
        } catch (err) {
          ctx.ui.notify(`[agentbridge-scan] Failed: ${err.message}`, "error");
          return;
        }
        ctx.ui.notify(
          `[agentbridge-scan] Connected to AgentBridge for "${targetProject}" on port ${found.port}.`,
          "info"
        );
        await ctx.reload();
        return;
      }

      // Full scan: register ALL responding servers
      ctx.ui.setStatus("agentbridge-scan", "Scanning all ports...");
      const allFound = await findAllServers(ctx.signal);

      if (ctx.signal?.aborted) {
        ctx.ui.notify("[agentbridge-scan] Scan cancelled.", "info");
        return;
      }

      if (allFound.length === 0) {
        ctx.ui.notify(
          `[agentbridge-scan] No servers found on ports ${PORT_RANGE_START}-${PORT_RANGE_END}. ` +
          `IntelliJ may not be running or AgentBridge may not be enabled.`,
          "warning"
        );
        return;
      }

      const excludeTools = loadExcludeTools();
      const configDir = path.join(getProjectRoot(), ".pi");
      let keys;
      try {
        keys = writeAllConfigs(configDir, allFound, excludeTools);
      } catch (err) {
        ctx.ui.notify(`[agentbridge-scan] Failed: ${err.message}`, "error");
        return;
      }

      const summary = allFound.map(s => `${s.projectName} (port ${s.port})`).join(", ");
      ctx.ui.notify(
        `[agentbridge-scan] Found ${allFound.length} server(s): ${summary}.`,
        "info"
      );

      await ctx.reload();
    },
  });
}