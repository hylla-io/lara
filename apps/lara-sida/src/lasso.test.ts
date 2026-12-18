import { expect, test } from "bun:test";
import { lassoSelect, pointInPolygon, rectContains, strokesBox } from "./lasso.ts";
import { line } from "./test-strokes.ts";

const square = (x0: number, y0: number, x1: number, y1: number) => [
  { x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 },
];

test("a point is inside a polygon, case by case", () => {
  const sq = square(0, 0, 10, 10);
  const cases: Array<[string, { x: number; y: number }, boolean]> = [
    ["centre", { x: 5, y: 5 }, true],
    ["left of it", { x: -1, y: 5 }, false],
    ["below it", { x: 5, y: 11 }, false],
    ["near a corner inside", { x: 9.9, y: 0.1 }, true],
  ];
  for (const [name, p, want] of cases) expect({ name, got: pointInPolygon(p, sq) }).toEqual({ name, got: want });
  // A concave polygon: an L shape leaves its notch outside.
  const l = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 4 }, { x: 4, y: 4 }, { x: 4, y: 10 }, { x: 0, y: 10 }];
  expect([pointInPolygon({ x: 2, y: 8 }, l), pointInPolygon({ x: 8, y: 8 }, l)]).toEqual([true, false]);
});

test("the lasso takes strokes mostly inside it, and leaves the rest", () => {
  const inside = line({ id: "in", from: [10, 10], to: [40, 10] });
  const half = line({ id: "half", from: [40, 30], to: [80, 30] }); // samples at 40, 60, 80: two of three inside
  const outside = line({ id: "out", from: [200, 200], to: [220, 200] });
  const path = square(0, 0, 65, 50);
  expect(lassoSelect({ strokes: [inside, half, outside], path })).toEqual(["in", "half"]);
  expect(lassoSelect({ strokes: [inside, half, outside], path, minInside: 1 })).toEqual(["in"]);
});

test("a tap with the select tool takes the stroke under it", () => {
  const a = line({ id: "a", from: [0, 0], to: [50, 0] });
  const b = line({ id: "b", from: [0, 100], to: [50, 100] });
  expect(lassoSelect({ strokes: [a, b], path: [{ x: 25, y: 3 }] })).toEqual(["a"]);
  expect(lassoSelect({ strokes: [a, b], path: [{ x: 25, y: 50 }, { x: 26, y: 51 }, { x: 25, y: 52 }] })).toEqual([]);
  expect(lassoSelect({ strokes: [a, b], path: [] })).toEqual([]);
});

test("the box of strokes counts their width, and a point in it is found", () => {
  const box = strokesBox([line({ id: "a", from: [10, 20], to: [30, 40], baseWidth: 4 })], 1);
  expect(box).toEqual({ x: 7, y: 17, w: 26, h: 26 });
  expect(strokesBox([])).toBeUndefined();
  expect([rectContains(box!, { x: 7, y: 17 }), rectContains(box!, { x: 34, y: 20 })]).toEqual([true, false]);
});
