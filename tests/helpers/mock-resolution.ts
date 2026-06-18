/**
 * Mock resolution module for integration tests.
 * Wraps AgentBridge transport with vi mocks for controlled testing.
 */

import { vi } from "vitest";
import type { AgentBridgeTransport, CursorResolution } from "../../../resolution";

export function createMockTransport(): AgentBridgeTransport {
  return {
    getActiveFile: vi.fn(),
    getFileOutline: vi.fn(),
    getSymbolInfo: vi.fn(),
  };
}

export function createMockResolutionSetup() {
  const transport = createMockTransport();

  return {
    transport,
    resolutionModule: {
      resolveActiveFile: transport.getActiveFile,
      resolveOutline: transport.getFileOutline,
      resolveHistory: async () => null,
    },
    setupCursorAtMethod(
      methodName: string,
      className: string,
      file: string,
      cursorLine: number
    ) {
      transport.getActiveFile.mockResolvedValue({ file, line: cursorLine });
      transport.getFileOutline.mockResolvedValue({
        file,
        symbol: methodName,
        type: "METHOD",
        line: cursorLine,
        source: "cursor",
      });
    },
    setupCursorAtClass(className: string, file: string, cursorLine: number) {
      transport.getActiveFile.mockResolvedValue({ file, line: cursorLine });
      transport.getFileOutline.mockResolvedValue({
        file,
        symbol: className,
        type: "CLASS",
        line: cursorLine,
        source: "cursor",
      });
    },
    setupCursorMiss(reason: "noFile" | "noOutline" | "noMatch") {
      transport.getActiveFile.mockResolvedValue({ file: "test.ts", line: 42 });
      transport.getFileOutline.mockResolvedValue(null);
    },
    setupNoIntelliJ() {
      transport.getActiveFile.mockRejectedValue(new Error("IntelliJ not running"));
      transport.getFileOutline.mockRejectedValue(new Error("IntelliJ not running"));
    },
    setupHistoryResolution(
      symbol: string,
      type: CursorResolution["type"],
      file: string
    ) {
      // For history resolution, the transport isn't called
      transport.getActiveFile.mockResolvedValue(null);
    },
  };
}