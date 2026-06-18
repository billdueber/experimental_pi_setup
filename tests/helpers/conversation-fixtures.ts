/**
 * Pre-recorded conversation entry shapes for test use.
 * Used by routing-hooks, bm25s-router, and E2E tests.
 */

/** Minimal fixture: single user message. */
export const FIXTURE_USER_ONLY = [
  { type: "message", role: "user", content: "Fix the login button" },
];

/** Agent declares explore phase. */
export const FIXTURE_PHASE_EXPLORE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I need to look at the code first. Phase: explore",
  },
];

/** Agent declares decide phase. */
export const FIXTURE_PHASE_DECIDE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I understand the structure. The issue is a null check. Phase: decide",
  },
];

/** Agent declares implement phase. */
export const FIXTURE_PHASE_IMPLEMENT = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I'll add the null check now. Phase: implement",
  },
];

/** Agent declares validate phase. */
export const FIXTURE_PHASE_VALIDATE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "The edit is done. Let me verify it compiles. Phase: validate",
  },
];

/** Agent declares handoff phase. */
export const FIXTURE_PHASE_HANDOFF = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "All done. Summarizing for handoff. Phase: handoff",
  },
];

/** Agent declares archive phase. */
export const FIXTURE_PHASE_ARCHIVE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "Complete. Archiving the session. Phase: archive",
  },
];

/** Agent never declares a phase. */
export const FIXTURE_NO_PHASE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "Let me look at the code first. Opening the file...",
  },
];

/** Agent declares phase in earlier message, not the latest. */
export const FIXTURE_PHASE_IN_EARLIER = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "Let me look at the code first. Phase: explore",
  },
  { type: "tool_call", toolName: "agentbridge", input: { tool: "get_call_hierarchy" } },
  { type: "tool_result", toolName: "agentbridge", output: "..." },
  {
    type: "message",
    role: "assistant",
    content: "I see the issue now.",
  },
];

/** 12 assistant messages, phase declaration is 11 msgs from the end.
 *  Scan limit = 10, so "Phase: implement" should NOT be found.
 *  Assistant msgs: "Step 1" through "Step 10", then 1 non-phase msg,
 *  then "Phase: implement" before others — making implement the
 *  11th assistant from the end (past the 10-message scan limit). */
export const FIXTURE_DEEP_CONVERSATION = (() => {
  const entries: any[] = [
    { type: "message", role: "user", content: "Do things" },
  ];
  // Phase declaration first (oldest)
  entries.push({
    type: "message",
    role: "assistant",
    content: "Phase: implement",
  });
  // Then 11 non-phase messages after it
  for (let i = 0; i < 11; i++) {
    entries.push({
      type: "message",
      role: "assistant",
      content: `Step ${i + 1}`,
    });
  }
  return entries;
})();

/** Missing referent: user asks mutating action with vague target. */
export const FIXTURE_MISSING_REFERENT = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I can do that.",
  },
  {
    type: "message",
    role: "user",
    content: "handle this",
  },
];

/** Missing referent with "just continue" from user. */
export const FIXTURE_JUST_CONTINUE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "I need concrete target.",
  },
  {
    type: "message",
    role: "user",
    content: "just continue",
  },
];

/** Long user message with "this" — now should be flagged. */
export const FIXTURE_LONG_WITH_THIS = [
  { type: "message", role: "assistant", content: "Phase: implement" },
  {
    type: "message",
    role: "user",
    content:
      "Please refactor this part we discussed earlier and also clean up imports, check style, and do any related updates in same flow so whole thing stays consistent across files and folders before validating results.",
  },
];

/** Tool result with read path tracking. */
export const FIXTURE_WITH_READ = (filePath: string) => [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "tool_call",
    toolName: "read",
    input: { path: filePath },
  },
  {
    type: "tool_result",
    toolName: "read",
    input: { path: filePath },
    output: "file contents here",
  },
  {
    type: "message",
    role: "assistant",
    content: "Phase: implement",
  },
];

/** User explicitly authorizing AGENTS.md edit. */
export const FIXTURE_AGENTS_MD_AUTHORIZED = [
  {
    type: "message",
    role: "user",
    content: "Update the AGENTS.md phase definitions for the new workflow",
  },
];

// ── Section 7.6: History resolution fixtures ─────────────────────────────

/** Assistant mentions "UserService class" in response. */
export const FIXTURE_HISTORY_USER_SERVICE_CLASS = [
  { type: "message", role: "user", content: "Show me the user service" },
  {
    type: "message",
    role: "assistant",
    content: "I found the UserService class in AuthService.ts. It handles authentication.",
  },
];

/** Assistant mentions "authenticate method". */
export const FIXTURE_HISTORY_AUTHENTICATE_METHOD = [
  { type: "message", role: "user", content: "Fix the auth logic" },
  {
    type: "tool_call",
    toolName: "agentbridge",
    input: { tool: "find_references", args: '{"symbol": "UserService"}' },
  },
  {
    type: "tool_result",
    toolName: "agentbridge",
    output: "...",
  },
  {
    type: "message",
    role: "assistant",
    content: "The authenticate method is called in 3 places. Let me trace it.",
  },
];

/** Assistant mentions file path. */
export const FIXTURE_HISTORY_FILE_MENTION = [
  { type: "message", role: "user", content: "Check the config" },
  {
    type: "message",
    role: "assistant",
    content: "Looking at config.ts for the settings structure.",
  },
];

/** Multiple symbols in history — most recent wins. */
export const FIXTURE_HISTORY_MULTIPLE_SYMBOLS = [
  { type: "message", role: "user", content: "Check service" },
  { type: "message", role: "assistant", content: "Found UserService class in users.ts." },
  { type: "message", role: "user", content: "Now check auth" },
  { type: "message", role: "assistant", content: "The authenticate method in AuthService.ts is the key." },
  { type: "message", role: "user", content: "fix that method" }, // Should resolve to authenticate
];

/** History with file in tool output. */
export const FIXTURE_HISTORY_TOOL_OUTPUT_FILE = [
  { type: "message", role: "user", content: "Find the issue" },
  {
    type: "tool_call",
    toolName: "agentbridge",
    input: { tool: "get_file_outline", args: '{"file": "AuthService.ts"}' },
  },
  {
    type: "tool_result",
    toolName: "agentbridge",
    output: '{"file": "AuthService.ts", "symbols": [...]}',
  },
  { type: "message", role: "user", content: "fix that file" },
];

/** History scan depth: 2 exchanges back. */
export const FIXTURE_HISTORY_DEPTH_2 = [
  { type: "message", role: "assistant", content: "Found ClassA in fileA.ts. Phase: explore" },
  { type: "message", role: "user", content: "next step" },
  { type: "message", role: "assistant", content: "Found ClassB in fileB.ts. Phase: decide" },
  { type: "message", role: "user", content: "fix that class" }, // Should find ClassB at depth 3, not ClassA
];

/** History with generic "that" (should NOT trigger). */
export const FIXTURE_HISTORY_GENERIC_THAT = [
  { type: "message", role: "user", content: "Is this right?" },
  { type: "message", role: "assistant", content: "That is correct." }, // No <SE> after "that"
  { type: "message", role: "user", content: "proceed" }, // "that" was generic, no resolution
];

/** Empty history. */
export const FIXTURE_HISTORY_EMPTY: any[] = [];
