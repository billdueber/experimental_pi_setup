/**
 * Mock file outline responses for cursor resolution tests.
 * Covers Section 7.3: Cursor miss fallback rules.
 */

import type { CursorResolution } from "../../resolution";

// Section 7.4.2: Basic outline responses
export const OUTLINE_WITH_METHOD = (file: string, startLine: number, endLine: number, methodName: string): CursorResolution => ({
  file,
  symbol: methodName,
  type: "METHOD",
  line: startLine,
  source: "cursor" as const,
});

export const OUTLINE_WITH_CLASS = (file: string, startLine: number, endLine: number, className: string): CursorResolution => ({
  file,
  symbol: className,
  type: "CLASS",
  line: startLine,
  source: "cursor" as const,
});

// Section 7.3: Rule 2 — Blank line above SE
export const BLANK_LINE_ABOVE_METHOD = [
  {
    name: "method starts 1 line below cursor",
    cursorLine: 42,
    outline: OUTLINE_WITH_METHOD("test.ts", 43, 60, "getUser"),
    shouldResolve: true,
  },
  {
    name: "method starts 2 lines below cursor",
    cursorLine: 42,
    outline: OUTLINE_WITH_METHOD("test.ts", 44, 60, "getUser"),
    shouldResolve: true,
  },
  {
    name: "method starts 3 lines below cursor (fails Rule 2)",
    cursorLine: 42,
    outline: OUTLINE_WITH_METHOD("test.ts", 45, 60, "getUser"),
    shouldResolve: false,
  },
];

// Section 7.3: Rule 3 — Comment block
export const COMMENT_BLOCK_ABOVE = [
  {
    name: "method within 5 lines, comment contains method name",
    cursorLine: 38,
    outline: OUTLINE_WITH_METHOD("test.ts", 42, 60, "authenticate"),
    commentContent: "// authenticate user by token",
    shouldResolve: true,
  },
  {
    name: "method at line 6 (exactly 5 lines)",
    cursorLine: 38,
    outline: OUTLINE_WITH_METHOD("test.ts", 43, 60, "authenticate"),
    shouldResolve: true,
  },
  {
    name: "method at line 7 (>5 lines, fails Rule 3)",
    cursorLine: 38,
    outline: OUTLINE_WITH_METHOD("test.ts", 44, 60, "authenticate"),
    shouldResolve: false,
  },
];

// Section 7.3: Rule 4 — Everything else (unresolvable)
export const RULE_4_CASES = [
  {
    name: "cursor in import block",
    cursorLine: 5,
    outline: null,
    shouldResolve: false,
    reason: "import is not a resolvable SE",
  },
  {
    name: "cursor at EOF",
    cursorLine: 200,
    outline: null,
    shouldResolve: false,
    reason: "no SE below cursor",
  },
  {
    name: "cursor in string literal",
    cursorLine: 10,
    outline: null,
    shouldResolve: false,
    reason: "string literal context",
  },
  {
    name: "empty outline",
    cursorLine: 42,
    outline: null,
    shouldResolve: false,
    reason: "no outline available",
  },
];

// Section 7.4.3: Symbol matching (innermost-first)
export const NESTED_SYMBOL_OUTLINE = {
  file: "nested.ts",
  symbols: [
    { symbol: "OuterClass", type: "CLASS", line: 1, endLine: 200 },
    { symbol: "InnerClass", type: "CLASS", line: 30, endLine: 80 },
    { symbol: "method", type: "METHOD", line: 35, endLine: 50 },
  ],
  cursorLine: 38,
  expectedResolution: { symbol: "method", type: "METHOD" },
};

// Section 7.4.2: Multi-symbol outline
export const MULTIPLE_CLASS_OUTLINE = {
  file: "multi.ts",
  symbols: [
    { symbol: "ClassA", type: "CLASS", line: 1, endLine: 50 },
    { symbol: "ClassB", type: "CLASS", line: 55, endLine: 100 },
  ],
  cursorLine: 60,
  expectedResolution: { symbol: "ClassB", type: "CLASS" },
};

// Section 7.2.3: Availability flag scenarios
export const AVAILABILITY_FLAG_SCENARIOS = [
  { flag: true, shouldAttemptResolution: true },
  { flag: false, shouldBlock: true },
  { flag: null, shouldAttemptResolution: true }, // undefined = try and fallback
];

// Section 7.4.1: get_active_file responses
export const ACTIVE_FILE_RESPONSES = {
  success: { file: "UserService.ts", line: 42 },
  noSelection: { file: "test.ts", line: 1 },
  nullFile: null,
};

// Section 7.4.2: get_file_outline responses
export const FILE_OUTLINE_RESPONSES = {
  classWithMethod: {
    file: "AuthService.ts",
    symbols: [
      { symbol: "AuthService", type: "CLASS", line: 1, endLine: 100 },
      { symbol: "authenticate", type: "METHOD", line: 10, endLine: 30 },
      { symbol: "validateToken", type: "METHOD", line: 35, endLine: 50 },
    ],
  },
  onlyFile: {
    file: "standalone.ts",
    symbols: [],
  },
};