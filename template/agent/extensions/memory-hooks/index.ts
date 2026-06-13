/**
 * memory-hooks - Persist extension state, steer on session boundaries.
 *
 * Stripped of decision detection, periodic save prompts, and memory-status tool.
 * AGENTS.md "When to save (mandatory)" checklist is the authoritative save trigger.
 *
 * Extension responsibilities:
 * - before_agent_start: inject session entry count (~100 B context hint)
 * - session_before_compact: persist state only (pi-vcc handles compaction)
 * - session_before_switch: steer LLM to call mem_session_summary
 * - session_shutdown: steer LLM to call mem_session_summary
 * - memory-checkpoint tool: manual save trigger
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const SWITCH_PROMPT = [
  "[memory-hooks] Session switching. Call `mem_session_summary` to",
  "persist current Goal/Discoveries/Accomplished/Next Steps before",
  "context is lost.",
].join(" ");

const SHUTDOWN_PROMPT = [
  "[memory-hooks] Session shutting down. Call `mem_session_summary`",
  "now if not already done.",
].join(" ");

const CHECKPOINT_PROMPT = [
  "[memory-hooks] Manual checkpoint requested. Consolidate any",
  "unsaved decisions via `mem_save`, then verify with `mem_search`.",
].join(" ");

interface MemoryState {
  totalPromptsEmitted: number;
}

export default function memoryHooks(pi: ExtensionAPI) {
  let state: MemoryState = { totalPromptsEmitted: 0 };

  function restoreState(ctx: {
    sessionManager: {
      getEntries(): Array<{
        type: string;
        customType?: string;
        data?: unknown;
      }>;
    };
  }) {
    for (const entry of ctx.sessionManager.getEntries()) {
      if (
        entry.type === "custom" &&
        entry.customType === "memory-hooks-state"
      ) {
        const saved = entry.data as Partial<MemoryState>;
        if (saved) state = { ...state, ...saved };
      }
    }
  }

  function persistState() {
    pi.appendEntry("memory-hooks-state", state);
  }

  // ── Before Agent Start ────────────────────────────────────────
  pi.on("before_agent_start", async (event, ctx) => {
    restoreState(ctx);

    const sessionEntries = ctx.sessionManager.getEntries().length;
    if (sessionEntries > 10) {
      return {
        systemPrompt:
          event.systemPrompt +
          [
            "",
            "## Memory Context",
            `Session has ${sessionEntries} entries. ${state.totalPromptsEmitted} save-prompts emitted by hook so far (count of prompts, not confirmed saves).`,
          ].join("\n"),
      };
    }
  });

  // ── Before Compaction ─────────────────────────────────────────
  // Persist state only — no LLM steer. pi-vcc handles compaction.
  // AGENTS.md rules are always in system prompt, so the LLM doesn't
  // need a reminder.
  pi.on("session_before_compact", async () => {
    persistState();
  });

  // ── Before Session Switch ─────────────────────────────────────
  pi.on("session_before_switch", async () => {
    persistState();
    pi.sendMessage(
      {
        customType: "memory-pre-switch",
        content: SWITCH_PROMPT,
        display: "hidden",
      },
      { deliverAs: "steer" }
    );
  });

  // ── Session Shutdown ──────────────────────────────────────────
  pi.on("session_shutdown", async () => {
    persistState();
    if (state.totalPromptsEmitted > 0) {
      pi.sendMessage(
        {
          customType: "memory-shutdown",
          content: SHUTDOWN_PROMPT,
          display: "hidden",
        },
        { deliverAs: "steer" }
      );
    }
  });

  // ── Register Tool: memory-checkpoint ──────────────────────────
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

      persistState();

      pi.sendMessage(
        {
          customType: "memory-checkpoint-trigger",
          content: `${CHECKPOINT_PROMPT} (reason: ${reason})`,
          display: "hidden",
        },
        { deliverAs: "steer" }
      );

      state.totalPromptsEmitted += 1;
      persistState();

      return {
        content: [
          {
            type: "text",
            text: [
              "Memory checkpoint triggered",
              `Reason: ${reason}`,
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
          totalPromptsEmitted: state.totalPromptsEmitted,
        },
      };
    },
  });
}