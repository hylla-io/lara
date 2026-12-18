import { expect, test } from "bun:test";
import { mergeMarks } from "./marks.ts";

test("joins overlapping marks and widens their alternatives", () => {
  const field = "abcde";
  const out = mergeMarks(field, [
    { in: "text", at: [1, 3], read: "bc", alternatives: ["BC"] },
    { in: "text", at: [2, 4], read: "cd", alternatives: ["CD"], why: "w" },
  ]);
  expect(out).toEqual([{ in: "text", at: [1, 4], read: "bcd", alternatives: ["BCd", "bCD"], why: "w" }]);
});

test("leaves touching marks apart", () => {
  const out = mergeMarks("abcd", [
    { in: "text", at: [0, 1], read: "a", alternatives: ["x"] },
    { in: "text", at: [1, 2], read: "b", alternatives: ["y"] },
  ]);
  expect(out.length).toBe(2);
});
