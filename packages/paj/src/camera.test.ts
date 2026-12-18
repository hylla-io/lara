import { expect, test } from "bun:test";
import { cameraMapper, frame, lerpCamera, zoomShape, screenZoom } from "./camera.ts";
import { paper } from "./palette.ts";
import { createPen } from "./pen.ts";
import type { Shape } from "./shapes.ts";
import { mapper } from "./vec.ts";

const map = mapper({ origin: [100, 200], scale: 10 });
const base = () => createPen({ map, palette: paper });

test("zoom 1 with no target leaves every point where the base map puts it", () => {
  const m = cameraMapper(map, { center: [3, 4], zoom: 1 });
  for (const p of [[0, 0], [1, 2], [-5, 7]] as const) expect(m(p)).toEqual(map(p));
});

test("the camera's centre stays put under zoom, or lands on its target pixel", () => {
  const still = cameraMapper(map, { center: [2, 1], zoom: 3 });
  expect(still([2, 1])).toEqual(map([2, 1]));
  // One math unit is 10 px in the base view, 30 px through the camera.
  expect(still([3, 1])[0] - still([2, 1])[0]).toBeCloseTo(30, 9);
  const moved = cameraMapper(map, { center: [2, 1], zoom: 2, at: [450, 260] });
  expect(moved([2, 1])).toEqual([450, 260]);
  expect(moved([2, 2])).toEqual([450, 240]);
});

test("a bad zoom counts as 1", () => {
  for (const zoom of [0, -2, Number.NaN, Number.POSITIVE_INFINITY]) expect(cameraMapper(map, { center: [1, 1], zoom })([2, 2])).toEqual(map([2, 2]));
});

test("lengths scale with the zoom and places move, for every shape kind", () => {
  const z = screenZoom(map, { center: [0, 0], zoom: 2 });
  const shapes: Shape[] = [
    { kind: "line", key: "l", from: [100, 200], to: [110, 200], fraction: 1, opacity: 1, color: "#000", width: 3, dashed: false },
    { kind: "polygon", key: "g", points: [[110, 200], [100, 190]], fill: null, fillOpacity: 0, stroke: "#000", width: 2, opacity: 1, dashed: false },
    { kind: "path", key: "p", points: [[90, 200], [100, 210]], closed: false, color: "#000", width: 1, fill: null, fillOpacity: 0, opacity: 1, dashed: false },
    { kind: "dot", key: "d", at: [110, 210], radius: 6, color: "#000", opacity: 1 },
    { kind: "text", key: "t", role: "text", at: [120, 200], text: "a", tex: null, color: "#000", size: 20, anchor: "middle", opacity: 1 },
    { kind: "arc", key: "a", center: [110, 200], radius: 30, start: 0.5, sweep: 1, fraction: 1, color: "#000", width: 3, opacity: 1 },
    { kind: "rightAngle", key: "r", points: [[101, 200], [101, 199], [100, 199]], color: "#000", width: 2, opacity: 1 },
  ];
  const out = shapes.map((s) => zoomShape(z, s, "c:"));
  expect(out.map((s) => s.key)).toEqual(["c:l", "c:g", "c:p", "c:d", "c:t", "c:a", "c:r"]);
  expect(out[0]).toMatchObject({ from: [100, 200], to: [120, 200], width: 6 });
  expect(out[1]).toMatchObject({ points: [[120, 200], [100, 180]], width: 4 });
  expect(out[2]).toMatchObject({ points: [[80, 200], [100, 220]], width: 2 });
  expect(out[3]).toMatchObject({ at: [120, 220], radius: 12 });
  expect(out[4]).toMatchObject({ at: [140, 200], size: 40 });
  expect(out[5]).toMatchObject({ center: [120, 200], radius: 60, start: 0.5, sweep: 1, width: 6 });
  expect(out[6]).toMatchObject({ points: [[102, 200], [102, 198], [100, 198]], width: 4 });
});

test("frame draws into the base pen through the camera, with its own keys and in call order", () => {
  const pen = base();
  pen.dot([0, 0], { key: "before" });
  const cam = frame(pen, { center: [1, 0], zoom: 2 }, { key: "near" });
  cam.line([0, 0], [1, 0]);
  cam.dot([2, 0], { opacity: 0 });
  cam.add([{ kind: "dot", key: "ready", at: [100, 200], radius: 4, color: "#000", opacity: 1 }]);
  pen.dot([0, 0], { key: "after" });
  const all = pen.shapes();
  expect(all.map((s) => s.key)).toEqual(["before", "near:line1", "near:ready", "after"]);
  expect(all[1]).toMatchObject({ from: [90, 200], to: [110, 200], width: 6 });
  expect(all[2]).toMatchObject({ at: [90, 200], radius: 8 });
  expect(cam.map([1, 0])).toEqual(map([1, 0]));
  expect(cam.shapes().map((s) => s.key)).toEqual(["near:line1", "near:ready"]);
});

test("a camera between two moves its centre evenly and its zoom evenly on a log scale", () => {
  const a = { center: [0, 0] as const, zoom: 1 };
  const b = { center: [4, 2] as const, zoom: 4, at: [10, 20] as const };
  expect(lerpCamera(a, b, 0)).toEqual({ center: [0, 0], zoom: 1, at: [10, 20] });
  const half = lerpCamera(a, b, 0.5);
  expect(half.center).toEqual([2, 1]);
  expect(half.zoom).toBeCloseTo(2, 9);
  expect(lerpCamera(a, b, 1).zoom).toBeCloseTo(4, 9);
  expect(lerpCamera(a, { center: [2, 2], zoom: 1 }, 0.5)).toEqual({ center: [1, 1], zoom: 1 });
});

test("a scene can move in on a detail as a function of p, and the frames agree with stills", () => {
  const draw = (p: number) => {
    const pen = base();
    const cam = frame(pen, lerpCamera({ center: [0, 0], zoom: 1 }, { center: [1, 1], zoom: 3 }, p));
    cam.dot([1, 1], { key: "detail" });
    return pen.shapes();
  };
  expect(draw(0.4)).toEqual(draw(0.4));
  const r = (p: number) => (draw(p)[0]?.kind === "dot" ? (draw(p)[0] as { radius: number }).radius : 0);
  expect(r(0)).toBe(6);
  expect(r(1)).toBeCloseTo(18, 9);
});
