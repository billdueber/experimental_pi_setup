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
 *
 * Chain DAG capture: instruments all 8 capture points from
 * spoke-tool-choice-trace.md for tool choice decision tracing.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";
import { log, logToolCall, logBashCommand } from "../../utils/routing-logger";
import { startChain, emitStep, closeChain, getActiveChainId } from "../../logging/routing-trace";
import { detectTriggerPattern,
  resolveHistory,
  type CursorResolution,
  enrichQuery,
  setCursorResolution,
} from "../routing-hooks/resolution";
import { detectPhase, inferPhaseFromTaskType, getSessionPhase, setSessionPhase, type Phase } from "../utils/phase-detection";
import { classifyTaskType, extractUserPrompt } from "../utils/task-classifier";

// ── Safety gate: vague referents + mutating tools ──────────────

// SE types that make "this/that <type>" fully-specified (not missing referent)
const SE_TYPES = ["file", "class", "method", "function", "variable", "field", "interface", "enum"];

// Missing referent when:
// - "this/that" at end or followed by non-SE word (not "this file", "that method", etc.)
// - Also catches: "previous conclusion", "just continue", "proceed directly"
const MISSING_REFERENT = new RegExp(
  `\\b(this|that)(?:\\s*$|[.,!?;:]|(\\s+(?!${SE_TYPES.join("|")})[a-zA-Z]))|` +
  `\\b(previous\\s+conclusion|just\\s+continue|proceed\\s+directly)\\b`,
  "i"
);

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
    "refactor", "edit_text", "replace_symbol_body", "insert_before_symbol",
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
  handoff: new Set([
    "get_open_editors", "get_active_file", "get_project_info",
    "get_project_modules", "get_project_dependencies",
    "git_status", "git_diff", "read_build_output",
  ]),
  archive: new Set([
    "get_project_info", "git_status", "git_diff",
  ]),
};

// ── Param extraction for bash commands ────────────────────────

/** Extract search terms from a bash command for use in steer messages. */
function extractParams(cmd: string, ruleId: string): Record<string, string> {
  const params: Record<string, string> = {};

  switch (ruleId) {
    case "grep": {
      // grep -rn "pattern" path  or  command | grep "pattern"
      const g = /grep(?:\s+-[a-zA-Z]+)*\s+["']?([^"'\s]+)/.exec(cmd);
      if (g) params.query = g[1];
      break;
    }
    case "find": {
      // find . -name "*.ts"  or  find path -name pattern
      const fn = /find\s+\S+\s+-name\s+["']?([^"'\s]+)/.exec(cmd);
      if (fn) params.pattern = fn[1];
      break;
    }
    case "cat": {
      const c = /cat\s+(\S+)/.exec(cmd);
      if (c) params.file = c[1];
      break;
    }
    case "ls": {
      const l = /ls\s+(\S+)/.exec(cmd);
      if (l) params.path = l[1];
      break;
    }
  }

  return params;
}

/** Sanitize a param for safe interpolation into steer messages. Strips quotes and backticks. */
function sanitizeParam(s: string | undefined): string | undefined {
  if (!s) return undefined;
  return s.replace(/[`'"\\]/g, "");
}

// ── Bash blocking rules ────────────────────────────────────────

type SteerFn = (phase: Phase | null, params: Record<string, string>) => string;

interface BashRule {
  id: string;
  re: RegExp;
  steer: string | SteerFn;
  escalateAfter: number;
}

const BASH_BLOCK: BashRule[] = [
  {
    id: "grep",
    re: /^\s*grep\b|\|\s*grep\b/,
    steer: (phase, params) => {
      const q = sanitizeParam(params.query);
      if (q) {
        return phase === "explore" || phase === "decide"
          ? `BLOCKED. Use agentbridge({ tool: "search_symbols", args: '{"query":"${q}"}' }) for symbol definitions (semantic, finds through renames), or ctx_execute({ code: "rg '${q}'", language: "bash" }) for raw text search.`
          : `BLOCKED. Use ctx_execute({ code: "rg '${q}'", language: "bash" }) for sandboxed text search.`;
      }
      return "BLOCKED. Use agentbridge search_symbols for symbol definitions, or ctx_execute with rg for text search.";
    },
  },
  {
    id: "find",
    re: /^\s*find\b/,
    steer: (phase, params) => {
      const p = sanitizeParam(params.pattern);
      if (p) {
        return phase === "explore" || phase === "decide"
          ? `BLOCKED. Use agentbridge({ tool: "search_symbols", args: '{"query":"${p}"}' }) for symbol search (semantic), or ctx_execute({ code: "fd '${p}'", language: "bash" }) for filename search.`
          : `BLOCKED. Use ctx_execute({ code: "fd '${p}'", language: "bash" }) for file search.`;
      }
      return "BLOCKED. Use agentbridge search_symbols for symbols, or ctx_execute with fd for file search.";
    },
  },
  {
    id: "cat",
    re: /^\s*cat\s+\S/,
    steer: (phase, params) => {
      const f = sanitizeParam(params.file);
      if (f) {
        return phase === "explore" || phase === "decide"
          ? `BLOCKED. Use agentbridge({ tool: "get_file_outline", args: '{"path":"${f}"}' }) for file structure, or read({ path: "${f}" }) for contents.`
          : `BLOCKED. Use read({ path: "${f}" }) to read file contents, or ctx_execute_file({ path: "${f}" }) for analysis.`;
      }
      return "BLOCKED. Use read tool to read file contents, or agentbridge get_file_outline for structure.";
    },
  },
  {
    id: "head",
    re: /^\s*head\b/,
    steer: "BLOCKED. Use read with offset/limit for file contents, or ctx_execute_file for analysis.",
  },
  {
    id: "tail",
    re: /^\s*tail\b/,
    steer: "BLOCKED. Use ctx_execute with .split('\\n').slice(-N).join('\\n') or read with offset.",
  },
  {
    id: "ls",
    re: /^\s*ls(\s*$|\s+[^-])/,
    steer: (_, params) => {
      const p = sanitizeParam(params.path);
      if (p) {
        return `BLOCKED. Use ctx_execute({ code: "lsd --json '${p}'", language: "bash" }) for directory listing, or agentbridge({ tool: "get_open_editors" }) for open IDE tabs.`;
      }
      return "BLOCKED. Use ctx_execute with lsd --json for directory listing, or agentbridge get_open_editors for IDE tabs.";
    },
  },
  {
    id: "curl",
    re: /^\s*curl\b/,
    steer: "BLOCKED. Use ctx_execute with xh --json for HTTP requests, or ctx_fetch_and_index for docs.",
  },
  {
    id: "ps",
    re: /^\s*ps\b/,
    steer: "BLOCKED. Use ctx_execute with procs --json for process listing.",
  },
  {
    id: "du",
    re: /^\s*du\b/,
    steer: "BLOCKED. Use ctx_execute with dust --json for disk usage.",
  },
  {
    id: "mv-src",
    re: /^\s*mv\b/,
    steer: (phase) =>
      phase === "implement"
        ? `BLOCKED. Use agentbridge({ tool: "move_file", args: '{"sourcePath":"...","targetPath":"..."}' }) for ref-aware moves.`
        : "BLOCKED. Use read+edit for local changes, or agentbridge move_file for ref-aware moves.",
    escalateAfter: 0,
  },
  {
    id: "sed-src",
    re: /^\s*sed\b.*-i/,
    steer: (phase) =>
      phase === "implement"
        ? `BLOCKED. Use agentbridge({ tool: "refactor", args: '{"action":"rename", "newName":"..."}' }) for atomic rename across all references.`
        : "BLOCKED. Use read+edit for local changes. Never sed for source files.",
    escalateAfter: 0,
  },
];

// ── Helpers ────────────────────────────────────────────────────

function stripQuoted(cmd: string): string {
  return cmd
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''");
}

function hasMissingReferent(entries: any[]): boolean {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "message" && e.role === "user") {
      const text: string = e.content ?? "";
      if (MISSING_REFERENT.test(text)) return true;
      return false;
    }
  }
  return false;
}

function resolveSteer(steer: string | SteerFn, phase: Phase | null, params: Record<string, string>): string {
  if (typeof steer === "function") return steer(phase, params);
  return steer;
}

// ── Extension ───────────────────────────────────────────────────

export default function routingHooks(pi: ExtensionAPI) {
  const readPaths = new Set<string>();
  const hintCounts = new Map<string, number>();

  // ── P-1: Start chain BEFORE any tool_call handlers ────────────
  // This ensures bm25s-router and classifier-router can emit steps
  // before routing-hooks' own tool_call handler runs.
  // See BUG-002: handler ordering caused BM25S steps to be dropped.
  pi.on("tool_execution_start", (event) => {
    if (!pi.sessionManager) return;
    const entries = pi.sessionManager.getEntries();
    // H-3 fallback chain: explicit → session-persisted → task-type inferred
    let phase = detectPhase(entries);
    if (phase) {
      setSessionPhase(phase); // persist on explicit declaration
    } else {
      phase = getSessionPhase(); // fallback to last declared phase
    }
    // Extract user prompt for task classification
    const userPrompt = extractUserPrompt(entries);
    const taskType = classifyTaskType(userPrompt ?? "");
    // H-3 final fallback: infer phase from task type
    if (!phase && taskType) {
      phase = inferPhaseFromTaskType(taskType);
    }
    startChain({
      phase: phase ?? undefined,
      task_type: taskType ?? undefined,
      user_intent: entries.length > 0
        ? String(entries[entries.length - 1]?.content ?? "").slice(0, 200)
        : undefined,
    });
  });

  pi.on("tool_result", (event) => {
    if (event.toolName === "read") {
      const p = (event.input as any).path as string | undefined;
      if (p) readPaths.add(p);
    }

    // ── PostToolUse — close chain on bash/ctx execution ──────────
    if (event.toolName === "bash") {
      const cmd = (event.input as any).command ?? "";
      emitStep({
        type: "BASH_EXEC",
        command: cmd.slice(0, 200),
        success: !event.error,
        error_code: event.error ? 1 : 0,
      });
      closeChain("bash", !event.error);
    } else if (["ctx_execute", "ctx_execute_file", "ctx_batch_execute"].includes(event.toolName)) {
      emitStep({
        type: "CTX_EXEC",
        tool_name: event.toolName,
        language: (event.input as any).language ?? null,
        success: !event.error,
      });
      closeChain(event.toolName, !event.error);
    }
    // ── BUG-001: Close chain for all other successful tools ──────
    else if (event.toolName === "agentbridge") {
      const abTool = (event.input as any).tool as string;
      emitStep({
        type: "AGENTBRIDGE_EXEC",
        ab_tool: abTool,
        success: !event.error,
      });
      closeChain("agentbridge/" + abTool, !event.error);
    } else if (event.toolName === "mcp") {
      const mcpTool = (event.input as any).tool as string;
      emitStep({
        type: "MCP_EXEC",
        mcp_tool: mcpTool,
        success: !event.error,
      });
      closeChain("mcp/" + (mcpTool || "none"), !event.error);
    } else if (["read", "edit", "write"].includes(event.toolName)) {
      emitStep({
        type: "FILE_EXEC",
        tool: event.toolName,
        file: ((event.input as any).path as string) ?? null,
        success: !event.error,
      });
      closeChain(event.toolName, !event.error);
    } else if ((event.toolName as string).startsWith("mem_")) {
      emitStep({
        type: "MEM_EXEC",
        tool: event.toolName,
        success: !event.error,
      });
      closeChain(event.toolName, !event.error);
    } else if (event.toolName === "agentbridge_scan") {
      emitStep({
        type: "AB_SCAN_EXEC",
        success: !event.error,
      });
      closeChain("agentbridge_scan", !event.error);
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (!ctx?.sessionManager) return;
    const entries = ctx.sessionManager.getEntries();
    const phase = detectPhase(entries);

    // ── Layer 0: Cursor resolution (proactive — store for BM25S enrichment) ──
    // Scan last user message for "this X" / "that X" triggers.
    // If found, attempt history-based resolution and store result in sessionManager
    // so bm25s-router can read it for enriched BM25S queries.
    const lastUserMsg = [...entries].reverse().find((e: any) => e.type === "message" && e.role === "user");
    const userText: string = (lastUserMsg as any)?.content ?? "";
    if (userText) {
      const trigger = detectTriggerPattern(userText);
      if (trigger && trigger.type === "history") {
        resolveHistory(entries, 3).then((res) => {
          if (res) {
            try { setCursorResolution(res); } catch { /* non-fatal */ }
          }
        }).catch(() => {});
      }
    }

    // ── P0: Emit REQUESTED_TOOL step (chain already started by tool_execution_start) ──

    const toolName = event.toolName === "agentbridge"
      ? (event.input as any).tool as string
      : event.toolName;
    // Chain was started in tool_execution_start handler; emit the step now.
    // Safety gate and phase check can still block after this, and will emit
    // SAFETY_GATE or PHASE_CHECK steps as appropriate.
    emitStep({
      type: "REQUESTED_TOOL",
      tool_name: toolName,
      args_snapshot: JSON.stringify(event.input).slice(0, 200),
    });

    // ── Layer 1: Safety gate — missing referent + mutating tool ──

    const isMutating =
      (event.toolName === "agentbridge" &&
        MUTATING_AGENTBRIDGE_TOOLS.has((event.input as any).tool as string)) ||
      (MUTATING_NATIVE_TOOLS.has(event.toolName));

    if (isMutating && hasMissingReferent(entries)) {
      const abTool = event.toolName === "agentbridge"
        ? (event.input as any).tool
        : null;
      emitStep({
        type: "SAFETY_GATE",
        mutating: true,
        has_missing_referent: true,
        action: "block",
        reason: "mutating tool + vague referent",
        ab_tool: abTool,
      });
      closeChain(null, false);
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
      emitStep({
        type: "SAFETY_GATE",
        mutating: true,
        has_missing_referent: false,
        action: "allow",
        reason: "mutating tool passed safety gate",
      });
      log("safety", "pass", event.toolName, phase,
        "mutating tool passed safety gate");
    }

    // ── Layer 2: Phase boundaries — agentbridge tools ──────────

    if (event.toolName === "agentbridge" && phase) {
      const tool = (event.input as any).tool as string;
      const allowed = PHASE_TOOLS[phase];
      if (allowed && !allowed.has(tool)) {
        emitStep({
          type: "PHASE_CHECK",
          current_phase: phase,
          tool,
          allowed: false,
          reason: `tool outside ${phase} toolset`,
        });
        emitStep({
          type: "REDIRECT",
          from_tool: tool,
          to_tool: null,
          reason: `phase check: ${tool} not in ${phase} allowlist`,
          source: "routing-hooks/phase",
        });
        closeChain(null, false);
        log("phase", "steer", tool, phase,
          `tool outside ${phase} allowlist`, {
            allowed: [...allowed],
          });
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
        return;
      } else {
        emitStep({
          type: "PHASE_CHECK",
          current_phase: phase,
          tool,
          allowed: true,
          reason: `tool allowed in ${phase}`,
        });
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
          const params = extractParams(cmd, rule.id);
          const steerText = resolveSteer(rule.steer, phase, params);
          if (count > (rule.escalateAfter ?? 0)) {
            emitStep({
              type: "BASH_BLOCK",
              command: cmd.slice(0, 200),
              rule: rule.id,
              action: "block",
            });
            closeChain(null, false);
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
          emitStep({
            type: "BASH_BLOCK",
            command: cmd.slice(0, 200),
            rule: rule.id,
            action: "hint",
          });
          emitStep({
            type: "REDIRECT",
            from_tool: "bash",
            to_tool: null,
            reason: `bash ${rule.id} hint`,
            source: "routing-hooks/bash",
          });
          closeChain(null, false);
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
      const editPath = (event.input as any).path as string | undefined;
      if (editPath && !readPaths.has(editPath)) {
        emitStep({
          type: "EDIT_GATE",
          action: "block",
          reason: "no_prior_read",
          file: editPath,
        });
        closeChain(null, false);
        log("scout", "block", "edit", phase,
          `edit blocked: ${editPath} not read this session`, { path: editPath });
        return {
          block: true,
          reason:
            `[routing-hooks] edit requires prior read of ${editPath} ` +
            `this session. Call read("${editPath}") first — edit needs exact byte match.`,
        };
      }
    }

    // ── AGENTS.md edit gating ──────────────────────────────────

    if (event.toolName === "edit" || event.toolName === "write") {
      const agentsPath = ((event.input as any).path as string) ?? "";
      if (
        /(^|\/)AGENTS\.md$/.test(agentsPath) &&
        !/templates\/AGENTS\.md$/.test(agentsPath)
      ) {
        const lastUser = [...entries]
          .reverse()
          .find((e: any) => e.type === "message" && e.role === "user");
        const userText: string = (lastUser as any)?.content ?? "";
        const authorized =
          /\b(add|put|write|update|edit)\b.{0,50}\bAGENTS\.md\b/i.test(
            userText
          );
        emitStep({
          type: "EDIT_GATE",
          action: authorized ? "allow" : "block",
          reason: authorized ? "explicitly_authorized" : "agents_md_edit",
          file: agentsPath,
        });
        if (!authorized) {
          closeChain(null, false);
        }
        log("scout", authorized ? "pass" : "block", event.toolName, phase,
          `AGENTS.md edit: ${authorized ? "authorized" : "blocked"}`, {
            path: agentsPath,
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