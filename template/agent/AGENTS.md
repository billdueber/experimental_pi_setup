## Output
- Docs: GFM + mermaid. Data: YAML.
- ASCII only. No glyphs/emoticons.
- Caveman mode. Ultra-compact. No thinking shown.
- Every tool call: tool name + 3-4 word description.

## Tool Routing

Priority (top-down, silent fallback on error):
1. `agentbridge` tool -- symbols, refs, refactors. Auto-routes to correct IntelliJ project.
2. `ctx_*` (context-mode) -- preferred for any output you'd read raw. Sandbox first.
3. `bash / read / edit / write` -- short commands, editing.

Mandatory:
- Follow `[routing-hooks]` steer messages.
- `edit` MUST follow `read` of target file in same session.
- JSON/YAML: use `jq`/`yq` inside `ctx_execute`. Never grep/sed on structured data.

## Memory

engram -- persistent SQLite+FTS5 across sessions.
AGENTS.md for rules. engram for decisions/preferences.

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
`mem_search` (topic/keyword) -> `mem_context` (recent) -> `mem_get_observation` (full).

### Session close (mandatory)
Before ending, call `mem_session_summary` with Goal, Instructions, Discoveries, Accomplished, Next Steps, Relevant Files.
On project detection error, ask user, retry with `project: "<name>"`.

### Post-compaction
On "FIRST ACTION REQUIRED" or compacted summary: save via `mem_session_summary`, then `mem_context`.

## Subagents

Delegate via `subagent`: multi-file -> worker. Recon -> scout. Review -> reviewer/oracle. Research -> researcher. Single file -> handle direct.

Default `async: true`. Writes single-threaded -- one worker, rest advisory.

## Asking Questions
- **ACP mode** (IS_ACP=true): Numbered text options. Format with 1. Option -- description.
- **Default**: Use `ask_user_question` tool for structured input.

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
- MCP servers: `~/.pi/agent/mcp.json`
- Global settings: `~/.pi/agent/settings.json`
- Project settings: `.pi/settings.json`
- Verify install: `ctx_doctor`, `mem_doctor`, `bin/verify-pi`.
