/**
 * routing-hooks - Block bad bash patterns, enforce read-before-edit, gate AGENTS.md edits.
 *
 * Stripped of AgentBridge tracking and compaction recovery.
 * AgentBridge routing is now handled by agentbridge-router extension.
 * AGENTS.md (~2.7 KB) is small enough to be the source of truth after compaction.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

const BASH_BLOCK: Array<{
  id: string;
  re: RegExp;
  steer: string;
  escalateAfter?: number;
}> = [
  {
    id: "grep",
    re: /^\s*grep\b|\|\s*grep\b/,
    steer: "grep -> rg inside ctx_execute. Sandboxed output; supports --json.",
  },
  {
    id: "find",
    re: /^\s*find\b/,
    steer: "find -> fd --exec-batch + jq inside ctx_execute.",
  },
  {
    id: "cat",
    re: /^\s*cat\s+\S/,
    steer: "cat -> read tool (edit target) or ctx_execute_file (analysis).",
  },
  {
    id: "head",
    re: /^\s*head\b/,
    steer: "head -> read with offset/limit, or ctx_execute_file.",
  },
  {
    id: "tail",
    re: /^\s*tail\b/,
    steer: "tail -> ctx_execute_file .split('\\n').slice(-N).join('\\n').",
  },
  {
    id: "ls",
    re: /^\s*ls(\s*$|\s+[^-])/,
    steer: "ls -> lsd --json inside ctx_execute.",
  },
  {
    id: "curl",
    re: /^\s*curl\b/,
    steer: "curl -> xh --json inside ctx_execute, or ctx_fetch_and_index for docs.",
  },
  {
    id: "ps",
    re: /^\s*ps\b/,
    steer: "ps -> procs --json inside ctx_execute.",
  },
  {
    id: "du",
    re: /^\s*du\b/,
    steer: "du -> dust --json inside ctx_execute.",
  },
  {
    id: "mv-src",
    re: /^\s*mv\b/,
    steer:
      "mv (source file) -> agentbridge({tool:'refactor', " +
      "args:'{\"action\":\"move\",\"file\":\"...\",\"target\":\"...\"}'}) " +
      "for atomic move-class across packages.",
    escalateAfter: 1,
  },
  {
    id: "sed-src",
    re: /^\s*sed\b.*-i/,
    steer:
      "sed -i (source file) -> agentbridge({tool:'refactor', " +
      "args:'{\"action\":\"rename\",\"file\":\"...\",\"line\":1,\"column\":1,\"newName\":\"...\"}'}) " +
      "for atomic rename across all references.",
    escalateAfter: 1,
  },
];

function stripQuoted(cmd: string): string {
  return cmd
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''");
}

export default function routingHooks(pi: ExtensionAPI) {
  const readPaths = new Set<string>();
  const hintCounts = new Map<string, number>();

  pi.on("tool_result", (event) => {
    // Track read paths for read-before-edit enforcement
    if (event.toolName === "read") {
      const p = (event.input as any).path as string | undefined;
      if (p) readPaths.add(p);
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command ?? "";
      const stripped = stripQuoted(cmd);
      for (const rule of BASH_BLOCK) {
        if (rule.re.test(stripped)) {
          const count = (hintCounts.get(rule.id) ?? 0) + 1;
          hintCounts.set(rule.id, count);
          if (count > (rule.escalateAfter ?? 0)) {
            return {
              block: true,
              reason: `[routing-hooks] ${rule.steer} (blocked after ${count} hints)`,
            };
          }
          // First N times: hint via steer, don't block
          pi.sendMessage(
            {
              customType: "routing-hint",
              content: `[routing-hooks] ${rule.steer}`,
              display: "hidden",
            },
            { deliverAs: "steer" }
          );
          return;
        }
      }
    }

    if (isToolCallEventType("edit", event)) {
      const path = (event.input as any).path as string | undefined;
      if (path && !readPaths.has(path)) {
        return {
          block: true,
          reason:
            `[routing-hooks] edit requires prior read of ${path} ` +
            `this session. Call read("${path}") first -- edit needs exact byte match.`,
        };
      }
    }

    if (event.toolName === "edit" || event.toolName === "write") {
      const path = ((event.input as any).path as string) ?? "";
      if (
        /(^|\/)AGENTS\.md$/.test(path) &&
        !/templates\/AGENTS\.md$/.test(path)
      ) {
        const entries = ctx.sessionManager.getEntries();
        const lastUser = [...entries]
          .reverse()
          .find((e: any) => e.type === "message" && e.role === "user");
        const userText: string = (lastUser as any)?.content ?? "";
        const authorized =
          /\b(add|put|write|update|edit)\b.{0,50}\bAGENTS\.md\b/i.test(
            userText
          );
        if (!authorized) {
          return {
            block: true,
            reason:
              "[routing-hooks] AGENTS.md edits require explicit user instruction. " +
              "Save to engram instead.",
          };
        }
      }
    }
  });
}