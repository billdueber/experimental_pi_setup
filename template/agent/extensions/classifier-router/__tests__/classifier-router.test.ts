/**
 * classifier-router extension unit tests.
 *
 * Tests tool pruning via setActiveTools, confidence thresholds,
 * phase allowlists, and tool_call validation.
 * Mock execSync, fs — no real BM25S Python script needed.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import classifierRouter from "../index";
import { createMockPi } from "../../../../../tests/helpers/mock-pi";
import {
  FIXTURE_PHASE_EXPLORE,
  FIXTURE_PHASE_IMPLEMENT,
  FIXTURE_NO_PHASE,
} from "../../../../../tests/helpers/conversation-fixtures";

// ── Mocks ────────────────────────────────────────────────────

vi.mock("node:child_process", () => ({
  execSync: vi.fn(),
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

import { execSync } from "node:child_process";

// ── Setup ────────────────────────────────────────────────────

function setup() {
  const mock = createMockPi();
  classifierRouter(mock.pi);
  return mock;
}

beforeEach(() => {
  vi.clearAllMocks();
});

// ── setActiveTools pruning tests ─────────────────────────────

describe("Tool pruning via setActiveTools", () => {
  it("prunes to top-1 tool when high confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([
        { tool: "find_references", score: 0.92 },
        { tool: "search_symbols", score: 0.6 },
      ])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    // Trigger before_agent_start
    const handler = mock.hooks.onHandlers.get("before_agent_start");
    expect(handler).toBeDefined();
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    // Should have called setActiveTools
    expect(mock.pi.setActiveTools).toHaveBeenCalledTimes(1);
    const activeTools = mock.pi.setActiveTools.mock.calls[0][0];
    expect(activeTools).toContain("find_references");
    // Should include always-on tools
    expect(activeTools).toContain("read");
    expect(activeTools).toContain("edit");
    expect(activeTools).toContain("agentbridge_scan");
    // Should NOT include other BM25S candidates
    expect(activeTools).not.toContain("search_symbols");
  });

  it("prunes to top-3 tools when medium confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([
        { tool: "find_references", score: 0.7 },
        { tool: "search_symbols", score: 0.65 },
        { tool: "get_type_hierarchy", score: 0.6 },
        { tool: "git_diff", score: 0.4 },
      ])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    expect(mock.pi.setActiveTools).toHaveBeenCalledTimes(1);
    const activeTools = mock.pi.setActiveTools.mock.calls[0][0];
    // Should include top-3
    expect(activeTools).toContain("find_references");
    expect(activeTools).toContain("search_symbols");
    expect(activeTools).toContain("get_type_hierarchy");
    // Should NOT include 4th result
    expect(activeTools).not.toContain("git_diff");
    // Should include always-on
    expect(activeTools).toContain("read");
  });

  it("uses phase allowlist when low confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([
        { tool: "find_references", score: 0.3 },
        { tool: "search_symbols", score: 0.2 },
      ])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    expect(mock.pi.setActiveTools).toHaveBeenCalledTimes(1);
    const activeTools = mock.pi.setActiveTools.mock.calls[0][0];
    // Should include explore phase tools
    expect(activeTools).toContain("find_references");
    expect(activeTools).toContain("search_symbols");
    expect(activeTools).toContain("get_type_hierarchy");
    // Should include always-on
    expect(activeTools).toContain("read");
  });

  it("skips pruning when BM25S returns no results", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(JSON.stringify([]));
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    // Should not call setActiveTools
    expect(mock.pi.setActiveTools).not.toHaveBeenCalled();
  });

  it("skips pruning when BM25S script not found", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(false);
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    expect(mock.pi.setActiveTools).not.toHaveBeenCalled();
  });

  it("skips pruning when no user prompt", async () => {
    const mock = setup();
    mock.setEntries([]);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "" },
      mock.ctx
    );

    expect(mock.pi.setActiveTools).not.toHaveBeenCalled();
  });

  it("always-on tools are never pruned", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.95 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate method" },
      mock.ctx
    );

    const activeTools = mock.pi.setActiveTools.mock.calls[0][0];
    // These must always be present
    expect(activeTools).toContain("read");
    expect(activeTools).toContain("edit");
    expect(activeTools).toContain("write");
    expect(activeTools).toContain("agentbridge_scan");
    expect(activeTools).toContain("ctx_search");
    expect(activeTools).toContain("mem_save");
  });
});

// ── Classifier notification tests ────────────────────────────

describe("Classifier notifications", () => {
  it("sends lock notification on high confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.92 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.customType).toBe("classifier-lock");
    expect(msg.content).toContain("find_references");
    expect(msg.content).toContain("0.92");
  });

  it("sends prune notification on medium confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([
        { tool: "find_references", score: 0.7 },
        { tool: "search_symbols", score: 0.65 },
        { tool: "get_type_hierarchy", score: 0.6 },
      ])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.customType).toBe("classifier-prune");
    expect(msg.content).toContain("top-3");
  });

  it("sends no notification on low confidence", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.3 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const handler = mock.hooks.onHandlers.get("before_agent_start");
    await handler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    expect(mock.sendMessage).not.toHaveBeenCalled();
  });
});

// ── tool_call validation tests ────────────────────────────────

describe("tool_call validation (safety net)", () => {
  it("blocks agentbridge tool not in classifier-allowed set", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    // High confidence: only find_references allowed
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.92 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    // First, run before_agent_start to set classifier state
    const beforeHandler = mock.hooks.onHandlers.get("before_agent_start");
    await beforeHandler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    // Now try to call a different agentbridge tool
    const toolCallHandler = mock.hooks.onHandlers.get("tool_call");
    const result = await toolCallHandler!(
      { toolName: "agentbridge", input: { tool: "git_diff" } },
      mock.ctx
    );

    expect(result).toEqual({
      block: true,
      reason: expect.stringContaining("git_diff"),
    });
    expect(result.reason).toContain("find_references");
  });

  it("allows tool in classifier-allowed set", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.92 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const beforeHandler = mock.hooks.onHandlers.get("before_agent_start");
    await beforeHandler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    const toolCallHandler = mock.hooks.onHandlers.get("tool_call");
    const result = await toolCallHandler!(
      { toolName: "agentbridge", input: { tool: "find_references" } },
      mock.ctx
    );

    expect(result).toBeUndefined();
  });

  it("allows always-on tools regardless of classifier state", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.92 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const beforeHandler = mock.hooks.onHandlers.get("before_agent_start");
    await beforeHandler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    const toolCallHandler = mock.hooks.onHandlers.get("tool_call");

    // agentbridge_scan is always-on
    const result1 = await toolCallHandler!(
      { toolName: "agentbridge", input: { tool: "agentbridge_scan" } },
      mock.ctx
    );
    expect(result1).toBeUndefined();
  });

  it("skips validation for non-agentbridge tools", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.92 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const beforeHandler = mock.hooks.onHandlers.get("before_agent_start");
    await beforeHandler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    const toolCallHandler = mock.hooks.onHandlers.get("tool_call");
    // bash is not agentbridge — should pass through
    const result = await toolCallHandler!(
      { toolName: "bash", input: { command: "ls" } },
      mock.ctx
    );
    expect(result).toBeUndefined();
  });

  it("skips validation when no classifier result (low confidence)", async () => {
    const mock = setup();
    mockFs.existsSync.mockReturnValue(true);
    mockFs.statSync.mockImplementation(() => ({ size: 100 }));
    execSync.mockReturnValue(
      JSON.stringify([{ tool: "find_references", score: 0.3 }])
    );
    mock.setEntries(FIXTURE_PHASE_EXPLORE);

    const beforeHandler = mock.hooks.onHandlers.get("before_agent_start");
    await beforeHandler!(
      { prompt: "Find all callers of authenticate" },
      mock.ctx
    );

    const toolCallHandler = mock.hooks.onHandlers.get("tool_call");
    // Any tool should pass through when no classifier result
    const result = await toolCallHandler!(
      { toolName: "agentbridge", input: { tool: "git_diff" } },
      mock.ctx
    );
    expect(result).toBeUndefined();
  });
});

// ── /classifier-stats command tests ───────────────────────────

describe("/classifier-stats command", () => {
  it("registers the slash command", () => {
    const mock = setup();
    const cmd = mock.registeredCommands.find(
      (c: any) => c.name === "classifier-stats"
    );
    expect(cmd).toBeDefined();
    expect(cmd.description).toContain("classifier-router statistics");
  });
});
