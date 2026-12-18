import { expect, test } from "bun:test";
import type { Block } from "blicka";
import { inkTops, stackTops } from "./placement.ts";

const b = (y?: number): Block => ({ kind: "text", text: "t", doubt: 0, doubts: [], ...(y === undefined ? {} : { box: { x: 0, y, w: 1, h: 0.1 } }) });

test("a block sits at the page height of its ink", () => {
  const readBox = { x: 50, y: 200, w: 300, h: 400 };
  const got = inkTops({ reading: "r", readBox, blocks: [b(0), b(0.5), b(), b(2), b(0.25)] }).map((p) => p.inkTop);
  // No box: after the one before. Out of range: clamped to the picture.
  expect(got).toEqual([200, 400, 400, 600, 300]);
});

test("blocks are pushed down only as far as needed, in ink order", () => {
  expect(stackTops({ tops: [0, 10, 500], heights: [50, 50, 50], gap: 8 })).toEqual([0, 58, 500]);
  expect(stackTops({ tops: [300, 100], heights: [40, 250], gap: 10 })).toEqual([360, 100]);
  expect(stackTops({ tops: [], heights: [], gap: 10 })).toEqual([]);
});
