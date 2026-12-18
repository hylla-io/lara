import { describe, expect, test } from "bun:test";
import { createRandom } from "./linje.ts";
import { applyModes, shapeModes, symmetricEigen } from "./shape-space.ts";

describe("symmetricEigen", () => {
  test("finds the eigenpairs of a symmetric matrix, largest first", () => {
    const m = [[4, 1, 0.5], [1, 3, 0.2], [0.5, 0.2, 1]];
    const { values, vectors } = symmetricEigen(m);
    expect(values[0]!).toBeGreaterThan(values[1]!);
    expect(values[1]!).toBeGreaterThan(values[2]!);
    values.forEach((lambda, k) => {
      const v = vectors[k]!;
      m.forEach((row, i) => expect(row.reduce((s, a, j) => s + a * v[j]!, 0)).toBeCloseTo(lambda * v[i]!, 9));
      expect(Math.hypot(...v)).toBeCloseTo(1, 9);
    });
    expect(symmetricEigen([[2, 1], [1, 2]]).values.map((v) => Math.round(v * 1e9) / 1e9)).toEqual([3, 1]);
  });
});

/** A stem whose top swings sideways from sample to sample, with a little unsteadiness. */
function swinging(n: number, seed = 1) {
  const r = createRandom(seed);
  return Array.from({ length: n }, () => {
    const c = 2 * r.next() - 1;
    return [Array.from({ length: 8 }, (_, j) => ({ x: 0.1 + c * 0.05 * (1 - j / 7) + 0.001 * (r.next() - 0.5), y: -0.7 + 0.1 * j }))];
  });
}

describe("shapeModes", () => {
  test("the first mode is the direction the samples differ in", () => {
    const modes = shapeModes(swinging(12));
    expect(modes.length).toBeGreaterThan(0);
    const m = modes[0]!.paths[0]!;
    // The swing moves x, most at the top and not at all at the foot; y hardly moves.
    expect(Math.abs(m[0]!.x)).toBeGreaterThan(0.01);
    expect(Math.abs(m[7]!.x)).toBeLessThan(0.003);
    for (const d of m) expect(Math.abs(d.y)).toBeLessThan(0.003);
    expect(m[0]!.x).toBeGreaterThan(0);
    if (modes[1]) expect(modes[1].sd).toBeLessThan(modes[0]!.sd / 5);
  });

  test("the same samples give the same modes, bit for bit", () => {
    expect(shapeModes(swinging(6, 4))).toEqual(shapeModes(swinging(6, 4)));
  });

  test("fewer than three samples, or samples that do not differ, give no modes", () => {
    expect(shapeModes(swinging(2))).toEqual([]);
    const same = swinging(1)[0]!;
    expect(shapeModes([same, same, same, same])).toEqual([]);
  });

  test("applyModes steps the ideal along the modes by the coefficients", () => {
    const paths = [[{ x: 0, y: 0 }, { x: 1, y: 0, p: 0.4 }]];
    const modes = [{ sd: 1, paths: [[{ x: 0.1, y: 0 }, { x: 0, y: 0.2 }]] }];
    const out = applyModes(paths, modes, [2]);
    expect(out[0]![0]).toEqual({ x: 0.2, y: 0 });
    expect(out[0]![1]).toEqual({ x: 1, y: 0.4, p: 0.4 });
    expect(applyModes(paths, modes, [0])[0]![0]).toBe(paths[0]![0]!);
  });
});
