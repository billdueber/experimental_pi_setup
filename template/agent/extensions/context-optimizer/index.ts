import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ── Thresholds (from skill: Performance Targets) ──────────────────────
const WARN_PCT = 0.60;        // 60% → inject optimization guidance
const COMPACT_PCT = 0.70;     // 70% → trigger proactive compaction
const MASK_LENGTH = 2000;     // chars: mask verbose outputs above this
const DEBUG_WINDOW = 3;       // turns to look back for error state

// ── State ────────────────────────────────────────────────────────────
interface ObsRecord {
  turn: number;
  toolName: string;
  toolCallId: string;
  summary: string;
  stored: boolean;
}
const state = {
  turn: 0,
  debugMode: false,
  lastCompactTurn: 0,
  maskedRefs: new Map<string, ObsRecord>(),
  boomerangToolReady: false,
  subagentsAvailable: false,
};

// ── Helpers ──────────────────────────────────────────────────────────

/** Extract a concise key-from output — first 3 meaningful lines. */
function pickKey(raw: string | { type: string; text?: string }[]): string {
  const text = Array.isArray(raw)
    ? raw.map((c) => (c.type === "text" ? c.text ?? "" : "")).join("\n")
    : String(raw ?? "");
  const lines = text
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 20 && !/^─|=|┌|└|├|│/.test(l));
  return lines.slice(0, 3).join("; ").slice(0, 300);
}

/** Check if the last N turns had tool errors. */
function detectDebugging(entries: any[]): boolean {
  let count = 0;
  for (let i = entries.length - 1; i >= 0 && count < DEBUG_WINDOW; i--) {
    const e = entries[i];
    if (e.type === "message" && e.message?.role === "tool") {
      count++;
      if ((e.message as any).isError) return true;
    }
    if (e.type === "compaction") break; // don't cross compaction boundary
  }
  return false;
}

/** Rough estimate of context tokens from session entries. */
function estimateContextPct(
  entries: any[],
  windowSize: number
): number {
  const TARGET_TOKENS = windowSize; // use model window as reference
  let chars = 0;
  for (const e of entries) {
    if (e.type !== "message") continue;
    const c = e.message?.content;
    if (typeof c === "string") chars += c.length;
    else if (Array.isArray(c))
      chars += c.reduce(
        (s: number, p: any) => s + (p.text?.length ?? JSON.stringify(p).length),
        0
      );
  }
  const est = chars / 4; // rough char→token
  return est / TARGET_TOKENS;
}

// ── Extension ────────────────────────────────────────────────────────

export default function contextOptimizer(pi: ExtensionAPI) {
  // ── Detect available partner packages ───────────────────────────────

  pi.on("resources_discover", () => {
    const tools = pi.getAllTools?.() ?? [];
    state.boomerangToolReady = tools.some((t) => t.name === "boomerang");
    state.subagentsAvailable = tools.some((t) => t.name === "subagent");
  });

  // ── Turn tracking ───────────────────────────────────────────────────

  pi.on("turn_start", () => {
    state.turn++;
  });

  pi.on("turn_end", (event, ctx) => {
    // Re-evaluate debug mode
    const entries = ctx.sessionManager.getEntries();
    state.debugMode = detectDebugging(entries);

    // Estimate context utilization and react
    const usage = ctx.getContextUsage();
    const tokens = usage?.tokens;
    const windowSize = usage?.total ?? 128_000;
    const pct = tokens ? tokens / windowSize : estimateContextPct(entries, windowSize);

    if (pct >= COMPACT_PCT && state.turn - state.lastCompactTurn >= 3) {
      state.lastCompactTurn = state.turn;
      ctx.compact({
        customInstructions:
          "Preserve: session goal, user preferences, unresolved blockers, " +
          "active debugging context, file changes, and next steps. " +
          "Compress tool outputs and resolved exploration first.",
        onComplete: () => {
          ctx.ui.notify?.("ctx-opt: proactive compaction triggered at ~70%", "info");
        },
      });
    }
  });

  // ── Observation masking ─────────────────────────────────────────────

  pi.on("tool_result", (event) => {
    if (event.isError) return; // never mask errors (Gotcha #4)

    const raw = event.content;
    const text = Array.isArray(raw)
      ? raw.map((c: any) => (c.type === "text" ? c.text ?? "" : "")).join("\n")
      : String(raw ?? "");

    if (text.length < MASK_LENGTH) return; // not verbose enough

    const toolCallId = event.toolCallId;
    const turn = state.turn;
    const key = pickKey(raw);

    // Store full content for retrieval
    pi.appendEntry("ctx-opt-masked", {
      toolCallId,
      turn,
      toolName: event.toolName,
      content: text,
      key,
    });

    const rec: ObsRecord = {
      turn,
      toolName: event.toolName,
      toolCallId,
      summary: key,
      stored: true,
    };
    state.maskedRefs.set(toolCallId, rec);

    // Replace verbose output with compact reference
    return {
      content: [
        {
          type: "text",
          text: `[Obs:${toolCallId.slice(0, 8)} elided. Key: ${key.slice(0, 200)}. Full content retrievable via session history.]`,
        },
      ],
      details: event.details,
      isError: event.isError,
    };
  });

  // ── KV-cache / optimization guidance injection ──────────────────────

  pi.on("before_agent_start", (event, ctx) => {
    const entries = ctx.sessionManager.getEntries();
    const usage = ctx.getContextUsage();
    const tokens = usage?.tokens;
    const windowSize = usage?.total ?? 128_000;
    const pct = tokens ? tokens / windowSize : estimateContextPct(entries, windowSize);

    // Determine what optimizations are relevant
    const lines: string[] = [];

    if (pct >= COMPACT_PCT) {
      lines.push(
        "Context utilization is ~70%+. Prioritize essential work. Consider breaking the task into smaller independent sub-tasks that can run in isolated contexts."
      );
      if (state.boomerangToolReady) {
        lines.push(
          "Use boomerang({task: '...'}) to execute self-contained tasks in isolation — they compile a summary and return, keeping the main context lean."
        );
      }
      if (state.subagentsAvailable) {
        lines.push(
          "Use subagent({agent:'...', task:'...'}) to delegate subtasks to agents with clean, focused contexts."
        );
      }
    }

    if (pct >= WARN_PCT && pct < COMPACT_PCT) {
      lines.push(
        "Context utilization is ~60%. Prefer concise tool outputs over verbatim dumps. Use `head -30` or `grep` filtering instead of raw reads where the key data suffices."
      );
    }

    // KV-cache stability guidance (unconditional — always relevant)
    if (state.turn > 5) {
      lines.push(
        "Keep prompts KV-cache friendly: stable content (system prompt, tool defs) belongs first; dynamic content (queries, results) belongs last. Avoid injecting timestamps or session IDs into the system prompt prefix."
      );
    }

    if (lines.length === 0) return;

    return {
      systemPrompt:
        event.systemPrompt +
        "\n\n---\n**Context Optimization Notes:**\n" +
        lines.map((l) => `- ${l}`).join("\n"),
    };
  });

  // ── Mask cleanup on aged observations (re-scan at turn start) ────
  // We hook `context` to strip old masked observations that were already
  // replaced but may have been re-loaded from session.

  pi.on("context", (event) => {
    const msgs = event.messages;
    if (msgs.length < 3) return;

    let changed = false;
    const result = msgs.map((m) => {
      if (m.role !== "tool") return m;
      // If this is a verbose tool result that should have been masked
      // but slipped through (e.g., from session reload), mask it now.
      const content = m.content;
      const text = Array.isArray(content)
        ? content.map((c: any) => (c.type === "text" ? c.text ?? "" : "")).join("\n")
        : String(content ?? "");
      if (text.length < MASK_LENGTH) return m;
      // Check if it's already masked
      if (text.startsWith("[Obs:")) return m;

      const key = pickKey(content);
      changed = true;
      return {
        ...m,
        content: [
          {
            type: "text",
            text: `[Obs:post-hoc elided. Key: ${key.slice(0, 200)}]`,
          },
        ],
      };
    });

    if (changed) return { messages: result };
  });
}