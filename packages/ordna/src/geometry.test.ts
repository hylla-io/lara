import { describe, expect, test } from "bun:test";
import { boxOfXy, gap, hash, intersects, stable, union } from "./geometry.ts";

describe("geometry helpers", () => {
  test("boxOfXy, union", () => {
    expect(boxOfXy([3, 4, 1, 8, 5, 6])).toEqual({ x: 1, y: 4, w: 4, h: 4 });
    expect(boxOfXy([1])).toBeNull();
    expect(union([null, { x: 0, y: 0, w: 1, h: 1 }, { x: 5, y: -2, w: 1, h: 1 }])).toEqual({ x: 0, y: -2, w: 6, h: 3 });
    expect(union([])).toBeNull();
  });
  test("gap is 0 for touching or overlapping boxes, the corner distance apart", () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    expect(gap(a, { x: 5, y: 5, w: 10, h: 10 })).toBe(0);
    expect(gap(a, { x: 10, y: 0, w: 1, h: 1 })).toBe(0);
    expect(gap(a, { x: 13, y: 14, w: 1, h: 1 })).toBe(5);
    expect(intersects(a, { x: 11, y: 0, w: 1, h: 1 })).toBe(false);
  });
  test("stable ignores key order and undefined; hash is short and steady", () => {
    expect(stable({ b: 1, a: [1, { d: undefined, c: 2 }] })).toBe('{"a":[1,{"c":2}],"b":1}');
    expect(hash("abc")).toBe(hash("abc"));
    expect(hash("abc")).not.toBe(hash("abd"));
    expect(hash("")).toMatch(/^[0-9a-z]+$/);
  });
});
