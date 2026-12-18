import { describe, expect, test } from "bun:test";
import { lognormalTimes, normalQuantile, relativeSpeeds, speedPressure, strokeTimes } from "./speed.ts";

describe("normalQuantile", () => {
  test("matches known values and is symmetric", () => {
    expect(normalQuantile(0.5)).toBeCloseTo(0, 9);
    expect(normalQuantile(0.975)).toBeCloseTo(1.959964, 5);
    expect(normalQuantile(0.01)).toBeCloseTo(-2.326348, 5);
    expect(normalQuantile(0.2)).toBeCloseTo(-normalQuantile(0.8), 12);
    expect(() => normalQuantile(1)).toThrow(RangeError);
  });
});

describe("the lognormal speed profile", () => {
  const fractions = Array.from({ length: 41 }, (_, i) => i / 40);

  test("time runs from 0 to 1 and always forward", () => {
    const t = lognormalTimes(fractions, 0.3);
    expect(t[0]).toBeCloseTo(0, 12);
    expect(t[40]).toBeCloseTo(1, 12);
    for (let i = 1; i < t.length; i++) expect(t[i]!).toBeGreaterThan(t[i - 1]!);
  });

  test("the pen speeds up quickly and slows down slowly: half the way takes a third of the time", () => {
    const t = lognormalTimes(fractions, 0.3);
    expect(t[20]!).toBeGreaterThan(0.28);
    expect(t[20]!).toBeLessThan(0.38);
    const speeds = relativeSpeeds(fractions, t);
    const peak = speeds.indexOf(Math.max(...speeds));
    expect(t[peak]!).toBeLessThan(t[20]!);
    expect(speeds[0]!).toBeLessThan(0.3);
    expect(speeds[40]!).toBeLessThan(0.3);
  });

  test("amount 0 is even speed; amount blends toward the profile", () => {
    const lengths = fractions.map((f) => f * 3);
    strokeTimes({ lengths, sigma: 0.3, amount: 0 }).forEach((t, i) => expect(t).toBeCloseTo(fractions[i]!, 12));
    const half = strokeTimes({ lengths, sigma: 0.3, amount: 0.5 });
    const full = strokeTimes({ lengths, sigma: 0.3, amount: 1 });
    expect(half[20]!).toBeCloseTo((fractions[20]! + full[20]!) / 2, 12);
  });

  test("a slow point presses harder than a fast one, and amount 0 changes nothing", () => {
    expect(speedPressure(0.1, 1)).toBeGreaterThan(speedPressure(0.9, 1));
    expect(speedPressure(0.1, 0)).toBe(1);
  });

  test("a stroke of no length or one point gets times it can use", () => {
    expect(strokeTimes({ lengths: [0], sigma: 0.3, amount: 1 })).toEqual([0]);
    expect(strokeTimes({ lengths: [0, 0], sigma: 0.3, amount: 1 })).toEqual([0, 1]);
    expect(relativeSpeeds([0], [0])).toEqual([1]);
  });
});
