import { describe, expect, test } from "bun:test";
import { arc, compactGlyph, parseCompactPaths } from "./compact.ts";
import { HandError } from "./form.ts";

describe("parseCompactPaths", () => {
  test("reads hundredths, pressure, corners and path breaks", () => {
    expect(parseCompactPaths("10,-50 20,0,80! 30,-50 | 5,5")).toEqual([
      [{ x: 0.1, y: -0.5 }, { x: 0.2, y: 0, p: 0.8, c: true }, { x: 0.3, y: -0.5 }],
      [{ x: 0.05, y: 0.05 }],
    ]);
  });
  test("names the bad point", () => {
    expect(() => parseCompactPaths("1,2 | 3,x")).toThrow(HandError);
    expect(() => parseCompactPaths("1,2 | 3,4 5,x")).toThrow("compact path 1 point 1");
  });
});

describe("compactGlyph", () => {
  test("entry is the first point; exit only from a stroke ending near the baseline", () => {
    const n = compactGlyph({ data: "8,-50 8,0 | 8,-35 25,-50 40,-35 40,0", advance: 50, joins: true });
    expect(n.entry).toEqual({ x: 0.08, y: -0.5 });
    expect(n.exit).toEqual({ x: 0.4, y: 0 });
    expect(n.advance).toBe(0.5);
    const i = compactGlyph({ data: "14,-50 14,0 | 14,-68 14,-67", advance: 28, joins: true });
    expect(i.exit).toBeUndefined();
    expect(compactGlyph({ data: "1,1 2,2 3,3", advance: 10 }).entry).toBeUndefined();
  });
});

test("arc starts and ends at the given angles", () => {
  const pts = arc(0, 0, 10, 20, 0, 90).split(" ");
  expect(pts[0]).toBe("10,0");
  expect(pts[pts.length - 1]).toBe("0,20");
});
