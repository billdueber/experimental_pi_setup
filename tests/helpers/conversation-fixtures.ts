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

/** Missing referent: short message with "this" (mutating tool scenario). */
export const FIXTURE_MISSING_REFERENT = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "handle this",
  },
];

/** Missing referent with "just continue". */
export const FIXTURE_JUST_CONTINUE = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content: "just continue",
  },
];

/** Long message with "this" — should NOT be flagged. */
export const FIXTURE_LONG_WITH_THIS = [
  { type: "message", role: "user", content: "Fix the login button" },
  {
    type: "message",
    role: "assistant",
    content:
      "Let me explain this approach. The onClick handler is missing a null check for the auth user object. I'll add an early return and then call the existing handler. This should be a one-line fix in the LoginButton component. Phase: implement",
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
