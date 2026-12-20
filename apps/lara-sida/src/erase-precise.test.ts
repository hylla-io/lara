import { describe, expect, test } from "bun:test";
import type { Sample, Stroke } from "linje";
import { cutSamples, cutStroke, sampleBetween, sweep } from "./erase-precise.ts";

const line = (n: number, step = 10): Sample[] => Array.from({ length: n }, (_, i) => ({ x: i * step, y: 0, t: i * 8, pressure: 0.5 }));
const stroke = (samples: Sample[], baseWidth = 2): Stroke => ({ meta: { id: "s", tool: "pen", color: "#000", baseWidth, seed: 1, device: "pencil" }, samples });
let n = 0;
const id = () => "n" + ++n;

describe("cutSamples", () => {
  test("a circle that misses leaves the stroke alone", () => {
    expect(cutSamples(line(5), { x: 20, y: 50 }, 5)).toBeNull();
  });
  test("a circle in the middle cuts the stroke in two, at the circle's edge", () => {
    const parts = cutSamples(line(11), { x: 50, y: 0 }, 12)!;
    expect(parts.length).toBe(2);
    expect(parts[0]!.at(-1)!.x).toBeCloseTo(38, 6);
    expect(parts[1]![0]!.x).toBeCloseTo(62, 6);
    expect(parts[0]![0]!.x).toBe(0);
    expect(parts[1]!.at(-1)!.x).toBe(100);
  });
  test("a circle at an end shortens the stroke", () => {
    const parts = cutSamples(line(11), { x: 0, y: 0 }, 15)!;
    expect(parts.length).toBe(1);
    expect(parts[0]![0]!.x).toBeCloseTo(15, 6);
  });
  test("a circle over all of it takes it all", () => {
    expect(cutSamples(line(3), { x: 10, y: 0 }, 40)).toEqual([]);
  });
  test("a long segment with no point inside is still cut where it crosses", () => {
    const parts = cutSamples([{ x: 0, y: 0, t: 0, pressure: 0.5 }, { x: 100, y: 0, t: 10, pressure: 0.5 }], { x: 50, y: 3 }, 5)!;
    expect(parts.length).toBe(2);
    expect(parts[0]!.at(-1)!.x).toBeCloseTo(46, 6);
    expect(parts[1]![0]!.x).toBeCloseTo(54, 6);
  });
  test("a part of one point is dropped", () => {
    const parts = cutSamples(line(3), { x: 20, y: 0 }, 12)!;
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
    const pieces = cutStroke(stroke(line(11)), { x: 50, y: 0 }, 10, id)!;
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
    expect(cutStroke(stroke(line(11), 1), { x: 50, y: 9 }, 6, id)).toBeNull();
    expect(cutStroke(stroke(line(11), 8), { x: 50, y: 9 }, 6, id)).not.toBeNull();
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
