import { expect, test } from "bun:test";
import { distanceToStroke, strokesHit } from "./erase.ts";
import { line } from "./test-strokes.ts";

test("distance to a stroke's centre line", () => {
  const s = line({ id: "a", from: [0, 0], to: [10, 0] });
  const cases: Array<[string, { x: number; y: number }, number]> = [
    ["on the line", { x: 5, y: 0 }, 0],
    ["above the middle", { x: 5, y: 3 }, 3],
    ["past the end", { x: 13, y: 4 }, 5],
  ];
  for (const [name, p, want] of cases) expect({ name, d: distanceToStroke(s, p) }).toEqual({ name, d: want });
});

test("the eraser hits strokes within its radius plus their width", () => {
  const strokes = [line({ id: "near", from: [0, 0], to: [10, 0] }), line({ id: "far", from: [0, 50], to: [10, 50] }), line({ id: "wide", from: [0, 20], to: [10, 20], baseWidth: 12 })];
  expect(strokesHit({ strokes, at: { x: 5, y: 8 }, radius: 7 })).toEqual(["near", "wide"]);
  expect(strokesHit({ strokes, at: { x: 5, y: 1 }, radius: 1 })).toEqual(["near"]);
  expect(strokesHit({ strokes, at: { x: 5, y: 8 }, radius: 4 })).toEqual(["wide"]);
  expect(strokesHit({ strokes, at: { x: 5, y: 100 }, radius: 10 })).toEqual([]);
});
