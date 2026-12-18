import { describe, expect, test } from "bun:test";
import { blendGlyph, fitGlyph, normaliseSample, resampleCount } from "./fit.ts";
import { DEFAULT_SETTINGS, HandError } from "./form.ts";
import { createRandom } from "./linje.ts";
import { strokeOf } from "./test-fixtures.ts";

/** An upright "l" in em: a stem from the ascender to the baseline. */
const ideal = Array.from({ length: 11 }, (_, i) => ({ x: 0.1, y: -0.7 + 0.07 * i }));

/** The ideal as a person might write it: bigger, moved, leaning, and a little unsteady. */
function written(seed: number, noise: number, lean = 10) {
  const r = createRandom(seed);
  const t = Math.tan((lean * Math.PI) / 180);
  const pts = ideal.map((q) => {
    const x = q.x + noise * (r.next() - 0.5);
    const y = q.y + noise * (r.next() - 0.5);
    return { x: 300 + 200 * (x - y * t), y: 500 + 200 * y };
  });
  return { strokes: [strokeOf(pts)] };
}

describe("resampleCount", () => {
  test("spaces points evenly by distance and keeps both ends", () => {
    const out = resampleCount([{ x: 0, y: 0, p: 0 }, { x: 1, y: 0, p: 1 }, { x: 3, y: 0, p: 1 }], 4);
    expect(out.map((q) => q.x)).toEqual([0, 1, 2, 3]);
    expect(out[1]!.p).toBe(1);
  });
  test("a dot gives copies", () => {
    expect(resampleCount([{ x: 2, y: 3, p: 0.5 }], 3)).toEqual([{ x: 2, y: 3, p: 0.5 }, { x: 2, y: 3, p: 0.5 }, { x: 2, y: 3, p: 0.5 }]);
  });
});

describe("normaliseSample", () => {
  test("removes position, size and lean, and measures the lean", () => {
    const n = normaliseSample(written(1, 0), { points: 11, box: { top: -0.7, bottom: 0 } });
    expect(n.slant).toBeCloseTo(10, 6);
    for (const q of n.paths[0]!) expect(q.x).toBeCloseTo(0.06, 6);
    expect(n.paths[0]![0]!.y).toBeCloseTo(-0.7, 6);
    expect(n.paths[0]![10]!.y).toBeCloseTo(0, 6);
  });
  test("guide lines fix the baseline and the size", () => {
    const n = normaliseSample({ ...written(1, 0, 0), baseline: 500, xHeight: 100 }, { points: 3 });
    expect(n.paths[0]![0]!.y).toBeCloseTo(-0.7, 6);
    expect(n.paths[0]![2]!.y).toBeCloseTo(0, 6);
  });
});

describe("fitGlyph", () => {
  test("averages unsteady samples into the ideal, with their spread as jitter", () => {
    const samples = Array.from({ length: 40 }, (_, i) => written(i + 1, 0.04, 0));
    const fit = fitGlyph({ samples: samples.map((s) => ({ ...s, baseline: 500, xHeight: 100 })), points: 11 });
    expect(fit.used).toBe(40);
    fit.glyph.paths[0]!.forEach((q, j) => {
      expect(Math.abs(q.y - ideal[j]!.y)).toBeLessThan(0.01);
      expect(q.s!).toBeGreaterThan(0.005);
      expect(q.s!).toBeLessThan(0.04);
    });
    expect(fit.glyph.variation!.curvature!).toBeGreaterThan(0);
    expect(fit.glyph.entry).toEqual({ x: fit.glyph.paths[0]![0]!.x, y: fit.glyph.paths[0]![0]!.y });
  });
  test("samples with an odd number of strokes are dropped", () => {
    const odd = { strokes: [...written(1, 0).strokes, strokeOf([{ x: 0, y: 0 }, { x: 1, y: 1 }])] };
    const fit = fitGlyph({ samples: [written(1, 0), written(2, 0), odd] });
    expect(fit.used).toBe(2);
    expect(fit.dropped).toBe(1);
  });
  test("no samples is refused", () => {
    expect(() => fitGlyph({ samples: [] })).toThrow(HandError);
  });
});

describe("fitGlyph measures how the letter varies", () => {
  test("variation over the hand's amounts, and modes along the way the samples differ", () => {
    // Samples that lean by different amounts: the main way they differ is the lean.
    const samples = Array.from({ length: 10 }, (_, i) => ({ ...written(i + 1, 0.004, (i % 5) * 3), baseline: 500, xHeight: 100 }));
    const fit = fitGlyph({ samples, points: 11 });
    expect(fit.glyph.variation?.slant).toBeGreaterThan(1);
    expect(fit.glyph.variation?.size).toBeDefined();
    expect(fit.glyph.variation?.baseline).toBeDefined();
    expect(fit.glyph.modes!.length).toBeGreaterThan(0);
    expect(fit.glyph.modes![0]!.paths[0]!.length).toBe(11);
  });
  test("a larger hand-wide amount makes the same spread a smaller multiplier", () => {
    const samples = Array.from({ length: 6 }, (_, i) => written(i + 1, 0.04, 0));
    const a = fitGlyph({ samples, points: 11 }).glyph.variation!.curvature!;
    const base = { ...DEFAULT_SETTINGS.jitter, curvature: DEFAULT_SETTINGS.jitter.curvature * 2 };
    const b = fitGlyph({ samples, points: 11, base }).glyph.variation!.curvature!;
    expect(b).toBeCloseTo(a / 2, 1);
  });
  test("one sample leaves the letter at the hand's variation, with no modes", () => {
    const g = fitGlyph({ samples: [written(1, 0.04, 0)], points: 11 }).glyph;
    expect(g.variation).toBeUndefined();
    expect(g.modes).toBeUndefined();
  });
});

describe("blendGlyph", () => {
  const base = fitGlyph({ samples: [written(1, 0)], points: 11 }).glyph;
  const moved = { ...base, paths: [base.paths[0]!.map((q) => ({ ...q, x: q.x + 0.1 }))], advance: base.advance + 0.1 };
  test("weight 0 keeps the glyph, weight 1 takes the other, a half lands between", () => {
    const xs = (w: number) => blendGlyph({ glyph: base, toward: moved, weight: w, points: 11 }).paths[0]!.map((q) => q.x);
    xs(0).forEach((x, j) => expect(x).toBeCloseTo(base.paths[0]![j]!.x, 4));
    xs(1).forEach((x, j) => expect(x).toBeCloseTo(moved.paths[0]![j]!.x, 4));
    xs(0.5).forEach((x, j) => expect(x).toBeCloseTo(base.paths[0]![j]!.x + 0.05, 4));
    expect(blendGlyph({ glyph: base, toward: moved, weight: 0.5, points: 11 }).advance).toBeCloseTo(base.advance + 0.05, 4);
  });
  test("a far sample widens the spread", () => {
    const out = blendGlyph({ glyph: base, toward: moved, weight: 0.5, points: 11 });
    expect(out.paths[0]![5]!.s!).toBeGreaterThan(base.paths[0]![5]!.s ?? 0);
  });
  test("a raw sample is normalised before blending", () => {
    const out = blendGlyph({ glyph: base, toward: written(5, 0), weight: 1, points: 11 });
    out.paths[0]!.forEach((q, j) => expect(q.y).toBeCloseTo(base.paths[0]![j]!.y, 4));
  });
  test("a different number of strokes, or a weight outside 0..1, is refused", () => {
    expect(() => blendGlyph({ glyph: base, toward: { ...base, paths: [...base.paths, ...base.paths] }, weight: 0.5 })).toThrow(HandError);
    expect(() => blendGlyph({ glyph: base, toward: moved, weight: 2 })).toThrow(HandError);
  });
});
