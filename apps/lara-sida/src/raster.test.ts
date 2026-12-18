import { expect, test } from "bun:test";
import { pngBase64, rasterPlan } from "./raster.ts";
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
