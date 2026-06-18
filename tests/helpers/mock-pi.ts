/**
 * Mock pi ExtensionAPI for unit tests.
 *
 * Creates a controllable mock that simulates pi's event loop.
 * Tests can:
 * - Set conversation entries via setEntries()
 * - Emit tool_call events via emit()
 * - Assert steers, blocks, tool registrations, and corrections
 *
 * Extension modules export the default function (pi) => void.
 * Tests import that function and pass mockPi.pi to it, then
 * drive behavior through mockPi.emit() and mockPi.hooks.
 */

import { vi, type Mock } from "vitest";

export interface MockPiInstance {
  /** The mock ExtensionAPI passed to the extension factory. */
  pi: any;
  /** Context object passed as 2nd arg to event handlers. */
  ctx: any;
  /** Test hooks for controlling mock behavior. */
  hooks: {
    onHandlers: Map<string, (event: any, ctx: any) => void | Promise<void>>;
    /** Trigger a tool_call event — returns the handler's result. */
    emit(
      event: string,
      data: any,
      ctxOverride?: any
    ): void | Promise<void>;
  };
  sendMessage: Mock;
  registeredTools: any[];
  registeredCommands: any[];
}

export function createMockPi(): MockPiInstance {
  const onHandlers = new Map<
    string,
    (event: any, ctx: any) => void | Promise<void>
  >();
  const sendMessage = vi.fn();
  const sessionManager = {
    getEntries: vi.fn().mockReturnValue([]),
    get: vi.fn().mockReturnValue(undefined),
    set: vi.fn(),
    _data: {} as Record<string, any>,
  };
  // Wire get/set to _data for controllable test behavior
  sessionManager.get.mockImplementation((key: string) => sessionManager._data[key]);
  sessionManager.set.mockImplementation((key: string, value: any) => { sessionManager._data[key] = value; });
  const registeredTools: any[] = [];
  const registeredCommands: any[] = [];

  const pi = {
    on: vi.fn(
      (event: string, handler: (event: any, ctx: any) => void | Promise<void>) => {
        onHandlers.set(event, handler);
      }
    ),
    sendMessage,
    registerTool: vi.fn((toolDef: any) => {
      registeredTools.push(toolDef);
    }),
    registerCommand: vi.fn((nameOrDef: any, maybeDef?: any) => {
      // Accept both (name, def) and (def) signatures
      const cmd = maybeDef ? { ...maybeDef, name: nameOrDef } : nameOrDef;
      registeredCommands.push(cmd);
    }),
    setActiveTools: vi.fn(),
    getActiveTools: vi.fn().mockReturnValue([]),
    getAllTools: vi.fn().mockReturnValue([]),
    // Some extensions access sessionManager via pi (e.g., tool_execution_start)
    sessionManager,
  };

  const ctx: any = {
    sessionManager,
    cwd: "/test/project",
  };

  return {
    pi,
    ctx,
    hooks: {
      onHandlers,
      emit(event: string, data: any, ctxOverride?: any) {
        const handler = onHandlers.get(event);
        if (!handler) return undefined;
        return handler(data, ctxOverride ?? ctx);
      },
    },
    sendMessage,
    registeredTools,
    registeredCommands,
    // Helper: set conversation entries and update mock
    setEntries(entries: any[]) {
      sessionManager.getEntries.mockReturnValue(entries);
    },
  };
}
