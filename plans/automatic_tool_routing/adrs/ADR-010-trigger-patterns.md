# ADR-010: Trigger Patterns for Cursor-Aware Resolution

## Status

Proposed

## Supersedes / Depends on

Depends on ADR-005 (6-phase vocabulary)

## Date

2026-06-14

## Key Terms

- **trigger pattern**: Regex or token sequence that activates cursor-aware resolution
- **<SE>**: Structural element — file, class, method, function, variable, field, interface, enum, case statement, loop, if block, line
- **cursor phrase**: "under the cursor", "at the cursor", "where the cursor is"

## Decision Drivers

- Must match "this method", "this class", "this file", "this line", "this case statement"
- Must match cursor location phrases ("under the cursor")
- Must NOT match generic "this" (e.g., "this is correct")
- Should be maintainable (regex, not ML model)
- Should support future <SE> additions without regex rewrite

## Context

Current Layer 1 Safety Gate uses a simple regex to detect vague referents:

```typescript
const MISSING_REFERENT = /\b(this|that|previous\s+conclusion|just\s+continue|proceed\s+directly)\b/i;
```

This blocks ALL mutating tools when vague referents are detected. The new approach
should trigger resolution (not blocking) when the referent is resolvable via
IntelliJ cursor context ("this X") or conversation history ("that X").

Challenge: "this" appears in generic contexts ("this is correct", "this will work").
Trigger must distinguish "this <SE>" from generic "this".

## Decision

Use two trigger pattern categories:

### Category 1: "this <SE>"

Regex: `/\bthis\s+(file|class|method|function|variable|field|interface|enum|case|loop|block|line)\b/i`

Matches: "this method", "this class", "this file", "this line", "this case statement"

TODO: Validate against sample prompts — ensure "this function" matches Python `def` and JS `function`.

### Category 2: Cursor location phrases

Regex: `/\b(under|at)\s+(the\s+)?cursor\b|\bwhere\s+the\s+cursor\s+is\b/i`

Matches: "under the cursor", "at the cursor", "where the cursor is"

### Non-triggers (generic "this")

These do NOT trigger resolution:
- "this is correct"
- "this will work"
- "this should be fixed"

The word "this" alone (without <SE> or cursor phrase) is handled by the
existing `hasMissingReferent()` check — it blocks, doesn't resolve.

## Alternatives Considered

### Semantic detection (NLP)

- **Wins**: Handles "the method here", "current class" without explicit "this"
- **Loses**: Requires NLP model or LLM call (~200ms), overkill for pattern matching
- **Rejected because**: Regex is sufficient for explicit "this <SE>" patterns. Semantic variants can be added as synonyms later.

### ML model for trigger classification

- **Wins**: Learns user-specific patterns over time
- **Loses**: Complex, requires training data, latency
- **Rejected because**: Pattern set is small and stable. ML is post-MVP.

### Keyword list only (no regex)

- **Wins**: Simple, no regex maintenance
- **Loses**: Doesn't handle plural ("those methods"), variations ("underneath the cursor")
- **Rejected because**: Regex is needed for phrase variations.

## Consequences

### Positive

- Explicit trigger patterns — agent and user know what activates resolution
- Extensible — new <SE> can be added to regex without architecture change
- Fast — regex match is ~0.01ms, no latency impact

### Negative

- Regex maintenance — if <SE> vocabulary grows, regex needs update
- False positives — "this method" in a sentence like "I think this method is wrong" triggers resolution (probably OK — it's still about a method)

### Neutral

- Only handles English patterns — "ce method" (French) wouldn't trigger. Post-MVP if needed.

## Open Questions

- Should "the method here" (no "this") trigger resolution? Currently no — only explicit "this <SE>" and cursor phrases.
- Should plural forms ("those classes") trigger "that X" resolution? Currently not in trigger pattern — needs validation.

## Documentation Impact

- `template/agent/AGENTS.md`: Update §Intake gate with trigger patterns
- `template/agent/extensions/routing-hooks/index.ts`: Add trigger regex to Layer 0 (pre-routing)
- `plans/automatic_tool_routing/spoke-follow-the-cursor.md`: Update trigger patterns section