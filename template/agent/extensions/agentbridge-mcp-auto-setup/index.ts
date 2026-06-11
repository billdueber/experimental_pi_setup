/**
 * AgentBridge MCP Auto-Setup Extension
 *
 * Automatically detects IntelliJ AgentBridge MCP servers on
 * ports 8642-8662, then writes/merges the project-specific MCP config
 * so Pi can use each one without manual setup.
 *
 * - Auto-scans on startup (session_start)
 * - Manual re-scan via /agentbridge-scan command or agentbridge_scan tool
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";
import { parse as parseYaml } from "yaml";

const PORT_RANGE_START = 8642;
const PORT_RANGE_END = 8662;
const PORT_TIMEOUT_MS = 500;
const MCP_PATH = "/mcp";

interface DiscoveredServer {
  port: number;
  projectPath: string;
  projectName: string;
}

/**
 * Load agentbridge_tools.yaml and extract tools with enabled: false
 */
function loadExcludeTools(extensionDir: string): string[] | null {
  const yamlPath = path.join(extensionDir, "agentbridge_tools.yaml");
  if (!fs.existsSync(yamlPath)) {
    return null;
  }

  const content = fs.readFileSync(yamlPath, "utf-8");
  const doc = parseYaml(content) as { tools?: Array<{ name?: string; enabled?: boolean }> };

  if (!doc?.tools || !Array.isArray(doc.tools)) {
    return null;
  }

  const excludeTools: string[] = [];
  for (const tool of doc.tools) {
    if (tool.name && tool.enabled === false) {
      excludeTools.push(tool.name);
    }
  }

  return excludeTools;
}

/**
 * Make a JSON-RPC request to an MCP server
 */
function mcpRequest(
  port: number,
  method: string,
  params: any
): Promise<any> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method,
      params,
    });

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: MCP_PATH,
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
          } catch (e) {
            reject(new Error(`Invalid JSON response from port ${port}`));
          }
        });
      }
    );

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`Timeout on port ${port}`));
    });

    req.write(body);
    req.end();
  });
}

/**
 * Extract project path from get_project_info response
 */
function extractProjectPath(response: any): string | null {
  const text = response?.result?.content?.[0]?.text;
  if (!text) return null;

  const pathMatch = text.match(/Path:\s*(.+)/);
  if (pathMatch) {
    return pathMatch[1].trim().replace(/\/$/, "");
  }
  return null;
}

/**
 * Extract project name from path (last directory component)
 */
function extractProjectName(projectPath: string): string {
  return path.basename(projectPath);
}

/**
 * Scan ports 8642-8662 for ALL live AgentBridge MCP servers
 */
async function scanAllPorts(): Promise<DiscoveredServer[]> {
  const servers: DiscoveredServer[] = [];
  const seenProjects = new Map<string, number>();

  for (let port = PORT_RANGE_START; port <= PORT_RANGE_END; port++) {
    try {
      const response = await mcpRequest(port, "tools/call", {
        name: "get_project_info",
        arguments: {},
      });

      const projectPath = extractProjectPath(response);
      if (projectPath) {
        const projectName = extractProjectName(projectPath);

        const existingPort = seenProjects.get(projectName);
        if (existingPort === undefined || port < existingPort) {
          seenProjects.set(projectName, port);
        }
      }
    } catch {
      continue;
    }
  }

  for (const [projectName, port] of seenProjects) {
    servers.push({
      port,
      projectPath: "",
      projectName,
    });
  }

  return servers;
}

/**
 * Write/merge .pi/mcp.json with agentbridge configs
 */
function writeConfig(
  projectRoot: string,
  servers: DiscoveredServer[],
  excludeTools: string[]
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

  // Remove stale agentbridge_* entries
  const currentNames = new Set(
    servers.map((s) => `agentbridge_${s.projectName}`)
  );
  for (const key of Object.keys(config.mcpServers)) {
    if (key.startsWith("agentbridge_") && !currentNames.has(key)) {
      delete config.mcpServers[key];
    }
  }

  // Add/update entries for each discovered server
  for (const server of servers) {
    const entryName = `agentbridge_${server.projectName}`;
    config.mcpServers[entryName] = {
      url: `http://127.0.0.1:${server.port}/mcp`,
      directTools: false,
      excludeTools,
    };
  }

  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  fs.writeFileSync(tmpPath, JSON.stringify(config, null, 2) + "\n");
  fs.renameSync(tmpPath, configPath);
}

/**
 * Validate MCP connection
 */
async function validateConnection(port: number): Promise<boolean> {
  try {
    const response = await mcpRequest(port, "tools/list", {});
    return !!response?.result;
  } catch {
    return false;
  }
}

/**
 * Scan for AgentBridge servers and return structured results.
 * Does NOT write config — use configureServers() for that.
 */
async function scanForServers(): Promise<{
  servers: DiscoveredServer[];
  error?: string;
}> {
  const servers = await scanAllPorts();
  if (servers.length === 0) {
    return {
      servers: [],
      error:
        "No AgentBridge MCP server found on ports " +
        `${PORT_RANGE_START}-${PORT_RANGE_END}. IntelliJ may not be running ` +
        "or AgentBridge may not be enabled.",
    };
  }
  return { servers };
}

/**
 * Write config for selected servers only, then validate.
 */
async function configureServers(
  servers: DiscoveredServer[],
  selectedNames: string[]
): Promise<string> {
  const extensionDir = path.dirname(__filename);
  const excludeTools = loadExcludeTools(extensionDir) ?? [];

  const selected = servers.filter((s) =>
    selectedNames.includes(s.projectName)
  );
  if (selected.length === 0) {
    return "[agentbridge-scan] No matching servers found for the given names.";
  }

  let projectRoot: string;
  try {
    projectRoot = execSync("git rev-parse --show-toplevel", {
      encoding: "utf-8",
      timeout: 5000,
    }).trim();
  } catch {
    projectRoot = process.cwd();
  }

  try {
    writeConfig(projectRoot, selected, excludeTools);
  } catch (err: any) {
    return `[agentbridge-scan] Failed to write .pi/mcp.json: ${err.message}`;
  }

  // Validate connections
  const validationResults: { name: string; port: number; valid: boolean }[] =
    [];
  for (const server of selected) {
    const valid = await validateConnection(server.port);
    validationResults.push({
      name: `agentbridge_${server.projectName}`,
      port: server.port,
      valid,
    });
  }

  const failed = validationResults.filter((r) => !r.valid);
  const succeeded = validationResults.filter((r) => r.valid);

  if (failed.length > 0) {
    const failedList = failed
      .map((f) => `${f.name} (port ${f.port})`)
      .join(", ");
    return (
      `[agentbridge-scan] Config written for ${selected.length} server(s). ` +
      `Validation failed for: ${failedList}`
    );
  }

  const names = succeeded.map((s) => s.name).join(", ");
  return (
    `[agentbridge-scan] Connected ${selected.length} server(s): ` +
    `${names}. Config written to .pi/mcp.json.`
  );
}

/**
 * Core scan-and-configure logic (auto-connects all discovered servers).
 * Used by session_start and legacy code path.
 */
async function scanAndConfigure(): Promise<string> {
  const { servers, error } = await scanForServers();
  if (error) return `[agentbridge-scan] ${error}`;
  const allNames = servers.map((s) => s.projectName);
  return configureServers(servers, allNames);
}

export default function agentbridgeMcpAutoSetup(pi: ExtensionAPI) {
  // Register slash command for manual re-scan
  pi.registerCommand("agentbridge-scan", {
    description:
      "Scan ports 8642-8662 for AgentBridge MCP servers and update .pi/mcp.json",
    handler: async (_args, ctx) => {
      if (!ctx.hasUI) {
        // Non-interactive (print/json mode): auto-connect all
        ctx.ui.notify("Scanning for AgentBridge servers...", "info");
        const result = await scanAndConfigure();
        ctx.ui.notify(result, "info");
        return;
      }

      // Phase 1: Scan
      ctx.ui.notify("Scanning for AgentBridge servers...", "info");
      const { servers, error } = await scanForServers();
      if (error) {
        ctx.ui.notify(error, "error");
        return;
      }

      // Phase 2: Present numbered list and ask which to connect
      const numberedList = servers
        .map((s, i) => `  ${i + 1}. ${s.projectName} (port ${s.port})`)
        .join("\n");

      const answer = await ctx.ui.input(
        `Discovered ${servers.length} AgentBridge server(s):\n${numberedList}\n\nWhich to connect? (numbers, comma-separated, or "all")`,
        !servers.some((s) => s.projectName === "all") ? "all" : ""
      );

      if (!answer || answer.trim() === "") {
        ctx.ui.notify("[agentbridge-scan] Cancelled — no servers selected.", "info");
        return;
      }

      const trimmed = answer.trim().toLowerCase();

      let selectedNames: string[];
      if (trimmed === "all") {
        selectedNames = servers.map((s) => s.projectName);
      } else {
        // Parse comma/space-separated numbers or names
        const parts = trimmed.split(/[,\s]+/).filter(Boolean);
        selectedNames = [];
        for (const part of parts) {
          const num = parseInt(part, 10);
          if (
            !isNaN(num) &&
            num >= 1 &&
            num <= servers.length
          ) {
            selectedNames.push(servers[num - 1].projectName);
          } else {
            // Treat as a project name match (case-insensitive)
            const match = servers.find(
              (s) => s.projectName.toLowerCase() === part
            );
            if (match) selectedNames.push(match.projectName);
          }
        }
        // Deduplicate while preserving order
        selectedNames = [...new Set(selectedNames)];
      }

      if (selectedNames.length === 0) {
        ctx.ui.notify(
          "[agentbridge-scan] No valid selections. Use numbers (1, 2) or project names.",
          "error"
        );
        return;
      }

      // Phase 3: Configure selected servers
      ctx.ui.notify(
        `Connecting ${selectedNames.length} server(s)...`,
        "info"
      );
      const result = await configureServers(servers, selectedNames);
      ctx.ui.notify(result, "info");
    },
  });

  // Register tool so the LLM can trigger a scan (works in ACP mode)
  pi.registerTool({
    name: "agentbridge_scan",
    label: "AgentBridge Scan",
    description:
      "Scan local ports for IntelliJ AgentBridge MCP servers and update .pi/mcp.json. " +
      "Use after starting IntelliJ or when AgentBridge connectivity changes. " +
      "Call with no args to discover servers; call with `servers` array to connect specific ones.",
    promptSnippet:
      "Scan for AgentBridge MCP servers and configure Pi to use them",
    promptGuidelines: [
      "Use agentbridge_scan when the user needs to discover or reconnect to IntelliJ AgentBridge.",
      "Use agentbridge_scan if AgentBridge tools are not responding and IntelliJ may have restarted.",
      "When the user says 'set up agentbridge' or 'connect to agentbridge': call with no args first to discover, ask which to connect, then call again with `servers` array.",
    ],
    parameters: Type.Object({
      servers: Type.Optional(
        Type.Array(Type.String(), {
          description:
            "Project names to connect. Omit to scan and return discovered servers without writing config.",
        })
      ),
    }),
    async execute(args) {
      // Phase 1: Scan
      const { servers: discovered, error } = await scanForServers();
      if (error) {
        return { content: [{ type: "text", text: `[agentbridge-scan] ${error}` }] };
      }

      // Phase 2: If no selection requested, return discovered list
      if (!args.servers || args.servers.length === 0) {
        const serverList = discovered
          .map((s) => `  - ${s.projectName} (port ${s.port})`)
          .join("\n");
        return {
          content: [
            {
              type: "text",
              text:
                `[agentbridge-scan] Discovered ${discovered.length} server(s):\n${serverList}\n\n` +
                `Call again with {servers: ["name1", ...]} to connect specific ones.`,
            },
          ],
        };
      }

      // Phase 3: Connect selected servers
      const result = await configureServers(discovered, args.servers);
      const serverNames = result.match(/agentbridge_\w+/g) || [];
      const connectInstructions = serverNames.length > 0
        ? `\n\nTo connect, call: mcp({ connect: "${serverNames[0]}" })`
        : "";
      return {
        content: [{ type: "text", text: result + connectInstructions }],
      };
    },
  });

  // Auto-scan on startup (disabled — use /agentbridge-scan or agentbridge_scan tool manually)
  // pi.on("session_start", async (_event, _ctx) => {
  //   const result = await scanAndConfigure();
  //   pi.sendMessage(
  //     {
  //       customType: "agentbridge-scan-result",
  //       content: result,
  //       display: "hidden",
  //     },
  //     { deliverAs: "steer" }
  //   );
  // });
}
