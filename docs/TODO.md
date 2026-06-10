# TODO

## Implementation Tasks

- [ ] **Fix ACP tool execution event visibility** (pi-acp / IntelliJ ACP)
  - Problem: `tool_execution_start/update/end` events emitted by pi are not rendered in IntelliJ ACP interface
  - User only sees final result, making long operations appear to hang
  - Root cause: pi-acp or IntelliJ ACP client not displaying these events
  - Options:
    - File issue on pi-acp repo to forward/display these events
    - Check IntelliJ ACP plugin settings for progress display
    - Create extension workaround (e.g., status file polling)
  - Impact: Significant UX issue for all ACP users

- [ ] **Implement AgentBridge Port Scan** (`agentbridge_port_scan_plan.md`)
  - Lazy scan on first AgentBridge tool call
  - Auto-open project in IntelliJ if running
  - Session context for current project
  - Active project tracking for memory saves
  - CLI commands: `agentbridge:scan`, `agentbridge:list`

## Research / Design Tasks

- [X] **Determine AgentBridge tool visibility**
  - Which tools should be exposed to agent?
  - Which should be hidden in favor of other options (ctx_*, bash)?
  - Consider: some AgentBridge tools duplicate existing functionality
  - Document recommendations

- [ ] **Revisit memory system for multi-project work**
  - Current: engram tags memories by cwd project
  - Problem: cross-project work via AgentBridge mis-tags memories
  - Options:
    - Extend engram with active project tracking
    - Separate memory stores per project
    - New memory system designed for multi-project
  - Evaluate: is this a real problem at scale, or edge case?
