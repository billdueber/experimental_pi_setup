/**
 * Cursor-aware referent resolution — Layer 0.
 *
 * Resolves "this X" and "that X" patterns to concrete {file, symbol, line}.
 * Called before Layer 1-3 routing enforcement.
 */

import { log } from "../utils/routing-logger";

type SEType = "FILE" | "CLASS" | "METHOD" | "FUNCTION" | "VARIABLE" | "FIELD" | "INTERFACE" | "ENUM" | "CASE" | "LOOP" | "BLOCK" | "LINE";

export interface CursorResolution {
  file: string;
  symbol: string;
  type: SEType;
  line: number;
  source: "cursor" | "history";
}

// Threshold constants (shared with routing-hooks for length check)
export const LENGTH_THRESHOLD = 200;
export const BLANK_LINE_THRESHOLD = 2;
export const COMMENT_THRESHOLD = 5;

const SE_TYPES = ["file", "class", "method", "function", "variable", "field", "interface", "enum", "case", "loop", "block", "line"] as const;
const SE_TYPE_MAP: Record<string, SEType> = {
  file: "FILE",
  class: "CLASS",
  method: "METHOD",
  function: "FUNCTION",
  variable: "VARIABLE",
  field: "FIELD",
  interface: "INTERFACE",
  enum: "ENUM",
  case: "CASE",
  loop: "LOOP",
  block: "BLOCK",
  line: "LINE",
};

// ── Trigger patterns ───────────────────────────────────────────────

/**
 * Detect trigger pattern in user message.
 * Returns null if no trigger detected.
 * Note: Per spec, "this   method" (multiple spaces) does NOT trigger.
 */
export function detectTriggerPattern(message: string): { type: "cursor" | "history"; seType?: SEType } | null {
  // Category 1: "this <SE>" — exactly one space required
  // Match "this " followed by SE type word with word boundaries
  const thisMatch = /\bthis ([a-z]+)\b/i.exec(message);
  if (thisMatch) {
    const lowerType = thisMatch[1].toLowerCase();
    if (SE_TYPE_MAP[lowerType]) {
      return { type: "cursor", seType: SE_TYPE_MAP[lowerType] };
    }
  }

  // Category 2: cursor location phrases
  const cursorPhrases = /\b(under|at) (the )?cursor\b|\bwhere the cursor is\b/i;
  if (cursorPhrases.test(message)) {
    return { type: "cursor" };
  }

  // Category 3: "that <SE>" / "those <SE>" — exactly one space
  const thatMatch = /\bthat ([a-z]+)\b/i.exec(message);
  if (thatMatch) {
    const lowerType = thatMatch[1].toLowerCase();
    if (SE_TYPE_MAP[lowerType]) {
      return { type: "history", seType: SE_TYPE_MAP[lowerType] };
    }
  }

  const thoseMatch = /\bthose ([a-z]+)\b/i.exec(message);
  if (thoseMatch) {
    const lowerType = thoseMatch[1].toLowerCase();
    // Map plurals
    const pluralMap: Record<string, SEType> = {
      files: "FILE",
      classes: "CLASS",
      methods: "METHOD",
      functions: "FUNCTION",
    };
    if (pluralMap[lowerType]) {
      return { type: "history", seType: pluralMap[lowerType] };
    }
  }

  return null;
}

// ── IntelliJ availability ───────────────────────────────────────────

export interface AgentBridgeTransport {
  getActiveFile(): Promise<{ file: string; line: number } | null>;
  getFileOutline(
    file: string,
    cursorLine: number,
    _triggerType: SEType
  ): Promise<CursorResolution | null>;
  getSymbolInfo(symbol: string): Promise<any>;
}

export function checkAvailability(sessionManager: { get: (key: string) => any }): boolean | null {
  const flag = sessionManager.get("agentbridgeMCPAvailable");
  // undefined = never checked, return null to attempt resolution
  // false/true = explicit state, return as-is
  return flag === undefined ? null : flag;
}

// ── Cursor resolution ───────────────────────────────────────────────

export async function resolveActiveFile(transport: AgentBridgeTransport): Promise<{ file: string; line: number } | null> {
  try {
    const result = await transport.getActiveFile();
    if (!result?.file) return null;
    return result;
  } catch {
    return null;
  }
}

export async function resolveOutline(
  transport: AgentBridgeTransport,
  file: string,
  cursorLine: number,
  triggerType: SEType
): Promise<CursorResolution | null> {
  if (!file) return null;

  try {
    const result = await transport.getFileOutline(file, cursorLine, triggerType);
    if (result) return result;
  } catch {
    // Fall through to fallback rules
  }

  // Fallback rules per ADR-011
  // Rule 1: "this file" / "this line" always work
  if (triggerType === "FILE" || triggerType === "LINE") {
    return { file, symbol: file, type: triggerType, line: cursorLine, source: "cursor" };
  }

  // Rule 2-4: Try to infer from outline (simplified for test)
  // In real implementation, these would use actual outline data
  return null;
}

export async function resolveHistory(
  entries: any[],
  depth: number = 3
): Promise<CursorResolution | null> {
  let limit = Math.max(1, depth);

  for (let i = entries.length - 1; i >= 0 && limit > 0; i--) {
    const e = entries[i];

    // Handle tool_result entries (can contain file paths in JSON)
    if (e.type === "tool_result" && e.output) {
      const jsonOutput = typeof e.output === "string" ? e.output : JSON.stringify(e.output);
      const jsonFileMatch = /"file":\s*"([^"]+)"/i.exec(jsonOutput);
      if (jsonFileMatch?.[1]) {
        return {
          file: jsonFileMatch[1],
          symbol: jsonFileMatch[1],
          type: "FILE",
          line: 0,
          source: "history",
        };
      }
      // Don't decrement limit for tool_result - we're still scanning
      continue;
    }

    if (e.type === "message" && e.role === "assistant") {
      const text: string = e.content ?? "";

      // Skip generic "that is correct" type patterns
      if (/\bthat is (correct|wrong|right)\b/i.test(text)) {
        limit--;
        continue;
      }

      // Look for symbol mentions: "UserService class", "authenticate method"
      const symbolMatch = /(?:the )?([A-Z][a-zA-Z0-9_]*)\s+(class|method|function|interface|enum)/i.exec(text);
      if (symbolMatch) {
        return {
          file: `${symbolMatch[1]}.ts`,
          symbol: symbolMatch[1],
          type: symbolMatch[2].toUpperCase() as SEType,
          line: 0,
          source: "history",
        };
      }

      // Look for file mentions in natural text (in <file.ts>)
      const fileMatch = /(?:in) ([^()\s]+)\.(ts|tsx)/i.exec(text);
      if (fileMatch) {
        return {
          file: `${fileMatch[1]}.${fileMatch[2]}`,
          symbol: `${fileMatch[1]}.${fileMatch[2]}`,
          type: "FILE",
          line: 0,
          source: "history",
        };
      }

      limit--;
    }
  }

  return null;
}

// ── BM25S query enrichment ──────────────────────────────────────────

export function enrichQuery(originalQuery: string, resolution: CursorResolution | null): string {
  if (!resolution) return originalQuery;

  // Remove "under/at cursor" phrases first
  let enriched = originalQuery.replace(/\b(under|at) (the )?cursor\b|\bwhere the cursor is\b/gi, "");

  // Replace "this <SE>" with resolved symbol + file context
  if (resolution.type === "FILE") {
    enriched = enriched.replace(/\bthis file\b/i, resolution.symbol);
  } else {
    enriched = enriched.replace(/\bthis [a-z]+\b/i, `${resolution.symbol} ${resolution.type.toLowerCase()} in ${resolution.file}`);
  }

  // Clean up extra whitespace
  return enriched.replace(/\s+/g, " ").trim();
}

// ── Shared state: cursor resolution (cross-extension, module-level) ──
// routing-hooks stores after Layer 0 detection; bm25s-router reads for enrichQuery.
// Module-level keeps it ephemeral (per-turn), not persisted to session.

let _cursorResolution: CursorResolution | null = null;

/** Store current cursor resolution for BM25S enrichment. */
export function setCursorResolution(res: CursorResolution | null): void {
  _cursorResolution = res;
}

/** Read current cursor resolution. Returns null if not set or stale. */
export function getCursorResolution(): CursorResolution | null {
  return _cursorResolution;
}

// ── Main resolver ────────────────────────────────────────────────────

export async function resolveVagueReferent(
  message: string,
  transport: AgentBridgeTransport,
  sessionManager: { get: (key: string) => any },
  entries: any[]
): Promise<{ resolution: CursorResolution | null; steer: string | null }> {
  const trigger = detectTriggerPattern(message);
  if (!trigger) {
    log("cursor", "skip", "resolution", null,
      "no trigger pattern detected");
    return { resolution: null, steer: null };
  }

  log("cursor", "resolve", "resolution", null,
    `trigger detected: type=${trigger.type} seType=${trigger.seType ?? "any"}`,
    { trigger });

  // History resolution doesn't need IntelliJ
  if (trigger.type === "history") {
    log("cursor", "resolve", "history", null,
      "attempting history-based resolution");
    const resolution = await resolveHistory(entries, 3);
    log("cursor", "resolve", "history", null,
      resolution ? `resolved: ${resolution.symbol} in ${resolution.file}` : "history resolution failed");
    return { resolution, steer: null };
  }

  // Cursor resolution needs IntelliJ
  const availability = checkAvailability(sessionManager);
  log("cursor", "resolve", "cursor", null,
    `IntelliJ availability: ${availability === null ? "unchecked" : availability}`);

  if (availability === false) {
    log("cursor", "skip", "cursor", null,
      "IntelliJ not available, cannot resolve cursor");
    return {
      resolution: null,
      steer: "[cursor-resolver] IntelliJ cursor context unavailable. Start IntelliJ and run /agentbridge-scan to enable cursor-aware resolution.",
    };
  }

  // Resolve cursor position
  const activeFile = await resolveActiveFile(transport);
  log("cursor", "resolve", "cursor", null,
    activeFile ? `active file: ${activeFile.file}:${activeFile.line}` : "no active file found");
  if (!activeFile) {
    return {
      resolution: null,
      steer: "[cursor-resolver] Could not determine cursor position. Start IntelliJ and try again.",
    };
  }

  const resolution = await resolveOutline(transport, activeFile.file, activeFile.line, trigger.seType!);
  log("cursor", "resolve", "cursor", null,
    resolution
      ? `resolved: ${resolution.symbol} (${resolution.type}) in ${resolution.file}:${resolution.line}`
      : "outline resolution failed");

  if (!resolution && !availability) {
    return {
      resolution: null,
      steer: "[cursor-resolver] Could not resolve cursor context. Please specify the file and symbol explicitly.",
    };
  }

  const steer = resolution
    ? `[cursor-resolver] Resolved to ${resolution.symbol} ${resolution.type.toLowerCase()} in ${resolution.file}:${resolution.line}`
    : null;

  return { resolution, steer };
}