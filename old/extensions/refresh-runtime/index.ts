/**
 * Refresh Runtime Extension
 *
 * Provides a tool that triggers a runtime reload, behaving as if
 * the user typed '/reload' in the TUI.
 *
 * This reloads extensions, skills, prompts, and themes.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function refreshRuntime(pi: ExtensionAPI) {
  // Register the command
  pi.registerCommand("refresh-runtime", {
    description: "Reload extensions, skills, prompts, and themes",
    handler: async (_args, ctx) => {
      await ctx.reload();
      return;
    },
  });

  // Register the tool so the LLM can trigger reload
  pi.registerTool({
    name: "refresh_runtime",
    label: "Refresh Runtime",
    description:
      "Reload extensions, skills, prompts, and themes. " +
      "Use this when you need to pick up changes to extensions or configuration.",
    promptSnippet: "Reload the runtime to pick up extension/config changes",
    promptGuidelines: [
      "Use refresh_runtime when you need to reload extensions or pick up configuration changes.",
      "Do not use refresh_runtime during normal conversation - only when explicitly needed.",
    ],
    parameters: Type.Object({}),
    async execute() {
      pi.sendUserMessage("/refresh-runtime", { deliverAs: "followUp" });
      return {
        content: [
          {
            type: "text",
            text: "Queued /refresh-runtime as a follow-up command.",
          },
        ],
      };
    },
  });
}
