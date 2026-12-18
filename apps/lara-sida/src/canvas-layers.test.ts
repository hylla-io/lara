import { expect, test } from "bun:test";
import { toScreen } from "lara-yta";
import { layerTransform, transformCss, transformFarOff } from "./canvas-layers.ts";

test("the transform puts each point of the old bitmap where the new view shows it", () => {
  const from = { x: 10, y: 20, scale: 2 };
  const to = { x: 30, y: -5, scale: 3 };
  const t = layerTransform(from, to);
  for (const c of [{ x: 0, y: 0 }, { x: 100, y: 40 }]) {
    const a = toScreen(from, c);
    const b = toScreen(to, c);
    expect(a.x * t.k + t.tx).toBeCloseTo(b.x, 9);
    expect(a.y * t.k + t.ty).toBeCloseTo(b.y, 9);
  }
  expect(transformCss(layerTransform(from, from))).toBe("");
});

test("a small pan or zoom waits for the rest; a far glide is drawn at once", () => {
  const size = { width: 1000, height: 800 };
  expect(transformFarOff({ k: 1, tx: 100, ty: -50 }, size)).toBe(false);
  expect(transformFarOff({ k: 1, tx: 300, ty: 0 }, size)).toBe(true);
  expect(transformFarOff({ k: 1, tx: 0, ty: -201 }, size)).toBe(true);
  expect(transformFarOff({ k: 1.3, tx: 0, ty: 0 }, size)).toBe(true);
  expect(transformFarOff({ k: 0.9, tx: 0, ty: 0 }, size)).toBe(false);
});
