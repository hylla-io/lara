import { expect, test } from "bun:test";
import { boxAround, duplicateMove } from "./duplicate-place.ts";

const VIEW = { x: 0, y: 0, w: 1180, h: 820 };
const overlaps = (a: { x: number; y: number; w: number; h: number }, b: typeof a): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

test("a copy goes below its original by its own height and the gap, when that is in view", () => {
  const what = { x: 100, y: 120, w: 360, h: 120 };
  const m = duplicateMove(what, VIEW, 24);
  expect(m).toEqual({ dx: 0, dy: 144 });
  expect(overlaps(what, { ...what, x: what.x + m.dx, y: what.y + m.dy })).toBe(false);
});

test("with no room below, to the right; then above; then to the left", () => {
  expect(duplicateMove({ x: 100, y: 600, w: 300, h: 180 }, VIEW, 24)).toEqual({ dx: 324, dy: 0 });
  expect(duplicateMove({ x: 700, y: 600, w: 400, h: 180 }, VIEW, 24)).toEqual({ dx: 0, dy: -204 });
  expect(duplicateMove({ x: 700, y: 100, w: 400, h: 600 }, VIEW, 24)).toEqual({ dx: -424, dy: 0 });
});

test("when no place is wholly in view, the one that shows the most of the copy; never on the original", () => {
  // Wide and tall: below shows the least, right a little, above none, left the most.
  const what = { x: 500, y: 100, w: 600, h: 650 };
  const m = duplicateMove(what, VIEW, 24);
  expect(m).toEqual({ dx: -624, dy: 0 });
  expect(overlaps(what, { ...what, x: what.x + m.dx, y: what.y + m.dy })).toBe(false);
  // Bigger than the view: below, on a tie.
  expect(duplicateMove({ x: -100, y: -100, w: 2000, h: 2000 }, VIEW, 24)).toEqual({ dx: 0, dy: 2024 });
});

test("the gap and the view are in page units: zoomed in, the view is smaller", () => {
  const zoomed = { x: 50, y: 50, w: 590, h: 410 };
  expect(duplicateMove({ x: 100, y: 100, w: 200, h: 100 }, zoomed, 12)).toEqual({ dx: 0, dy: 112 });
  expect(duplicateMove({ x: 100, y: 300, w: 200, h: 100 }, zoomed, 12)).toEqual({ dx: 212, dy: 0 });
});

test("the box round the selected sections", () => {
  expect(boxAround([])).toBeNull();
  expect(boxAround([{ x: 10, y: 20, w: 30, h: 40 }, { x: 0, y: 50, w: 5, h: 5 }])).toEqual({ x: 0, y: 20, w: 40, h: 40 });
});
