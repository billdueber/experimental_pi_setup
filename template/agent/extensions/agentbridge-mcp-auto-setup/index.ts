/**
 * AgentBridge MCP Auto-Setup Extension
 *
 * Automatically detects IntelliJ AgentBridge MCP servers on
 * ports 8642-8662, then writes/merges the project-specific MCP config
 * so Pi can use each one without manual setup.
 *
 * - Manual re-scan via agentbridge_scan tool (works in ACP mode)
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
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
 * Load agentbridge_tools.yaml from canonical location and extract tools with enabled: false
 */
function loadExcludeTools(): string[] | null {
  const yamlPath = path.join(os.homedir(), ".pi", "agent", "agentbridge_tools.yaml");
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
 * Sanitize a server name for use in MCP config keys.
 * Replaces special characters with underscores.
 */
function sanitizeServerName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_-]/g, "_");
}

/**
 * Scan ports 8642-8662 for ALL live AgentBridge MCP servers
 */
async function scanAllPorts(): Promise<DiscoveredServer[]> {
  const ports: number[] = [];
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) {
    ports.push(p);
  }

  const CONCURRENCY = 5;
  const seenProjects = new Map<string, number>();
  let index = 0;

  async function worker(): Promise<void> {
    while (index < ports.length) {
      const port = ports[index++];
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
  }

  const workers = Array.from({ length: CONCURRENCY }, () => worker());
  await Promise.all(workers);

  const servers: DiscoveredServer[] = [];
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
    servers.map((s) => `agentbridge_${sanitizeServerName(s.projectName)}`)
  );
  for (const key of Object.keys(config.mcpServers)) {
    if (key.startsWith("agentbridge_") && !currentNames.has(key)) {
      delete config.mcpServers[key];
    }
  }

  // Add/update entries for each discovered server
  for (const server of servers) {
    const entryName = `agentbridge_${sanitizeServerName(server.projectName)}`;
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
  const excludeTools = loadExcludeTools() ?? [];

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

export default function agentbridgeMcpAutoSetup(pi: ExtensionAPI) {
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
      "Use agentbridge_scan to discover or reconnect to IntelliJ AgentBridge.",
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

      // Phase 2: If no selection requested, return ACP-compatible numbered list
      if (!args.servers || args.servers.length === 0) {
        const serverList = discovered
          .map((s, i) => `${i + 1}. ${s.projectName} (port ${s.port})`)
          .join("\n");
        return {
          content: [
            {
              type: "text",
              text:
                `Discovered ${discovered.length} IntelliJ AgentBridge server(s).\n\n` +
                `${serverList}\n\n` +
                `Type numbers or names separated by commas to connect.`,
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

}
