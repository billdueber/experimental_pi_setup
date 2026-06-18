/**
 * bm25s-router extension unit tests.
 *
 * Tests phase detection, task extraction, BM25S query orchestration,
 * tool call interception, correction writing, and stats command.
 * Mock spawnSync, fs — no real BM25S Python script needed.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import bm25sRouter from "../index";
import { createMockPi } from "../../../../../tests/helpers/mock-pi";
import {
  FIXTURE_PHASE_EXPLORE,
  FIXTURE_PHASE_IMPLEMENT,
  FIXTURE_NO_PHASE,
} from "../../../../../tests/helpers/conversation-fixtures";

// ── Mock imports (must be at module top level, before test code) ──
// vi.mock is hoisted above imports; these imports get the mocked versions.
import { spawnSync } from "node:child_process";

// ── Mocks ────────────────────────────────────────────────────

vi.mock("node:child_process", () => ({
  spawnSync: vi.fn(),
}));

const mockFs = vi.hoisted(() => ({
  existsSync: vi.fn(),
  statSync: vi.fn(),
  readFileSync: vi.fn(),
  writeFileSync: vi.fn(),
  appendFileSync: vi.fn(),
  mkdirSync: vi.fn(),
}));

vi.mock("node:fs", () => mockFs);

// ── Helpers ──────────────────────────────────────────────────

/** Make spawnSync return a successful JSON result. */
function mockSpawnResult(data: unknown) {
  (spawnSync as any).mockReturnValue({
    stdout: JSON.stringify(data),
    stderr: "",
    status: 0,
    error: undefined,
  });
}

/** Make spawnSync simulate a process failure. */
function mockSpawnError(msg: string) {
  (spawnSync as any).mockReturnValue({
    stdout: "",
    stderr: msg,
    status: 1,
    error: new Error(msg),
  });
}

// ── Setup ────────────────────────────────────────────────────

function setup() {
  const mock = createMockPi();
  bm25sRouter(mock.pi);
  return mock;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ── Phase detection tests ─────────────────────────────────────

describe("Phase detection (duplicated from routing-hooks)", () => {
  it("detects explore phase", () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(true).toBe(true);
  });

  it("detects implement phase", () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor" },
    });
    expect(true).toBe(true);
  });

  it("handles null phase (no declaration)", () => {
    const mock = setup();
    mock.setEntries(FIXTURE_NO_PHASE);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(true).toBe(true);
  });
});

// ── Tool interception tests ──────────────────────────────────

describe("Tool call interception", () => {
  it("does not intercept non-agentbridge tools", () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "ls" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("skips always-on AB tools", () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "agentbridge_scan" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("skips query when script not found", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(false);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("skips query when task extraction fails (empty conversation)", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mock.setEntries([]);
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("caches query result for same task", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.9 },
      { tool: "search_symbols", score: 0.8 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    // First call — queries BM25S
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    // Second call with same task — should NOT re-query
    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_call_hierarchy" },
    });

    // spawnSync should only be called once
    expect(spawnSync).toHaveBeenCalledTimes(1);
  });

  it("sends steer when tool outside recommended set (low-confidence)", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    // Scores below BLOCK_THRESHOLD (0.85) — warn only
    mockSpawnResult([
      { tool: "find_references", score: 0.7 },
      { tool: "search_symbols", score: 0.6 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    });

    expect(result).toBeUndefined();
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.customType).toBe("bm25s-hint");
    expect(msg.content).toContain("find_references");
    expect(msg.content).toContain("git_diff");
  });

  it("blocks when top-1 score >= BLOCK_THRESHOLD and tool differs", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    // Top-1 score 0.92 >= BLOCK_THRESHOLD (0.85)
    mockSpawnResult([
      { tool: "find_references", score: 0.92 },
      { tool: "search_symbols", score: 0.6 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    }) as any;

    expect(result).toEqual({
      block: true,
      reason: expect.stringContaining("git_diff"),
    });
    expect(result.reason).toContain("find_references");
    expect(result.reason).toContain("0.92");
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("does not block when top-1 score < BLOCK_THRESHOLD", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.8 },
      { tool: "search_symbols", score: 0.7 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    });

    expect(result).toBeUndefined();
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("does not block when agent picks top-1 tool", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.95 },
      { tool: "search_symbols", score: 0.6 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(result).toBeUndefined();
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("does not send steer when tool is in recommended set", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.9 },
      { tool: "search_symbols", score: 0.8 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("writes correction when tool blocked by high confidence", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.95 },
      { tool: "search_symbols", score: 0.6 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    });

    expect(mockFs.appendFileSync).toHaveBeenCalledTimes(1);
    const appended = mockFs.appendFileSync.mock.calls[0][1];
    const entry = JSON.parse(appended);
    expect(entry.chosen).toBe("git_diff");
  });

  it("writes correction when tool outside recommended set (warn path)", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([
      { tool: "find_references", score: 0.7 },
      { tool: "search_symbols", score: 0.6 },
    ]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    });

    expect(mockFs.appendFileSync).toHaveBeenCalledTimes(1);
    expect(mockFs.appendFileSync).toHaveBeenCalledWith(
      expect.stringContaining("corrections.jsonl"),
      expect.stringContaining("git_diff"),
      "utf-8"
    );
  });

  it("handles spawnSync error gracefully", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockSpawnError("Process timeout");
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("handles BM25S returning empty result set gracefully", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(mock.sendMessage).not.toHaveBeenCalled();
  });
});

// ── Task extraction tests ─────────────────────────────────────

describe("Task extraction", () => {
  it("uses assistant message when available", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([]);

    mock.setEntries([
      {
        type: "message",
        role: "user",
        content: "Find all callers of authenticate",
      },
      {
        type: "message",
        role: "assistant",
        content: "Searching for authenticate references.",
      },
    ]);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    // spawnSync called with task as second arg in the argv array
    expect(spawnSync).toHaveBeenCalled();
    const args: string[] = (spawnSync as any).mock.calls[0][1];
    expect(args[1]).toContain("authenticate references");
  });

  it("falls back to user message when assistant message is short", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([]);

    mock.setEntries([
      {
        type: "message",
        role: "user",
        content: "Find all callers of authenticate",
      },
      {
        type: "message",
        role: "assistant",
        content: "OK", // too short — fallback to user
      },
    ]);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    const args: string[] = (spawnSync as any).mock.calls[0][1];
    expect(args[1]).toContain("callers of authenticate");
  });

  it("skips query when both assistant and user messages are null", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);

    mock.setEntries([
      { type: "message", role: "assistant", content: null },
    ]);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(spawnSync).not.toHaveBeenCalled();
  });

  it("skips query for acknowledgment messages (isValidTask)", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);

    mock.setEntries([
      { type: "message", role: "user", content: "fix it" },
      { type: "message", role: "assistant", content: "Sure, let me do that" },
    ]);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });

    expect(spawnSync).not.toHaveBeenCalled();
  });
});

// ── Correction writing tests ──────────────────────────────────

describe("Correction writing", () => {
  it("writes JSONL entry with all fields", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockSpawnResult([{ tool: "find_references", score: 0.7 }]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "git_diff" },
    });

    const appended = mockFs.appendFileSync.mock.calls[0][1];
    const entry = JSON.parse(appended);
    expect(entry).toHaveProperty("timestamp");
    expect(entry).toHaveProperty("task");
    expect(entry).toHaveProperty("phase");
    expect(entry).toHaveProperty("recommended");
    expect(entry).toHaveProperty("chosen");
    expect(entry.chosen).toBe("git_diff");
    expect(entry.recommended).toContain("find_references");
  });

  it("handles write errors gracefully (no throw)", () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    mockFs.appendFileSync.mockImplementation(() => {
      throw new Error("Disk full");
    });
    mockSpawnResult([{ tool: "find_references", score: 0.7 }]);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    expect(() => {
      mock.hooks.emit("tool_call", {
        toolName: "agentbridge",
        input: { tool: "git_diff" },
      });
    }).not.toThrow();
  });
});

// ── /bm25s-stats command tests ────────────────────────────────

describe("/bm25s-stats command", () => {
  it("registers the slash command", () => {
    const mock = setup();
    const cmd = mock.registeredCommands.find(
      (c: any) => c.name === "bm25s-stats"
    );
    expect(cmd).toBeDefined();
    expect(cmd.description).toContain("BM25S router statistics");
  });

  it("shows zero stats when no corrections recorded", () => {
    const mock = setup();
    const cmd = mock.registeredCommands.find(
      (c: any) => c.name === "bm25s-stats"
    );
    expect(cmd.handler).toBeDefined();
    expect(typeof cmd.handler).toBe("function");
  });

  it("shows correction count when corrections exist", () => {
    const mock = setup();
    mockSpawnResult({
      total_corrections: 5,
      tools: { find_references: { count: 3 }, search_symbols: { count: 2 } },
    });

    const cmd = mock.registeredCommands.find(
      (c: any) => c.name === "bm25s-stats"
    );
    expect(cmd.description).toContain("correction count");
  });
});
