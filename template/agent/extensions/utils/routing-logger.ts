/**
 * routing-logger — Legacy log shim for extensions that import from `../../utils/routing-logger`.
 *
 * These are simple console.error wrappers. The actual chain tracing lives in
 * `logging/routing-trace.ts`. This file exists so existing extension imports
 * do not fail at module load time.
 */

/** Generic structured log line. */
export function log(
  category: string,
  action: string,
  subject: string,
  phase: string | null,
  message: string,
  details?: Record<string, unknown>,
): void {
  const prefix = phase ? `[${category}]` : `[${category}]`;
  const phaseInfo = phase ? ` (${phase})` : "";
  console.error(`${prefix} ${action}:${subject}${phaseInfo} ${message}`, details ?? "");
}

/** Log an agentbridge tool call. */
export function logToolCall(
  tool: string,
  details?: Record<string, unknown>,
  phase?: string | null,
): void {
  console.error(`[routing-logger] tool_call:${tool}`, details ?? "", phase ?? "");
}

/** Log a bash command execution. */
export function logBashCommand(
  cmd: string,
  phase?: string | null,
): void {
  console.error(`[routing-logger] bash:${cmd.slice(0, 120)}`, phase ?? "");
}