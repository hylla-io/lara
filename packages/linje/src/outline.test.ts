import { describe, expect, test } from "bun:test";
import { bounds, type Point } from "./geometry.ts";
import { centerlinePath, outlinePath, outlinePolygon, polygonToPath } from "./outline.ts";
import { strokePath } from "./render.ts";
import { line, stroke } from "./test-fixtures.ts";

function signedArea(poly: readonly Point[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!;
    const q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function inside(poly: readonly Point[], p: Point): boolean {
  let winding = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y && b.y > p.y && cross > 0) winding++;
    else if (a.y > p.y && b.y <= p.y && cross < 0) winding--;
  }
  return winding !== 0;
}

describe("outline", () => {
  test("a straight line becomes a capsule: its area and box", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }];
    const poly = outlinePolygon({ points, halfWidths: [2, 2] });
    const box = bounds(poly)!;
    expect(box.minX).toBeCloseTo(-2);
    expect(box.maxX).toBeCloseTo(12);
    expect(box.minY).toBeCloseTo(-2);
    expect(box.maxY).toBeCloseTo(2);
    // The caps are polygons inside their circles, so the area is a little under the exact capsule.
    const exact = 40 + Math.PI * 4;
    const area = Math.abs(signedArea(poly));
    expect(area).toBeLessThanOrEqual(exact);
    expect(area).toBeGreaterThan(exact * 0.98);
  });

  test("a single point becomes a dot", () => {
    const poly = outlinePolygon({ points: [{ x: 5, y: 5 }], halfWidths: [3] });
    for (const p of poly) expect(Math.hypot(p.x - 5, p.y - 5)).toBeCloseTo(3);
  });

  test("a sharp corner keeps its outer side round and covers the centre line", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }];
    const poly = outlinePolygon({ points, halfWidths: [1, 1, 1] });
    for (const p of [{ x: 5, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 5 }, { x: 10.7, y: -0.7 }]) {
      expect(inside(poly, p)).toBe(true);
    }
    expect(inside(poly, { x: 11, y: -1 })).toBe(false);
    expect(inside(poly, { x: 5, y: 5 })).toBe(false);
  });

  test("a tight, uneven curve still covers every centre point under the nonzero rule", () => {
    const points = Array.from({ length: 40 }, (_, i) => {
      const a = i * 0.3;
      return { x: Math.cos(a) * (3 + i * 0.2), y: Math.sin(a) * (3 + i * 0.2) };
    });
    const halfWidths = points.map((_, i) => 1 + (i % 7) * 0.3);
    const poly = outlinePolygon({ points, halfWidths });
    for (const p of points) expect(inside(poly, p)).toBe(true);
  });

  test("path text is one closed path of numbers and commands", () => {
    const d = outlinePath({ points: line(4), halfWidths: [1, 1, 1, 1] });
    expect(d.startsWith("M")).toBe(true);
    expect(d.endsWith("Z")).toBe(true);
    expect(d.match(/M/g)?.length).toBe(1);
    expect(/^[MQLZ0-9 .\-]+$/.test(d)).toBe(true);
    expect(polygonToPath([])).toBe("");
  });

  test("centre line is open", () => {
    expect(centerlinePath([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBe("M0 0L1 1");
    const d = centerlinePath(line(4));
    expect(d.startsWith("M0 0")).toBe(true);
    expect(d.endsWith("L3 0")).toBe(true);
    expect(d.includes("Z")).toBe(false);
  });

  test("strokePath is deterministic and bounded around the stroke", () => {
    const samples = Array.from({ length: 30 }, (_, i) => ({
      x: i * 2, y: Math.sin(i / 3) * 10, t: i * 8, pressure: 0.3 + (i % 5) / 10, altitude: 0.8, azimuth: 1,
    }));
    const s = stroke(samples, { tool: "pencil" });
    const a = strokePath(s);
    expect(strokePath(s)).toEqual(a);
    expect(a.d.endsWith("Z")).toBe(true);
    expect(a.opacity).toBeGreaterThan(0);
    expect(a.opacity).toBeLessThan(1);
    expect(a.bounds!.minX).toBeLessThan(0);
    expect(a.bounds!.maxX).toBeGreaterThan(58);
  });
});
