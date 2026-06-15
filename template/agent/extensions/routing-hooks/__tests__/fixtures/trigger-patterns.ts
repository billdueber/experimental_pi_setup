/**
 * Trigger patterns fixtures for cursor resolution tests.
 * Covers Section 7.1: "this X" matching, cursor phrases, non-triggers, etc.
 */

// Section 7.1.1: "this X" matching — all SE types
export const THIS_METHOD_CASES = [
  { input: "this method", expected: { type: "cursor", seType: "METHOD" } },
  { input: "fix this method", expected: { type: "cursor", seType: "METHOD" } },
  { input: "explain this method to me", expected: { type: "cursor", seType: "METHOD" } },
];

export const THIS_CLASS_CASES = [
  { input: "this class", expected: { type: "cursor", seType: "CLASS" } },
  { input: "refactor this class", expected: { type: "cursor", seType: "CLASS" } },
];

export const THIS_FILE_CASES = [
  { input: "this file", expected: { type: "cursor", seType: "FILE" } },
  { input: "edit this file", expected: { type: "cursor", seType: "FILE" } },
];

export const THIS_FUNCTION_CASES = [
  { input: "this function", expected: { type: "cursor", seType: "FUNCTION" } },
  { input: "rewrite this function", expected: { type: "cursor", seType: "FUNCTION" } },
];

export const THIS_VARIABLE_CASES = [
  { input: "this variable", expected: { type: "cursor", seType: "VARIABLE" } },
  { input: "check this variable", expected: { type: "cursor", seType: "VARIABLE" } },
];

export const THIS_FIELD_CASES = [
  { input: "this field", expected: { type: "cursor", seType: "FIELD" } },
  { input: "update this field", expected: { type: "cursor", seType: "FIELD" } },
];

export const THIS_INTERFACE_CASES = [
  { input: "this interface", expected: { type: "cursor", seType: "INTERFACE" } },
  { input: "implement this interface", expected: { type: "cursor", seType: "INTERFACE" } },
];

export const THIS_ENUM_CASES = [
  { input: "this enum", expected: { type: "cursor", seType: "ENUM" } },
  { input: "extend this enum", expected: { type: "cursor", seType: "ENUM" } },
];

export const THIS_CASE_CASES = [
  { input: "this case", expected: { type: "cursor", seType: "CASE" } },
  { input: "fix this case statement", expected: { type: "cursor", seType: "CASE" } },
];

export const THIS_LOOP_CASES = [
  { input: "this loop", expected: { type: "cursor", seType: "LOOP" } },
  { input: "optimize this loop", expected: { type: "cursor", seType: "LOOP" } },
];

export const THIS_BLOCK_CASES = [
  { input: "this block", expected: { type: "cursor", seType: "BLOCK" } },
  { input: "review this block", expected: { type: "cursor", seType: "BLOCK" } },
];

export const THIS_LINE_CASES = [
  { input: "this line", expected: { type: "cursor", seType: "LINE" } },
  { input: "what does this line do", expected: { type: "cursor", seType: "LINE" } },
];

// Section 7.1.2: Multi-space handling (should NOT trigger with multiple spaces)
export const MULTI_SPACE_NON_TRIGGERS = [
  { input: "this   method", expected: null }, // Multiple spaces
];

// Section 7.1.3: Period handling (should trigger)
export const PERIOD_HANDLING_CASES = [
  { input: "this method. It does X", expected: { type: "cursor", seType: "METHOD" } },
];

// Section 7.1.4: Cursor phrase matching
export const CURSOR_PHRASE_CASES = [
  { input: "under the cursor", expected: { type: "cursor" } },
  { input: "under cursor", expected: { type: "cursor" } },
  { input: "at the cursor", expected: { type: "cursor" } },
  { input: "at cursor", expected: { type: "cursor" } },
  { input: "where the cursor is", expected: { type: "cursor" } },
];

// Section 7.1.5: Non-trigger cases (generic "this")
export const GENERIC_THIS_NON_TRIGGERS = [
  { input: "this is correct", expected: null },
  { input: "this will work", expected: null },
  { input: "this should be fixed", expected: null },
  { input: "I think this method is wrong", expected: { type: "cursor", seType: "METHOD" } }, // Triggers despite being opinion
];

// Section 7.1.6: "that X" matching
export const THAT_METHOD_CASES = [
  { input: "that method", expected: { type: "history", seType: "METHOD" } },
  { input: "refactor that method", expected: { type: "history", seType: "METHOD" } },
];

export const THAT_FILE_CASES = [
  { input: "that file", expected: { type: "history", seType: "FILE" } },
];

export const THAT_CLASS_CASES = [
  { input: "that class", expected: { type: "history", seType: "CLASS" } },
];

export const THAT_INTERFACE_CASES = [
  { input: "that interface", expected: { type: "history", seType: "INTERFACE" } },
];

// Section 7.1.7: Plural forms ("those X")
export const THOSE_METHODS_CASES = [
  { input: "those methods", expected: { type: "history", seType: "METHOD" } },
];

export const THOSE_FILES_CASES = [
  { input: "those files", expected: { type: "history", seType: "FILE" } },
];

export const THOSE_CLASSES_CASES = [
  { input: "those classes", expected: { type: "history", seType: "CLASS" } },
];

// Section 7.1.8: Length threshold cases
export const SHORT_MESSAGE_CASES = [
  { input: "fix this method", length: 12, shouldTrigger: true },
];

export const MEDIUM_MESSAGE_CASES = [
  { input: "Let me fix this method for you".padEnd(190), length: 190, shouldTrigger: true },
];

export const LONG_MESSAGE_CASES = [
  { input: "Let me fix this method for you".padEnd(210), length: 210, shouldTrigger: false },
];