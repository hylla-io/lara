import { describe, expect, test } from "bun:test";
import { bump, clamp, cubicBezier, easeInOutCubic, eases, houseEase, linear, seg, steps } from "./time.ts";

describe("clamp", () => {
  const cases: Array<[string, number, number, number, number]> = [
    ["inside", 0.3, 0, 1, 0.3],
    ["below", -2, 0, 1, 0],
    ["above", 5, 0, 1, 1],
    ["custom range", 7, -1, 6, 6],
    ["NaN goes to low", Number.NaN, 0, 1, 0],
  ];
  for (const [name, x, lo, hi, want] of cases) test(name, () => expect(clamp(x, lo, hi)).toBe(want));
});

test("every easing starts at 0, ends at 1 and stays in range on a grid", () => {
  for (const [name, ease] of Object.entries(eases)) {
    expect([name, ease(0)]).toEqual([name, 0]);
    expect([name, Math.abs(ease(1) - 1) < 1e-12]).toEqual([name, true]);
    for (let i = 0; i <= 100; i += 1) {
      const v = ease(i / 100);
      expect([name, v >= -1e-12 && v <= 1 + 1e-12]).toEqual([name, true]);
    }
  }
});

test("the seed's cubic is symmetric about the middle", () => {
  expect(easeInOutCubic(0.5)).toBeCloseTo(0.5, 12);
  expect(easeInOutCubic(0.25) + easeInOutCubic(0.75)).toBeCloseTo(1, 12);
  expect(easeInOutCubic(0.25)).toBeCloseTo(0.0625, 12);
});

describe("seg", () => {
  const cases: Array<[string, number, number, number, number]> = [
    ["before the window", 0.1, 0.3, 0.5, 0],
    ["at the start", 0.3, 0.3, 0.5, 0],
    ["middle", 0.4, 0.3, 0.5, 0.5],
    ["at the end", 0.5, 0.3, 0.5, 1],
    ["after", 0.9, 0.3, 0.5, 1],
    ["empty window before", 0.29, 0.3, 0.3, 0],
    ["empty window at", 0.3, 0.3, 0.3, 1],
    ["reversed window", 0.2, 0.5, 0.3, 0],
  ];
  for (const [name, p, a, b, want] of cases) test(name, () => expect(seg(p, a, b)).toBeCloseTo(want, 12));
  test("takes another easing", () => expect(seg(0.35, 0.3, 0.5, linear)).toBeCloseTo(0.25, 12));
});

test("bump rises, holds, falls", () => {
  const b = (p: number): number => bump(p, [0.2, 0.4], [0.6, 0.8], linear);
  expect([b(0.1), b(0.3), b(0.5), b(0.7), b(0.9)].map((v) => Math.round(v * 100) / 100)).toEqual([0, 0.5, 1, 0.5, 0]);
});

test("cubicBezier matches CSS: linear, the ends, and the house curve's quick start", () => {
  const lin = cubicBezier(0, 0, 1, 1);
  for (const x of [0.1, 0.37, 0.8]) expect(lin(x)).toBeCloseTo(x, 6);
  // CSS "ease" is cubic-bezier(.25, .1, .25, 1); at x = .5 it is about .8024.
  expect(cubicBezier(0.25, 0.1, 0.25, 1)(0.5)).toBeCloseTo(0.8024, 3);
  expect([houseEase(0), houseEase(1)]).toEqual([0, 1]);
  // No flat start: a tenth of the way in, it has already moved a third of the distance.
  expect(houseEase(0.1)).toBeGreaterThan(0.3);
  for (let i = 1; i <= 100; i += 1) expect(houseEase(i / 100)).toBeGreaterThanOrEqual(houseEase((i - 1) / 100));
});

test("steps overlap by the given share and fill the span", () => {
  const w = steps(0, 1, 3, 0.25);
  expect(w.length).toBe(3);
  expect(w[0]?.[0]).toBe(0);
  expect(w[2]?.[1]).toBe(1);
  const len = (w[0]?.[1] ?? 0) - (w[0]?.[0] ?? 0);
  // The next step starts a quarter of a step before the last one ends.
  expect((w[0]?.[1] ?? 0) - (w[1]?.[0] ?? 0)).toBeCloseTo(len * 0.25, 12);
  expect(steps(0, 1, 2, 0)).toEqual([[0, 0.5], [0.5, 1]]);
});
