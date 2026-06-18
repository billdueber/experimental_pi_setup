/**
 * bm25s-router — Lexical pre-filter for agentbridge tool selection.
 *
 * Intercepts agentbridge tool calls, queries BM25S with the agent's
 * current task, and injects a steer message with top-k tool candidates
 * when the agent picks a tool outside the recommended set.
 *
 * Phase 4: Online learning — records corrections when agent ignores
 * BM25S recommendations. Passes --apply-corrections to bm25s_query.py
 * on startup if corrections exist, enabling correction-boosted index.
 *
 * Architecture: standalone extension (not merged into routing-hooks).
 * Phase detection duplicated from routing-hooks (15 lines, pure regex).
 * Task intent extracted from last assistant message (user message fallback).
 * Results cached per task — no re-query for same task across multiple tools.
 *
 * Warn + block — blocks when BM25S top-1 confidence exceeds BLOCK_THRESHOLD
 * and agent picks a different tool. Warns (steer) otherwise.
 *
 * See ADR-006 for design rationale, ADR-005 for phase vocabulary.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { execSync } from "node:child_process";
import * as path from "node:path";
import * as os from "node:os";
import * as fs from "node:fs";
import { log } from "../../utils/routing-logger";
import { emitStep, getActiveChainId } from "../../logging/routing-trace";
import { enrichQuery, getCursorResolution, type CursorResolution } from "../routing-hooks/resolution";

// ── Phase vocabulary (duplicated from routing-hooks per ADR-005) ──

type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";

const PHASE_PATTERNS: Array<{ phase: Phase; re: RegExp }> = [
  { phase: "explore",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*explore\b/i },
  { phase: "decide",    re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*decide\b/i },
  { phase: "implement", re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*implement\b/i },
  { phase: "validate",  re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*validate\b/i },
  { phase: "handoff",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*handoff\b/i },
  { phase: "archive",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*archive\b/i },
];

/** Scan recent conversation for the agent's declared phase. */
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

/** Extract a query string from the last assistant or user message.
 *  Optionally enriched with cursor resolution context if available. */
function extractTask(entries: any[], resolution?: CursorResolution | null): string | null {
  let lastAssistant: string | null = null;
  let lastUser: string | null = null;

  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "assistant" && !lastAssistant) {
      lastAssistant = e.content ?? null;
    }
    if (e.type === "message" && e.role === "user" && !lastUser) {
      lastUser = e.content ?? null;
    }
    if (lastAssistant && lastUser) break;
  }

  // Prefer assistant message — agent describes intent before calling tools
  let raw: string | null = null;
  if (lastAssistant && lastAssistant.length > 10) raw = lastAssistant.trim();
  else if (lastUser && lastUser.length > 10) raw = lastUser.trim();

  // Enrich with cursor resolution if available
  if (raw && resolution) {
    return enrichQuery(raw, resolution);
  }
  return raw;
}

/** Check if a task string contains enough substance to query. */
function isValidTask(task: string): boolean {
  if (task.length < 5) return false;
  // Skip messages that are just acknowledgments or empty tool outputs
  const skipRe = /^(ok|okay|sure|done|yes|no|got it|let me|i'll|here'?s)/i;
  if (skipRe.test(task.trim())) return false;
  return true;
}

// ── Always-on bypass ────────────────────────────────────────────

/** Tools that bypass BM25S filtering entirely — never queried, never steered.
 *  These are recovery/critical tools needed regardless of task context.
 *  Only AB tools are intercepted by this extension, so non-AB tools
 *  (mem_save, ctx_search, read/edit/write) are inherently bypassed. */
const ALWAYS_ON_TOOLS: Set<string> = new Set([
  "agentbridge_scan",
]);

// ── Shell arg escaping (prevent backtick/`$` injection in execSync) ──

function escapeShellArg(s: string): string {
  return s.replace(/["`$\\]/g, '\\$&');
}

/** Max task length for BM25S query. Tasks longer than this are likely
 *  expanded skill/template content (e.g. SKILL.md replaces /understand).
 *  Backtick-heavy content causes shell command substitution errors. */
const MAX_TASK_LENGTH = 2000;

// ── BM25S query ─────────────────────────────────────────────────

interface Bm25sEntry {
  tool: string;
  purposes?: string[];
  score?: number;
}

/** Default minimum softmax score threshold. Tools below this are excluded. */
const MIN_SCORE = 0.5;

/** High-confidence block threshold. When BM25S top-1 score exceeds this
 *  and the agent's chosen tool is NOT the top-1, block the call.
 *  Progressive enforcement: start at 0.85, lower to 0.7, then 0.5. */
const BLOCK_THRESHOLD = 0.85;

/** Path to bm25s_query.py in the installed pi agent directory. */
function scriptPath(): string {
  return path.join(os.homedir(), ".pi", "agent", "scripts", "tool_routing", "bm25s_query.py");
}

/** Path to corrections.jsonl correction journal. */
function correctionsPath(): string {
  return path.join(os.homedir(), ".pi", "agent", "scripts", "tool_routing", "corrections.jsonl");
}

/** Check if corrections file exists with content. */
function hasCorrections(): boolean {
  const cp = correctionsPath();
  try {
    const st = fs.statSync(cp);
    return st.size > 0;
  } catch {
    return false;
  }
}

/** Write a correction entry to corrections.jsonl (append). */
function writeCorrection(task: string, phase: Phase | null, recommended: string[], chosen: string): void {
  const cp = correctionsPath();
  try {
    const dir = path.dirname(cp);
    fs.mkdirSync(dir, { recursive: true });
    const entry = JSON.stringify({
      timestamp: new Date().toISOString(),
      task,
      phase,
      recommended,
      chosen,
    });
    fs.appendFileSync(cp, entry + "\n", "utf-8");
  } catch {
    // Non-fatal — correction recording is best-effort
  }
}

/** Spawn bm25s_query.py and return top-k entries with scores. */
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
  const cmd = `python3 "${script}" "${escapedTask}" ${phaseArg} --k ${k} --scores --min-score ${MIN_SCORE} ${correctionsArg} 2>/dev/null`;
  dbg("queryBM25S: running cmd:", cmd.slice(0, 200));

  try {
    const output = execSync(cmd, { encoding: "utf-8", timeout: 10_000, maxBuffer: 16 * 1024 });
    dbg("queryBM25S: raw output:", output.slice(0, 300));
    const data: Bm25sEntry[] = JSON.parse(output.trim());
    dbg("queryBM25S: parsed tools:", data.map(d => d.tool));
    return data;
  } catch (err: any) {
    dbg("queryBM25S: error:", err?.message?.slice(0, 200));
    return [];
  }
}

/** Spawn bm25s_query.py in corrections-stats mode and return parsed JSON. */
function queryCorrectionsStats(): any {
  const script = scriptPath();
  if (!fs.existsSync(script)) return null;

  try {
    const cmd = `python3 "${script}" "" --corrections-stats 2>/dev/null`;
    const output = execSync(cmd, { encoding: "utf-8", timeout: 10_000, maxBuffer: 16 * 1024 });
    return JSON.parse(output.trim());
  } catch {
    return null;
  }
}

// ── Extension ───────────────────────────────────────────────────

const DEBUG = process.env.BM25S_DEBUG === "1" || process.env.DEBUG === "*";
function dbg(...args: any[]) { if (DEBUG) console.error("[bm25s-router]", ...args); }

export default function bm25sRouter(pi: ExtensionAPI) {
  try {
    dbg("Extension loaded, pi.registerCommand available:", typeof pi.registerCommand);
    dbg("Extension loaded, pi.on available:", typeof pi.on);

  let lastQueryTask: string | null = null;
  let lastCandidates: Bm25sEntry[] = [];
  let totalQueriesSkipped = 0;
  let totalHintsInjected = 0;
  let totalBlocks = 0;
  let totalCorrectionsWritten = 0;

  // ── Slash command: /bm25s-stats ──
  dbg("Registering command: bm25s-stats");
  pi.registerCommand("bm25s-stats", {
    description: "Show BM25S router statistics: correction count, accuracy, per-tool breakdown",
    async handler(ctx) {
      dbg("Command handler invoked");
      const stats = queryCorrectionsStats();
      const lines: string[] = [
        `Queries skipped: ${totalQueriesSkipped}`,
        `Hints injected: ${totalHintsInjected}`,
        `Blocks (high-confidence): ${totalBlocks}`,
        `Corrections written: ${totalCorrectionsWritten}`,
        `Block threshold: ${BLOCK_THRESHOLD}`,
      ];
      if (stats && stats.total_corrections > 0) {
        lines.push(`Total corrections in journal: ${stats.total_corrections}`);
        if (stats.accuracy_baseline !== undefined) {
          lines.push(`Accuracy (baseline): ${(stats.accuracy_baseline * 100).toFixed(1)}%`);
        }
        if (stats.accuracy_boosted !== undefined) {
          lines.push(`Accuracy (correction-boosted): ${(stats.accuracy_boosted * 100).toFixed(1)}%`);
        }
        // Per-tool breakdown
        const toolLines: string[] = [];
        for (const [toolName, info] of Object.entries(stats.tools as Record<string, { count: number }>)) {
          toolLines.push(`  ${toolName}: ${info.count} corrections`);
        }
        if (toolLines.length > 0) {
          lines.push(`Per-tool corrections:\n${toolLines.join("\n")}`);
        }
      } else {
        lines.push("No corrections recorded yet.");
      }

      dbg("Command handler: sending message with lines count:", lines.length);
      await ctx.sendMessage({
        content: `[bm25s-router stats]\n${lines.join("\n")}`,
      });
      dbg("Command handler: message sent");
    },
  });

  // ── Tool_call handler ──
  dbg("Registering tool_call handler");
  pi.on("tool_call", async (event, ctx) => {
    if (!ctx?.sessionManager) return;
    // Intercept agentbridge tool calls
    if (event.toolName !== "agentbridge") return;

    const tool = (event.input as any).tool as string;
    if (!tool) return;

    // Always-on tools bypass all BM25S filtering
    if (ALWAYS_ON_TOOLS.has(tool)) {
      log("bm25s", "skip", tool, null,
        "always-on tool, bypassed BM25S");
      return;
    }

    const entries = ctx.sessionManager.getEntries();
    // Read cursor resolution from shared module (set by routing-hooks L0)
    const cursorResolution: CursorResolution | null = getCursorResolution();
    const task = extractTask(entries, cursorResolution);

    if (!task || !isValidTask(task)) {
      totalQueriesSkipped++;
      log("bm25s", "skip", tool, null,
        "task too short or generic, BM25S skipped", {
          taskLen: task?.length ?? 0,
        });
      return;
    }

    // Skip BM25S when task is unreasonably long — likely expanded
    // skill/template content with backtick-heavy code blocks that
    // would cause shell command substitution errors via execSync.
    if (task.length > MAX_TASK_LENGTH) {
      totalQueriesSkipped++;
      log("bm25s", "skip", tool, null,
        `task too long (${task.length} chars), likely expanded skill/template, skipped`);
      return;
    }

    // Cache: only re-query when the agent says something new
    if (task !== lastQueryTask) {
      const phase = detectPhase(entries);
      log("bm25s", "query", tool, phase,
        `querying BM25S for task (${task.length} chars)`, {
          task: task.slice(0, 120),
          k: 5,
        });
      lastCandidates = queryBM25S(task, phase);
      const candidateNames = lastCandidates.map(c => c.tool);
      log("bm25s", "query", tool, phase,
        `BM25S returned ${lastCandidates.length} candidates: ${candidateNames.join(", ")}`,
        { candidates: candidateNames });

      // ── P3: Emit BM25S_SUGGEST step ────────────────────────────
      emitStep({
        type: "BM25S_SUGGEST",
        task_query: task.slice(0, 200),
        candidates: lastCandidates.map((t) => ({ tool: t.tool })),
        selected_tool: tool,
        selected_in_top_k: candidateNames.includes(tool),
        phase: phase ?? undefined,
      });

      lastQueryTask = task;
    }

    // If no candidates returned (script missing, error, etc.), skip
    if (lastCandidates.length === 0) {
      log("bm25s", "skip", tool, null,
        "no BM25S candidates returned");
      return;
    }

    const candidateNames = lastCandidates.map(c => c.tool);

    // If the chosen tool is in the top-k, no steer needed
    if (candidateNames.includes(tool)) {
      log("bm25s", "match", tool, null,
        `tool in BM25S candidates: ${tool}`);
      dbg("Tool in candidates, no steer");
      return;
    }

    // ── High-confidence BLOCK ──────────────────────────────────
    // Top-1 score exceeds BLOCK_THRESHOLD and agent didn't pick top-1.
    const top1 = lastCandidates[0];
    const top1Score = top1.score ?? 0;

    if (top1Score >= BLOCK_THRESHOLD) {
      totalBlocks++;
      const phase = detectPhase(entries);
      log("bm25s", "block", tool, phase,
        `BLOCKED: top-1=${top1.tool} (${top1Score.toFixed(3)}) exceeds threshold ${BLOCK_THRESHOLD}, agent chose ${tool}`,
        { recommended: top1.tool, chosen: tool, score: top1Score });

      emitStep({
        type: "BM25S_LEARN",
        task: task.slice(0, 200),
        used_tool: tool,
        suggested_tools: candidateNames,
        user_corrected: top1.tool,
        phase: phase ?? undefined,
        blocked: true,
      });

      // Record correction
      writeCorrection(task, phase, candidateNames, tool);
      totalCorrectionsWritten++;

      const snippet = task.length > 80 ? task.slice(0, 80) + "..." : task;
      return {
        block: true,
        reason:
          `[bm25s-router] Tool "${tool}" blocked. ` +
          `Use "${top1.tool}" instead (confidence: ${top1Score.toFixed(2)}). ` +
          `Task: "${snippet}"` +
          `\nAlternatives: ${candidateNames.slice(1, 4).join(", ")}`,
      };
    }

    // ── Low-confidence: warn (existing behavior) ──────────────
    totalHintsInjected++;
    log("bm25s", "miss", tool, null,
      `agent chose ${tool} outside BM25S recommendations: ${candidateNames.join(", ")}`,
      { recommended: candidateNames, chosen: tool });
    dbg("Injecting hint, candidates:", candidateNames);
    const snippet = task.length > 80 ? task.slice(0, 80) + "..." : task;
    pi.sendMessage(
      {
        customType: "bm25s-hint",
        content:
          `[bm25s-router] For "${snippet}" consider: ${candidateNames.join(", ")}.` +
          ` (chose: ${tool})`,
        display: "hidden",
      },
      { deliverAs: "steer" }
    );
    dbg("Steer message sent");

    // Record correction — this (task, chosen_tool) pair will boost future indices
    const phase = detectPhase(entries);
    writeCorrection(task, phase, candidateNames, tool);
    totalCorrectionsWritten++;
    log("bm25s", "steer", tool, phase,
      `correction recorded for ${tool} (chose outside BM25S recommendations)`);

    // ── P4: Emit BM25S_LEARN step ────────────────────────────────
    emitStep({
      type: "BM25S_LEARN",
      task: task.slice(0, 200),
      used_tool: tool,
      suggested_tools: candidateNames,
      user_corrected: tool,
      phase: phase ?? undefined,
    });

    dbg("Correction written");
  });

  } catch (err: any) {
    console.error("[bm25s-router] Extension init failed:", err?.stack || err?.message || err);
  }
}