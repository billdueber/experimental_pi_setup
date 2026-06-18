/**
 * Minimal type declarations for @earendil-works/pi-coding-agent.
 * Needed so tests can import types without the real package installed.
 * Only covers types used by routing-hooks, agentbridge-router, bm25s-router.
 */

declare module "@earendil-works/pi-coding-agent" {
  export interface SessionManager {
    getEntries(): any[];
  }

  export interface ToolCallEvent {
    toolName: string;
    input: Record<string, unknown>;
    toolCallId?: string;
  }

  export interface ToolResultEvent {
    toolName: string;
    input: Record<string, unknown>;
    output?: unknown;
  }

  export interface EventContext {
    sessionManager: SessionManager;
    cwd: string;
    reload?(): Promise<void>;
    signal?: AbortSignal;
    ui?: {
      setStatus(id: string, msg: string): void;
      notify(msg: string, level: string): void;
    };
  }

  export interface ToolDefinition {
    name: string;
    description?: string;
    label?: string;
    promptSnippet?: string;
    promptGuidelines?: string[];
    parameters?: any;
    execute?(
      toolCallId: string,
      params: Record<string, unknown>,
      signal: AbortSignal | undefined,
      onUpdate: any,
      ctx: EventContext
    ): Promise<{ content: any[]; isError?: boolean }>;
  }

  export interface CommandDefinition {
    name?: string;
    description?: string;
    getArgumentCompletions?(): null;
    handler(args: string[], ctx: EventContext): Promise<void>;
  }

  export interface SendMessageOptions {
    deliverAs?: string;
  }

  export interface ExtensionAPI {
    on(event: string, handler: (event: any, ctx: any) => void): void;
    sendMessage(
      message: { customType?: string; content: string; display?: string },
      opts?: SendMessageOptions
    ): void;
    registerTool(toolDef: ToolDefinition): void;
    registerCommand(cmdDef: CommandDefinition): void;
  }

  export function isToolCallEventType(
    toolName: string,
    event: any
  ): event is ToolCallEvent;
}
