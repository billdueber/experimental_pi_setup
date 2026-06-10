---
name: agentbridge
description: >
  Use AgentBridge MCP tools for semantic code operations in IntelliJ IDEA.
  Triggers: rename symbol, find references, find usages, go to definition,
  find implementations, type hierarchy, call hierarchy, extract method,
  inline variable, safe delete, move class, refactor, symbol search,
  search symbols, get documentation, javadoc, kdoc, docstring,
  apply quickfix, format code, optimize imports, get compilation errors,
  get problems, build project, run tests, debug, breakpoints.
  Use when working with Ruby, Java, Kotlin, or any language open in IntelliJ.
allowed-tools: mcp
---

# AgentBridge -- Semantic Code Tools

All tools called via mcp({tool: "agentbridge_<name>", args: "{...}"}).
AgentBridge must be running (IntelliJ open, plugin active on port 8642).
On connection error, fall back to read/edit/rg. Do NOT retry in a loop.

## Primary tools

| Operation | Tool | Key args |
|---|---|---|
| Find symbol by name | agentbridge_search_symbols | query, type (class/method/field) |
| All usages of symbol | agentbridge_find_references | file, line, column |
| Implementations of interface | agentbridge_find_implementations | file, line, column |
| Callers of a method | agentbridge_get_call_hierarchy | file, line, column |
| Class/method structure | agentbridge_get_file_outline | path |
| Library class API | agentbridge_get_class_outline | className (FQN) |
| Symbol docs | agentbridge_get_documentation | symbol (FQN) |
| Rename / extract / inline | agentbridge_refactor | action, file, line, column, newName / methodName |
| Replace method body | agentbridge_replace_symbol_body | file, symbol, newBody |
| Insert before symbol | agentbridge_insert_before_symbol | file, symbol, content |
| Insert after symbol | agentbridge_insert_after_symbol | file, symbol, content |
| Surgical text edit | agentbridge_edit_text | file, oldText, newText |
| Ref-aware file move | agentbridge_move_file | sourcePath, targetPath |

## Refactor actions
agentbridge_refactor supports: rename, extract_method, inline, safe_delete.
Example rename:

```
mcp({tool:"agentbridge_refactor", args:"{\"action\":\"rename\",\"file\":\"app/models/user.rb\",\"line\":5,\"column\":7,\"newName\":\"Account\"}"})
```

## Verification workflow (after each edit)
1. Check auto-highlights in the write tool result -- instant.
2. mcp({tool:"agentbridge_get_compilation_errors", args:"{}"}) -- after multi-file edits.
3. mcp({tool:"agentbridge_build_project", args:"{}"}) -- full build if needed.

## Multi-step edits
Set auto_format_and_optimize_imports: false for intermediate edits.
Call agentbridge_format_code + agentbridge_optimize_imports ONCE at end.
On mistake: mcp({tool:"agentbridge_undo", args:"{}"}) -- write+format = 2 undo steps.

## IDE indexing prerequisite
Symbol tools only work on files indexed in an IntelliJ content root.
If search_symbols returns empty for a known symbol --
1. Check agentbridge_get_indexing_status tool -- wait if busy.
2. If file is in project tree but unknown -- ask user to mark directory as source root
   (IntelliJ Project Structure Modules Sources).
3. If file is outside project -- use agentbridge_attach_external_dir for read-only access.
