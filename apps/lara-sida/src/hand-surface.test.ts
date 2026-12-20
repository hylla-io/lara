import { expect, test } from "bun:test";
import type { Stroke } from "linje";
import { penWordsPt, clampZoom, glideView, NATURAL_X_HEIGHT_MM, panBy, parseZoom, penPt, PX_PER_MM, sheetOf, sizeWords, stageToPage, strokeToPage, unitsToMm, viewShowing, visiblePage, WALK_X_HEIGHT, xHeightMm, ZOOM, zoomAt } from "./hand-surface.ts";

const stage = { width: 1180, height: 820 };
const stroke = (pts: readonly [number, number][]): Stroke => ({ meta: { id: "s", tool: "pen", color: "#000", baseWidth: 3, seed: 1, device: "pencil" }, samples: pts.map(([x, y], i) => ({ x, y, t: i * 8, pressure: 0.5, tiltX: 20, tiltY: 0 })) });

test("the walk's lines are a natural handwriting size: 4.5 mm small letters on an iPad at zoom 1", () => {
  expect(PX_PER_MM).toBeCloseTo(5.197, 3);
  expect(WALK_X_HEIGHT).toBe(23.4);
  expect(xHeightMm(1)).toBe(NATURAL_X_HEIGHT_MM);
  expect(xHeightMm(2)).toBe(9);
  expect(sizeWords(1)).toBe("small letters 4.5 mm tall");
  expect(penPt(3)).toBe(1.6);
});

test("the zoom is the writer's, within its bounds", () => {
  expect(clampZoom(10)).toBe(ZOOM.max);
  expect(clampZoom(0.1)).toBe(ZOOM.min);
  expect(parseZoom(1.5)).toBe(1.5);
  expect(parseZoom("2")).toBe(ZOOM.start);
  expect(parseZoom(Number.NaN)).toBe(ZOOM.start);
});

test("a letter written larger on a zoomed page is kept at the same size in page units; its scale tells the glass size", () => {
  const upright = sheetOf(stage, 0);
  // The page point (100, 200) is shown at the stage point (300, 400), at zoom 1 and at zoom 2.
  const v1 = viewShowing({ x: 100, y: 200 }, { x: 300, y: 400 }, 1, upright, stage);
  const v2 = viewShowing({ x: 100, y: 200 }, { x: 300, y: 400 }, 2, upright, stage);
  // The same letter, an x-height tall on the page: 23.4 screen pixels at zoom 1, 46.8 at zoom 2.
  const at1 = strokeToPage(stroke([[300, 400], [300, 400 - WALK_X_HEIGHT]]), v1, upright, stage);
  const at2 = strokeToPage(stroke([[300, 400], [300, 400 - WALK_X_HEIGHT * 2]]), v2, upright, stage);
  const h = (s: Stroke): number => s.samples[0]!.y - s.samples[1]!.y;
  expect(h(at1)).toBeCloseTo(WALK_X_HEIGHT, 6);
  expect(h(at2)).toBeCloseTo(WALK_X_HEIGHT, 6);
  expect(at2.samples[0]).toMatchObject({ x: 100, y: 200 });
  // In real units: 4.5 mm on the page both times; on the glass, 4.5 mm and 9 mm.
  expect(unitsToMm(h(at1))).toBeCloseTo(4.5, 1);
  expect(unitsToMm(h(at2))).toBeCloseTo(4.5, 1);
  expect(unitsToMm(h(at2), 2)).toBeCloseTo(9, 1);
});

test("on a turned page the stroke is kept upright, its lean turned back with it", () => {
  const turned = sheetOf(stage, Math.PI / 2);
  const v = viewShowing({ x: 0, y: 0 }, { x: 590, y: 410 }, 1, turned, stage);
  // Down the screen on a page turned a quarter right is leftward... along the page's own x.
  const s = strokeToPage(stroke([[590, 410], [590, 460]]), v, turned, stage);
  expect(s.samples[1]!.x - s.samples[0]!.x).toBeCloseTo(50, 6);
  expect(s.samples[1]!.y - s.samples[0]!.y).toBeCloseTo(0, 6);
  expect(s.samples[0]!.tiltX).not.toBe(20);
});

test("one finger's move pans the page with it, turned or not", () => {
  const v = { x: 10, y: 20, scale: 2 };
  expect(panBy(v, 40, -20, 0)).toEqual({ x: -10, y: 30, scale: 2 });
  const turned = panBy(v, 40, 0, Math.PI / 2);
  expect(turned.x).toBeCloseTo(10, 6);
  expect(turned.y).toBeCloseTo(40, 6);
});

test("zoom keeps the page point under the fingers; what shows is the stage over the zoom", () => {
  const sheet = sheetOf(stage, 0);
  const v = { x: 0, y: 0, scale: 1 };
  const at = { x: 400, y: 300 };
  const before = stageToPage(at, v, sheet, stage);
  const z = zoomAt(v, 2.5, at, sheet, stage);
  const after = stageToPage(at, z, sheet, stage);
  expect(after.x).toBeCloseTo(before.x, 6);
  expect(after.y).toBeCloseTo(before.y, 6);
  expect(visiblePage(z, sheet, stage)).toMatchObject({ w: stage.width / 2.5, h: stage.height / 2.5 });
  const turnedSheet = sheetOf(stage, 0.3);
  const vis = visiblePage({ x: 0, y: 0, scale: 1 }, turnedSheet, stage);
  expect(vis.w).toBe(stage.width);
  expect(vis.x).toBeCloseTo((turnedSheet.width - stage.width) / 2, 6);
});

test("a glide eases from one view to the other and ends exactly there", () => {
  const a = { x: 0, y: 0, scale: 1 };
  const b = { x: 100, y: -50, scale: 1 };
  expect(glideView(a, b, 0)).toEqual(a);
  expect(glideView(a, b, 1)).toEqual(b);
  expect(glideView(a, b, 2)).toEqual(b);
  expect(glideView(a, b, 0.5).x).toBeGreaterThan(50);
});

test("the pen's line says its width in points", () => {
  expect(penWordsPt("Pen, 3 px, even, a little steadied", 3)).toBe("Pen, 1.6 pt, even, a little steadied");
  expect(penWordsPt("Fineliner, 4.5 px, firm press", 4.5)).toBe("Fineliner, 2.5 pt, firm press");
});
