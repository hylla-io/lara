import { describe, expect, test } from "bun:test";
import type { Sample, Stroke } from "linje";
import { cutSamples, cutStroke, distanceToStroke, eraseAt, erasePath, sampleBetween, strokesHit, sweep } from "./erase.ts";
import { line } from "./test-strokes.ts";
import { ERASER_SIZE, eraserPx, eraserRadius } from "./tool-sizes.ts";
import { PX_PER_PT } from "./hand-surface.ts";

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

const samples = (n: number, step = 10): Sample[] => Array.from({ length: n }, (_, i) => ({ x: i * step, y: 0, t: i * 8, pressure: 0.5 }));
const stroke = (samples: Sample[], baseWidth = 2): Stroke => ({ meta: { id: "s", tool: "pen", color: "#000", baseWidth, seed: 1, device: "pencil" }, samples });
let n = 0;
const id = () => "n" + ++n;

describe("cutSamples", () => {
  test("a circle that misses leaves the stroke alone", () => {
    expect(cutSamples(samples(5), { x: 20, y: 50 }, 5)).toBeNull();
  });
  test("a circle in the middle cuts the stroke in two, at the circle's edge", () => {
    const parts = cutSamples(samples(11), { x: 50, y: 0 }, 12)!;
    expect(parts.length).toBe(2);
    expect(parts[0]!.at(-1)!.x).toBeCloseTo(38, 6);
    expect(parts[1]![0]!.x).toBeCloseTo(62, 6);
    expect(parts[0]![0]!.x).toBe(0);
    expect(parts[1]!.at(-1)!.x).toBe(100);
  });
  test("a circle at an end shortens the stroke", () => {
    const parts = cutSamples(samples(11), { x: 0, y: 0 }, 15)!;
    expect(parts.length).toBe(1);
    expect(parts[0]![0]!.x).toBeCloseTo(15, 6);
  });
  test("a circle over all of it takes it all", () => {
    expect(cutSamples(samples(3), { x: 10, y: 0 }, 40)).toEqual([]);
  });
  test("a long segment with no point inside is still cut where it crosses", () => {
    const parts = cutSamples([{ x: 0, y: 0, t: 0, pressure: 0.5 }, { x: 100, y: 0, t: 10, pressure: 0.5 }], { x: 50, y: 3 }, 5)!;
    expect(parts.length).toBe(2);
    expect(parts[0]!.at(-1)!.x).toBeCloseTo(46, 6);
    expect(parts[1]![0]!.x).toBeCloseTo(54, 6);
  });
  test("a part of one point is dropped", () => {
    const parts = cutSamples(samples(3), { x: 20, y: 0 }, 12)!;
    expect(parts.every((p) => p.length >= 2)).toBe(true);
  });
  test("one point: inside goes, outside stays", () => {
    expect(cutSamples([{ x: 0, y: 0, t: 0, pressure: 1 }], { x: 1, y: 0 }, 2)).toEqual([]);
    expect(cutSamples([{ x: 0, y: 0, t: 0, pressure: 1 }], { x: 9, y: 0 }, 2)).toBeNull();
  });
});

describe("sampleBetween", () => {
  test("mixes place, time, pressure and lean; turning angles from the nearer sample", () => {
    const s = sampleBetween({ x: 0, y: 0, t: 0, pressure: 0, tiltX: 0, azimuth: 0.1 }, { x: 10, y: 20, t: 10, pressure: 1, tiltX: 40, azimuth: 6.2 }, 0.25);
    expect(s).toEqual({ x: 2.5, y: 5, t: 2.5, pressure: 0.25, tiltX: 10, azimuth: 0.1 });
  });
});

describe("cutStroke", () => {
  test("the pieces are new strokes with the old pen, their times from zero", () => {
    const pieces = cutStroke(stroke(samples(11)), { x: 50, y: 0 }, 10, id)!;
    expect(pieces.length).toBe(2);
    for (const p of pieces) {
      expect(p.meta.id).not.toBe("s");
      expect(p.meta.tool).toBe("pen");
      expect(p.meta.baseWidth).toBe(2);
      expect(p.samples[0]!.t).toBe(0);
      expect(p.shape).toBeUndefined();
    }
  });
  test("the stroke's half width counts: a circle just beside the line still cuts a wide stroke", () => {
    expect(cutStroke(stroke(samples(11), 1), { x: 50, y: 9 }, 6, id)).toBeNull();
    expect(cutStroke(stroke(samples(11), 8), { x: 50, y: 9 }, 6, id)).not.toBeNull();
  });
});

describe("sweep", () => {
  test("fills in the eraser's path between readings far apart", () => {
    const pts = sweep({ x: 0, y: 0 }, [{ x: 10, y: 0 }], 3);
    expect(pts.map((p) => p.x)).toEqual([2.5, 5, 7.5, 10]);
  });
  test("the first reading of a drag has nothing before it", () => {
    expect(sweep(null, [{ x: 4, y: 4 }, { x: 5, y: 4 }], 3)).toEqual([{ x: 4, y: 4 }, { x: 5, y: 4 }]);
  });
});

// ---- one eraser, two ways, for the walk and the notebook ----

const flat = (id: string, y: number, width = 2): Stroke => ({ meta: { id, tool: "pen", color: "#000", baseWidth: width, seed: 1, device: "pencil" }, samples: [0, 50, 100].map((x, i) => ({ x, y, t: i, pressure: 0.5 })) });

describe("the eraser's size on the glass", () => {
  test("its circle is its size in points at any zoom: smaller on the page when zoomed in", () => {
    expect(eraserPx(72)).toBeCloseTo(72 * PX_PER_PT, 6);
    expect(eraserRadius(20, 1)).toBeCloseTo(eraserPx(20) / 2, 6);
    expect(eraserRadius(20, 2)).toBeCloseTo(eraserPx(20) / 4, 6);
  });
});

describe("eraseAt and erasePath", () => {
  test("whole strokes: a small eraser takes only the stroke it passes over; a large one its neighbours too", () => {
    const strokes = [flat("a", 0), flat("b", 20), flat("c", 40), flat("d", 80)];
    const path = [{ x: 40, y: 21 }, { x: 60, y: 19 }];
    const ids = (r: number) => erasePath(strokes, null, path, r, "stroke", id).removed;
    expect(ids(eraserRadius(4, 1))).toEqual(["b"]);
    expect(ids(eraserRadius(24, 1)).sort()).toEqual(["a", "b", "c"]);
    // The same 24 pt eraser zoomed in four times covers a quarter as much page.
    expect(ids(eraserRadius(24, 4))).toEqual(["b"]);
  });
  test("a fast pass misses nothing between two readings", () => {
    const short = (sid: string, x: number): Stroke => ({ meta: { id: sid, tool: "pen", color: "#000", baseWidth: 1, seed: 1, device: "pencil" }, samples: [{ x, y: -2, t: 0, pressure: 0.5 }, { x, y: 2, t: 1, pressure: 0.5 }] });
    const strokes = [short("p", 30), short("q", 70), short("r", 300)];
    expect(erasePath(strokes, { x: 0, y: 0 }, [{ x: 100, y: 0 }], 3, "stroke", id).removed).toEqual(["p", "q"]);
    expect(erasePath(strokes, { x: 0, y: 0 }, [{ x: 100, y: 0 }], 3, "precise", id).removed.sort()).toEqual(["p", "q"]);
  });
  test("precise: a line crossed is cut in two, its pieces in its place in the order; whole strokes takes it", () => {
    const strokes = [flat("under", 50), flat("x", 0), flat("over", 90)];
    const cut = erasePath(strokes, null, [{ x: 50, y: -10 }, { x: 50, y: 10 }], 5, "precise", id);
    expect(cut.removed).toEqual(["x"]);
    expect(cut.strokes.map((s) => s.meta.id)[0]).toBe("under");
    expect(cut.strokes.map((s) => s.meta.id).at(-1)).toBe("over");
    expect(cut.strokes.length).toBe(4);
    const whole = erasePath(strokes, null, [{ x: 50, y: -10 }, { x: 50, y: 10 }], 5, "stroke", id);
    expect(whole.strokes.map((s) => s.meta.id)).toEqual(["under", "over"]);
  });
  test("one reading: what goes and what stays, by way", () => {
    const strokes = [flat("x", 0), flat("far", 60)];
    expect(eraseAt(strokes, { x: 50, y: 0 }, 5, "stroke", id)).toEqual({ removed: ["x"], added: [] });
    const p = eraseAt(strokes, { x: 50, y: 0 }, 5, "precise", id);
    expect(p.removed).toEqual(["x"]);
    expect(p.added.length).toBe(2);
    expect(eraseAt(strokes, { x: 50, y: 30 }, 5, "precise", id)).toEqual({ removed: [], added: [] });
  });
  test("the eraser starts at a size that is in its range", () => {
    expect(ERASER_SIZE.start).toBeGreaterThanOrEqual(ERASER_SIZE.min);
    expect(ERASER_SIZE.start).toBeLessThanOrEqual(ERASER_SIZE.max);
  });
});
