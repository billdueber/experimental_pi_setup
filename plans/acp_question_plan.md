# ACP Elicitation Extension Plan

> **⚠️ ABANDONED**: This plan requires modifying `pi-acp` to handle extension UI requests
> and translate them to ACP elicitation protocol. As of writing, `pi-acp` does not support
> this, and the required changes are non-trivial. See `acp_question_no_elicitation.md`
> for the simplified approach using prompt engineering.

Implement the Agent Client Protocol elicitation feature per [RFD](https://agentclientprotocol.com/rfds/elicitation).

> **Scope**: This plan covers **form mode only** (Phase 1). URL mode is deferred to a
> future iteration. TUI rendering is out of scope — the extension registers tools and
> handles protocol; the IDE client (IntelliJ) renders the form UI.

## TODO

_(All items resolved)_

## What is Elicitation?

Agents request structured user input during a session. Two modes exist per the spec
([RFD §Elevator Pitch](https://agentclientprotocol.com/rfds/elicitation#elevator-pitch)):
- **Form mode**: In-band JSON Schema forms (text, number, boolean, enum selections)
- **URL mode**: Out-of-band browser flows (OAuth, sensitive auth) — **future work**

## Core Protocol

### Message Flow (Form Mode)

Per [RFD §Message Flow](https://agentclientprotocol.com/rfds/elicitation#message-flow):

```
Agent                    Client
  |-- elicitation/create -->|
  |                         | (render UI form)
  |<-- elicitation/response -|
  |-- continue turn ------>|
```

## Implementation Structure

### Files to Create

```
extensions/acp-elicitation/
├── index.ts              # Extension hook + tool registration
├── elicitation-create.ts # Send form elicitation request
└── schema.ts             # JSON Schema subset validator
```

> Tests live alongside or in a `tests/` sibling. No `tools/`, `schemas/`, or `ui/`
> subdirectories — pi extensions follow a flat layout per existing convention
> (see `extensions/memory-hooks/`, `extensions/routing-hooks/`).

## Phase 1: Core Protocol (Form Mode)

### 1.1 JSON Schema Validator

Restricted JSON Schema subset per [RFD §Supported Schema Types](https://agentclientprotocol.com/rfds/elicitation#supported-schema-types):

```typescript
type SupportedType = 'string' | 'number' | 'integer' | 'boolean' | 'array';

interface ElicitationSchema {
  type: 'object';
  properties: Record<string, PropertySchema>;
  required?: string[];
}

interface PropertySchema {
  type: SupportedType;
  title?: string;
  description?: string;
  default?: unknown;
  // string
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: 'email' | 'uri' | 'date' | 'date-time';
  // number/integer
  minimum?: number;
  maximum?: number;
  // enum
  enum?: string[];
  oneOf?: { const: string; title: string }[];
  // array (multi-select)
  items?: { type: 'string'; enum?: string[]; anyOf?: { const: string; title: string }[] };
  minItems?: number;
  maxItems?: number;
}
```

### 1.2 Elicitation Request

Per [RFD §Elicitation Request](https://agentclientprotocol.com/rfds/elicitation#elicitation-request),
the agent sends `elicitation/create` with scope fields at the top level:

```json
{
  "jsonrpc": "2.0",
  "id": 43,
  "method": "elicitation/create",
  "params": {
    "sessionId": "...",
    "toolCallId": "tc_123",
    "mode": "form",
    "message": "How would you like me to approach this refactoring?",
    "requestedSchema": {
      "type": "object",
      "properties": {
        "strategy": {
          "type": "string",
          "title": "Refactoring Strategy",
          "oneOf": [
            { "const": "conservative", "title": "Conservative" },
            { "const": "balanced", "title": "Balanced (Recommended)" },
            { "const": "aggressive", "title": "Aggressive" }
          ],
          "default": "balanced"
        }
      },
      "required": ["strategy"]
    }
  }
}
```

> **Q1**: The scope fields (`sessionId`/`toolCallId` vs `requestId`) determine whether
> the elicitation is session-scoped or request-scoped. Pi sessions always have a
> `sessionId`. When pi relays an elicitation from an MCP server during a tool call,
> `toolCallId` is set. When should pi use `requestId` instead? (Per the RFD, request
> scope is for "auth/configuration phases before any session is started" — does pi
> ever encounter that case?)

### 1.3 User Response

Per [RFD §User Response](https://agentclientprotocol.com/rfds/elicitation#user-response),
responses use a three-action model:

```json
// Accept — user submitted with data
{ "action": "accept", "content": { "strategy": "balanced" } }

// Decline — user explicitly declined
{ "action": "decline" }

// Cancel — user dismissed (closed dialog, pressed Escape)
{ "action": "cancel" }
```

> **Q2 (Resolved)**: The plan uses `action: "accept" | "decline" | "cancel"` per the RFD.
> The earlier `status` field was incorrect and has been aligned with the spec.

### 1.4 Client Capability Declaration

Per [RFD §Client Capabilities](https://agentclientprotocol.com/rfds/elicitation#client-capabilities),
clients declare support during `initialize`:

```json
{
  "jsonrpc": "2.0",
  "method": "initialize",
  "params": {
    "clientCapabilities": {
      "elicitation": {
        "form": {}
      }
    }
  }
}
```

> **Q3**: How does pi learn the client's capabilities? The `initialize` handshake is
> handled by pi's core, not extensions. Does pi expose client capabilities to
> extensions via `ctx` or an event? Or does the extension need to intercept the
> `initialize` exchange? If pi doesn't expose this, the extension may need to
> assume form-mode support and rely on `-32602` errors for graceful degradation.

## Phase 2: Security Requirements

Per [RFD §Security](https://agentclientprotocol.com/rfds/elicitation#security) and
[MCP draft security guidance](https://modelcontextprotocol.io/specification/draft/client/elicitation):

1. **Form mode**:
   - Client validates against schema before sending ([RFD §FAQ](https://agentclientprotocol.com/rfds/elicitation#what-about-validating-user-input-on-the-client-side))
   - Agent validates received data
   - No password type — MCP prohibits sensitive data in forms
   - No `format` values beyond the supported list

2. **Phishing prevention**:
   - Agent verifies user identity
   - Use agent connect endpoints, not direct provider URLs

## Phase 3: Pi Integration

### 3.1 ACP Mode Detection

> **Q4 (Resolved)**: JetBrains signals ACP mode via environment variables:
>
> | Variable | Value | Signal |
> |----------|-------|--------|
> | `npm_lifecycle_script` | `"pi-acp"` | **Primary indicator** |
> | `__CFBundleIdentifier` | `com.jetbrains.intellij` | Running inside IntelliJ |
> | `PATH` | contains `.../acp-agents/.runtimes/...` | ACP agents directory |
>
> **Detection function**:
> ```typescript
> function isAcpMode(): boolean {
>   if (process.env.npm_lifecycle_script === 'pi-acp') return true;
>   if (process.env.PATH?.includes('acp-agents')) return true;
>   if (process.env.__CFBundleIdentifier?.includes('jetbrains')) return true;
>   return false;
> }
> ```
>
> **Reference**: Discovered via env var inspection of running ACP process.

### 3.2 Tool Registration

> **Architecture Note**: ACP elicitation requires integration with the ACP transport layer.
> The `pi-acp` adapter (https://github.com/svkozak/pi-acp) bridges ACP and pi by spawning
> `pi --mode rpc`. However, `pi-acp` does NOT currently handle `extension_ui_request`
> messages from extensions. This means the `ctx.ui` approach won't work until `pi-acp`
> is updated to translate extension UI requests to ACP elicitation protocol.
>
> **Options**:
> 1. Update `pi-acp` to handle extension UI requests → translate to ACP `elicitation/create`
> 2. Implement elicitation directly in `pi-acp` (not as an extension)
> 3. Use a different mechanism (e.g., custom JSON-RPC notification from extension)
>
> **Recommendation**: Option 1 — extend `pi-acp` to handle extension UI requests.
> This keeps the extension logic in pi and the ACP translation in pi-acp.

Per [pi SDK docs](https://pi.dev/docs/latest/extensions#registerTool-definition) and
[Extension Quick Start](https://pi.dev/docs/latest/extensions#quick-start):

```typescript
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

let elicitationPending = false;

export default function (pi: ExtensionAPI) {
  // Register tool at extension load time (Q6 resolved)
  if (!isAcpMode()) return;

  pi.registerTool({
    name: 'acp_elicitation_create',
    label: 'ACP Elicitation',
    description: 'Request structured input from user via ACP elicitation protocol',
    parameters: Type.Object({
      mode: Type.Literal('form'),
      message: Type.String({ description: 'Message to display to the user' }),
      requestedSchema: Type.Optional(
        Type.Object({}, { additionalProperties: true })
        // Constrained at runtime by the JSON Schema subset validator
      ),
    }),
    async execute(toolCallId, params, signal, onUpdate, ctx) {
      // Validate schema against supported subset
      validateSchema(params.requestedSchema);

      // Convert JSON Schema to ctx.ui calls (Q5 resolved)
      elicitationPending = true;
      try {
        const result = await renderFormWithCtxUI(ctx, params.message, params.requestedSchema);
        // Return result to LLM
        return { action: 'accept', content: result };
      } catch (err) {
        if (isUserDismissal(err)) {
          return { action: 'cancel' };
        }
        throw err;
      } finally {
        elicitationPending = false;
      }
    },
  });

  // Cancel compaction while elicitation is pending (Q7 resolved)
  pi.on('session_before_compact', async (_event, _ctx) => {
    if (elicitationPending) {
      return { cancel: true };
    }
  });
}
```

> **Q5 (Resolved)**: The extension uses `ctx.ui` methods (`select`, `confirm`, `input`, `editor`)
> to interact with the client. In RPC mode (which ACP uses), these are translated to
> `extension_ui_request` / `extension_ui_response` JSON messages on stdout/stdin.
>
> **Implementation approach**: Convert JSON Schema form properties into a series of
> `ctx.ui` calls:
> - `string` with `enum` or `oneOf` → `ctx.ui.select()`
> - `boolean` → `ctx.ui.confirm()`
> - `string` (free text) → `ctx.ui.input()` or `ctx.ui.editor()`
> - `number`/`integer` → `ctx.ui.input()` with validation
> - `array` (multi-select) → `ctx.ui.select({ multi: true })` if supported, or multiple confirms
>
> This maps the JSON Schema elicitation form to pi's existing UI abstraction.
> No raw JSON-RPC needed — the RPC layer handles transport.
>
> **Note on elicitation/complete**: Per the RFD, `elicitation/complete` is an
> agent-to-client JSON-RPC notification — NOT something the LLM calls. This is
> internal extension logic that sends the response back to the client after the
> LLM returns. It should NOT be a registered tool.
>
> **Reference**: [RPC Extension UI Protocol](https://pi.dev/docs/latest/rpc#extension-ui-protocol)

> **Q6 (Resolved)**: Register tool at extension load time (top level), gated on ACP mode check.
> Per the SDK docs: "pi.registerTool() works both during extension load and after startup."
> This is simpler than registering inside `session_start` and works correctly.

### 3.3 Compaction Survival

> **Q7 (Resolved)**: Use `session_before_compact` event to cancel compaction while
> elicitation is pending. The extension tracks whether an elicitation is active,
> and returns `{ cancel: true }` from the handler to block compaction.
>
> ```typescript
> let elicitationPending = false;
>
> pi.on("session_before_compact", async (event, ctx) => {
>   if (elicitationPending) {
>     return { cancel: true };
>   }
>   // ... normal compaction logic
> });
> ```
>
> After elicitation completes, set `elicitationPending = false` and compaction
> will proceed on the next trigger.
>
> **Reference**: [Compaction Extension Hooks](https://pi.dev/docs/latest/compaction#session_before_compact)

## Phase 4: Testing

### Unit Tests

- [ ] JSON Schema validator (valid/invalid schemas)
- [ ] Schema property type checking
- [ ] Enum/oneOf/anyOf parsing
- [ ] Required field validation

### Integration Tests

- [ ] Form mode: agent request -> client render -> response
- [ ] Capability negotiation during initialize
- [ ] Error handling (-32602 for invalid params)

### Security Tests

- [ ] Form mode: schema validation before response
- [ ] Phishing prevention checks

## Success Criteria

1. Agents can request structured user input via form mode
2. Client validates responses against JSON Schema
3. Security requirements enforced
4. Compaction preserves pending elicitation state
5. **pi-acp updated** to handle extension UI requests and translate to ACP elicitation protocol

## Open Questions

1. **Q1** (Scope): ✅ Resolved — always use session scope (sessionId + toolCallId).
2. **Q2** (Response model): ✅ Resolved — use `action: "accept" | "decline" | "cancel"` per RFD.
3. **Q3** (Capability negotiation): ✅ Resolved — assume no capability exposure, assume form support, handle `-32602` gracefully.
4. **Q4** (ACP mode detection): ✅ Resolved — use `npm_lifecycle_script === 'pi-acp'` as primary signal.
5. **Q5** (Transport): ✅ Resolved — use `ctx.ui` methods; RPC layer handles translation.
6. **Q6** (Tool registration): ✅ Resolved — register at extension load time, gate on mode check.
7. **Q7** (Compaction): ✅ Resolved — use `session_before_compact` to cancel compaction while elicitation is pending.
8. **Q8** (pi-acp integration): ⏳ Open — pi-acp doesn't handle extension UI requests. Need to update pi-acp to translate extension UI requests to ACP elicitation protocol.
