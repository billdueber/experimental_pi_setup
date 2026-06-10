import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";

interface UsageTurn {
  sessionId: string;
  timestamp: number;
  provider: string;
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  tokens: number;
  cost: number;
}

interface GroupTotals {
  key: string;
  sessions: Set<string>;
  messages: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  tokens: number;
  cost: number;
}

function mkTotals(key: string): GroupTotals {
  return {
    key,
    sessions: new Set(),
    messages: 0,
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    tokens: 0,
    cost: 0,
  };
}

function addToTotals(target: GroupTotals, turn: UsageTurn): void {
  target.sessions.add(turn.sessionId);
  target.messages += 1;
  target.input += turn.input + turn.cacheWrite;
  target.output += turn.output;
  target.cacheRead += turn.cacheRead;
  target.cacheWrite += turn.cacheWrite;
  target.tokens += turn.input + turn.output + turn.cacheWrite;
  target.cost += turn.cost;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? value : value * 1000;
  }
  if (typeof value === "string") {
    const fromNum = Number(value);
    if (Number.isFinite(fromNum)) {
      return fromNum > 1e12 ? fromNum : fromNum * 1000;
    }
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function startsOfPeriods(now: number) {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  const today = d.getTime();
  const weekday = (d.getDay() + 6) % 7;
  const thisWeek = today - weekday * 24 * 60 * 60 * 1000;
  const lastWeek = thisWeek - 7 * 24 * 60 * 60 * 1000;
  return { today, thisWeek, lastWeek };
}

type PeriodKey = "today" | "thisWeek" | "lastWeek" | "allTime";

function inPeriod(
  ts: number,
  p: PeriodKey,
  bounds: { today: number; thisWeek: number; lastWeek: number },
): boolean {
  if (p === "allTime") return true;
  if (p === "today") return ts >= bounds.today;
  if (p === "thisWeek") return ts >= bounds.thisWeek;
  if (p === "lastWeek") return ts >= bounds.lastWeek && ts < bounds.today;
  return false;
}

async function scanSessionDir(
  sessionDir: string,
): Promise<UsageTurn[]> {
  const turns: UsageTurn[] = [];
  try {
    const files = await readdir(sessionDir);
    for (const file of files) {
      if (!file.endsWith(".jsonl")) continue;
      const filePath = join(sessionDir, file);
      const s = await stat(filePath).catch(() => null);
      if (!s || !s.isFile()) continue;

      const sessionId = file.replace(".jsonl", "");
      const content = await readFile(filePath, "utf8").catch(() => "");
      const lines = content.split("\n").filter((l) => l.trim());

      for (const line of lines) {
        try {
          const entry = JSON.parse(line);
          // Look for usage data in messages
          if (entry.type === "message" && entry.message?.role === "assistant") {
            const usage = entry.message?.usage;
            if (!usage) continue;

            const ts = parseTimestamp(entry.timestamp ?? entry.createdAt);
            if (!ts) continue;

            const provider = entry.message?.provider ?? entry.provider ?? "unknown";
            const model = entry.message?.model ?? entry.model ?? "unknown";

            turns.push({
              sessionId,
              timestamp: ts,
              provider,
              model,
              input: num(usage.input_tokens ?? usage.prompt_tokens),
              output: num(usage.output_tokens ?? usage.completion_tokens),
              cacheRead: num(usage.cache_read_input_tokens ?? usage.cacheRead),
              cacheWrite: num(usage.cache_creation_input_tokens ?? usage.cacheWrite),
              tokens:
                num(usage.input_tokens ?? usage.prompt_tokens) +
                num(usage.output_tokens ?? usage.completion_tokens),
              cost: num(usage.cost ?? usage.total_cost),
            });
          }
        } catch {
          // skip malformed lines
        }
      }
    }
  } catch {
    // directory doesn't exist or can't be read
  }
  return turns;
}

async function scanAllSessions(piDir: string): Promise<UsageTurn[]> {
  const allTurns: UsageTurn[] = [];

  // Scan main sessions directory
  const sessionsDir = join(piDir, "sessions");
  const turns = await scanSessionDir(sessionsDir);
  allTurns.push(...turns);

  // Scan conversation-compact subdirectory if it exists
  const compactDir = join(piDir, "conversation-compact");
  const compactTurns = await scanSessionDir(compactDir);
  allTurns.push(...compactTurns);

  return allTurns;
}

function aggregateByPeriod(
  turns: UsageTurn[],
): Record<PeriodKey, Record<string, GroupTotals>> {
  const now = Date.now();
  const bounds = startsOfPeriods(now);
  const periods: PeriodKey[] = ["today", "thisWeek", "lastWeek", "allTime"];

  const result: Record<PeriodKey, Record<string, GroupTotals>> = {
    today: {},
    thisWeek: {},
    lastWeek: {},
    allTime: {},
  };

  for (const turn of turns) {
    for (const p of periods) {
      if (!inPeriod(turn.timestamp, p, bounds)) continue;

      // Provider totals
      const provKey = turn.provider;
      if (!result[p][provKey]) result[p][provKey] = mkTotals(provKey);
      addToTotals(result[p][provKey], turn);

      // Model totals (nested under provider)
      const modelKey = `${turn.provider}/${turn.model}`;
      if (!result[p][modelKey]) result[p][modelKey] = mkTotals(modelKey);
      addToTotals(result[p][modelKey], turn);
    }
  }

  return result;
}

function formatCost(cost: number): string {
  if (cost === 0) return "$0.00";
  if (cost < 0.01) return `<$0.01`;
  return `$${cost.toFixed(2)}`;
}

function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

function formatPeriod(
  period: string,
  groups: Record<string, GroupTotals>,
): string[] {
  const lines: string[] = [];

  // Get provider-level entries (no / in key)
  const providers = Object.values(groups)
    .filter((g) => !g.key.includes("/"))
    .sort((a, b) => b.cost - a.cost);

  if (providers.length === 0) {
    lines.push("  No usage data for this period.");
    return lines;
  }

  let totalCost = 0;
  let totalTokens = 0;
  let totalSessions = new Set<string>();
  let totalMessages = 0;

  for (const p of providers) {
    totalCost += p.cost;
    totalTokens += p.tokens;
    p.sessions.forEach((s) => totalSessions.add(s));
    totalMessages += p.messages;

    lines.push(
      `  **${p.key}**: ${formatCost(p.cost)} · ${formatTokens(p.tokens)} tokens · ${p.messages} msgs · ${p.sessions.size} sessions`,
    );

    // Show models under this provider
    const models = Object.values(groups)
      .filter((g) => g.key.startsWith(`${p.key}/`))
      .sort((a, b) => b.cost - a.cost);

    for (const m of models.slice(0, 5)) {
      const modelName = m.key.split("/")[1];
      lines.push(
        `    - ${modelName}: ${formatCost(m.cost)} · ${formatTokens(m.tokens)}`,
      );
    }
    if (models.length > 5) {
      lines.push(`    - ... and ${models.length - 5} more models`);
    }
  }

  lines.unshift(
    `  **Total**: ${formatCost(totalCost)} · ${formatTokens(totalTokens)} tokens · ${totalMessages} msgs · ${totalSessions.size} sessions`,
  );

  return lines;
}

export default function piUsageExtension(pi: ExtensionAPI) {
  pi.registerTool({
    name: "get_usage_stats",
    label: "Usage Stats",
    description:
      "Get aggregated Pi usage statistics across all sessions. Shows token and cost breakdowns by provider and model for different time periods (today, this week, last week, all time).",
    promptSnippet:
      "Get aggregated Pi usage statistics across all sessions",
    promptGuidelines: [
      "Use get_usage_stats when the user asks about token usage, costs, or session statistics.",
    ],
    parameters: {
      type: "object",
      properties: {
        period: {
          type: "string",
          enum: ["today", "thisWeek", "lastWeek", "allTime"],
          description: "Time period to show. Default: allTime",
        },
      },
      required: [],
    },
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const period = (params.period as PeriodKey) || "allTime";

      try {
        // Find pi directory
        const home = process.env.HOME ?? process.env.USERPROFILE ?? "";
        const piDir = join(home, ".pi");

        const turns = await scanAllSessions(piDir);
        const aggregated = aggregateByPeriod(turns);

        const lines: string[] = [];
        lines.push("# Pi Usage Statistics\n");

        if (turns.length === 0) {
          lines.push("No usage data found in local sessions.");
          lines.push("");
          lines.push("**Tip**: Usage data is recorded when sessions complete LLM calls with usage metadata.");
        } else {
          // Show requested period
          lines.push(`## ${periodLabel(period)}\n`);
          lines.push(...formatPeriod(period, aggregated[period]));

          // Show summary of other periods
          lines.push("\n## Other Periods\n");
          for (const p of ["today", "thisWeek", "lastWeek", "allTime"] as PeriodKey[]) {
            if (p === period) continue;
            const groups = aggregated[p];
            const providers = Object.values(groups).filter((g) => !g.key.includes("/"));
            const totalCost = providers.reduce((s, g) => s + g.cost, 0);
            const totalTokens = providers.reduce((s, g) => s + g.tokens, 0);
            lines.push(
              `- **${periodLabel(p)}**: ${formatCost(totalCost)} · ${formatTokens(totalTokens)} tokens`,
            );
          }
        }

        // Session info
        lines.push("\n## Session Info");
        lines.push(`- Total turns scanned: ${turns.length}`);
        const uniqueSessions = new Set(turns.map((t) => t.sessionId));
        lines.push(`- Unique sessions: ${uniqueSessions.size}`);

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

function periodLabel(p: PeriodKey): string {
  switch (p) {
    case "today":
      return "Today";
    case "thisWeek":
      return "This Week";
    case "lastWeek":
      return "Last Week";
    case "allTime":
      return "All Time";
  }
}
