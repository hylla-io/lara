import { describe, expect, test } from "bun:test";
import { bounds, dedupe, lerpSample, pathLength, resample, simplify, smooth } from "./geometry.ts";
import { line } from "./test-fixtures.ts";

describe("geometry", () => {
  test("bounds and length", () => {
    const pts = [{ x: 0, y: 0 }, { x: 3, y: 4 }, { x: -1, y: 4 }];
    expect(bounds(pts)).toEqual({ minX: -1, minY: 0, maxX: 3, maxY: 4 });
    expect(bounds([])).toBeUndefined();
    expect(pathLength(pts)).toBe(9);
  });

  test("resample spaces samples evenly and keeps both ends", () => {
    const src = [
      { x: 0, y: 0, t: 0, pressure: 0 },
      { x: 10, y: 0, t: 100, pressure: 1 },
    ];
    const out = resample(src, { spacing: 3 });
    expect(out.map((s) => s.x)).toEqual([0, 3, 6, 9, 10]);
    expect(out[1]).toEqual({ x: 3, y: 0, t: 30, pressure: 0.3 });
    expect(() => resample(src, { spacing: 0 })).toThrow();
  });

  test("resample carries spacing across corners", () => {
    const src = [
      { x: 0, y: 0, t: 0, pressure: 0.5 },
      { x: 2, y: 0, t: 1, pressure: 0.5 },
      { x: 2, y: 5, t: 2, pressure: 0.5 },
    ];
    const out = resample(src, { spacing: 3 });
    expect(out.map((s) => [s.x, s.y])).toEqual([[0, 0], [2, 1], [2, 4], [2, 5]]);
  });

  test("lerpSample takes the short way round for azimuth", () => {
    const a = { x: 0, y: 0, t: 0, pressure: 0, azimuth: 6.2, altitude: 1 };
    const b = { x: 0, y: 0, t: 0, pressure: 0, azimuth: 0.1, altitude: 1 };
    const mid = lerpSample(a, b, 0.5).azimuth ?? -1;
    expect(Math.min(mid, 2 * Math.PI - mid)).toBeLessThan(0.1);
  });

  test("smooth passes through every captured sample and adds points between", () => {
    const src = [
      { x: 0, y: 0, t: 0, pressure: 0.2 },
      { x: 10, y: 10, t: 10, pressure: 0.4 },
      { x: 20, y: 0, t: 20, pressure: 0.6 },
      { x: 30, y: 10, t: 30, pressure: 0.8 },
    ];
    const out = smooth(src, { segments: 4 });
    expect(out.length).toBe(13);
    for (let i = 0; i < src.length; i++) expect(out[i * 4]).toEqual(src[i]!);
    expect(out[2]!.pressure).toBeCloseTo(0.3);
    expect(out.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
  });

  test("smooth survives repeated points", () => {
    const src = [...line(3), { x: 2, y: 0, t: 25, pressure: 0.5 }, { x: 3, y: 1, t: 30, pressure: 0.5 }];
    expect(smooth(src).every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
    expect(dedupe(src).length).toBe(4);
  });

  test("simplify keeps corners and drops points within tolerance", () => {
    const pts = [
      { x: 0, y: 0 }, { x: 1, y: 0.05 }, { x: 2, y: -0.05 }, { x: 3, y: 0 },
      { x: 3, y: 1 }, { x: 3, y: 2 },
    ];
    expect(simplify(pts, { tolerance: 0.1 })).toEqual([{ x: 0, y: 0 }, { x: 3, y: 0 }, { x: 3, y: 2 }]);
    expect(simplify(pts, { tolerance: 0.01 }).length).toBe(5);
    expect(simplify(pts.slice(0, 2), { tolerance: 1 }).length).toBe(2);
  });
});
