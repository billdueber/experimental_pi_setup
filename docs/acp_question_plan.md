# ACP Elicitation Extension Plan

Implement the Agent Client Protocol elicitation feature per [RFD](https://agentclientprotocol.com/rfds/elicitation).

## What is Elicitation?

Agents request structured user input during a session. Two modes:
- **Form mode**: In-band JSON Schema forms (text, number, boolean, enum selections)
- **URL mode**: Out-of-band browser flows (OAuth, sensitive auth)

## Core Protocol

### Message Flow (Form Mode)

```
Agent                    Client
  |-- elicitation/create -->|
  |                         | (render UI form)
  |<-- elicitation/response -|
  |-- continue turn ------>|
```

### Message Flow (URL Mode)

```
Agent                    Client
  |-- error -32042 ------->|
  |   (URLElicitationRequired)
  |                         | (open browser for OAuth)
  |<-- completion notify ---|
  |-- retry original req -->|
```

## Implementation Structure

### Files to Create

```
extensions/acp-elicitation/
├── SKILL.md           # Agent instructions for using elicitation
├── index.ts           # Extension hook + tool registration
├── tools/
│   ├── elicitation-create.ts    # Send form/URL elicitation request
│   └── elicitation-complete.ts  # Handle completion notification
├── schemas/
│   └── json-schema.ts          # JSON Schema subset validator
├── ui/
│   ├── form-renderer.ts        # Render form mode UI
│   └── url-handler.ts          # Handle URL mode flows
└── tests/
    └── elicitation.test.ts
```

## Phase 1: Core Protocol (Form Mode)

### 1.1 JSON Schema Validator

Restricted JSON Schema subset per spec:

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

### 1.2 Elicitation Tool

Agent-facing tool: `acp_elicitation_create`

```typescript
interface ElicitationCreateParams {
  mode: 'form' | 'url';
  message: string;
  // form mode
  requestedSchema?: ElicitationSchema;
  // url mode
  elicitationId?: string;
  url?: string;
}
```

### 1.3 Client Capability Declaration

Extend `initialize` params:

```typescript
interface ClientCapabilities {
  elicitation?: {
    form?: { supported: true };
    url?: { supported: true };
  };
}
```

## Phase 2: URL Mode (OAuth Flows)

### 2.1 URLElicitationRequiredError (-32042)

Agent returns error when auth needed:

```json
{
  "jsonrpc": "2.0",
  "error": {
    "code": -32042,
    "message": "This request requires authorization.",
    "data": {
      "elicitations": [{
        "mode": "url",
        "elicitationId": "github-oauth-123",
        "url": "https://agent.example.com/connect?elicitationId=github-oauth-123",
        "message": "Please authorize access to your GitHub repositories."
      }]
    }
  }
}
```

### 2.2 Completion Notification

Client notifies agent after URL flow completes:

```json
{
  "jsonrpc": "2.0",
  "method": "elicitation/complete",
  "params": {
    "elicitationId": "github-oauth-123",
    "status": "completed" | "failed" | "cancelled"
  }
}
```

## Phase 3: Security Requirements

Per spec, MUST enforce:

1. **URL mode**:
   - No sensitive info in URLs
   - No pre-authenticated URLs
   - HTTPS required (non-dev)
   - User must consent before opening
   - Show full URL for examination

2. **Form mode**:
   - Client validates against schema before sending
   - Agent validates received data
   - No password type (MCP prohibits sensitive data in forms)

3. **Phishing prevention**:
   - Agent verifies user identity
   - Use agent connect endpoints, not direct provider URLs

## Phase 4: Pi Integration

### 4.1 TUI Rendering

```typescript
// Form mode: render JSON Schema as TUI form
// - String input: text field
// - Enum: radio buttons or select
// - Boolean: toggle
// - Number: slider or input
// - Array: multi-select checkboxes

// URL mode: show message + URL
// - "Open in browser?" prompt
// - Display full URL for inspection
```

### 4.2 Tool Registration

```typescript
// In extension setup:
registerTool('acp_elicitation_create', {
  description: 'Request structured input from user',
  handler: elicitationCreateHandler,
});

registerTool('acp_elicitation_complete', {
  description: 'Notify agent of URL flow completion',
  handler: elicitationCompleteHandler,
});
```

### 4.3 Hook Integration

```typescript
// PreToolUse hook: intercept elicitation/create
// PostToolUse hook: handle responses

// Compaction hook: save pending elicitations state
// Resume hook: restore pending elicitation context
```

## Phase 5: Testing

### Unit Tests

- [ ] JSON Schema validator (valid/invalid schemas)
- [ ] Schema property type checking
- [ ] Enum/oneOf/anyOf parsing
- [ ] Required field validation

### Integration Tests

- [ ] Form mode: agent request -> client render -> response
- [ ] URL mode: error -32042 -> completion notification
- [ ] Capability negotiation during initialize
- [ ] Error handling (-32602 for invalid params)

### Security Tests

- [ ] URL mode: no sensitive info in URL
- [ ] URL mode: user consent required
- [ ] Form mode: schema validation before response
- [ ] Phishing prevention checks

## Success Criteria

1. Agents can request structured user input via form mode
2. Agents can trigger OAuth flows via URL mode
3. Client validates responses against JSON Schema
4. Security requirements enforced
5. TUI renders forms correctly
6. Compaction preserves pending elicitation state

## Open Questions

1. Should elicitation responses be cached for retry?
2. How to handle concurrent elicitation requests?
3. Should there be a timeout for pending elicitations?
4. Integration with existing MCP elicitation (if any)?
