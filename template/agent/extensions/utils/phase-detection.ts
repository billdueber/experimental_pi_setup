/**
 * Shared phase detection utility.
 *
 * Extracted from routing-hooks to avoid duplication across extensions.
 * Used by: routing-hooks, bm25s-router, classifier-router.
 */

type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";

// ── Task type → default phase chain (AGENTS.md §Task types) ────────

type TaskType =
  | "bug_fix" | "feature_impl" | "refactor" | "code_review"
  | "research" | "config_change" | "debug_test" | "delegate";

const TASK_PHASE_CHAINS: Record<TaskType, Phase[]> = {
  bug_fix:       ["explore", "decide", "implement", "validate"],
  feature_impl:  ["explore", "decide", "implement", "validate"],
  refactor:      ["explore", "decide", "implement", "validate"],
  config_change: ["explore", "decide", "implement", "validate"],
  debug_test:    ["explore", "decide", "implement", "validate"],
  code_review:   ["explore", "validate"],
  research:      ["explore", "validate"],
  delegate:      ["explore", "implement"],
};

/**
 * Infer the starting phase for a given task type.
 * Returns the first phase in the default chain, or null if unknown.
 */
export function inferPhaseFromTaskType(taskType: string): Phase | null {
  const chain = TASK_PHASE_CHAINS[taskType as TaskType];
  return chain?.[0] ?? null;
}

// ── Session-level phase accumulation (H-3) ────────────────────────
// Persists the last declared phase across tool calls within a session.
// When no phase is declared in the current turn, the last declared phase
// is used as fallback. All extensions share this singleton state.
let sessionLastDeclaredPhase: Phase | null = null;

/** Get the session-persisted last declared phase (for fallback). */
export function getSessionPhase(): Phase | null {
  return sessionLastDeclaredPhase;
}

/** Update the session-persisted phase when agent declares one. */
export function setSessionPhase(phase: Phase): void {
  sessionLastDeclaredPhase = phase;
}

// ── Phase detection from conversation ─────────────────────────────

const PHASE_PATTERNS: Array<{ phase: Phase; re: RegExp }> = [
  { phase: "explore",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*explore\b/i },
  { phase: "decide",    re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*decide\b/i },
  { phase: "implement", re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*implement\b/i },
  { phase: "validate",  re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*validate\b/i },
  { phase: "handoff",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*handoff\b/i },
  { phase: "archive",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*archive\b/i },
];

/**
 * Scan recent conversation entries for the agent's declared phase.
 * Returns the most recent phase declaration found, or null if none.
 */
export function detectPhase(entries: any[]): Phase | null {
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

/** Export PHASE_PATTERNS for runtime inspection if needed. */
export { PHASE_PATTERNS };
export type { Phase, TaskType };