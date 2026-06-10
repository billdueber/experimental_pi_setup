/**
 * ACP Question Extension
 *
 * Instructs the agent to format questions with numbered options
 * and accept both numbered selections and free text responses.
 *
 * This is a prompt engineering approach - no protocol changes needed.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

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
  // Inject prompt snippet into system prompt
  pi.on("before_agent_start", async (event, _ctx) => {
    // Append our question instructions to the system prompt
    const currentPrompt = event.systemPrompt;
    const newPrompt = currentPrompt + "\n\n" + QUESTION_PROMPT_SNIPPET;

    return {
      systemPrompt: newPrompt,
    };
  });
}
