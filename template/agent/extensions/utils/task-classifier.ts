/**
 * Shared task type classification utility.
 *
 * Maps user intent to AGENTS.md task types for chain analytics.
 */

export type TaskType =
  | "bug_fix"
  | "feature_impl"
  | "refactor"
  | "code_review"
  | "research"
  | "config_change"
  | "debug_test"
  | "delegate";

/**
 * Extract the most recent user message from conversation entries.
 * Used to classify task type and pass to chain start.
 */
export function extractUserPrompt(entries: any[]): string | null {
  const lastEntry = entries[entries.length - 1];
  if (lastEntry?.type === "message" && lastEntry.role === "user") {
    const text = lastEntry.content ?? "";
    if (text.length >= 5) return text.trim();
  }
  return null;
}

// Keyword patterns per task type (order matters - first match wins)
const TASK_PATTERNS: Array<{ type: TaskType; re: RegExp }> = [
  // Config changes - look for config/setup/yaml/json/package/settings
  { type: "config_change", re: /\b(config|setting|yaml|yml|json|package\.json|dockerfile|compose|environment|env|install|setup|setup\.rb|gemfile|requirements\.txt)\b/i },

  // Code review - explicit review keywords
  { type: "code_review", re: /\b(review|audit|critique|evaluate|assess|check(?:\s+code)?)\b/i },

  // Research - information gathering
  { type: "research", re: /\b(research|investigate|explore|find out|how does|what is|implement.*pattern|understand)\b/i },

  // Debug test - testing/debugging
  { type: "debug_test", re: /\b(bug|fix|error|crash|fail|test.*fail|debug|breakpoint|stack|exception|segfault|panic)\b/i },

  // Delegate - delegating to subagents
  { type: "delegate", re: /\b(delegate|subagent|worker|spawn|parallel|fan.?out)\b/i },

  // Refactor - refactoring/modifying structure
  { type: "refactor", re: /\b(refactor|extract|inline|rename.*function|rename.*method|clean up|restructure|reorganize|split|consolidate)\b/i },

  // Feature implementation - new functionality
  { type: "feature_impl", re: /\b(feature|implement|add|create|build|new|functionality|capability|endpoint|api|ui|interface)\b/i },

  // Bug fix - fixing specific issues
  { type: "bug_fix", re: /\b(bug|fix|repair|correct|resolve|issue|problem|crash|error|broken|malfunction)\b/i },
];

/**
 * Classify user intent into a task type.
 * Returns null if no patterns match (unknown/unclear).
 */
export function classifyTaskType(text: string): TaskType | null {
  const lower = text.toLowerCase();
  for (const { type, re } of TASK_PATTERNS) {
    if (re.test(lower)) return type;
  }
  return null;
}