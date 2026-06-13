# ACP Question Plan — No Elicitation Protocol

Simplified approach to structured user input without requiring ACP elicitation protocol changes.

## Problem

We need agents to ask users structured questions with options, but:
1. ACP elicitation requires modifying `pi-acp` (not feasible now)
2. `agentbridge_prompt_user` doesn't render clickable option buttons
3. Users need a way to respond with either a selection or free text

## Solution

**Prompt engineering + response parsing.**

Instead of protocol-level forms, instruct the agent to:
1. Format questions with numbered options
2. Accept either a number (selection) or free text (custom response)
3. Parse the response and map it to the appropriate action

## How It Works

### Agent Behavior

When the agent needs user input, it formats the question like this:

```
How would you like to approach this refactoring?

1. Conservative — minimal changes, low risk
2. Balanced — moderate changes, balanced risk/reward
3. Aggressive — comprehensive changes, higher risk but cleaner result

Type a number (1-3) or describe your own approach.
```

### User Response

The user can respond in two ways:

| Response Type | Example | Agent Action |
|---------------|---------|--------------|
| Number | `2` | Map to "Balanced approach" |
| Free text | `Try a hybrid of 1 and 3` | Use as custom input |

### Agent Parsing

The agent receives the response and:
1. Checks if it's a number (1, 2, 3...)
2. Maps the number to the corresponding option
3. If not a number, treats it as free-form input

## Implementation

### Extension Structure

```
extensions/acp-question/
├── index.ts          # Extension entry point
└── prompt-snippet.ts # System prompt instructions
```

### Core Logic

1. **Inject prompt instructions** — Add guidelines to system prompt explaining how to format questions
2. **No custom tool needed** — Agent uses existing `agentbridge_prompt_user` or similar
3. **Parsing is LLM-side** — The agent understands numbered lists and parses responses

### Prompt Snippet

Add to system prompt:

```markdown
## Asking Questions

When you need structured user input, format questions with numbered options:

1. Option A — description
2. Option B — description
3. Option C — description

Type a number (1-N) or describe your own approach.

Rules:
- Always number options starting from 1
- Include a brief description for each option
- End with instructions for how to respond
- Accept both numbered selections and free text
```

## Example Flow

```
Agent: How should I handle the database migration?

1. Schema-only — just the DDL changes
2. Data + Schema — include data transformations
3. Full rollback plan — schema, data, and rollback scripts

Type a number (1-3) or describe your own approach.

User: 2

Agent: Proceeding with data + schema migration...
```

## Trade-offs

### Pros

- **Works today** — No protocol changes needed
- **Simple** — Pure prompt engineering
- **Universal** — Works in TUI, RPC, and ACP modes
- **No dependencies** — Uses existing tools
- **Flexible** — Free text fallback for edge cases

### Cons

- **No native forms** — User types numbers instead of clicking
- **No validation** — LLM parses responses (may misinterpret)
- **Less polished** — Text-based UI vs native IDE forms
- **No schema enforcement** — Responses aren't validated against JSON Schema

## Future Enhancements

If ACP elicitation becomes available later:

1. **Upgrade path** — Replace prompt-based approach with native forms
2. **Hybrid mode** — Use prompt approach as fallback when ACP not available
3. **Validation layer** — Add response validation even without ACP

## Success Criteria

1. Agent can ask structured questions with numbered options
2. User can respond with number or free text
3. Agent correctly interprets both response types
4. Works in all pi modes (TUI, RPC, ACP)
5. No changes required to pi-acp or other external packages

## Open Questions

None — this approach is ready to implement.
