<!--
Rendered to ~/.pi/agent/AGENTS.md on install, user-editable, preserved on reinstall.
Hook impl: extensions/memory-hooks/index.ts — change code there.
-->

## Output

- Docs: GFM + mermaid.
- Data: YAML.
- Prefer ASCII. Avoid glyphs and emoticons.
- Caveman mode. Don't show your thinking. 

## Tool Routing

**Priority** (top-down, silent fallback on error):

1. **AgentBridge MCP** — symbols, refs, refactors, structural edits. Via `mcp()` (see agentbridge skill); fallback to ctx_* / bash.
2. **context-mode** (`ctx_*`) — preferred for any output you'd read raw.
3. **bash / read / edit / write** — short commands, editing.

**Route by intent:**

| Intent | Tool |
|---|---|
| Read file to `edit` | `read` (edit needs exact bytes) |
| Read file to derive answer | `ctx_execute_file` |
| Search across files | `rg` in `ctx_execute` |
| One command | `ctx_execute` |
| Several commands | `ctx_batch_execute` |
| Fetch docs | `ctx_fetch_and_index` then `ctx_search` |
| Recall indexed content | `ctx_search` |
| Symbol lookup / rename | AgentBridge MCP |
| Short command (`pwd`, `git status`) | `bash` |
| Edit / write / mkdir | `edit` / `write` / `bash` |

**Mandatory**: `edit` MUST follow `read` of target file in same session.

## Memory

engram — persistent SQLite+FTS5 across sessions.

No routing rules in memory. Use AGENTS.md for rules, engram for decisions/preferences.

### When to save (mandatory)

Call `mem_save` IMMEDIATELY after:

1. Bug fix — what, why, how fixed.
2. Architecture/decision — choice, alternatives, rationale.
3. Non-obvious discovery — gotchas, edge cases.
4. Config/environment change.
5. Pattern established.
6. User preference/constraint learned.

`topic_key` for upserts. `personal` scope crosses projects — use sparingly.

### Search hierarchy

1. `mem_search` — topic, keyword, symbol.
2. `mem_context` — recent activity / cold start.
3. `mem_get_observation` — full content of a hit.

### Session close (mandatory)

Before ending, call `mem_session_summary` with Goal, Instructions, Discoveries, Accomplished, Next Steps, Relevant Files.
On project detection error, ask user, retry with `project: "<name>"`.

### Post-compaction

On "FIRST ACTION REQUIRED" or compacted summary:

1. Save via `mem_session_summary`.
2. Call `mem_context` to restore context.

### Steer cues

memory-hooks emits periodic save reminders. Act if warranted; ignore otherwise. 6-item checklist above is source of truth.

## Subagents

Delegate via `subagent`:

- Multi-file refactor -> `planner` then `worker`.
- Recon / unknown scope -> `scout`.
- Review own work -> `reviewer` / `oracle`.
- Bounded research -> `researcher`.
- Single-file / short answer -> handle directly.

Default `async: true`. Writes single-threaded — one `worker`, rest advisory.
Syntax: `pi-subagents` skill, `subagent({action:"list"})`.

## Safety

1. No secrets in commits. Use `~/.pi/secrets/` or env vars.
2. Stay in workspace. Allowed tool-state roots: `~/.pi/`, `~/.local/share/`, `~/Library/Application Support/` (macOS), system temp.
3. Confirm before destructive ops: `rm -rf`, `DROP TABLE`, `git push --force`, `mem_delete`, `ctx_purge`, `mem_session_end`.
4. `personal` scope crosses all projects — cross-project lessons only.
5. Test before merge. Verify before deploy.

## Task Completion

- Code: tests pass, no lint/type errors, matches intent.
- Docs: accurate, no broken links, examples tested.
- Config: valid JSON/YAML, no secrets, backward compatible.

## Configuration

- **MCP servers**: `~/.pi/agent/mcp.json`
- **Global settings**: `~/.pi/agent/settings.json`
- **Project settings**: `.pi/settings.json`
- **Verify install**: `ctx_doctor`, `mem_doctor`, `bin/verify-pi`.
