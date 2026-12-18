import { expect, test } from "bun:test";
import { flattenPathData, partialLines } from "./strokes.ts";

test("lines, relative moves and closes flatten to polylines", () => {
  expect(flattenPathData("M0 0 L10 0 l0 10 Z M20 20 h5 v5")).toEqual([
    [[0, 0], [10, 0], [10, 10], [0, 0]],
    [[20, 20], [25, 20], [25, 25]],
  ]);
});

test("implicit line-tos after a move and compact numbers are read", () => {
  expect(flattenPathData("M0,0 10,0-5.5.5")).toEqual([[[0, 0], [10, 0], [-5.5, 0.5]]]);
});

test("curves are sampled and end on their end point", () => {
  const [line] = flattenPathData("M0 0 C0 10 10 10 10 0 Q15 -5 20 0");
  expect(line?.length).toBe(17);
  expect(line?.[8]).toEqual([10, 0]);
  expect(line?.at(-1)).toEqual([20, 0]);
});

test("garbage gives no lines and no NaN", () => {
  expect(flattenPathData("M x y")).toEqual([]);
  expect(flattenPathData("")).toEqual([]);
});

test("partialLines draws the first share of the total length in order", () => {
  const lines = [[[0, 0], [10, 0]], [[0, 5], [0, 15]]] as const;
  expect(partialLines(lines, 0)).toEqual([]);
  expect(partialLines(lines, 0.25)).toEqual([[[0, 0], [5, 0]]]);
  expect(partialLines(lines, 0.75)).toEqual([[[0, 0], [10, 0]], [[0, 5], [0, 10]]]);
  expect(partialLines(lines, 1)).toEqual([[[0, 0], [10, 0]], [[0, 5], [0, 15]]]);
});
