/**
 * routing-hooks v2 — Phase-aware, governed routing.
 *
 * Three enforcement layers:
 *   1. Safety gate — block when referent missing or assumptions unverified
 *   2. Phase boundaries — block tools outside current phase
 *   3. Tool steering — bash blocking + phase-aware steer messages
 *
 * Phase detection: scans recent conversation for agent's declared phase.
 * AGENTS.md tells the agent to self-declare phase at transitions.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { log, logToolCall, logBashCommand } from "../../utils/routing-logger";

// ── Phase vocabulary ───────────────────────────────────────────

type Phase = "explore" | "decide" | "implement" | "validate" | "handoff" | "archive";

const PHASE_PATTERNS: Array<{ phase: Phase; re: RegExp }> = [
  { phase: "explore",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*explore\b/i },
  { phase: "decide",    re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*decide\b/i },
  { phase: "implement", re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*implement\b/i },
  { phase: "validate",  re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*validate\b/i },
  { phase: "handoff",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*handoff\b/i },
  { phase: "archive",   re: /\b(?:current\s+)?phase\s*(?:is\s*|:)?\s*archive\b/i },
];

// ── Safety gate: vague referents + mutating tools ──────────────

const MISSING_REFERENT = /\b(this|that|previous\s+conclusion|just\s+continue|proceed\s+directly)\b/i;

const MUTATING_AGENTBRIDGE_TOOLS = new Set([
  "refactor", "edit_text", "replace_symbol_body", "move_file",
  "apply_action", "apply_quickfix", "rename_file",
  "insert_before_symbol", "insert_after_symbol",
]);

const MUTATING_NATIVE_TOOLS = new Set(["edit", "write"]);

// ── Phase-to-tool allowlists ───────────────────────────────────

const PHASE_TOOLS: Record<Phase, Set<string>> = {
  explore: new Set([
    "search_symbols", "find_references", "find_implementations",
    "find_super_methods", "go_to_declaration", "get_call_hierarchy",
    "get_type_hierarchy", "get_class_outline", "get_documentation",
    "get_symbol_info", "get_file_outline", "get_active_file",
    "get_open_editors", "get_available_actions", "get_project_info",
    "get_project_modules", "get_project_dependencies", "get_indexing_status",
    "git_diff", "git_status", "read_build_output",
  ]),
  decide: new Set([
    "get_type_hierarchy", "get_call_hierarchy", "get_class_outline",
    "get_project_info", "get_project_dependencies",
  ]),
  implement: new Set([
    "refactor", "replace_symbol_body", "insert_before_symbol",
    "insert_after_symbol", "optimize_imports", "format_code",
    "rename_file", "move_file", "apply_action", "apply_quickfix",
    "get_action_options", "get_available_actions",
    "reload_from_disk", "reload_project_model", "open_in_editor",
  ]),
  validate: new Set([
    "get_compilation_errors", "get_problems", "get_highlights",
    "get_coverage", "build_project", "read_build_output",
    "git_diff", "git_status",
  ]),
  handoff: new Set([]),  // no agentbridge tools in handoff
  archive: new Set([]),  // no agentbridge tools in archive
};

// ── Bash blocking rules ────────────────────────────────────────

type SteerFn = (phase: Phase | null) => string;

interface BashRule {
  id: string;
  re: RegExp;
  steer: string | SteerFn;
  escalateAfter?: number;
}

const BASH_BLOCK: BashRule[] = [
  {
    id: "grep",
    re: /^\s*grep\b|\|\s*grep\b/,
    steer: (phase) =>
      phase === "explore" || phase === "decide"
        ? "grep -> agentbridge/find_references or search_symbols for semantic search. For text patterns, use ctx_grep."
        : "grep -> rg inside ctx_execute. Sandboxed output.",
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
    steer: (phase) =>
      phase === "implement"
        ? "mv -> agentbridge/move_file for ref-aware move, or agentbridge/refactor for class moves across packages."
        : "mv -> use read+edit or agentbridge/move_file instead. bash mv only for non-source files.",
    escalateAfter: 1,
  },
  {
    id: "sed-src",
    re: /^\s*sed\b.*-i/,
    steer: (phase) =>
      phase === "implement"
        ? "sed -i -> agentbridge/refactor for atomic rename across all references."
        : "sed -i -> use read+edit for local changes. Never sed for source files.",
    escalateAfter: 1,
  },
];

// ── Helpers ────────────────────────────────────────────────────

function stripQuoted(cmd: string): string {
  return cmd
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''");
}

/** Scan recent conversation for the agent's declared phase. */
function detectPhase(entries: any[]): Phase | null {
  // Scan last 10 assistant messages for phase declaration
  let scanned = 0;
  for (let i = entries.length - 1; i >= 0 && scanned < 10; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "assistant") {
      scanned++;
      const text: string = e.content ?? "";
      for (const { phase, re } of PHASE_PATTERNS) {
        if (re.test(text)) return phase;
      }
    }
  }
  return null;
}

/** Check if the agent's last message contains vague referents. */
function hasMissingReferent(entries: any[]): boolean {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "assistant") {
      const text: string = e.content ?? "";
      // Only flag if the message is short (< 200 chars) AND has a vague referent —
      // long messages with "this" are usually fine (they explain what "this" is)
      if (text.length < 200 && MISSING_REFERENT.test(text)) return true;
      return false; // only check the most recent assistant message
    }
  }
  return false;
}

function resolveSteer(steer: string | SteerFn, phase: Phase | null): string {
  if (typeof steer === "function") return steer(phase);
  return steer;
}

// ── Extension ──────────────────────────────────────────────────

export default function routingHooks(pi: ExtensionAPI) {
  const readPaths = new Set<string>();
  const hintCounts = new Map<string, number>();

  pi.on("tool_result", (event) => {
    if (event.toolName === "read") {
      const p = (event.input as any).path as string | undefined;
      if (p) readPaths.add(p);
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    const entries = ctx.sessionManager.getEntries();
    const phase = detectPhase(entries);

    // ── Log every tool call attempt ──────────────────────────────

    if (event.toolName === "agentbridge") {
      const input = event.input as any;
      logToolCall(input.tool as string, { args: input.args }, phase);
    } else if (event.toolName === "bash") {
      logBashCommand((event.input as any).command ?? "", phase);
    } else {
      log("ab", "call", event.toolName, phase,
        `native tool call: ${event.toolName}`, {
          input: (event.input as any)?.path
            ? { path: (event.input as any).path }
            : null,
        });
    }

    // ── Layer 1: Safety gate — missing referent + mutating tool ──

    const isMutating =
      (event.toolName === "agentbridge" &&
        MUTATING_AGENTBRIDGE_TOOLS.has((event.input as any).tool as string)) ||
      (MUTATING_NATIVE_TOOLS.has(event.toolName));

    if (isMutating && hasMissingReferent(entries)) {
      const abTool = event.toolName === "agentbridge"
        ? (event.input as any).tool
        : null;
      log("safety", "block", event.toolName, phase,
        "mutating tool blocked: vague referent",
        { abTool });
      return {
        block: true,
        reason:
          "[routing-hooks] Missing referent — your last message contains " +
          "'this', 'that', or 'just continue' without naming a concrete target. " +
          "Name the file, symbol, or object before mutating. Safety rule: do not " +
          "bind silently to old context.",
      };
    }

    if (isMutating) {
      log("safety", "pass", event.toolName, phase,
        "mutating tool passed safety gate");
    }

    // ── Layer 2: Phase boundaries — agentbridge tools ──────────

    if (event.toolName === "agentbridge" && phase) {
      const tool = (event.input as any).tool as string;
      const allowed = PHASE_TOOLS[phase];
      if (allowed && !allowed.has(tool)) {
        log("phase", "steer", tool, phase,
          `tool outside ${phase} allowlist`, {
            allowed: [...allowed],
          });
        // Don't block — steer instead. Phase declarations may be stale.
        pi.sendMessage(
          {
            customType: "routing-hint",
            content:
              `[routing-hooks] ${tool} is not in the ${phase} phase toolset. ` +
              `Allowed in ${phase}: ${[...allowed].slice(0, 6).join(", ")}... ` +
              `If you meant to change phase, declare it first.`,
            display: "hidden",
          },
          { deliverAs: "steer" }
        );
      } else {
        log("phase", "pass", tool, phase,
          `tool allowed in ${phase} phase`);
      }
    }

    if (event.toolName === "agentbridge" && !phase) {
      log("phase", "skip", (event.input as any).tool as string, null,
        "no phase declared, skipping phase check");
    }

    // ── Layer 3: Bash blocking ─────────────────────────────────

    if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command ?? "";
      const stripped = stripQuoted(cmd);
      let matched = false;
      for (const rule of BASH_BLOCK) {
        if (rule.re.test(stripped)) {
          matched = true;
          const count = (hintCounts.get(rule.id) ?? 0) + 1;
          hintCounts.set(rule.id, count);
          const steerText = resolveSteer(rule.steer, phase);
          if (count > (rule.escalateAfter ?? 0)) {
            log("bash", "block", rule.id, phase,
              `bash blocked after ${count} hints: ${cmd.slice(0, 80)}`, {
                cmd: cmd.slice(0, 200),
                hints: count,
              });
            return {
              block: true,
              reason: `[routing-hooks] ${steerText} (blocked after ${count} hints)`,
            };
          }
          log("bash", "hint", rule.id, phase,
            `bash hint #${count}: ${cmd.slice(0, 80)}`, {
              cmd: cmd.slice(0, 200),
              hints: count,
            });
          pi.sendMessage(
            {
              customType: "routing-hint",
              content: `[routing-hooks] ${steerText}`,
              display: "hidden",
            },
            { deliverAs: "steer" }
          );
          return;
        }
      }
      if (!matched) {
        log("bash", "pass", "bash", phase,
          `bash command passed (no block rule): ${cmd.slice(0, 80)}`, {
            cmd: cmd.slice(0, 200),
          });
      }
    }

    // ── Read-before-edit enforcement ───────────────────────────

    if (isToolCallEventType("edit", event)) {
      const path = (event.input as any).path as string | undefined;
      if (path && !readPaths.has(path)) {
        log("scout", "block", "edit", phase,
          `edit blocked: ${path} not read this session`, { path });
        return {
          block: true,
          reason:
            `[routing-hooks] edit requires prior read of ${path} ` +
            `this session. Call read("${path}") first — edit needs exact byte match.`,
        };
      }
    }

    // ── AGENTS.md edit gating ──────────────────────────────────

    if (event.toolName === "edit" || event.toolName === "write") {
      const path = ((event.input as any).path as string) ?? "";
      if (
        /(^|\/)AGENTS\.md$/.test(path) &&
        !/templates\/AGENTS\.md$/.test(path)
      ) {
        const lastUser = [...entries]
          .reverse()
          .find((e: any) => e.type === "message" && e.role === "user");
        const userText: string = (lastUser as any)?.content ?? "";
        const authorized =
          /\b(add|put|write|update|edit)\b.{0,50}\bAGENTS\.md\b/i.test(
            userText
          );
        log("scout", authorized ? "pass" : "block", event.toolName, phase,
          `AGENTS.md edit: ${authorized ? "authorized" : "blocked"}`, {
            path,
            authorized,
          });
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