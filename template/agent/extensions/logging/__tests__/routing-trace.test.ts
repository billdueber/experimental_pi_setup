/**
 * Unit tests for routing-trace.ts — tool choice chain capture module.
 */

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import * as os from "node:os";

import {
  _reset,
  _flush,
  startChain,
  emitStep,
  closeChain,
  abortChain,
  getActiveChainId,
  getActiveSessionId,
  getTodayLogSize,
} from "../routing-trace";

const LOG_DIR = path.join(os.homedir(), ".pi", "agent", "logs");

// ── Helpers ──────────────────────────────────────────────────────

async function readChainsFromLog(): Promise<any[]> {
  await _flush();
  const files = fs
    .readdirSync(LOG_DIR)
    .filter((f) => f.startsWith("routing-chains-"))
    .sort();
  const chains: any[] = [];
  for (const f of files) {
    const content = fs.readFileSync(path.join(LOG_DIR, f), "utf-8");
    for (const line of content.trim().split("\n")) {
      if (line) chains.push(JSON.parse(line));
    }
  }
  return chains;
}

async function deleteLogFiles(): Promise<void> {
  await _flush();
  const files = fs.readdirSync(LOG_DIR).filter((f) => f.startsWith("routing-chains-"));
  for (const f of files) {
    try { fs.unlinkSync(path.join(LOG_DIR, f)); } catch { /* ignore */ }
  }
}

// ── Tests ────────────────────────────────────────────────────────

describe("routing-trace", () => {
  beforeEach(() => {
    _reset();
  });

  afterEach(async () => {
    await deleteLogFiles();
    _reset();
  });

  // ── Basic chain lifecycle ──────────────────────────────────────

  describe("chain lifecycle", () => {
    it("startChain returns a UUID and sets active chain", () => {
      const cid = startChain({ phase: "explore" });
      expect(cid).toBeTruthy();
      expect(typeof cid).toBe("string");
      expect(cid.length).toBeGreaterThan(20);
      expect(getActiveChainId()).toBe(cid);
    });

    it("startChain without parent writes nothing until closeChain", async () => {
      startChain();
      const chains = await readChainsFromLog();
      expect(chains.length).toBe(0);
    });

    it("write one chain and verify it persists", async () => {
      startChain({ phase: "implement" });
      emitStep({ type: "REQUESTED_TOOL", tool_name: "read" });
      closeChain("read", true);
      await _flush();

      const files = fs.readdirSync(LOG_DIR).filter((f) => f.startsWith("routing-chains-"));
      expect(files.length).toBeGreaterThanOrEqual(1);
      if (files.length > 0) {
        const content = fs.readFileSync(path.join(LOG_DIR, files[0]), "utf-8").trim();
        expect(content.length).toBeGreaterThan(0);
        const parsed = JSON.parse(content.split("\n")[0]);
        expect(parsed.eventual_tool).toBe("read");
      }
    });

    it("emitStep appends to active chain's steps", async () => {
      startChain({ phase: "implement" });
      emitStep({ type: "REQUESTED_TOOL", tool_name: "read" });
      emitStep({ type: "SAFETY_GATE", action: "allow" });
      closeChain("read", true);

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(1);

      const c = chains[0];
      expect(c.steps).toHaveLength(2);
      expect(c.steps[0].type).toBe("REQUESTED_TOOL");
      expect(c.steps[0].tool_name).toBe("read");
      expect(c.steps[1].type).toBe("SAFETY_GATE");
      expect(c.steps[1].action).toBe("allow");
    });

    it("closeChain sets eventual_tool, success, duration_ms", async () => {
      startChain();
      const before = Date.now();
      closeChain("find_references", true);
      const after = Date.now();

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(1);
      const c = chains[0];

      expect(c.eventual_tool).toBe("find_references");
      expect(c.eventual_success).toBe(true);
      expect(c.duration_ms).toBeGreaterThanOrEqual(0);
      expect(c.duration_ms).toBeLessThanOrEqual(after - before + 10);
      // no emitStep, so total_steps = 0
      expect(c.total_steps).toBe(0);
    });

    it("abortChain flushes without eventual_tool", async () => {
      startChain();
      abortChain();

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(1);
      const c = chains[0];
      expect(c.eventual_tool).toBeNull();
      expect(c.eventual_success).toBeNull();
    });

    it("closeChain resets active chain to null", () => {
      startChain();
      closeChain("bash", true);
      expect(getActiveChainId()).toBeNull();
    });

    it("abortChain resets active chain to null", () => {
      startChain();
      abortChain();
      expect(getActiveChainId()).toBeNull();
    });

    it("emitStep is no-op when no active chain", () => {
      emitStep({ type: "REQUESTED_TOOL", tool_name: "read" });
      expect(getActiveChainId()).toBeNull();
    });
  });

  // ── Chain fields ──────────────────────────────────────────────

  describe("chain fields", () => {
    it("stores phase from opts", async () => {
      startChain({ phase: "explore" });
      closeChain("search_symbols", true);

      const c = (await readChainsFromLog())[0];
      expect(c.phase).toBe("explore");
    });

    it("truncates user_intent to 200 chars", async () => {
      startChain({ user_intent: "x".repeat(500) });
      closeChain("bash", true);

      const c = (await readChainsFromLog())[0];
      expect(c.user_intent.length).toBe(200);
    });

    it("stores parent_chain_id on redirect", async () => {
      const firstId = startChain();
      closeChain(null, false);
      startChain({ parent_chain_id: firstId });
      closeChain("read", true);

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(2);

      const child = chains.find((c) => c.chain_id !== firstId)!;
      expect(child.parent_chain_id).toBe(firstId);
    });

    it("computes redirect_count from steps", async () => {
      startChain();
      emitStep({ type: "REDIRECT", from_tool: "bash", to_tool: null });
      emitStep({ type: "REDIRECT", from_tool: "grep", to_tool: null });
      closeChain(null, false);

      const c = (await readChainsFromLog())[0];
      expect(c.redirect_count).toBe(2);
    });

    it("stores session_id when provided", async () => {
      startChain({ session_id: "test-session-123" });
      closeChain("bash", true);

      const c = (await readChainsFromLog())[0];
      expect(c.session_id).toBe("test-session-123");
    });

    it("getActiveSessionId returns current session_id", () => {
      startChain({ session_id: "session-active" });
      expect(getActiveSessionId()).toBe("session-active");
    });
  });

  // ── Multiple chains ───────────────────────────────────────────

  describe("multiple chains", () => {
    it("handles sequential chains without cross-contamination", async () => {
      startChain({ phase: "explore" });
      emitStep({ type: "REQUESTED_TOOL", tool_name: "grep" });
      closeChain(null, false);

      startChain({ phase: "implement" });
      emitStep({ type: "REQUESTED_TOOL", tool_name: "edit" });
      closeChain("edit", true);

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(2);
      expect(chains[0].phase).toBe("explore");
      expect(chains[0].eventual_tool).toBeNull();
      expect(chains[1].phase).toBe("implement");
      expect(chains[1].eventual_tool).toBe("edit");
    });

    it("produces unique chain_ids", async () => {
      const ids = new Set<string>();
      for (let i = 0; i < 10; i++) {
        ids.add(startChain());
        closeChain(`tool-${i}`, true);
      }
      expect(ids.size).toBe(10);
    });
  });

  // ── JSONL format ──────────────────────────────────────────────

  describe("JSONL output", () => {
    it("writes one JSON line per chain", async () => {
      for (let i = 0; i < 3; i++) {
        startChain();
        closeChain(`tool-${i}`, true);
      }

      const chains = await readChainsFromLog();
      expect(chains).toHaveLength(3);
    });

    it("each line is valid JSON with correct keys", async () => {
      startChain({ phase: "decide" });
      emitStep({ type: "REQUESTED_TOOL", tool_name: "get_call_hierarchy" });
      closeChain("get_call_hierarchy", true);

      const c = (await readChainsFromLog())[0];
      expect(c).toHaveProperty("chain_id");
      expect(c).toHaveProperty("parent_chain_id");
      expect(c).toHaveProperty("root_chain_id");
      expect(c).toHaveProperty("steps");
      expect(c).toHaveProperty("eventual_tool");
      expect(c).toHaveProperty("duration_ms");
      expect(c).toHaveProperty("timestamp");
      expect(c).not.toHaveProperty("start_time");
    });
  });

  // ── Edge cases ────────────────────────────────────────────────

  describe("edge cases", () => {
    it("no-op on closeChain when no active chain", async () => {
      closeChain("bash", true);
      expect(await readChainsFromLog()).toHaveLength(0);
    });

    it("no-op on abortChain when no active chain", async () => {
      abortChain();
      expect(await readChainsFromLog()).toHaveLength(0);
    });

    it("getTodayLogSize returns 0 when no logs exist", async () => {
      await deleteLogFiles();
      expect(getTodayLogSize()).toBe(0);
    });
  });
});