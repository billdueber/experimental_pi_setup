/**
 * routing-hooks unit tests
 *
 * Tests all 3 enforcement layers plus read-before-edit and AGENTS.md gating.
 * Uses mock pi ExtensionAPI — no real pi runtime needed.
 *
 * Every emit() returns a Promise (handler is async). All tests await the
 * Promise before asserting, ensuring microtask queue drains.
 *
 * Bash blocking behavior:
 * - Rules WITHOUT escalateAfter (11 of 13): BLOCK immediately on first call.
 *   No steer message sent — the block reason IS the steer.
 * - Rules WITH escalateAfter:1 (mv, sed): STEER on first call, BLOCK on second.
 */

import { describe, it, expect, vi } from "vitest";
import routingHooks from "../index";
import { createMockPi } from "../../../../../tests/helpers/mock-pi";
import {
  FIXTURE_PHASE_EXPLORE,
  FIXTURE_PHASE_DECIDE,
  FIXTURE_PHASE_IMPLEMENT,
  FIXTURE_PHASE_VALIDATE,
  FIXTURE_PHASE_HANDOFF,
  FIXTURE_PHASE_ARCHIVE,
  FIXTURE_NO_PHASE,
  FIXTURE_PHASE_IN_EARLIER,
  FIXTURE_DEEP_CONVERSATION,
  FIXTURE_MISSING_REFERENT,
  FIXTURE_JUST_CONTINUE,
  FIXTURE_LONG_WITH_THIS,
  FIXTURE_AGENTS_MD_AUTHORIZED,
} from "../../../../../tests/helpers/conversation-fixtures";

// ── Setup ───────────────────────────────────────────────────────

function setup() {
  const mock = createMockPi();
  routingHooks(mock.pi);
  return mock;
}

function registerRead(mock: ReturnType<typeof setup>, path: string) {
  mock.hooks.emit("tool_result", {
    toolName: "read",
    input: { path },
  });
}

// ── Phase detection tests ──────────────────────────────────────

describe("detectPhase", () => {
  it("returns null for empty entries", async () => {
    const mock = setup();
    mock.setEntries([]);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("returns null when no assistant messages exist", async () => {
    const mock = setup();
    mock.setEntries([{ type: "message", role: "user", content: "hello" }]);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("returns explore for phase: explore declaration", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("returns decide for phase: decide declaration", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_DECIDE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_type_hierarchy" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("returns implement for phase: implement", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("returns validate for phase: validate", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_VALIDATE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_compilation_errors" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("steers for any AB tool in handoff (empty allowlist)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_HANDOFF);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_project_info" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("steers for any AB tool in archive (empty allowlist)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_ARCHIVE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_project_info" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("scans only last 10 assistant messages", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_DEEP_CONVERSATION);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("detects 'current phase is explore' variant", async () => {
    const mock = setup();
    mock.setEntries([
      { type: "message", role: "user", content: "fix it" },
      {
        type: "message",
        role: "assistant",
        content: "current phase is explore",
      },
    ]);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("does not match phase_explore as a variable name", async () => {
    const mock = setup();
    mock.setEntries([
      { type: "message", role: "user", content: "fix it" },
      {
        type: "message",
        role: "assistant",
        content: "Let me check the phase_explore variable",
      },
    ]);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("detects phase in earlier message when latest has no declaration", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IN_EARLIER);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "find_references" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });
});

// ── Safety gate tests ─────────────────────────────────────────

describe("Layer 1: Safety gate", () => {
  it("blocks agentbridge refactor with 'this' missing referent", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor", args: "{}" },
    }) as any;
    expect(result).toBeDefined();
    expect(result.block).toBe(true);
    expect(result.reason).toContain("Missing referent");
  });

  it("blocks agentbridge edit_text with 'this'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "edit_text", args: "{}" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks agentbridge replace_symbol_body", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "replace_symbol_body", args: "{}" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks agentbridge insert_before_symbol with 'just continue'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_JUST_CONTINUE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "insert_before_symbol", args: "{}" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks edit tool with 'this'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/file.ts", oldText: "foo", newText: "bar" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks write tool with 'just continue'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_JUST_CONTINUE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "write",
      input: { path: "/test/file.ts", content: "test" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("does NOT block long messages containing 'this'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_LONG_WITH_THIS);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor", args: "{}" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("does NOT block non-mutating tools with 'this'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "search_symbols", args: "{}" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("does NOT block agentbridge_scan with 'this'", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_MISSING_REFERENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge_scan",
      input: {},
    }) as any;
    expect(result).toBeUndefined();
  });
});

// ── Phase boundary tests ──────────────────────────────────────

describe("Layer 2: Phase boundaries", () => {
  it("sends steer for out-of-phase agentbridge tool", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.customType).toBe("routing-hint");
    expect(msg.content).toContain("explore");
    expect(msg.content).toContain("refactor");
  });

  it("does NOT block out-of-phase — only steers", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "refactor" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("allows explore tool in explore phase", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "search_symbols" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("allows implement tool in implement phase", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "format_code" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("allows validate tool in validate phase", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_VALIDATE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "build_project" },
    });
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("steers any AB tool in handoff (empty allowlist)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_HANDOFF);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_project_info" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("steers any AB tool in archive (empty allowlist)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_ARCHIVE);
    await mock.hooks.emit("tool_call", {
      toolName: "agentbridge",
      input: { tool: "get_project_info" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("phase layer ignores bash tools (bash layer is separate)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "ls" },
    }) as any;
    // ls blocks immediately via bash layer (no escalateAfter)
    expect(result.block).toBe(true);
  });
});

// ── Bash blocking tests ──────────────────────────────────────

describe("Layer 3: Bash blocking", () => {
  // ── Rules WITHOUT escalateAfter → block on first call ──────

  it("blocks grep on first call (no escalateAfter)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "grep onClick src/" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("grep blocking message contains phase-aware AB suggestion in explore", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "grep onClick src/" },
    }) as any;
    expect(result.reason).toContain("agentbridge/find_references");
  });

  it("grep blocking message contains phase-aware ctx_execute suggestion in validate", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_VALIDATE);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "grep onClick src/" },
    }) as any;
    expect(result.reason).toContain("rg inside ctx_execute");
  });

  it("blocks find on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "find . -name '*.ts'" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks cat on first call with read tool hint", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "cat src/main.ts" },
    }) as any;
    expect(result.block).toBe(true);
    expect(result.reason).toContain("read tool");
  });

  it("blocks head on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "head src/main.ts" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks tail on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "tail -20 src/main.ts" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks ls on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "ls src/" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks curl on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "curl http://localhost:8080" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks ps on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "ps aux" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("blocks du on first call", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "du -sh ." },
    }) as any;
    expect(result.block).toBe(true);
  });

  // ── Rules WITH escalateAfter:1 → steer then block ──────────

  it("steers mv in implement on first call (escalateAfter:1)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "mv src/a.ts src/b.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.content).toContain("agentbridge/move_file");
  });

  it("steers mv in non-implement on first call (escalateAfter:1)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_EXPLORE);
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "mv src/a.ts src/b.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.content).toContain("read+edit");
  });

  it("blocks mv on second call (escalateAfter:1 reached)", async () => {
    const mock = setup();
    // 1st call — steer
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "mv src/a.ts src/b.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    mock.sendMessage.mockClear();
    // 2nd call — block
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "mv src/a.ts src/b.ts" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("steers sed -i in implement on first call (escalateAfter:1)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "sed -i 's/foo/bar/g' src/main.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.content).toContain("agentbridge/refactor");
  });

  it("steers sed -i in non-implement on first call (escalateAfter:1)", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_VALIDATE);
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "sed -i 's/foo/bar/g' src/main.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    const msg = mock.sendMessage.mock.calls[0][0];
    expect(msg.content).not.toContain("agentbridge/refactor");
  });

  it("blocks sed -i on second call (escalateAfter:1 reached)", async () => {
    const mock = setup();
    // 1st call — steer
    await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "sed -i 's/foo/bar/g' file.ts" },
    });
    expect(mock.sendMessage).toHaveBeenCalledTimes(1);
    mock.sendMessage.mockClear();
    // 2nd call — block
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "sed -i 's/foo/bar/g' file.ts" },
    }) as any;
    expect(result.block).toBe(true);
  });

  // ── Non-matching cases ─────────────────────────────────────

  it("does NOT match sed without -i flag", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "sed 's/foo/bar/g' file.ts" },
    }) as any;
    expect(result).toBeUndefined();
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });

  it("passes tools not in bash block rules", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "bash",
      input: { command: "echo hello" },
    }) as any;
    expect(result).toBeUndefined();
    expect(mock.sendMessage).not.toHaveBeenCalled();
  });
});

// ── Read-before-edit tests ─────────────────────────────────────

describe("Read-before-edit enforcement", () => {
  it("allows edit after read of same file", async () => {
    const mock = setup();
    registerRead(mock, "/test/file.ts");
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/file.ts", oldText: "foo", newText: "bar" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("blocks edit before read of same file", async () => {
    const mock = setup();
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/file.ts" },
    }) as any;
    expect(result.block).toBe(true);
    expect(result.reason).toContain("edit requires prior read");
    expect(result.reason).toContain("/test/file.ts");
  });

  it("blocks edit when different file was read", async () => {
    const mock = setup();
    registerRead(mock, "/test/other.ts");
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/file.ts" },
    }) as any;
    expect(result.block).toBe(true);
    expect(result.reason).toContain("/test/file.ts");
  });

  it("does not gate write tool", async () => {
    const mock = setup();
    const result = await mock.hooks.emit("tool_call", {
      toolName: "write",
      input: { path: "/test/new.ts", content: "test" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("tracks multiple read paths independently", async () => {
    const mock = setup();
    registerRead(mock, "/test/a.ts");
    registerRead(mock, "/test/b.ts");
    mock.setEntries(FIXTURE_PHASE_IMPLEMENT);
    const r1 = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/a.ts" },
    }) as any;
    const r2 = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/test/b.ts" },
    }) as any;
    expect(r1).toBeUndefined();
    expect(r2).toBeUndefined();
  });
});

// ── AGENTS.md edit gating tests ──────────────────────────────

describe("AGENTS.md edit gating", () => {
  it("blocks AGENTS.md edit without user authorization", async () => {
    const mock = setup();
    registerRead(mock, "/project/AGENTS.md");
    mock.setEntries([{ type: "message", role: "user", content: "fix bug" }]);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/project/AGENTS.md" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("allows AGENTS.md edit when user authorizes", async () => {
    const mock = setup();
    registerRead(mock, "/project/AGENTS.md");
    mock.setEntries(FIXTURE_AGENTS_MD_AUTHORIZED);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/project/AGENTS.md" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("allows edit of templates/AGENTS.md without auth", async () => {
    const mock = setup();
    registerRead(mock, "/project/templates/AGENTS.md");
    mock.setEntries([{ type: "message", role: "user", content: "fix bug" }]);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/project/templates/AGENTS.md" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("blocks write to AGENTS.md without auth", async () => {
    const mock = setup();
    mock.setEntries([{ type: "message", role: "user", content: "fix bug" }]);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "write",
      input: { path: "/project/AGENTS.md", content: "test" },
    }) as any;
    expect(result.block).toBe(true);
  });

  it("recognizes 'update AGENTS.md'", async () => {
    const mock = setup();
    registerRead(mock, "/project/AGENTS.md");
    mock.setEntries([{
      type: "message",
      role: "user",
      content: "update AGENTS.md with the new phase table",
    }]);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/project/AGENTS.md" },
    }) as any;
    expect(result).toBeUndefined();
  });

  it("recognizes 'write AGENTS.md'", async () => {
    const mock = setup();
    registerRead(mock, "/project/AGENTS.md");
    mock.setEntries([{
      type: "message",
      role: "user",
      content: "write a new AGENTS.md configuration",
    }]);
    const result = await mock.hooks.emit("tool_call", {
      toolName: "edit",
      input: { path: "/project/AGENTS.md" },
    }) as any;
    expect(result).toBeUndefined();
  });
});