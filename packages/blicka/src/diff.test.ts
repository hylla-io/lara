import { describe, expect, test } from "bun:test";
import { editDistance, hunks, widen } from "./diff.ts";

describe("editDistance", () => {
  const cases: Array<[string, string, number]> = [
    ["", "", 0],
    ["abc", "", 3],
    ["", "ab", 2],
    ["kitten", "sitting", 3],
    ["x=7", "x=1", 1],
    ["same", "same", 0],
  ];
  for (const [a, b, n] of cases) test(`${JSON.stringify(a)} -> ${JSON.stringify(b)} is ${n}`, () => {
    expect(editDistance(a, b)).toBe(n);
    expect(editDistance(b, a)).toBe(n);
  });
});

describe("hunks", () => {
  test("equal strings have none", () => expect(hunks("abc", "abc")).toEqual([]));
  test("one substitution", () => {
    expect(hunks("x=7+2", "x=1+2")).toEqual([{ aStart: 2, aEnd: 3, bStart: 2, bEnd: 3 }]);
  });
  test("an insertion has an empty a side", () => {
    expect(hunks("ab", "axb")).toEqual([{ aStart: 1, aEnd: 1, bStart: 1, bEnd: 2 }]);
  });
  test("two separate changes stay apart", () => {
    const h = hunks("a1b2c", "a7b3c");
    expect(h.length).toBe(2);
    expect(h[0]).toEqual({ aStart: 1, aEnd: 2, bStart: 1, bEnd: 2 });
    expect(h[1]).toEqual({ aStart: 3, aEnd: 4, bStart: 3, bEnd: 4 });
  });
  test("a deletion at the end", () => {
    expect(hunks("abc", "ab")).toEqual([{ aStart: 2, aEnd: 3, bStart: 2, bEnd: 2 }]);
  });
});

describe("widen", () => {
  test("an insertion takes the character before it", () => {
    expect(widen({ aStart: 1, aEnd: 1, bStart: 1, bEnd: 2 }, "ab", "axb")).toEqual({ aStart: 0, aEnd: 1, bStart: 0, bEnd: 2 });
  });
  test("an insertion at the start takes the character after it", () => {
    expect(widen({ aStart: 0, aEnd: 0, bStart: 0, bEnd: 1 }, "ab", "xab")).toEqual({ aStart: 0, aEnd: 1, bStart: 0, bEnd: 2 });
  });
});
