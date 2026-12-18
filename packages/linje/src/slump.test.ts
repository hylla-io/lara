import { describe, expect, test } from "bun:test";
import { createNoise, createRandom, hashSeed } from "./slump.ts";

describe("seeded random", () => {
  test("the same seed gives the same stream; another seed another", () => {
    const take = (seed: number) => {
      const r = createRandom(seed);
      return Array.from({ length: 5 }, () => r.next());
    };
    expect(take(1)).toEqual(take(1));
    expect(take(1)).not.toEqual(take(2));
  });

  test("values stay in range and spread over it", () => {
    const r = createRandom(7);
    let sum = 0;
    for (let i = 0; i < 10_000; i++) {
      const v = r.next();
      expect(v >= 0 && v < 1).toBe(true);
      sum += v;
    }
    expect(Math.abs(sum / 10_000 - 0.5)).toBeLessThan(0.02);
    for (let i = 0; i < 100; i++) {
      const n = r.int(6);
      expect(Number.isInteger(n) && n >= 0 && n < 6).toBe(true);
    }
  });

  test("state continues the stream", () => {
    const a = createRandom(99);
    a.next();
    const b = createRandom(a.state);
    expect(b.next()).toBe(a.next());
  });

  test("hashSeed is stable and tells parts apart", () => {
    expect(hashSeed(1, "grain")).toBe(hashSeed(1, "grain"));
    expect(hashSeed(1, "grain")).not.toBe(hashSeed(1, "tilt"));
    expect(hashSeed("1")).not.toBe(hashSeed(1));
  });
});

describe("smooth noise", () => {
  test("is deterministic for a seed and differs across seeds", () => {
    const a = createNoise({ seed: 3 });
    const b = createNoise({ seed: 3 });
    const c = createNoise({ seed: 4 });
    const at = [0.3, 1.7, 12.25, -5.5];
    expect(at.map((x) => a.noise2(x, x * 0.5))).toEqual(at.map((x) => b.noise2(x, x * 0.5)));
    expect(at.map((x) => a.noise1(x))).not.toEqual(at.map((x) => c.noise1(x)));
  });

  test("is zero on lattice points, bounded, and smooth", () => {
    const n = createNoise({ seed: 11 });
    expect(n.noise1(5)).toBe(0);
    expect(n.noise2(2, 3)).toBe(0);
    let max = 0;
    for (let i = 0; i < 2000; i++) {
      const x = i * 0.037;
      const v1 = n.noise1(x);
      const v2 = n.noise2(x, x * 0.61 + 0.2);
      expect(Math.abs(v1)).toBeLessThanOrEqual(1);
      expect(Math.abs(v2)).toBeLessThanOrEqual(1);
      max = Math.max(max, Math.abs(v2));
      expect(Math.abs(n.noise1(x + 0.001) - v1)).toBeLessThan(0.01);
      expect(Math.abs(n.noise2(x + 0.001, x * 0.61 + 0.2) - v2)).toBeLessThan(0.01);
    }
    expect(max).toBeGreaterThan(0.3);
  });
});
