import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { isToolCallEventType } from "@earendil-works/pi-coding-agent";

const BASH_BLOCK: Array<{
  id: string;
  re: RegExp;
  steer: string;
  escalateAfter?: number;
  matchSource?: boolean;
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
    steer:
      "tail -> ctx_execute_file: FILE_CONTENT.split('\\n').slice(-N).join('\\n').",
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
      "mv (source file) -> mcp({tool:'agentbridge_refactor', " +
      "args:'{\\\"action\\\":\\\"move\\\",\\\"file\\\":\\\"...\\\",\\\"target\\\":\\\"...\\\"}'}) " +
      "for atomic move-class across packages.",
    escalateAfter: 1,
    matchSource: true,
  },
  {
    id: "sed-src",
    re: /^\s*sed\b.*-i/,
    steer:
      "sed -i (source file) -> mcp({tool:'agentbridge_refactor', " +
      "args:'{\\\"action\\\":\\\"rename\\\",\\\"file\\\":\\\"...\\\",\\\"line\\\":1,\\\"column\\\":1,\\\"newName\\\":\\\"...\\\"}'}) " +
      "for atomic rename across all references.",
    escalateAfter: 1,
    matchSource: true,
  },
];

function stripQuoted(cmd: string): string {
  return cmd
    .replace(/"[^"\\]*(?:\\.[^"\\]*)*"/g, '""')
    .replace(/'[^'\\]*(?:\\.[^'\\]*)*'/g, "''");
}

const SOURCE_EXT =
  /\.(rb|java|kt|ts|js|tsx|jsx|py|go|rs|css|scss|html|erb|haml|slim)\b/;

const AB_RETRY_COOLDOWN_MS = 120_000;

export default function routingHooks(pi: ExtensionAPI) {
  const readPaths = new Set<string>();
  const hintCounts = new Map<string, number>();
  const hintedExtensions = new Set<string>();
  const HINT_ESCALATE_AFTER = 0;
  let agentbridgeAvailable: boolean | null = null;
  let abLastFailedAt = 0;
  let sourceReadHinted = false;
  let pendingHint: string | null = null;

  pi.on("tool_result", (event) => {
    if (event.toolName === "read") {
      const p = (event.input as any).path as string | undefined;
      if (p) readPaths.add(p);

      // Hint on first source-file read (exploration phase)
      if (!sourceReadHinted && agentbridgeAvailable !== false && p && SOURCE_EXT.test(p)) {
        sourceReadHinted = true;
        pi.sendMessage(
          {
            customType: "routing-ab-discover-hint",
            content:
              "[routing-hooks] Source file loaded. " +
              "AgentBridge provides semantic navigation: " +
              "agentbridge_search_symbols, agentbridge_find_references, " +
              "agentbridge_go_to_definition, agentbridge_type_hierarchy, " +
              "agentbridge_get_documentation. " +
              "Call via mcp({tool:'agentbridge_<name>', args:'{...}'})",
            display: "hidden",
          },
          { deliverAs: "steer" }
        );
      }
    }

    // Track agentbridge availability with retry cooldown
    if (event.toolName === "mcp") {
      const tool = (event.input as any).tool as string | undefined;
      if (tool?.startsWith("agentbridge_")) {
        if (
          event.isError &&
          /not found|connection refused|ECONNREFUSED/i.test(
            JSON.stringify(event.content)
          )
        ) {
          agentbridgeAvailable = false;
          abLastFailedAt = Date.now();
        } else {
          agentbridgeAvailable = true;
        }
      }
    }

    if (pendingHint) {
      const hint = pendingHint;
      pendingHint = null;
      const existing = Array.isArray(event.content)
        ? event.content
        : [{ type: "text" as const, text: String(event.content) }];
      return {
        content: [
          ...existing,
          { type: "text" as const, text: `\n[routing-hooks] ${hint}` },
        ],
      };
    }
  });

  pi.on("tool_call", async (event, ctx) => {
    if (isToolCallEventType("bash", event)) {
      const cmd = event.input.command ?? "";
      const stripped = stripQuoted(cmd);
      for (const rule of BASH_BLOCK) {
        if (rule.re.test(stripped)) {
          const escalateAfter = rule.escalateAfter ?? HINT_ESCALATE_AFTER;
          const count = (hintCounts.get(rule.id) ?? 0) + 1;
          hintCounts.set(rule.id, count);
          if (count > escalateAfter) {
            return {
              block: true,
              reason: `[routing-hooks] ${rule.steer} (blocked after ${count} hints)`,
            };
          }
          // Only hint for matchSource rules if agentbridge is usable
          if (!rule.matchSource || agentbridgeAvailable !== false) {
            pendingHint = rule.steer;
          }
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
              "Save to engram instead: " +
              "mem_save({type:'preference', topic_key:'preference/<dim>', content:'...'}).",
          };
        }
      }
    }

    // AgentBridge refactor hint on source-file edits (with retry cooldown)
    const abUsable =
      agentbridgeAvailable === true ||
      (agentbridgeAvailable === false &&
        Date.now() - abLastFailedAt > AB_RETRY_COOLDOWN_MS);

    if (
      abUsable &&
      (event.toolName === "edit" || event.toolName === "write")
    ) {
      const path = ((event.input as any).path as string) ?? "";
      const match = SOURCE_EXT.exec(path);
      if (match) {
        const ext = match[0].slice(1);
        if (!hintedExtensions.has(ext)) {
          hintedExtensions.add(ext);
          pi.sendMessage(
            {
              customType: "routing-ab-hint",
              content:
                "[routing-hooks] Editing source file. " +
                "AgentBridge refactor (rename/extract_method/inline/safe_delete) " +
                "and replace_symbol_body update ALL references atomically. " +
                "Call: mcp({tool:'agentbridge_refactor', " +
                "args:'{\"action\":\"rename\",\"file\":\"path\",\"line\":1,' + " +
                "'\"column\":1,\"newName\":\"NewName\"}'}).",
              display: "hidden",
            },
            { deliverAs: "steer" }
          );
        }
      }
    }
  });

  pi.on("before_agent_start", async (event, ctx) => {
    const entries = ctx.sessionManager.getEntries();
    const hasCompactSummary = entries.some(
      (e: any) =>
        e.type === "custom" &&
        (e.customType === "session-compact-summary" ||
          e.customType === "compaction")
    );
    if (!hasCompactSummary) return;

    const TABLE = [
      "",
      "## Tool Routing (routing-hooks reinject -- compaction recovery)",
      "",
      "| Intent | Tool | Call |",
      "|---|---|---|",
      "| Read file for editing | read | read({path:'...'}) |",
      "| Read file to derive answer | ctx_execute_file | ctx_execute_file({path:'...',language:'js',code:'...'}) |",
      "| Search across files | ctx_execute (rg) | ctx_execute({language:'shell',code:'rg ...'}) |",
      "| Multiple related commands | ctx_batch_execute | ctx_batch_execute({commands:[...],queries:[...]}) |",
      "| Fetch web / docs | ctx_fetch_and_index | ctx_fetch_and_index({url:'...'}) |",
      "| Symbol search | AB search_symbols | mcp({tool:'agentbridge_search_symbols',args:'{\"query\":\"Foo\"}'}) |",
      "| Find references | AB find_references | mcp({tool:'agentbridge_find_references',args:'{\"file\":\"f\",\"line\":1,\"column\":1}'}) |",
      "| Go to definition | AB go_to_definition | mcp({tool:'agentbridge_go_to_definition',args:'{\"file\":\"f\",\"line\":1,\"column\":1}'}) |",
      "| Type hierarchy | AB type_hierarchy | mcp({tool:'agentbridge_type_hierarchy',args:'{\"file\":\"f\",\"line\":1,\"column\":1}'}) |",
      "| Rename / refactor | AB refactor | mcp({tool:'agentbridge_refactor',args:'{\"action\":\"rename\",\"file\":\"f\",\"line\":1,\"column\":1,\"newName\":\"N\"}'}) |",
      "| Documentation | AB get_documentation | mcp({tool:'agentbridge_get_documentation',args:'{\"file\":\"f\",\"line\":1,\"column\":1}'}) |",
      "| Short observational command | bash | bash({command:'...'}) |",
      "",
      "routing-hooks enforces: bash-redirect, read-before-edit, AGENTS.md gate, AB refactor hints on source edits.",
    ].join("\n");

    return { systemPrompt: event.systemPrompt + TABLE };
  });
}
