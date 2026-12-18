import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError } from "./form.ts";
import { flattenSvgPath, writeOnPath } from "./path.ts";
import { write } from "./write.ts";

describe("flattenSvgPath", () => {
  test("lines, relative moves and closing", () => {
    expect(flattenSvgPath("M0 0 L10 0 h10 v10 Z")).toEqual([
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 10 },
      { x: 0, y: 0 },
    ]);
    expect(flattenSvgPath("m5,5 10,0")).toEqual([{ x: 5, y: 5 }, { x: 15, y: 5 }]);
  });

  test("curves end where they say, and an arc stays on its circle", () => {
    const c = flattenSvgPath("M0 0 C 0 -50 100 -50 100 0 S 200 50 200 0");
    expect(c[c.length - 1]).toEqual({ x: 200, y: 0 });
    const q = flattenSvgPath("M0 0 Q 50 -50 100 0 T 200 0");
    expect(q[q.length - 1]!.x).toBeCloseTo(200, 9);
    const a = flattenSvgPath("M0 0 A 50 50 0 0 1 100 0");
    for (const p of a) expect(Math.hypot(p.x - 50, p.y)).toBeCloseTo(50, 6);
    // Sweep 1 runs clockwise on screen, y down: through the top.
    expect(Math.min(...a.map((p) => p.y))).toBeCloseTo(-50, 1);
  });

  test("bad paths are refused", () => {
    for (const d of ["L 1 2", "M 0 0 L 1", "M0 0 L1 1 M 5 5 L 6 6", "M0 0", "M0 0 X 1 2"]) expect(() => flattenSvgPath(d)).toThrow(HandError);
  });
});

describe("writeOnPath", () => {
  test("on a straight line it writes exactly what write writes", () => {
    const flat = write("label", BUILTIN_HAND, { seed: 3, size: 40 });
    const on = writeOnPath("label", BUILTIN_HAND, { path: [{ x: 0, y: 0 }, { x: 1000, y: 0 }], seed: 3, size: 40 });
    on.strokes.forEach((s, i) =>
      s.samples.forEach((q, j) => {
        expect(q.x).toBeCloseTo(flat.strokes[i]!.samples[j]!.x, 9);
        expect(q.y).toBeCloseTo(flat.strokes[i]!.samples[j]!.y, 9);
      }),
    );
    expect(on.overflow).toBe(false);
    expect(on.letters.every((l) => l.angle === 0)).toBe(true);
  });

  test("on an arc each letter turns to the tangent and keeps its shape", () => {
    const r = 300;
    const on = writeOnPath("bottle", BUILTIN_HAND, { path: `M ${-r} 0 A ${r} ${r} 0 0 1 ${r} 0`, seed: 5, size: 40, align: "center" });
    const flat = write("bottle", BUILTIN_HAND, { seed: 5, size: 40 });
    expect(on.overflow).toBe(false);
    for (const l of on.letters) {
      // On a circle about the origin, the tangent is square to the radius.
      const radial = (Math.atan2(l.y, l.x) * 180) / Math.PI;
      expect(Math.abs(((l.angle - radial - 90 + 540) % 360) - 180)).toBeLessThan(0.5);
      expect(Math.hypot(l.x, l.y)).toBeCloseTo(r, 0);
    }
    // Distances inside a stroke are kept: a letter is moved as one piece.
    on.strokes.forEach((s, i) => {
      const a = s.samples;
      const b = flat.strokes[i]!.samples;
      for (let j = 1; j < a.length; j++) {
        expect(Math.hypot(a[j]!.x - a[0]!.x, a[j]!.y - a[0]!.y)).toBeCloseTo(Math.hypot(b[j]!.x - b[0]!.x, b[j]!.y - b[0]!.y), 6);
      }
    });
    const angles = on.letters.map((l) => l.angle);
    for (let i = 1; i < angles.length; i++) expect(angles[i]!).toBeGreaterThan(angles[i - 1]!);
    expect(on.svg).toContain("<title");
  });

  test("text longer than the path is flagged", () => {
    const on = writeOnPath("a long label", BUILTIN_HAND, { path: [{ x: 0, y: 0 }, { x: 50, y: 0 }], seed: 1, size: 40 });
    expect(on.overflow).toBe(true);
    expect(on.textLength).toBeGreaterThan(on.pathLength);
  });

  test("bad input is refused", () => {
    expect(() => writeOnPath("a", BUILTIN_HAND, { path: [{ x: 0, y: 0 }], seed: 1 })).toThrow(HandError);
    expect(() => writeOnPath("a", BUILTIN_HAND, { path: [{ x: 0, y: 0 }, { x: Number.NaN, y: 0 }], seed: 1 })).toThrow(HandError);
    expect(() => writeOnPath("a", BUILTIN_HAND, { path: "M0 0 L 10 0", seed: -1 })).toThrow(HandError);
  });
});
