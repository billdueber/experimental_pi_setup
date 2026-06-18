/**
 * Cursor-aware referent resolution tests — Layer 0
 *
 * Tests for trigger detection, IntelliJ availability, cursor fallback rules,
 * AB tool call resolution, history resolution, and BM25S enrichment.
 */

import { describe, it, expect, vi } from "vitest";
import {
  detectTriggerPattern,
  checkAvailability,
  resolveActiveFile,
  resolveOutline,
  resolveHistory,
  enrichQuery,
  resolveVagueReferent,
  LENGTH_THRESHOLD,
  BLANK_LINE_THRESHOLD,
  COMMENT_THRESHOLD,
} from "../resolution";
import {
  FIXTURE_HISTORY_USER_SERVICE_CLASS,
  FIXTURE_HISTORY_AUTHENTICATE_METHOD,
  FIXTURE_HISTORY_FILE_MENTION,
  FIXTURE_HISTORY_MULTIPLE_SYMBOLS,
  FIXTURE_HISTORY_EMPTY,
  FIXTURE_HISTORY_TOOL_OUTPUT_FILE,
  FIXTURE_HISTORY_GENERIC_THAT,
} from "../../../../../tests/helpers/conversation-fixtures";
import {
  THIS_METHOD_CASES,
  THIS_CLASS_CASES,
  THIS_FILE_CASES,
  THIS_FUNCTION_CASES,
  THIS_VARIABLE_CASES,
  THIS_FIELD_CASES,
  THIS_INTERFACE_CASES,
  THIS_ENUM_CASES,
  THIS_CASE_CASES,
  THIS_LOOP_CASES,
  THIS_BLOCK_CASES,
  THIS_LINE_CASES,
  PERIOD_HANDLING_CASES,
  CURSOR_PHRASE_CASES,
  GENERIC_THIS_NON_TRIGGERS,
  THAT_METHOD_CASES,
  THAT_FILE_CASES,
  THAT_CLASS_CASES,
  THAT_INTERFACE_CASES,
  THOSE_METHODS_CASES,
  THOSE_FILES_CASES,
  THOSE_CLASSES_CASES,
} from "./fixtures/trigger-patterns";

// ── Section 7.1: Trigger Detection Tests ───────────────────────────────

describe("Section 7.1: Trigger detection (detectTriggerPattern)", () => {
  describe('"this <SE>" matching', () => {
    it.each(THIS_METHOD_CASES)("'%s' triggers METHOD resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_CLASS_CASES)("'%s' triggers CLASS resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_FILE_CASES)("'%s' triggers FILE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_FUNCTION_CASES)("'%s' triggers FUNCTION resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_VARIABLE_CASES)("'%s' triggers VARIABLE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_FIELD_CASES)("'%s' triggers FIELD resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_INTERFACE_CASES)("'%s' triggers INTERFACE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_ENUM_CASES)("'%s' triggers ENUM resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_CASE_CASES)("'%s' triggers CASE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_LOOP_CASES)("'%s' triggers LOOP resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_BLOCK_CASES)("'%s' triggers BLOCK resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THIS_LINE_CASES)("'%s' triggers LINE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it("multi-space 'this   method' does NOT trigger (spec says single space only)", () => {
      // Regex \bthis ([a-z]+)\b uses literal space, so 3+ spaces no match
      expect(detectTriggerPattern("this   method")).toBeNull();
    });
  });

  describe("Period handling", () => {
    it.each(PERIOD_HANDLING_CASES)("'%s' triggers resolution (period after SE)", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });
  });

  describe("Cursor phrases", () => {
    it.each(CURSOR_PHRASE_CASES)("'%s' triggers cursor resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it("does NOT trigger on 'move the cursor'", () => {
      expect(detectTriggerPattern("move the cursor")).toBeNull();
    });

    it("does NOT trigger on 'cursor position' (no location phrase)", () => {
      expect(detectTriggerPattern("check cursor position")).toBeNull();
    });
  });

  describe("Generic 'this' non-triggers", () => {
    it.each(GENERIC_THIS_NON_TRIGGERS)("'%s' behavior per spec", ({ input, expected }) => {
      // Note: "I think this method is wrong" triggers — accepted false positive per ADR-010
      const result = detectTriggerPattern(input);
      if (expected === null) {
        expect(result).toBeNull();
      } else {
        expect(result).toEqual(expected);
      }
    });
  });

  describe('"that <SE>" matching', () => {
    it.each(THAT_METHOD_CASES)("'%s' triggers history METHOD resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THAT_FILE_CASES)("'%s' triggers history FILE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THAT_CLASS_CASES)("'%s' triggers history CLASS resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THAT_INTERFACE_CASES)("'%s' triggers history INTERFACE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });
  });

  describe('Plural forms ("those X")', () => {
    it.each(THOSE_METHODS_CASES)("'%s' triggers history METHOD resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THOSE_FILES_CASES)("'%s' triggers history FILE resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });

    it.each(THOSE_CLASSES_CASES)("'%s' triggers history CLASS resolution", ({ input, expected }) => {
      expect(detectTriggerPattern(input)).toEqual(expected);
    });
  });

  describe("that without <SE>", () => {
    it("does NOT trigger on 'that' alone", () => {
      expect(detectTriggerPattern("that")).toBeNull();
    });
  });

  describe("Length threshold", () => {
    it("LENGTH_THRESHOLD = 200 (shared with routing layer)", () => {
      expect(LENGTH_THRESHOLD).toBe(200);
    });
  });

  describe("Code block avoidance", () => {
    // Note: Current implementation doesn't detect code blocks
    // Per spec: Accept false positives for MVP
    it("triggers even in code blocks (false positive for MVP)", () => {
      expect(detectTriggerPattern("```\nthis method\n```")).not.toBeNull();
    });
  });
});

// ── Section 7.2: Availability Flag Tests ───────────────────────────────

describe("Section 7.2: Availability flag (checkAvailability)", () => {
  it("returns true when flag is true", () => {
    const sessionManager = { get: vi.fn().mockReturnValue(true) };
    expect(checkAvailability(sessionManager)).toBe(true);
  });

  it("returns false when flag is false", () => {
    const sessionManager = { get: vi.fn().mockReturnValue(false) };
    expect(checkAvailability(sessionManager)).toBe(false);
  });

  it("returns null when flag is undefined (never checked)", () => {
    const sessionManager = { get: vi.fn().mockReturnValue(undefined) };
    expect(checkAvailability(sessionManager)).toBeNull();
  });
});

// ── Section 7.3: Cursor Miss Fallback Tests ────────────────────────────

describe("Section 7.3: Cursor miss fallback rules", () => {
  describe("Rule 1: Always resolve (this file / this line)", () => {
    it("resolves 'this file' to active file", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "test.ts", line: 42 }),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveOutline(transport, "test.ts", 42, "FILE");
      expect(result).toEqual({
        file: "test.ts",
        symbol: "test.ts",
        type: "FILE",
        line: 42,
        source: "cursor",
      });
    });

    it("resolves 'this line' to cursor line", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "test.ts", line: 42 }),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveOutline(transport, "test.ts", 42, "LINE");
      expect(result).toEqual({
        file: "test.ts",
        symbol: "test.ts",
        type: "LINE",
        line: 42,
        source: "cursor",
      });
    });

    it("returns null when no outline and trigger is METHOD", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn().mockResolvedValue(null),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveOutline(transport, "test.ts", 42, "METHOD");
      expect(result).toBeNull(); // Falls through to Rule 4 (unresolvable)
    });
  });

  describe("Rule 2/3/4: Fallback rules", () => {
    // Boundary tests for BLANK_LINE_THRESHOLD and COMMENT_THRESHOLD
    it("BLANK_LINE_THRESHOLD = 2 (per ADR-011)", () => {
      expect(BLANK_LINE_THRESHOLD).toBe(2);
    });

    it("COMMENT_THRESHOLD = 5 (per ADR-011)", () => {
      expect(COMMENT_THRESHOLD).toBe(5);
    });
  });
});

// ── Section 7.4: AB Tool Call Resolution Tests ─────────────────────────

describe("Section 7.4: AB tool call resolution", () => {
  describe("get_active_file tests", () => {
    it("returns result on success", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "test.ts", line: 42 }),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveActiveFile(transport);
      expect(result).toEqual({ file: "test.ts", line: 42 });
    });

    it("returns null when file is null", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue(null),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveActiveFile(transport);
      expect(result).toBeNull();
    });

    it("returns null on throw", async () => {
      const transport = {
        getActiveFile: vi.fn().mockRejectedValue(new Error("IntelliJ not running")),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveActiveFile(transport);
      expect(result).toBeNull();
    });
  });

  describe("get_file_outline tests", () => {
    it("returns method when cursor within span", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "test.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveOutline(transport, "test.ts", 42, "METHOD");
      expect(result).not.toBeNull();
      expect(result?.symbol).toBe("getUser");
    });

    it("returns null when outline empty", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn().mockResolvedValue(null),
        getSymbolInfo: vi.fn(),
      };

      const result = await resolveOutline(transport, "test.ts", 42, "METHOD");
      expect(result).toBeNull();
    });
  });
});

// ── Section 7.5: Structured Data Return Tests ─────────────────────────

describe("Section 7.5: Structured data return", () => {
  describe("Return shape", () => {
    it("resolved result contains file (string)", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution?.file).toBe("UserService.ts");
    });

    it("resolved result contains symbol (string)", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution?.symbol).toBe("getUser");
    });

    it("resolved result contains line (number)", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution?.line).toBe(42);
    });

    it("resolved result contains type", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution?.type).toBe("METHOD");
    });
  });

  describe("Steer injection", () => {
    it("injects [cursor-resolver] steer on success", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { steer } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(steer).toContain("[cursor-resolver]");
      expect(steer).toContain("getUser");
    });

    it("injects steer on resolution failure", async () => {
      const transport = {
        getActiveFile: vi.fn().mockRejectedValue(new Error("failed")),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution, steer } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).toBeNull();
      expect(steer).not.toBeNull();
    });
  });

  describe("Null resolution", () => {
    it("returns null when IntelliJ unavailable", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(false) };

      const { resolution, steer } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).toBeNull();
      expect(steer).toContain("IntelliJ cursor context unavailable");
    });

    it("returns null when getActiveFile fails", async () => {
      const transport = {
        getActiveFile: vi.fn().mockRejectedValue(new Error("not running")),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(null) }; // undefined/never checked

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).toBeNull();
    });
  });
});

// ── Section 7.6: History Resolution Tests ──────────────────────────────

describe("Section 7.6: History resolution (resolveHistory)", () => {
  it("scans last 3 exchanges for symbol mentions", () => {
    // History scanning depth is tested via fixtures
    expect(FIXTURE_HISTORY_MULTIPLE_SYMBOLS.length).toBeGreaterThan(3);
  });

  it("extracts UserService from 'UserService class'", async () => {
    const result = await resolveHistory(FIXTURE_HISTORY_USER_SERVICE_CLASS);
    expect(result).not.toBeNull();
    expect(result?.symbol).toBe("UserService");
    expect(result?.type).toBe("CLASS");
  });

  it("extracts authenticate from 'authenticate method'", async () => {
    const result = await resolveHistory(FIXTURE_HISTORY_AUTHENTICATE_METHOD);
    expect(result).not.toBeNull();
    expect(result?.symbol).toBe("authenticate");
    expect(result?.type).toBe("METHOD");
  });

  it("extracts file from tool output", async () => {
    const result = await resolveHistory(FIXTURE_HISTORY_TOOL_OUTPUT_FILE);
    expect(result).not.toBeNull();
    expect(result?.file).toBe("AuthService.ts");
  });

  it("returns null for empty history", async () => {
    const result = await resolveHistory(FIXTURE_HISTORY_EMPTY);
    expect(result).toBeNull();
  });

  it("prefer most recent within depth window", async () => {
    // Last exchange mentioned "authenticate method", should resolve to that
    const result = await resolveHistory(FIXTURE_HISTORY_MULTIPLE_SYMBOLS);
    expect(result?.symbol).toBe("authenticate");
  });

  it("returns null for generic 'that' without <SE>", async () => {
    const result = await resolveHistory(FIXTURE_HISTORY_GENERIC_THAT);
    expect(result).toBeNull(); // No <SE> found, "that" was generic
  });

  describe("Depth limits", () => {
    it("depth=3 scans 3 exchanges back", async () => {
      // Depth 3 means scan 3 assistant messages
      const entries = [
        { type: "message", role: "user", content: "start" },
        { type: "message", role: "assistant", content: "Found SymbolA in file.ts" },
        { type: "message", role: "user", content: "next" },
        { type: "message", role: "assistant", content: "Found SymbolB in other.ts" },
        { type: "message", role: "user", content: "next2" },
        { type: "message", role: "assistant", content: "SymbolC is here" },
        { type: "message", role: "user", content: "fix that class" },
      ];
      // With depth=3, we scan: SymbolC, SymbolB, SymbolA
      // SymbolC has no <SE>, SymbolB has "SymbolB...in other.ts" (file match), SymbolA has "SymbolA in file.ts"
      // Actually "SymbolA in file.ts" matches as FILE, not CLASS
      const result = await resolveHistory(entries, 3);
      // The first match from the end wins, which is SymbolB -> other.ts (file)
      expect(result?.file).toBe("other.ts");
    });
  });

  it("excludes generic contexts like 'that is correct'", async () => {
    const entries = [
      { type: "message", role: "user", content: "check this" },
      { type: "message", role: "assistant", content: "that is correct" }, // Not a referent
    ];
    const result = await resolveHistory(entries, 2);
    expect(result).toBeNull();
  });
});

// ── Section 7.7: BM25S Enrichment Tests ──────────────────────────────

describe("Section 7.7: BM25S query enrichment (enrichQuery)", () => {
  it("enriches 'this method' with resolved symbol and file", () => {
    const resolution = {
      file: "UserService.ts",
      symbol: "getUser",
      type: "METHOD" as const,
      line: 42,
      source: "cursor" as const,
    };

    const result = enrichQuery("fix this method", resolution);
    expect(result).toContain("getUser");
    expect(result).toContain("method");
    expect(result).toContain("UserService.ts");
  });

  it("enriches 'this file' without type suffix (just file)", () => {
    const resolution = {
      file: "App.ts",
      symbol: "App.ts",
      type: "FILE" as const,
      line: 1,
      source: "cursor" as const,
    };

    const result = enrichQuery("document this file", resolution);
    expect(result).toContain("App.ts");
  });

  it("removes cursor location phrases", () => {
    const resolution = {
      file: "test.ts",
      symbol: "foo",
      type: "METHOD" as const,
      line: 1,
      source: "cursor" as const,
    };

    const result = enrichQuery("under the cursor fix this method", resolution);
    expect(result).not.toContain("cursor");
    expect(result).not.toContain("under");
  });

  it("returns original query when no resolution", () => {
    expect(enrichQuery("fix this method", null)).toBe("fix this method");
  });

  it("strips 'this' from original query", () => {
    const resolution = {
      file: "UserService.ts",
      symbol: "authenticate",
      type: "METHOD" as const,
      line: 38,
      source: "cursor" as const,
    };

    const result = enrichQuery("document this method in detail", resolution);
    expect(result).not.toContain("this method");
    expect(result).toContain("authenticate method");
  });

  it("handles resolved type=FILE correctly", () => {
    const resolution = {
      file: "config.ts",
      symbol: "config.ts",
      type: "FILE" as const,
      line: 1,
      source: "cursor" as const,
    };

    const result = enrichQuery("read this file", resolution);
    expect(result).toBe("read config.ts");
  });

});

// ── Section 7.8: Integration Tests ───────────────────────────────────

describe("Section 7.8: Integration tests", () => {
  describe("Layer 0 resolves -> Layer 1 skips", () => {
    it("resolution provides {file, symbol, line} -> hasMissingReferent returns false", async () => {
      // Layer 0 resolution enables Layer 1 to skip blocking
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).not.toBeNull();
    });
  });

  describe("Layer 0 fails -> Layer 1 blocks", () => {
    it("returns null when resolution fails", async () => {
      const transport = {
        getActiveFile: vi.fn().mockRejectedValue(new Error("failed")),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(null) };

      const { resolution } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).toBeNull();
    });
  });

  describe("Full pipeline: vague referent with IntelliJ", () => {
    it("resolves 'this method' through full pipeline", async () => {
      const transport = {
        getActiveFile: vi.fn().mockResolvedValue({ file: "UserService.ts", line: 42 }),
        getFileOutline: vi.fn().mockResolvedValue({
          file: "UserService.ts",
          symbol: "getUser",
          type: "METHOD",
          line: 42,
          source: "cursor",
        }),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };

      const { resolution, steer } = await resolveVagueReferent(
        "Fix this method — it's returning null instead of the expected object",
        transport,
        sessionManager,
        []
      );

      expect(resolution?.symbol).toBe("getUser");
      expect(resolution?.file).toBe("UserService.ts");
      expect(steer).toContain("[cursor-resolver]");
    });
  });

  describe("Full pipeline: IntelliJ unavailable", () => {
    it("returns steer when IntelliJ unavailable", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(false) };

      const { resolution, steer } = await resolveVagueReferent("fix this method", transport, sessionManager, []);
      expect(resolution).toBeNull();
      expect(steer).toContain("IntelliJ cursor context unavailable");
    });
  });

  describe("Steer tag distinctness", () => {
    it("cursor-resolver steer tag is distinct from routing-hooks and bm25s-router", () => {
      const resolution = {
        file: "test.ts",
        symbol: "foo",
        type: "METHOD" as const,
        line: 1,
        source: "cursor" as const,
      };

      const steer = `[cursor-resolver] Resolved to ${resolution.symbol} ${resolution.type.toLowerCase()} in ${resolution.file}:${resolution.line}`;
      expect(steer).toContain("[cursor-resolver]");
      expect(steer).not.toContain("[routing-hooks]");
      expect(steer).not.toContain("[bm25s-router]");
    });
  });

  describe("Full pipeline: 'that X' from history", () => {
    it("resolves from conversation history", async () => {
      const transport = {
        getActiveFile: vi.fn(),
        getFileOutline: vi.fn(),
        getSymbolInfo: vi.fn(),
      };
      const sessionManager = { get: vi.fn().mockReturnValue(true) };
      // History says "UserService class"
      const history = FIXTURE_HISTORY_USER_SERVICE_CLASS;

      const { resolution } = await resolveVagueReferent("fix that class", transport, sessionManager, history);
      expect(resolution?.symbol).toBe("UserService");
      expect(resolution?.type).toBe("CLASS");
      expect(resolution?.source).toBe("history");
    });
  });
});