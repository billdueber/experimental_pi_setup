/**
 * classifier-router — BM25S-based tool pruning via setActiveTools.
 *
 * Runs BEFORE the agent sees the request (before_agent_start).
 * Queries BM25S with the user prompt, then prunes the active tool set
 * based on confidence:
 *
 *   - High confidence (>0.85): prune to top-1 + always-on tools
 *   - Medium confidence (0.5-0.85): prune to top-3 + always-on tools
 *   - Low confidence (<0.5): phase allowlist only
 *
 * This is the strongest forcing mechanism: the model physically cannot
 * call tools that aren't registered.
 *
 * Works in conjunction with bm25s-router (post-hoc validation) and
 * routing-hooks (safety + phase boundaries).
 *
 * See plans/automatic_tool_routing/FORCED_TOOL_SELECTION.md for design.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
import { log } from "../../utils/routing-logger";
import { emitStep, closeChain } from "../../logging/routing-trace";

// ── Phase vocabulary ────────────────────────────────────────────

type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";

const PHASE_PATTERNS: Array<{ phase: Phase; re: RegExp }> = [
  { phase: "explore",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*explore\b/i },
  { phase: "decide",    re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*decide\b/i },
  { phase: "implement", re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*implement\b/i },
  { phase: "validate",  re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*validate\b/i },
  { phase: "handoff",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*handoff\b/i },
  { phase: "archive",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*archive\b/i },
];

// ── Phase → tool allowlists (mirrors routing-hooks PHASE_TOOLS) ─

const PHASE_TOOLS: Record<Phase, string[]> = {
  explore: [
    "search_symbols", "find_references", "find_implementations",
    "find_super_methods", "go_to_declaration", "get_call_hierarchy",
    "get_type_hierarchy", "get_class_outline", "get_documentation",
    "get_symbol_info", "get_file_outline", "get_activ",
    // explore also allows read-only native tools
  ],
  decide: [
    "get_type_hierarchy", "get_call_hierarchy",
    "get_class_outline", "get_documentation", "get_symbol_info",
  ],
  implement: [
    "refactor", "edit_text", "replace_symbol_body", "move_file",
    "apply_action", "apply_quickfix", "rename_file",
    "insert_before_symbol", "insert_after_symbol",
    "search_symbols", "find_references", "go_to_definition",
    "get_type_hierarchy", "get_class_outline", "get_symbol_info",
  ],
  validate: [
    "get_compilation_errors", "git_diff", "git_status",
    "search_symbols", "find_references", "get_type_hierarchy",
    "get_class_outline", "get_symbol_info", "get_file_outline",
    "build_project", "get_coverage",
  ],
  handoff: [],
  archive: [],
};

// ── Always-on tools (never pruned) ─────────────────────────────

const ALWAYS_ON_TOOLS: Set<string> = new Set([
  "agentbridge_scan",
  "read", "edit", "write",
  "mem_save", "mem_search", "mem_context", "mem_get_observation",
  "mem_session_summary", "mem_session_end", "mem_session_start",
  "mem_current_project", "mem_doctor", "mem_capture_passive",
  "mem_review", "mem_judge", "mem_compare", "mem_suggest_topic_key",
  "mem_save_prompt", "mem_update", "mem_delete", "mem_stats",
  "mem_timeline", "mem_context",
  "ctx_search", "ctx_execute", "ctx_execute_file", "ctx_index",
  "ctx_fetch_and_index", "ctx_batch_execute", "ctx_stats",
  "ctx_doctor", "ctx_upgrade", "ctx_insight", "ctx_purge",
  "ask_user", "subagent",
]);

// ── Confidence thresholds ───────────────────────────────────────

/** Above this: prune to top-1 tool. */
const HIGH_CONFIDENCE = 0.85;
/** Above this: prune to top-3 tools. */
const MEDIUM_CONFIDENCE = 0.5;

// ── Shell arg escaping (prevent backtick/`$` injection in execSync) ──

function escapeShellArg(s: string): string {
  return s.replace(/["`$\\]/g, '\\$&');
}

// ── BM25S query ─────────────────────────────────────────────────

interface Bm25sEntry {
  tool: string;
  purposes?: string[];
  score?: number;
}

const DEBUG = process.env.CLASSIFIER_DEBUG === "1" || process.env.DEBUG === "*";
function dbg(...args: any[]) { if (DEBUG) console.error("[classifier-router]", ...args); }

/** Max prompt length for BM25S classification. Prompts longer than this
 *  are likely expanded skill/template content, not natural user queries.
 *  Running BM25S on expanded content is both wasteful and dangerous
 *  (backtick/`$` shell injection via execSync). */
const MAX_PROMPT_LENGTH = 500;

function scriptPath(): string {
  return path.join(os.homedir(), ".pi", "agent", "scripts", "tool_routing", "bm25s_query.py");
}

function correctionsPath(): string {
  return path.join(os.homedir(), ".pi", "agent", "scripts", "tool_routing", "corrections.jsonl");
}

function hasCorrections(): boolean {
  try {
    const st = fs.statSync(correctionsPath());
    return st.size > 0;
  } catch {
    return false;
  }
}

/** Query BM25S and return scored entries. */
function queryBM25S(task: string, phase: Phase | null, k: number = 5): Bm25sEntry[] {
  const script = scriptPath();
  if (!fs.existsSync(script)) {
    dbg("queryBM25S: script not found at", script);
    return [];
  }

  const phaseArg = phase ? `--phase ${phase}` : "";
  const correctionsArg = hasCorrections() ? "--apply-corrections" : "";
  // Escape all shell-significant characters — backticks, `$`, `\`, and `"`
  // are all interpreted by the shell in execSync even when double-quoted.
  const escapedTask = escapeShellArg(task);
  const cmd = `python3 "${script}" "${escapedTask}" ${phaseArg} --k ${k} --scores --min-score 0.3 ${correctionsArg} 2>/dev/null`;
  dbg("queryBM25S: running cmd:", cmd.slice(0, 200));

  try {
    const output = execSync(cmd, { encoding: "utf-8", timeout: 10_000, maxBuffer: 16 * 1024 });
    dbg("queryBM25S: raw output:", output.slice(0, 300));
    const data: Bm25sEntry[] = JSON.parse(output.trim());
    return data;
  } catch (err: any) {
    dbg("queryBM25S: error:", err?.message?.slice(0, 200));
    return [];
  }
}

// ── Phase detection ─────────────────────────────────────────────

function detectPhase(entries: any[]): Phase | null {
  let scanned = 0;
  for (let i = entries.length - 1; i >= 0 && scanned < 10; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "assistant") {
      scanned++;
      const text: string = e.content ?? "";
      for (const { phase, re } of PHASE_PATTERNS) {
        if (re.test(text)) return phase;
      }
    }
  }
  return null;
}

// ── Task extraction ─────────────────────────────────────────────

function extractUserPrompt(entries: any[]): string | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "user") {
      const text = e.content ?? "";
      if (text.length >= 5) return text.trim();
    }
  }
  return null;
}

// ── Extension ───────────────────────────────────────────────────

export default function classifierRouter(pi: ExtensionAPI) {
  try {
    // Module-level state: last classifier result for tool_call validation
    let lastClassifierResult: {
      tool: string;
      confidence: number;
      fallbackSet: string[];
      phase: Phase | null;
    } | null = null;

    let totalPruned = 0;
    let totalSkipped = 0;

    // ── Slash command: /classifier-stats ──
    pi.registerCommand("classifier-stats", {
      description: "Show classifier-router statistics: pruning count, thresholds, current state",
      async handler(ctx) {
        const lines: string[] = [
          `Total turns pruned: ${totalPruned}`,
          `Total turns skipped: ${totalSkipped}`,
          `High confidence threshold: ${HIGH_CONFIDENCE}`,
          `Medium confidence threshold: ${MEDIUM_CONFIDENCE}`,
        ];
        if (lastClassifierResult) {
          lines.push(`Last classifier result:`);
          lines.push(`  tool: ${lastClassifierResult.tool}`);
          lines.push(`  confidence: ${lastClassifierResult.confidence.toFixed(3)}`);
          lines.push(`  phase: ${lastClassifierResult.phase ?? "none"}`);
          lines.push(`  fallback set: ${lastClassifierResult.fallbackSet.join(", ")}`);
        } else {
          lines.push(`No classifier result yet.`);
        }
        await ctx.sendMessage({
          content: `[classifier-router stats]\n${lines.join("\n")}`,
        });
      },
    });

    // ── before_agent_start: classify + prune ──
    pi.on("before_agent_start", async (event, ctx) => {
      if (!ctx?.sessionManager) return;
      const entries = ctx.sessionManager.getEntries();
      const phase = detectPhase(entries);
      const userPrompt = event.prompt ?? extractUserPrompt(entries);

      if (!userPrompt || userPrompt.length < 5) {
        dbg("before_agent_start: no user prompt, skipping");
        totalSkipped++;
        lastClassifierResult = null;
        return;
      }

      // Skip BM25S for unreasonably long prompts — these are expanded
      // skill/template content (e.g. /understand replaces the command with
      // the full SKILL.md). Classifying on skill content is both useless
      // (it's not a tool selection query) and dangerous (backtick code
      // blocks cause shell injection via execSync).
      if (userPrompt.length > MAX_PROMPT_LENGTH) {
        dbg(`before_agent_start: prompt too long (${userPrompt.length} chars), ` +
            `likely expanded skill/template, skipping BM25S`);
        totalSkipped++;
        lastClassifierResult = null;
        return;
      }

      // Query BM25S with user prompt
      const results = queryBM25S(userPrompt, phase);
      dbg("before_agent_start: BM25S returned", results.length, "results");

      if (results.length === 0) {
        totalSkipped++;
        lastClassifierResult = null;
        return;
      }

      const top1 = results[0];
      const top1Score = top1.score ?? 0;

      // Build the active tool set based on confidence
      let activeTools: string[];

      if (top1Score >= HIGH_CONFIDENCE) {
        // HIGH: prune to top-1 only
        activeTools = [top1.tool, ...ALWAYS_ON_TOOLS];
        lastClassifierResult = {
          tool: top1.tool,
          confidence: top1Score,
          fallbackSet: [top1.tool],
          phase,
        };
        dbg("before_agent_start: HIGH confidence, pruning to", top1.tool);
      } else if (top1Score >= MEDIUM_CONFIDENCE) {
        // MEDIUM: prune to top-3
        const top3 = results.slice(0, 3).map(r => r.tool);
        activeTools = [...top3, ...ALWAYS_ON_TOOLS];
        lastClassifierResult = {
          tool: top1.tool,
          confidence: top1Score,
          fallbackSet: top3,
          phase,
        };
        dbg("before_agent_start: MEDIUM confidence, pruning to top-3:", top3);
      } else {
        // LOW: phase allowlist + always-on
        const phaseTools = phase ? PHASE_TOOLS[phase] : [];
        activeTools = [...phaseTools, ...ALWAYS_ON_TOOLS];
        lastClassifierResult = null;
        dbg("before_agent_start: LOW confidence, using phase allowlist");
      }

      // Deduplicate
      const uniqueTools = [...new Set(activeTools)];

      // Apply pruning
      pi.setActiveTools(uniqueTools);
      totalPruned++;

      log("classifier", "prune", top1.tool, phase,
        `tools pruned: ${uniqueTools.length} active (confidence: ${top1Score.toFixed(3)})`, {
          confidence: top1Score,
          activeCount: uniqueTools.length,
          top1: top1.tool,
          phase,
        });

      // Emit trace step
      emitStep({
        type: "CLASSIFIER_PRUNE",
        task_query: userPrompt.slice(0, 200),
        top1_tool: top1.tool,
        top1_score: top1Score,
        confidence_level: top1Score >= HIGH_CONFIDENCE ? "high" : top1Score >= MEDIUM_CONFIDENCE ? "medium" : "low",
        active_tools_count: uniqueTools.length,
        phase: phase ?? undefined,
      });

      // Inject notification for the agent
      if (top1Score >= HIGH_CONFIDENCE) {
        pi.sendMessage(
          {
            customType: "classifier-lock",
            content:
              `[classifier-router] Tool locked to "${top1.tool}" (confidence: ${top1Score.toFixed(2)}). ` +
              `Only this tool + always-on tools are available this turn.`,
            display: "hidden",
          },
          { deliverAs: "steer" }
        );
      } else if (top1Score >= MEDIUM_CONFIDENCE) {
        const top3Names = results.slice(0, 3).map(r => r.tool);
        pi.sendMessage(
          {
            customType: "classifier-prune",
            content:
              `[classifier-router] Tools pruned to top-3: ${top3Names.join(", ")} ` +
              `(confidence: ${top1Score.toFixed(2)}).`,
            display: "hidden",
          },
          { deliverAs: "steer" }
        );
      }
    });

    // ── tool_call: validate against classifier result ──
    pi.on("tool_call", async (event, ctx) => {
      // Only validate agentbridge calls
      if (event.toolName !== "agentbridge") return;
      if (!lastClassifierResult) return;

      const tool = (event.input as any).tool as string;
      if (!tool) return;

      // Always-on tools bypass validation
      if (ALWAYS_ON_TOOLS.has(tool)) return;

      const allowed = new Set(lastClassifierResult.fallbackSet);
      if (allowed.has(tool)) return;

      // Tool not in the pruned set — this should rarely happen because
      // setActiveTools already removed it from the model's view.
      // But as a safety net, block it.
      log("classifier", "block", tool, lastClassifierResult.phase,
        `tool "${tool}" not in classifier-allowed set: ${[...allowed].join(", ")}`, {
          chosen: tool,
          allowed: [...allowed],
          confidence: lastClassifierResult.confidence,
        });

      return {
        block: true,
        reason:
          `[classifier-router] Tool "${tool}" is not available this turn. ` +
          `Allowed: ${[...allowed].join(", ")} ` +
          `(confidence: ${lastClassifierResult.confidence.toFixed(2)})`,
      };
    });

  } catch (err: any) {
    console.error("[classifier-router] Extension init failed:", err?.stack || err?.message || err);
  }
}
