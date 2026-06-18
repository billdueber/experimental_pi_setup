# ADR-002: Cursor Miss Fallback Rules#

## Status#

Proposed#

## Supersedes / Depends on#

Depends on ADR-001 (trigger patterns)#

## Date#

2026-06-14#

## Key Terms#

- **cursor miss**: Cursor position that doesn't directly map to a structural element (blank line, comment, import, EOF)#
- **nearest SE**: Nearest structural element (class, method, etc.) to cursor position#
- **documented SE**: Structural element that a comment block is documenting#

## Decision Drivers#

- Must handle cursor in blank line, comment, import, EOF#
- Must NOT incorrectly resolve to wrong structural element#
- Should be predictable to the user (consistent behavior)#
- Should minimize "I'm not sure" responses#

## Context#

When "this method" is triggered and cursor is in a blank line between methods, we need fallback rules. The `get_file_outline` tool returns structural elements with line numbers, but cursor may not be on any of them.#

Current behavior: Layer 1 blocks with "Missing referent". New behavior should resolve or gracefully fail.#

## Decision#

Use three fallback rules in order:

### Rule 1: "this file" and "this line" always resolve#

- "this file" → `get_active_file` (always works if IntelliJ running)#
- "this line" → cursor line number from `get_active_file`#

No fallback needed — these always resolve.#

### Rule 2: Blank line directly above <SE>#

If cursor is in a blank line and the nearest structural element below it is within 2 lines → resolve to that SE.#

Example: Cursor on line 42 (blank), method `authenticate()` starts at line 43 → resolve to `authenticate` method.#

### Rule 3: Comment block → documented SE#

If cursor is in a comment block and the next structural element below it is within 5 lines AND the comment contains the SE's name → resolve to that SE.#

Example: Cursor in comment "Authenticates user credentials" on line 38, method `authenticate()` at line 43 → resolve to `authenticate`.#

### Rule 4: Everything else → "I'm not sure"#

If Rules 1-3 don't apply → return: "I'm not sure what <SE> you're referring to. Can you clarify?"#

## Alternatives Considered#

### Always find nearest SE (no rules)#

- **Wins**: Simple — always returns something#
- **Loses**: Wrong resolution (cursor in imports → resolves to nearest class, which may be pages away)#
- **Rejected because**: Predictability matters more than always returning a result.#

### Block on cursor miss (no resolution)#

- **Wins**: Safe — never wrongly resolves#
- **Loses**: Forces user to move cursor, breaking flow#
- **Rejected because**: Fallback Rules 1-3 cover common cases. Rule 4 handles edge cases gracefully.#

### Use PSI (Program Structure Interface) to find enclosing element#

- **Wins**: Handles all cases (IntelliJ PSI knows enclosing method/class)#
- **Loses**: Requires calling `get_symbol_info` with cursor position (extra latency)#
- **Rejected because**: Can be added later as Rule 5. Rules 1-4 cover 90% of cases without extra calls.#

## Consequences#

### Positive#

- Covers common cursor positions (blank line above method, comment before method)#
- Graceful failure ("I'm not sure") instead of blocking#
- Extensible — new rules can be added without changing architecture#

### Negative#

- Rule 2/3 have distance thresholds (2 lines, 5 lines) — may need tuning#
- "this line" in a blank file (no structural elements) → Rule 4 ("I'm not sure")#
- Doesn't handle cursor in strings/templates (e.g., inside a string literal)#

### Neutral#

- Relies on `get_file_outline` returning accurate line numbers — validated in Q1 (investigation.md)#

## Open Questions#

- Should Rule 2 distance (2 lines) be configurable? (Default: 2, max: 5)#
- Should we add Rule 5 (PSI enclosing element) now or post-MVP?#

## Documentation Impact#

- `template/agent/extensions/routing-hooks/index.ts`: Implement fallback rules in `resolveVagueReferent()`#
- `plans/agentbridge_follow_the_cursor/initial_investigation.md`: Update "Cursor Miss Fallback Rules" section#
