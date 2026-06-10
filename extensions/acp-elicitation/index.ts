/**
 * ACP Elicitation Extension
 *
 * Implements the Agent Client Protocol elicitation feature for pi.
 * Allows agents to request structured user input via JSON Schema forms.
 *
 * Reference: https://agentclientprotocol.com/rfds/elicitation
 */

import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { validateSchema } from './schema';
import { renderElicitationForm } from './elicitation-create';

/**
 * Detect ACP mode from environment variables.
 *
 * JetBrains signals ACP mode via:
 * - npm_lifecycle_script === 'pi-acp' (primary)
 * - PATH contains 'acp-agents' (fallback)
 * - __CFBundleIdentifier contains 'jetbrains' (macOS fallback)
 */
function isAcpMode(): boolean {
  if (process.env.npm_lifecycle_script === 'pi-acp') return true;
  if (process.env.PATH?.includes('acp-agents')) return true;
  if (process.env.__CFBundleIdentifier?.includes('jetbrains')) return true;
  return false;
}

/**
 * Track whether an elicitation is currently pending.
 * Used to cancel compaction while waiting for user input.
 */
let elicitationPending = false;

/**
 * Main extension entry point.
 */
export default function acpElicitation(pi: ExtensionAPI) {
  // Only register in ACP mode
  if (!isAcpMode()) return;

  // Register the elicitation tool at extension load time
  pi.registerTool({
    name: 'acp_elicitation_create',
    label: 'ACP Elicitation',
    description:
      'Request structured user input via ACP elicitation protocol. ' +
      'Use this when you need specific information from the user in a structured format.',
    promptSnippet:
      'Request structured user input when you need specific data like choices, ' +
      'configurations, or confirmations from the user.',
    promptGuidelines: [
      'Use acp_elicitation_create when you need structured input from the user.',
      'Use acp_elicitation_create when you need the user to select from options.',
      'Do not use acp_elicitation_create for simple yes/no confirmations - use ctx.ui.confirm instead.',
    ],
    parameters: Type.Object({
      message: Type.String({
        description: 'Message to display to the user explaining what information you need',
      }),
      requestedSchema: Type.Object(
        {},
        {
          additionalProperties: true,
          description:
            'JSON Schema defining the structure of the response you need. ' +
            'Must use supported types: string, number, integer, boolean, array.',
        }
      ),
    }),
    async execute(toolCallId, params, _signal, _onUpdate, ctx) {
      // Validate the schema
      let schema;
      try {
        validateSchema(params.requestedSchema);
        schema = params.requestedSchema;
      } catch (err) {
        return {
          content: [
            {
              type: 'text',
              text: `Invalid schema: ${err instanceof Error ? err.message : String(err)}`,
            },
          ],
          isError: true,
        };
      }

      // Check if UI is available
      if (!ctx.hasUI) {
        return {
          content: [
            {
              type: 'text',
              text: 'Elicitation requires a user interface. This tool is only available in interactive or RPC mode.',
            },
          ],
          isError: true,
        };
      }

      // Mark elicitation as pending (for compaction handling)
      elicitationPending = true;

      try {
        // Render the form and get user input
        const result = await renderElicitationForm(ctx, params.message, schema);

        // Return result to LLM
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        // Handle errors gracefully
        const message = err instanceof Error ? err.message : String(err);

        // Check if user dismissed the form
        if (message.includes('cancel') || message.includes('dismiss')) {
          return {
            content: [
              {
                type: 'text',
                text: JSON.stringify({ action: 'cancel' }),
              },
            ],
          };
        }

        return {
          content: [
            {
              type: 'text',
              text: `Elicitation failed: ${message}`,
            },
          ],
          isError: true,
        };
      } finally {
        // Always clear the pending flag
        elicitationPending = false;
      }
    },
  });

  // Cancel compaction while elicitation is pending
  pi.on('session_before_compact', async (_event, _ctx) => {
    if (elicitationPending) {
      return { cancel: true };
    }
  });
}
