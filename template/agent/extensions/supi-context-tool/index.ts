import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Registers a `get_context_usage` tool that the AI can call
 * to get detailed context window usage analysis.
 */
export default function supiContextToolExtension(pi: ExtensionAPI) {
  let cachedSystemPrompt: string | undefined;
  let cachedModel: { name?: string; id?: string } | undefined;

  pi.on("before_agent_start", async (event) => {
    // We can access systemPromptOptions here if needed
  });

  pi.registerTool({
    name: "get_context_usage",
    label: "Context Usage",
    description:
      "Get detailed context window usage analysis. Shows token breakdown by category, system prompt composition, skills, guidelines, tool definitions, and remaining free space.",
    promptSnippet:
      "Get detailed context window usage analysis",
    promptGuidelines: [
      "Use get_context_usage when the user asks about context window usage, token breakdown, or system prompt composition.",
    ],
    parameters: {
      type: "object",
      properties: {
        full: {
          type: "boolean",
          description: "If true, include all items. If false, show top items with previews.",
        },
      },
      required: [],
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const full = params.full === true;
      const lines: string[] = [];

      try {
        // Get context usage from pi
        const contextUsage = ctx.getContextUsage();
        const systemPrompt = ctx.getSystemPrompt();
        const model = ctx.model;
        const cwd = ctx.cwd;

        const used = contextUsage?.tokens ?? 0;
        const window = contextUsage?.contextWindow ?? 0;
        const pct = window > 0 ? ((used / window) * 100).toFixed(1) : "N/A";

        lines.push(`# Context Usage Report`);
        lines.push(`**Model**: ${model?.name ?? model?.id ?? "Not selected"}`);
        lines.push(`**Usage**: ${fmt(used)} / ${fmt(window)} tokens (${pct}%)`);

        if (!contextUsage) {
          lines.push(`> Token count pending — send a message to refresh`);
        }
        lines.push("");

        // System prompt analysis
        const spTokens = estimateTokens(systemPrompt);
        lines.push(`## System Prompt`);
        lines.push(`**Total**: ~${fmt(spTokens)} tokens`);

        // Parse the system prompt to find sections
        const sections = parseSystemPrompt(systemPrompt);
        for (const section of sections) {
          lines.push(`- ${section.name}: ~${fmt(section.tokens)} tokens (${section.lines} lines)`);
        }
        lines.push("");

        // Get active tools
        const activeTools = pi.getActiveTools();
        const allTools = pi.getAllTools();
        const toolList = allTools.filter((t) => activeTools.includes(t.name));
        const toolTokens = toolList.reduce(
          (sum, t) =>
            sum +
            estimateTokens(
              JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters })
            ),
          0
        );

        lines.push(`## Tool Definitions`);
        lines.push(`**Active tools**: ${toolList.length}, ~${fmt(toolTokens)} tokens`);
        const sortedTools = [...toolList]
          .map((t) => ({
            name: t.name,
            tokens: estimateTokens(
              JSON.stringify({ name: t.name, description: t.description, parameters: t.parameters })
            ),
          }))
          .sort((a, b) => b.tokens - a.tokens);

        const toolLimit = full ? sortedTools.length : Math.min(10, sortedTools.length);
        for (let i = 0; i < toolLimit; i++) {
          const t = sortedTools[i];
          lines.push(`- ${t.name}: ~${fmt(t.tokens)}`);
        }
        if (!full && sortedTools.length > 10) {
          lines.push(`- ... and ${sortedTools.length - 10} more`);
        }
        lines.push("");

        // Free space
        if (window > 0) {
          const free = Math.max(0, window - used);
          lines.push(`## Free Space`);
          lines.push(`~${fmt(free)} tokens remaining`);
        }

        return {
          content: [{ type: "text" as const, text: lines.join("\n") }],
        };
      } catch (e) {
        return {
          content: [
            {
              type: "text" as const,
              text: `Error: ${e instanceof Error ? e.message : String(e)}`,
            },
          ],
        };
      }
    },
  });
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function fmt(n: number): string {
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

interface PromptSection {
  name: string;
  tokens: number;
  lines: number;
}

function parseSystemPrompt(prompt: string): PromptSection[] {
  const sections: PromptSection[] = [];
  const lines = prompt.split("\n");

  let currentSection = "Base prompt";
  let currentLines: string[] = [];

  for (const line of lines) {
    // Detect section boundaries (lines that look like section headers)
    if (
      line.startsWith("## ") ||
      line.startsWith("# ") ||
      line.match(/^[A-Z][a-z]+:/) ||
      line.match(/^<(instructions|rules|guidelines|context)/i)
    ) {
      if (currentLines.length > 0) {
        const text = currentLines.join("\n");
        sections.push({
          name: currentSection,
          tokens: estimateTokens(text),
          lines: currentLines.length,
        });
      }
      currentSection = line.replace(/^#+\s*/, "").replace(/[>:]+$/, "").trim() || "Section";
      currentLines = [line];
    } else {
      currentLines.push(line);
    }
  }

  // Push the last section
  if (currentLines.length > 0) {
    const text = currentLines.join("\n");
    sections.push({
      name: currentSection,
      tokens: estimateTokens(text),
      lines: currentLines.length,
    });
  }

  // Merge small sections into "Other"
  const threshold = 50; // tokens
  const merged: PromptSection[] = [];
  let otherTokens = 0;
  let otherLines = 0;

  for (const section of sections) {
    if (section.tokens < threshold && section.name !== "Base prompt") {
      otherTokens += section.tokens;
      otherLines += section.lines;
    } else {
      merged.push(section);
    }
  }

  if (otherTokens > 0) {
    merged.push({ name: "Other sections", tokens: otherTokens, lines: otherLines });
  }

  return merged.sort((a, b) => b.tokens - a.tokens);
}
