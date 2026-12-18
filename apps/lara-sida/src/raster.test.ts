import { expect, test } from "bun:test";
import { pngBase64, RASTER_MIN_SCALE, rasterPlan, READ_BODY_MAX, shrinkPlan } from "./raster.ts";
import { line } from "./test-strokes.ts";

test("the picture covers the strokes, padded, at twice the page scale", () => {
  const plan = rasterPlan([line({ id: "a", from: [100, 100], to: [200, 150], baseWidth: 2 })], { pad: 10 });
  expect(plan).toEqual({ box: { x: 89, y: 89, w: 122, h: 72 }, scale: 2, width: 244, height: 144 });
  expect(rasterPlan([])).toBeUndefined();
});

test("a huge region is scaled down to the longest side allowed", () => {
  const plan = rasterPlan([line({ id: "a", from: [0, 0], to: [10000, 10], baseWidth: 0 })], { pad: 0, maxSide: 1000 });
  expect(plan?.scale).toBeCloseTo(0.1);
  expect(plan?.width).toBe(1000);
});

test("only a PNG data URL gives base64", () => {
  expect(pngBase64("data:image/png;base64,iVBOR")).toBe("iVBOR");
  expect(pngBase64("data:image/jpeg;base64,abc")).toBeUndefined();
  expect(pngBase64("data:image/png;base64,")).toBeUndefined();
});

test("a picture whose request is too large gets a smaller plan, under the 6 MiB budget", () => {
  const plan = { box: { x: 0, y: 0, w: 2000, h: 1000 }, scale: 2, width: 4000, height: 2000 };
  expect(READ_BODY_MAX).toBe(6 * 1024 * 1024);
  expect(shrinkPlan(plan, READ_BODY_MAX)).toBe(plan);
  const smaller = shrinkPlan(plan, 4 * READ_BODY_MAX)!;
  // Pixels follow bytes: a quarter of the bytes wants half the side, and a margin below that.
  expect(smaller.scale).toBeCloseTo(0.9);
  expect([smaller.width, smaller.height]).toEqual([1800, 900]);
  expect(smaller.box).toEqual(plan.box);
  // Even a request just over the budget shrinks by a tenth at least.
  expect(shrinkPlan(plan, READ_BODY_MAX + 1)!.scale).toBeCloseTo(1.8);
});

test("a picture already at the smallest readable scale is not shrunk further", () => {
  const plan = { box: { x: 0, y: 0, w: 100, h: 100 }, scale: RASTER_MIN_SCALE, width: 25, height: 25 };
  expect(shrinkPlan(plan, READ_BODY_MAX * 2)).toBeUndefined();
});
