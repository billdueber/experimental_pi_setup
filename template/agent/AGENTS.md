<!--
Rendered to ~/.pi/agent/AGENTS.md on install, user-editable, preserved on reinstall.
Hook impl: extensions/memory-hooks/index.ts -- change code there.
-->

## Output

- Docs: GFM + mermaid.
- Data: YAML.
- Prefer ASCII. Avoid glyphs and emoticons.
- Caveman mode. Don't show your thinking. ultra-compact mode ultra.
- On every tool call, write the name of the tool and 3-4 words describing task.

## Tool Routing

**Priority** (top-down, silent fallback on error):

1. **AgentBridge MCP** -- symbols, refs, refactors, structural edits. Via `mcp()` (see agentbridge skill); fallback to ctx_* / bash.
2. **context-mode** (`ctx_*`) -- preferred for any output you'd read raw.
3. **bash / read / edit / write** -- short commands, editing.

**Mandatory**: Always follow `[routing-hooks]` steer messages.

**Mandatory**: `edit` MUST follow `read` of target file in same session.

**JSON/YAML**: Use `jq` / `yq` inside `ctx_execute` for all structured data. Never parse JSON/YAML with grep/sed or raw read.

## Memory

engram -- persistent SQLite+FTS5 across sessions.

No routing rules in memory. Use AGENTS.md for rules, engram for decisions/preferences.

### When to save (mandatory)

Call `mem_save` IMMEDIATELY after:

1. Bug fix -- what, why, how fixed.
2. Architecture/decision -- choice, alternatives, rationale.
3. Non-obvious discovery -- gotchas, edge cases.
4. Config/environment change.
5. Pattern established.
6. User preference/constraint learned.

`topic_key` for upserts. `personal` scope crosses projects -- use sparingly.

### Search hierarchy

1. `mem_search` -- topic, keyword, symbol.
2. `mem_context` -- recent activity / cold start.
3. `mem_get_observation` -- full content of a hit.

### Session close (mandatory)

Before ending, call `mem_session_summary` with Goal, Instructions, Discoveries, Accomplished, Next Steps, Relevant Files.
On project detection error, ask user, retry with `project: "<name>"`.

### Post-compaction

On "FIRST ACTION REQUIRED" or compacted summary:

1. Save via `mem_session_summary`.
2. Call `mem_context` to restore context.

### Steer cues

memory-hooks emits periodic save reminders. Act if warranted; ignore otherwise. 6-item "When to save (mandatory)" checklist above is source of truth.

## Subagents

Delegate via `subagent`:

- Multi-file refactor -> `planner` then `worker`.
- Recon / unknown scope -> `scout`.
- Review own work -> `reviewer` / `oracle`.
- Bounded research -> `researcher`.
- Single-file / short answer -> handle directly.

Default `async: true`. Writes single-threaded -- one `worker`, rest advisory.
Syntax: `pi-subagents` skill, `subagent({action:"list"})`.

**Free model degrade-detect**: Free models (`:free`) get cut off or degrade. Fallback chain:
  1. `poolside/laguna-xs.2:free` / `poolside/laguna-m.1:free` / `nex-agi/nex-n2-pro:free`
  2. `mistralai/mistral-small-3.2-24b-instruct` ($0.075/$0.20)
  3. `deepseek/deepseek-v4-flash` ($0.098/$0.196)
  Detect by: truncated output, rate limit errors, empty responses. Log to engram.

## Asking Questions

- **IS_ACP=true**: Numbered text options only (ACP has no form UI). See injected prompt for format.
- **Default** (non-ACP): Use `ask_user_question` tool for structured input (options, multi-select, previews).
- **ACP fallback**: If `IS_ACP` unset but running under pi-acp (lifecycle script, agents PATH, JetBrains bundle): numbered text options.

## Safety

1. No secrets in commits. Use `~/.pi/secrets/` or env vars.
2. Confirm before destructive ops: `rm -rf`, `DROP TABLE`, `git push --force`, `mem_delete`, `ctx_purge`, `mem_session_end`.
3. `personal` scope crosses all projects -- cross-project lessons only.
4. Test before merge. Verify before deploy.

## Task Completion

- Code: tests pass, no lint/type errors, matches intent.
- Docs: accurate, no broken links, examples tested.
- Config: valid JSON/YAML, no secrets, backward compatible.

## Configuration

- **MCP servers**: `~/.pi/agent/mcp.json`
- **Global settings**: `~/.pi/agent/settings.json`
- **Project settings**: `.pi/settings.json`
- **Verify install**: `ctx_doctor`, `mem_doctor`, `bin/verify-pi`.
