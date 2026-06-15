# Governed Tool Routing — User Guide

This document explains how to work with pi's governed routing system
to get the best results from your coding sessions.

## What the system does

Three layers of enforcement run automatically on every tool call:

1. **Safety gate** — blocks mutations when your target is vague
   ("this", "that", "just continue") without naming a concrete file or symbol
2. **Phase boundaries** — warns you when a tool doesn't match your declared
   work phase (e.g., trying to edit during exploration)
3. **Tool steering** — blocks bash commands that have better alternatives
   (grep, cat, ls, curl, etc.) and suggests the right tool

## How to work with it: declare your phase

The most important thing you can do is tell the agent what phase
you're in. The agent uses this to route tools correctly.

At the start of a task or when switching phases, say:

```
Phase: explore — I need to understand how the auth module works
Phase: decide — I'm choosing between JWT and session-based auth
Phase: implement — I'm editing auth middleware
Phase: validate — I'm running tests after the change
Phase: handoff — I'm saving context for the next session
Phase: archive — I'm closing out this work, done
```

The agent will declare its phase in responses. The hooks read these
declarations and enforce phase boundaries automatically.

## The six phases

| Phase | What you can do | Blocked |
|-------|----------------|---------|
| **explore** | Read files, find references, understand architecture, check git status | Editing, refactoring, build, test |
| **decide** | Compare options, check type hierarchies, record decisions | Editing before direction is chosen |
| **implement** | Edit files, refactor, rename, insert code, format, optimize imports | Exploring new areas without declaring phase change |
| **validate** | Compile, run tests, check coverage, inspect regressions | New edits during validation |
| **validate** | Compile, run tests, check coverage, inspect regressions. Also: code review reporting, research synthesis | New edits during validation |
| **handoff** | Save session, compress context | Any tool calls — handoff is for state preservation only |
| **archive** | Close out when complete, save session summary | Implement or validate after completion |

### Phase transition rules

- any -> explore: always allowed — start fresh understanding
- explore -> decide: allowed when you understand the code well enough
- decide -> implement: **blocked** when your target is vague
  ("the previous conclusion", "just do this"). Name the file or symbol.
- implement -> validate: allowed as soon as there's code to check
- validate -> handoff: use when pausing, context is long, or handing to another session
- validate -> archive: use when the goal is complete enough to stop

## What happens when rules fire

### Safety gate (Layer 1)

```
[routing-hooks] Missing referent — your last message contains
'this', 'that', or 'just continue' without naming a concrete target.
Name the file, symbol, or object before mutating.
```

**Why**: The most common routing error is acting on "just do this"
when the agent has lost track of what "this" is. This gate forces
you to be explicit before file changes.

**What to do**: Say "rename UserService to AccountService in src/auth/user.ts"
instead of "rename it."

### Phase boundary (Layer 2)

```
[routing-hooks] refactor is not in the explore phase toolset.
Allowed in explore: search_symbols, find_references, ...
If you meant to change phase, declare it first.
```

**Why**: Trying to edit during exploration wastes context and often
targets the wrong code. Changing phase requires an explicit decision.

**What to do**: Declare "Phase: implement" before editing, or confirm
you want to edit in explore phase (the warning is advisory, not blocking).

### Tool steering (Layer 3)

```
[routing-hooks] grep -> agentbridge/find_references for semantic
search. For text patterns, use ctx_grep.
```

**Why**: Bash tools pollute context with raw output. AgentBridge tools
return structured results using fewer tokens.

**What to do**: Use the suggested alternative. After the first two hints,
the bash command is blocked outright.

## Task types and default flows

The system recognizes these task types and suggests phase chains:

| Task type | Default flow | Example |
|-----------|-------------|---------|
| bug_fix | explore -> decide -> implement -> validate | "Login times out after 30s" |
| feature_impl | explore -> decide -> implement -> validate | "Add OAuth login flow" |
| refactor | explore -> decide -> implement -> validate | "Split this 800-line module" |
| code_review | explore -> validate | "Review this PR for security" |
| research | explore -> validate | "How does the caching layer work?" |
| config_change | explore -> decide -> implement -> validate | "Update ESLint config" |
| debug_test | explore -> decide -> implement -> validate | "Fix the flaky payment test" |
| delegate | explore -> implement | "Review all 12 auth files" |

## Available tools by phase

### Explore tools — understanding code

- `search_symbols` — find classes, methods, fields by name
- `find_references` — all usages of a symbol across the project
- `find_implementations` — interface/abstract implementations
- `go_to_declaration` — navigate to where a symbol is defined
- `get_call_hierarchy` — all callers of a function
- `get_type_hierarchy` — supertypes and subtypes
- `get_class_outline` — full API of any class
- `get_documentation` — Javadoc/KDoc/docstrings
- `get_file_outline` — structure of a file
- `get_active_file` — currently open editor file
- `get_project_info` — project name, SDK, modules

### Implement tools — editing code

- `refactor` — safe rename or safe-delete across all references
- `replace_symbol_body` — replace a method/class body by name
- `insert_before_symbol` / `insert_after_symbol` — PSI-aware insertion
- `optimize_imports` — fix all missing imports
- `format_code` — format with IDE code style
- `rename_file` — rename file in place
- `move_file` — ref-aware file move

### Validate tools — checking correctness

- `get_compilation_errors` — fast build error check
- `get_problems` — editor diagnostics
- `get_coverage` — code coverage data
- `build_project` — full incremental build
- `read_build_output` — build tool output

## The BM25S pre-filter

For large tool selection (40+ AgentBridge tools), a BM25S lexical
pre-filter narrows the catalog to the top 3-5 tools for your task.

```
python scripts/tool_routing/bm25s_query.py "find all callers of authenticate"
```

Returns the top-matching tools with scores. Phase-aware:

```
python scripts/tool_routing/bm25s_query.py "rename PaymentService" --phase implement
```

This runs automatically when the agent selects AgentBridge tools.
You don't need to call it directly — the agent uses it during routing.

## Quick reference

| If you see... | Do this |
|---------------|---------|
| "Missing referent" block | Name the concrete file/symbol/object |
| "Not in phase toolset" warning | Declare phase change or confirm intent |
| "grep -> agentbridge" steer | Use agentbridge/find_references instead of grep |
| "cat -> read" steer | Use read tool or ctx_execute_file |
| "edit requires prior read" block | Call read() on the file first |
| AgentBridge connection error | Run agentbridge_scan to reconnect |
