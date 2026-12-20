import { describe, expect, test } from "bun:test";
import { cleanName, defaultProject, isProjectId, isProjectName, itemKey, MAX_NAME } from "./model.ts";

describe("names", () => {
  test.each([
    ["Math", true],
    ["Pärm", true],
    ["Personal 🌱", true],
    ["", false],
    [" Math", false],
    ["Math ", false],
    ["two\nlines", false],
    ["tab\tin", false],
    ["a\u2028b", false],
    ["P\u0061\u0308rm", false], // not NFC
    ["x".repeat(MAX_NAME), true],
    ["x".repeat(MAX_NAME + 1), false],
    ["🌱".repeat(MAX_NAME), true], // counted in characters, not code units
    [42, false],
  ] as const)("isProjectName(%p) is %p", (name, want) => {
    expect(isProjectName(name)).toBe(want);
  });

  test.each([
    ["  Math  ", "Math"],
    ["Linear\n\talgebra", "Linear algebra"],
    ["P\u0061\u0308rm", "Pärm"],
    ["   ", ""],
    ["y".repeat(MAX_NAME + 10), "y".repeat(MAX_NAME)],
  ] as const)("cleanName(%p) is %p", (typed, want) => {
    expect(cleanName(typed)).toBe(want);
    if (want !== "") expect(isProjectName(cleanName(typed))).toBe(true);
  });
});

test.each([
  ["notes", true],
  ["math-2", true],
  ["9", true],
  ["-x", false],
  ["Math", false],
  ["x".repeat(64), true],
  ["x".repeat(65), false],
  ["", false],
] as const)("isProjectId(%p) is %p", (id, want) => {
  expect(isProjectId(id)).toBe(want);
});

test("the default project and item keys", () => {
  expect(defaultProject()).toEqual({ id: "notes", name: "Notes", order: "V", default: true, created: 0, active: 0 });
  expect(itemKey({ kind: "tutor-talk", id: "t:1" })).toBe("tutor-talk:t:1");
});
