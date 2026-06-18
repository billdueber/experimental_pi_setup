/**
 * Minimal stub for @earendil-works/pi-coding-agent.
 *
 * Resolved by vitest alias when extensions import from the pi package.
 * Provides only the exports that routing-hooks, agentbridge-router,
 * and bm25s-router actually use at compile time.
 *
 * All runtime behavior is handled by the mock-pi helper.
 */

export type {
  ExtensionAPI,
  ToolCallEvent,
  ToolResultEvent,
  EventContext,
  SessionManager,
  ToolDefinition,
  CommandDefinition,
  SendMessageOptions,
} from "./pi-types";

/**
 * Type guard that checks if a tool call event matches the given tool name.
 * Stub returns a simple boolean check — real implementation is more
 * sophisticated but for unit tests this is sufficient.
 */
export function isToolCallEventType(toolName: string, event: any): boolean {
  return event?.toolName === toolName;
}