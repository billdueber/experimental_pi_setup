/**
 * routing-trace — Tool choice decision chain capture.
 *
 * Singleton module that traces every tool-choice attempt across all routing
 * layers (safety gate, phase check, BM25S, bash blocking, redirects, execution).
 * Writes completed chains as JSONL to ~/.pi/agent/logs/routing-chains-{date}-{n}.jsonl
 * with 10MB auto-rotation.
 *
 * Data model: one chain = one tool-choice attempt. Steps are ordered. Redirects
 * create a child chain via parent_chain_id. Loop detection done by analyzer tool.
 *
 * Import in any extension:
 *   import { startChain, emitStep, closeChain, abortChain, getActiveChainId } from "../../logging/routing-trace";
 */

import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";
import crypto from "node:crypto";

// ── Types ────────────────────────────────────────────────────────

export interface ChainStartOpts {
  parent_chain_id?: string | null;
  session_id?: string | null;
  task_type?: string;
  phase?: string;
  user_intent?: string;
}

export interface Step {
  type: string;
  ts: string;
  [key: string]: unknown;
}

export interface Chain {
  chain_id: string;
  parent_chain_id: string | null;
  root_chain_id: string;
  session_id: string | null;
  task_type: string;
  phase: string;
  user_intent: string;
  attempt_number: number;
  steps: Step[];
  eventual_tool: string | null;
  eventual_success: boolean | null;
  total_steps: number;
  redirect_count: number;
  loop_detected: boolean;
  duration_ms: number;
  timestamp: string;
  /** internal — not serialized to JSONL */
  start_time: number;
}

// ── Constants ─────────────────────────────────────────────────────

const LOG_DIR = path.join(os.homedir(), ".pi", "agent", "logs");
const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const MAX_INTENT_LENGTH = 200;

// ── State ─────────────────────────────────────────────────────────

let activeChain: Chain | null = null;
let chainCounter = 0;

// Chain for write serialization (simple serial mutex via promise chain)
let writeQueue = Promise.resolve();

// ── Helpers ───────────────────────────────────────────────────────

/** Helper: local now as ISO string. */
function nowISO(): string {
  return new Date().toISOString();
}

/** Helper: local date prefix YYYYMMDD. */
function datePrefix(): string {
  // Local date for log file naming (matches user's computer time)
  const d = new Date();
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

function ensureLogDir(): void {
  fs.mkdirSync(LOG_DIR, { recursive: true });
}

/** Walk parent_chain_id links to find root (linear chain, no cycle checks at write time). */
function resolveRoot(parentChainId: string): string {
  // In a redirect chain the parent's root was already set; we trust it.
  // The analyzer can recompute from SQLite if needed.
  return parentChainId;
}

/** Find next writable JSONL path — current day, lowest index under 10 MB. */
function nextLogPath(): string {
  const base = path.join(LOG_DIR, `routing-chains-${datePrefix()}`);
  let idx = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const p = `${base}-${idx}.jsonl`;
    try {
      const st = fs.statSync(p);
      if (st.size < MAX_FILE_SIZE) return p;
      idx++;
    } catch {
      return p;
    }
  }
}

function appendLine(line: string): void {
  writeQueue = writeQueue.then(() => {
    try {
      ensureLogDir();
      const filePath = nextLogPath();
      fs.appendFileSync(filePath, line, "utf-8");
    } catch (err) {
      console.error("[routing-trace] write failed:", err);
    }
  });
}

// ── Public API ───────────────────────────────────────────────────

/**
 * Start a new chain. Sets it as the active chain. Generates UUID chain_id.
 * If parent_chain_id is provided, this is a redirect child.
 */
export function startChain(opts: ChainStartOpts = {}): string {
  const now = Date.now();
  const chainId = crypto.randomUUID();
  const rootId = opts.parent_chain_id
    ? resolveRoot(opts.parent_chain_id)
    : chainId;

  chainCounter++;

  activeChain = {
    chain_id: chainId,
    parent_chain_id: opts.parent_chain_id ?? null,
    root_chain_id: rootId,
    session_id: opts.session_id ?? null,
    task_type: opts.task_type ?? "",
    phase: opts.phase ?? "",
    user_intent: (opts.user_intent ?? "").slice(0, MAX_INTENT_LENGTH),
    attempt_number: chainCounter,
    steps: [],
    eventual_tool: null,
    eventual_success: null,
    total_steps: 0,
    redirect_count: 0,
    loop_detected: false,
    duration_ms: 0,
    timestamp: nowISO(),
    start_time: now,
  };

  return chainId;
}

/**
 * Emit a step to the active chain.
 * Guaranteed to have activeChain set (startChain called in tool_execution_start).
 * Silent no-op if activeChain is null (defensive; should not happen in correct lifecycle).
 */
export function emitStep(step: Step): void {
  if (!activeChain) return;
  activeChain.steps.push({ ...step, ts: step.ts || nowISO() });
}

/**
 * Close active chain, flush to JSONL, reset active to null.
 * If eventual_tool is null and no redirect step exists, this is an abort.
 */
export function closeChain(
  eventual_tool: string | null,
  success: boolean | null,
): void {
  if (!activeChain) return;
  const chain = activeChain;
  chain.eventual_tool = eventual_tool;
  chain.eventual_success = success;
  chain.duration_ms = Date.now() - chain.start_time;
  chain.total_steps = chain.steps.length;
  chain.timestamp = nowISO();
  chain.redirect_count = chain.steps.filter((s) => s.type === "REDIRECT").length;
  // Loop detection: deferred to analyzer (needs parent lineage)
  chain.loop_detected = false;

  activeChain = null;

  // Serialize (drop internal start_time)
  const { start_time: _st, ...serializable } = chain;
  appendLine(JSON.stringify(serializable) + "\n");
}

/**
 * Abort active chain without an eventual tool. Flushes as-is.
 */
export function abortChain(): void {
  if (!activeChain) return;
  closeChain(null, null);
}

/** Get active chain ID for propagation to other extensions. */
export function getActiveChainId(): string | null {
  return activeChain?.chain_id ?? null;
}

/** Get active chain's session_id, if set. */
export function getActiveSessionId(): string | null {
  return activeChain?.session_id ?? null;
}

/** Reset internal state (for testing). */
export function _reset(): void {
  activeChain = null;
  chainCounter = 0;
  writeQueue = Promise.resolve();
}

/** Flush pending writes (await this before assertions in tests). */
export async function _flush(): Promise<void> {
  await writeQueue;
}

/** Get total bytes of today's log files. */
export function getTodayLogSize(): number {
  const base = path.join(LOG_DIR, `routing-chains-${datePrefix()}`);
  let total = 0;
  let idx = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    try {
      total += fs.statSync(`${base}-${idx}.jsonl`).size;
      idx++;
    } catch {
      break;
    }
  }
  return total;
}