/**
 * ACP Question Extension
 *
 * In ACP mode (JetBrains/pi-acp), injects prompt instructions for text-based
 * numbered questions since ACP has no native form UI.
 *
 * In non-ACP mode (TUI, direct pi), this extension is a no-op — the agent
 * should use the built-in `ask_user_question` tool instead.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

/**
 * Detect whether we're running under ACP (Agent Client Protocol) via pi-acp.
 *
 * Detection chain (return on first match):
 * 1. `IS_ACP=true` env var — explicit, most reliable signal
 * 2. `npm_lifecycle_script` set to `pi-acp` by the JetBrains launcher
 * 3. ACP agents directory in PATH
 * 4. JetBrains bundle identifier (macOS)
 */
function isAcpMode(): boolean {
  if (process.env.IS_ACP === "true") return true;
  if (process.env.npm_lifecycle_script === "pi-acp") return true;
  if (process.env.PATH?.includes("acp-agents")) return true;
  if (process.env.__CFBundleIdentifier?.includes("jetbrains")) return true;
  return false;
}

const QUESTION_PROMPT_SNIPPET = `
## Asking Questions

When you need structured user input, format questions with numbered options:

1. Option A — description
2. Option B — description
3. Option C — description

Type a number (1-N) or describe your own approach.

Rules:
- Always number options starting from 1
- Include a brief description for each option
- End with instructions for how to respond (e.g., "Type a number (1-3) or describe your own approach")
- Accept both numbered selections and free text
- When the user responds with a number, map it to the corresponding option
- When the user responds with text, use it as custom input

Example:
\`\`\`
How would you like to handle the database migration?

1. Schema-only — just the DDL changes
2. Data + Schema — include data transformations
3. Full rollback plan — schema, data, and rollback scripts

Type a number (1-3) or describe your own approach.
\`\`\`
`.trim();

export default function acpQuestion(pi: ExtensionAPI) {
  // Only inject text-based question instructions in ACP mode.
  // In non-ACP mode the agent has access to the structured `ask_user_question` tool.
  if (!isAcpMode()) return;

  pi.on("before_agent_start", async (event, _ctx) => {
    const currentPrompt = event.systemPrompt;
    const newPrompt = currentPrompt + "\n\n" + QUESTION_PROMPT_SNIPPET;

    return {
      systemPrompt: newPrompt,
    };
  });
}
