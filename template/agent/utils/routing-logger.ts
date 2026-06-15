/**
 * Shared routing logger — writes structured JSONL logs + console.error
 *
 * Logs every routing decision so we can analyze which routes are
 * forced/suggested vs which tools the agent actually uses.
 *
 * Log location: ~/.pi/agent/logs/routing-YYYYMMDD.jsonl
 * Auto-rotate at 10MB. Console.error always active.
 *
 * Each log entry is a single JSON line with:
 *   t    — ISO timestamp
 *   id   — sequential entry id per session
 *   l    — layer (safety, phase, bash, steerr, scout, bm25s, ab)
 *   e    — event type (block, steer, hint, query, call, skip, pass)
 *   tool — tool name being evaluated / called
 *   ph   — current phase (or null)
 *   cmd  — bash command (for bash-blocking events)
 *   msg  — short human-readable summary
 *   d    — optional details object (varies by event)
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

// ── Config ─────────────────────────────────────────────────────

const LOG_DIR = path.join(os.homedir(), ".pi", "agent", "logs");
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB

// ── State ──────────────────────────────────────────────────────

let entryId = 0;
let logPath: string | null = null;
let byteCount = 0;

// ── Helpers ────────────────────────────────────────────────────

function todayPath(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return path.join(LOG_DIR, `routing-${y}${m}${day}.jsonl`);
}

function ensureDir(dir: string) {
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* race */ }
}

function maybeRotate(fp: string, bytes: number) {
  if (bytes >= MAX_BYTES) {
    // Rotate: append .1, .2, ... up to 5 old files
    for (let i = 4; i >= 1; i--) {
      const old = i === 1 ? fp : fp + "." + (i - 1);
      const dest = fp + "." + i;
      try { fs.renameSync(old, dest); } catch { /* noop */ }
    }
    // Reset
    try { fs.writeFileSync(fp, "", "utf-8"); } catch { /* noop */ }
    return 0;
  }
  return bytes;
}

// ── Public API ─────────────────────────────────────────────────

export type LogLayer =
  | "safety"   // Layer 1 safety gate
  | "phase"    // Layer 2 phase boundary
  | "bash"     // Layer 3 bash blocking
  | "steer"    // Phase-aware steer message
  | "scout"    // Read-before-edit / AGENTS.md gating
  | "bm25s"    // BM25S query + suggestion
  | "ab"       // agentbridge tool execution
  | "cursor"   // Cursor resolution (Layer 0)
  ;

export type LogEvent =
  | "block"    // Tool call blocked
  | "steer"    // Steer message sent (non-blocking)
  | "hint"     // Steering hint sent
  | "query"    // BM25S query executed
  | "call"     // Tool call attempted (record for analysis)
  | "skip"     // Decision to skip (no action)
  | "pass"     // Tool passed routing check (allowed)
  | "match"    // BM25S candidate matched
  | "miss"     // BM25S candidate missed
  | "resolve"  // Cursor resolution result
  | "error"    // Unexpected error in routing code
  ;

export interface LogDetail {
  [key: string]: unknown;
}


export function log(
  layer: LogLayer,
  event: LogEvent,
  tool: string | null,
  phase: string | null,
  msg: string,
  detail?: LogDetail | null,
): void {
  const now = new Date();
  const fp = todayPath();
  if (fp !== logPath) {
    ensureDir(LOG_DIR);
    logPath = fp;
    try {
      const st = fs.statSync(fp);
      byteCount = st.size;
      byteCount = maybeRotate(fp, byteCount);
    } catch {
      byteCount = 0;
    }
  }

  entryId++;

  const entry: Record<string, unknown> = {
    t: now.toISOString(),
    id: entryId,
    l: layer,
    e: event,
    tool,
    ph: phase,
    msg,
  };
  if (detail && Object.keys(detail).length > 0) {
    entry.d = detail;
  }

  const line = JSON.stringify(entry) + "\n";
  const bytes = Buffer.byteLength(line);

  // Always to console.error for real-time visibility
  console.error("[routing-log]", line.trim());

  // Write to file (best-effort)
  try {
    fs.appendFileSync(fp, line, "utf-8");
    byteCount = maybeRotate(fp, byteCount + bytes);
  } catch {
    // Non-fatal
  }
}

/** Shorthand for logging a tool call attempt (for tracking what agents actually do). */
export function logToolCall(
  toolName: string,
  toolInput: Record<string, unknown> | null,
  phase: string | null,
): void {
  log("ab", "call", toolName, phase, "agent tool call attempt", {
    input: truncateInput(toolInput),
  });
}

/** Shorthand for logging bash commands. */
export function logBashCommand(
  command: string,
  phase: string | null,
): void {
  log("ab", "call", "bash", phase, "bash command attempt", {
    cmd: command.slice(0, 200),
  });
}

function truncateInput(input: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!input) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (typeof v === "string" && v.length > 200) {
      out[k] = v.slice(0, 200) + "...";
    } else {
      out[k] = v;
    }
  }
  return out;
}
