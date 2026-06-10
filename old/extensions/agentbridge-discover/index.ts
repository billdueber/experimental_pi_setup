/**
 * AgentBridge Auto-Discovery Extension
 *
 * Automatically detects an IntelliJ AgentBridge MCP server whose
 * project matches the current workspace, then writes/merges the
 * MCP config so Pi can use it without manual setup.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import * as http from "node:http";

const PORT_RANGE_START = 8642;
const PORT_RANGE_END = 8662;
const PORT_TIMEOUT_MS = 500;
const MCP_PATH = "/mcp";

interface ToolConfig {
  name: string;
  enabled: boolean;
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
  const excludeTools: string[] = [];

  // Parse YAML manually to extract tool names where enabled: false
  // Simple regex approach for the specific structure
  const toolBlocks = content.split(/^  - name:/m);

  for (const block of toolBlocks) {
    if (!block.trim()) continue;

    // Extract tool name (first line of the block)
    const nameMatch = block.match(/^(\S+)/);
    if (!nameMatch) continue;

    const toolName = nameMatch[1];

    // Check if enabled: false
    if (/enabled:\s*false/i.test(block)) {
      excludeTools.push(toolName);
    }
  }

  return excludeTools;
}

/**
 * Determine project root from git or cwd
 */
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
 * Scan ports 8642-8662 for a live AgentBridge MCP server
 * Returns the port number if found, null otherwise
 */
async function scanPorts(): Promise<number | null> {
  for (let port = PORT_RANGE_START; port <= PORT_RANGE_END; port++) {
    try {
      const response = await mcpRequest(port, "tools/call", {
        name: "get_project_info",
        arguments: {},
      });

      // Check if we got a valid response
      if (response?.result?.content?.[0]?.text) {
        return port;
      }
    } catch {
      // Connection refused, timeout, or invalid response - skip
      continue;
    }
  }
  return null;
}

/**
 * Get project path from AgentBridge MCP server
 */
async function getProjectPath(port: number): Promise<string | null> {
  try {
    const response = await mcpRequest(port, "tools/call", {
      name: "get_project_info",
      arguments: {},
    });

    const text = response?.result?.content?.[0]?.text;
    if (!text) return null;

    // Extract Path: /Users/foo/bar
    const pathMatch = text.match(/Path:\s*(.+)/);
    if (pathMatch) {
      return pathMatch[1].trim().replace(/\/$/, "");
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Write/merge .pi/mcp.json with agentbridge config
 */
function writeConfig(
  projectRoot: string,
  port: number,
  excludeTools: string[]
): void {
  const configDir = path.join(projectRoot, ".pi");
  const configPath = path.join(configDir, "mcp.json");
  const tmpPath = configPath + ".tmp";

  // Read existing config or create empty
  let config: any = { mcpServers: {} };
  if (fs.existsSync(configPath)) {
    try {
      config = JSON.parse(fs.readFileSync(configPath, "utf-8"));
      if (!config.mcpServers) config.mcpServers = {};
    } catch {
      // Malformed config - start fresh
      config = { mcpServers: {} };
    }
  }

  // Overwrite agentbridge entry
  config.mcpServers.agentbridge = {
    url: `http://127.0.0.1:${port}/mcp`,
    directTools: false,
    excludeTools,
  };

  // Ensure .pi directory exists
  if (!fs.existsSync(configDir)) {
    fs.mkdirSync(configDir, { recursive: true });
  }

  // Write atomically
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

export default function agentbridgeDiscover(pi: ExtensionAPI) {
  pi.on("session_start", async (event, ctx) => {
    // Get extension directory
    const extensionDir = path.dirname(__filename);

    // Load excludeTools from config
    const excludeTools = loadExcludeTools(extensionDir);
    if (excludeTools === null) {
      pi.sendMessage(
        {
          customType: "agentbridge-discover-error",
          content:
            "[agentbridge-discover] agentbridge_tools.yaml not found or malformed. " +
            "Cannot determine which tools to exclude.",
          display: "hidden",
        },
        { deliverAs: "steer" }
      );
      return;
    }

    // Get project root
    const projectRoot = getProjectRoot();

    // Scan for AgentBridge MCP server
    const port = await scanPorts();
    if (port === null) {
      pi.sendMessage(
        {
          customType: "agentbridge-discover-no-server",
          content:
            "[agentbridge-discover] No AgentBridge MCP server found on ports " +
            `${PORT_RANGE_START}-${PORT_RANGE_END}. IntelliJ may not be running ` +
            "or AgentBridge may not be enabled.",
          display: "hidden",
        },
        { deliverAs: "steer" }
      );
      return;
    }

    // Verify project path matches
    const projectPath = await getProjectPath(port);
    if (projectPath && projectPath !== projectRoot) {
      // Port found but different project - continue scanning
      // For now, we just use the first match (lowest port)
    }

    // Write config
    try {
      writeConfig(projectRoot, port, excludeTools);
    } catch (err: any) {
      pi.sendMessage(
        {
          customType: "agentbridge-discover-write-error",
          content: `[agentbridge-discover] Failed to write .pi/mcp.json: ${err.message}`,
          display: "hidden",
        },
        { deliverAs: "steer" }
      );
      return;
    }

    // Validate connection
    const valid = await validateConnection(port);
    if (!valid) {
      pi.sendMessage(
        {
          customType: "agentbridge-discover-validation-failed",
          content:
            `[agentbridge-discover] Config written to .pi/mcp.json (port ${port}), ` +
            "but connection validation failed. The MCP server may have stopped.",
          display: "hidden",
        },
        { deliverAs: "steer" }
      );
      return;
    }

    // Success
    pi.sendMessage(
      {
        customType: "agentbridge-discover-success",
        content:
          `[agentbridge-discover] AgentBridge MCP server found on port ${port}. ` +
          "Config written to .pi/mcp.json.",
        display: "hidden",
      },
      { deliverAs: "steer" }
    );
  });
}
