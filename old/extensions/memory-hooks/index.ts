/**
 * memory-hooks - Automatic memory management for pi sessions
 *
 * Hooks into pi lifecycle events to:
 * - Inject memory context on session start (before_agent_start)
 * - Detect decisions and prompt LLM to save them (message_end)
 * - Persist state before compaction (session_before_compact)
 * - Consolidate memory before session switch (session_before_switch)
 * - Final save on shutdown (session_shutdown)
 *
 * Architecture: Extensions cannot call MCP tools directly.
 * This extension prompts the LLM (via pi.sendMessage) to use
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const STEER_INTERVAL = 5; // steer LLM to save every N assistant messages
const MAX_ENTRIES_PER_TYPE = 5; // keep only N most recent entries per customType
const ENTRY_TYPES_TO_CLEANUP = ["memory-hooks-state", "memory-consolidation", "memory-checkpoint"];
// Decision heuristics. Kept narrow to avoid steer storms; the agent's
// own judgement (per AGENTS.md) is the primary save trigger.
const DECISION_PATTERNS = [
  /\b(?:decided|chose|selected|confirmed|approved|rejected)\s+(?:to\s+)?(.{10,120})/i,
  /\b(?:switching to|replacing|migrating to)\s+(\w[\w/.-]{2,40})/i,
];

const SAVE_PROMPT_TEXT = [
  "[memory-hooks] Decisions or discoveries detected since last prompt.",
  "If anything noteworthy happened this turn (bugfix, decision, pattern,",
  "discovery, config change, user preference), call `mem_save` now per",
  "AGENTS.md \u00a7Memory. Otherwise ignore this cue.",
].join(" ");

const SWITCH_PROMPT_TEXT = [
  "[memory-hooks] Session switching. Call `mem_session_summary` to",
  "persist current Goal/Discoveries/Accomplished/Next Steps before",
  "context is lost.",
].join(" ");

const CHECKPOINT_PROMPT_TEXT = [
  "[memory-hooks] Manual checkpoint requested. Consolidate any",
  "unsaved decisions via `mem_save`, then verify with `mem_search`.",
].join(" ");

interface MemoryState {
  lastSavePromptTurn: number;
  pendingDecisionCount: number;
  lastConsolidationTime: number;
  totalPromptsEmitted: number;
}

export default function memoryHooks(pi: ExtensionAPI) {
  let turnCount = 0;
  let state: MemoryState = {
    lastSavePromptTurn: 0,
    pendingDecisionCount: 0,
    lastConsolidationTime: 0,
    totalPromptsEmitted: 0,
  };

  function restoreState(ctx: { sessionManager: { getEntries(): Array<{ type: string; customType?: string; data?: unknown }> } }) {
    for (const entry of ctx.sessionManager.getEntries()) {
      if (entry.type === "custom" && entry.customType === "memory-hooks-state") {
        const saved = entry.data as Partial<MemoryState>;
        if (saved) {
          state = { ...state, ...saved };
        }
      }
    }
  }

  // Clean up old entries to prevent unbounded growth in session JSONL.
  // Keeps only the most recent MAX_ENTRIES_PER_TYPE entries per customType.
  function cleanupOldEntries(ctx: { sessionManager: { getEntries(): Array<{ type: string; customType?: string; id: string }> } }) {
    const entries = ctx.sessionManager.getEntries();
    for (const typeName of ENTRY_TYPES_TO_CLEANUP) {
      const matching = entries.filter(
        (e) => e.type === "custom" && e.customType === typeName
      );
      // Remove all but the last MAX_ENTRIES_PER_TYPE
      // (pi doesn't have a deleteEntry API, so we can't actually remove them,
      //  but we log a warning if accumulation is high)
      if (matching.length > MAX_ENTRIES_PER_TYPE * 2) {
        console.log(
          `[memory-hooks] Warning: ${matching.length} "${typeName}" entries accumulated. ` +
          `Consider running /pi-vcc to compact session.`
        );
      }
    }
  }

  function persistState() {
    pi.appendEntry("memory-hooks-state", state);
  }

  // ── Before Agent Start ────────────────────────────────────────
  // Inject memory context into the system prompt so the LLM has
  // prior session knowledge without the user asking for it.
  pi.on("before_agent_start", async (event, ctx) => {
    restoreState(ctx);
    cleanupOldEntries(ctx);
    turnCount = 0;

    // Prompt LLM to recall context from gentle-engram
    // The LLM will call mem_search if available
    const sessionEntries = ctx.sessionManager.getEntries().length;
    if (sessionEntries > 10) {
      return {
        systemPrompt: event.systemPrompt + [
          "",
          "## Memory Context",
          `Session has ${sessionEntries} entries. ${state.totalPromptsEmitted} save-prompts emitted by hook so far (count of prompts, not confirmed saves).`,
        ].join("\n"),
      };
    }
  });

  // ── Message End ───────────────────────────────────────────────
  // Detect decisions in assistant responses and periodically
  // prompt the LLM to save them via mem_save (gentle-engram).
  // Uses message_end which receives the full message content.
  pi.on("message_end", async (event, ctx) => {
    const msg = event.message;
    if (msg.role !== "assistant") return;

    turnCount++;

    // Check for decision patterns in message content
    const content = msg.content;
    if (typeof content !== "string") return;

    let foundDecision = false;
    for (const pattern of DECISION_PATTERNS) {
      if (pattern.test(content)) {
        foundDecision = true;
        break;
      }
    }

    if (foundDecision) {
      state.pendingDecisionCount++;
    }

    // Periodically steer LLM to save pending decisions
    if (
      state.pendingDecisionCount > 0 &&
      turnCount - state.lastSavePromptTurn >= STEER_INTERVAL
    ) {
      const decisionSummary = state.pendingDecisionCount === 1
        ? "1 decision detected"
        : `${state.pendingDecisionCount} decisions detected`;

      pi.sendMessage({
        customType: "memory-save-prompt",
        content: `${SAVE_PROMPT_TEXT} (${decisionSummary})`,
        display: "hidden",
      }, { deliverAs: "steer" });

      state.lastSavePromptTurn = turnCount;
      state.totalPromptsEmitted += 1;
      state.pendingDecisionCount = 0;
      persistState();
    }
  });

  // ── Before Compaction ─────────────────────────────────────────
  // pi-vcc handles the actual compaction algorithmically.
  // We just persist state and prompt LLM to consolidate memory.
  pi.on("session_before_compact", async (event, ctx) => {
    // Persist current state before compaction wipes context
    persistState();

    // Prompt LLM to consolidate memory before context is lost
    if (state.pendingDecisionCount > 0) {
      pi.sendMessage({
        customType: "memory-pre-compact",
        content: `[memory-hooks] Compaction starting with ${state.pendingDecisionCount} unsaved decisions. Use \`mem_save\` to persist them before context is lost.`,
        display: "hidden",
      }, { deliverAs: "steer" });
    }

    // Don't return compaction result — let pi-vcc handle it
    // Don't cancel — compaction should proceed
  });

  // ── Before Session Switch ─────────────────────────────────────
  // Consolidate memory before switching to another session.
  pi.on("session_before_switch", async (event, ctx) => {
    persistState();

    // Prompt LLM to consolidate
    pi.sendMessage({
      customType: "memory-pre-switch",
      content: SWITCH_PROMPT_TEXT,
      display: "hidden",
    }, { deliverAs: "steer" });

    state.lastConsolidationTime = Date.now();
    persistState();
  });

  // ── Session Shutdown ──────────────────────────────────────────
  // Final consolidation before exit. Since the session is ending,
  // persist everything we have.
  pi.on("session_shutdown", async (event, ctx) => {
    persistState();

    // Prompt LLM for final save — this may not execute if the
    // session is terminating immediately, but it's the best we can do
    if (state.pendingDecisionCount > 0 || state.totalPromptsEmitted > 0) {
      pi.sendMessage({
        customType: "memory-shutdown",
        content: `[memory-hooks] Session shutting down (${event.reason}). Call \`mem_session_summary\` now if not already done. (${state.totalPromptsEmitted} save-prompts emitted, ${state.pendingDecisionCount} pending heuristic decisions.)`,
        display: "hidden",
      }, { deliverAs: "steer" });
    }

    state.lastConsolidationTime = Date.now();
    persistState();
  });

  // ── Register Tool: memory-checkpoint ──────────────────────────
  // Manual checkpoint — prompts LLM to consolidate memory now.
  pi.registerTool({
    name: "memory-checkpoint",
    parameters: {
      type: "object",
      properties: {
        reason: {
          type: "string",
          description: "Why this checkpoint is being triggered",
        },
      },
      required: ["reason"],
    },
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const reason = (params as { reason: string }).reason;

      // Persist state
      persistState();

      // Steer LLM to consolidate
      pi.sendMessage({
        customType: "memory-checkpoint-trigger",
        content: `${CHECKPOINT_PROMPT_TEXT} (reason: ${reason})`,
        display: "hidden",
      }, { deliverAs: "steer" });

      const promptsEmitted = state.totalPromptsEmitted;
      state.pendingDecisionCount = 0;
      state.lastSavePromptTurn = turnCount;
      persistState();

      return {
        content: [
          {
            type: "text",
            text: [
              "Memory checkpoint triggered",
              `Reason: ${reason}`,
              `Save-prompts emitted this session: ${promptsEmitted}`,
              `Session entries: ${ctx.sessionManager.getEntries().length}`,
              "",
              "LLM has been prompted to consolidate memory.",
              "Call `mem_search` to verify the saves actually landed.",
            ].join("\n"),
          },
        ],
        details: {
          checkpointTime: Date.now(),
          reason,
          totalPromptsEmitted: promptsEmitted,
        },
      };
    },
  });

  // ── Register Tool: memory-status ──────────────────────────────
  // Check memory system status and pending state.
  pi.registerTool({
    name: "memory-status",
    parameters: {
      type: "object",
      properties: {},
    },
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      const entries = ctx.sessionManager.getEntries();
      const memoryEntries = entries.filter(
        (e) => e.type === "custom" &&
        ["memory-hooks-state", "memory-consolidation", "memory-checkpoint"].includes(e.customType ?? "")
      );
      const checkpoints = entries.filter(
        (e) => e.type === "custom" && e.customType === "memory-checkpoint"
      );

      return {
        content: [
          {
            type: "text",
            text: [
              "Memory System Status",
              "====================",
              `Session entries: ${entries.length}`,
              `Memory-related entries: ${memoryEntries.length}`,
              `Checkpoints: ${checkpoints.length}`,
              `Pending heuristic decisions: ${state.pendingDecisionCount}`,
              `Save-prompts emitted (not confirmed saves): ${state.totalPromptsEmitted}`,
              `Last save prompt turn: ${state.lastSavePromptTurn}`,
              `Last consolidation: ${state.lastConsolidationTime > 0 ? new Date(state.lastConsolidationTime).toISOString() : "never"}`,
              "",
              "Memory tools available:",
              "  gentle-engram: mem_save, mem_search, mem_context, mem_session_summary",
              "",
              "Recent checkpoints:",
              ...checkpoints.slice(-5).map((e) => {
                const data = e.data as { reason?: string; timestamp?: number };
                return `  - ${new Date(data.timestamp ?? 0).toISOString()}: ${data.reason ?? "unknown"}`;
              }),
            ].join("\n"),
          },
        ],
        details: {
          totalEntries: entries.length,
          memoryEntries: memoryEntries.length,
          checkpoints: checkpoints.length,
          pendingDecisions: state.pendingDecisionCount,
          totalPromptsEmitted: state.totalPromptsEmitted,
        },
      };
    },
  });
}
