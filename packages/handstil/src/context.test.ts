import { describe, expect, test } from "bun:test";
import { contextShift, pullStart } from "./context.ts";

describe("context between letters", () => {
  test("after a high exit the next letter starts higher", () => {
    const s = contextShift({ exit: { x: 1, y: -0.5 }, entry: { x: 1.1, y: -0.1 }, amount: 1 });
    expect(s.pull.y).toBeLessThan(0);
    expect(s.pull.y).toBeGreaterThanOrEqual(-0.08);
  });

  test("a long way through the air closes the gap; a short one opens it", () => {
    expect(contextShift({ exit: { x: 0, y: 0 }, entry: { x: 0.3, y: 0 }, amount: 1 }).gap).toBeLessThan(0);
    expect(contextShift({ exit: { x: 0, y: 0 }, entry: { x: 0.02, y: 0 }, amount: 1 }).gap).toBeGreaterThan(0);
    expect(contextShift({ exit: { x: 0, y: 0 }, entry: { x: 5, y: 0 }, amount: 1 }).gap).toBe(-0.08);
  });

  test("amount 0 changes nothing", () => {
    expect(contextShift({ exit: { x: 0, y: -1 }, entry: { x: 1, y: 0 }, amount: 0 })).toEqual({ gap: 0, pull: { x: 0, y: 0 } });
  });

  test("the pull moves the start fully and fades along the stroke", () => {
    const run = Array.from({ length: 11 }, (_, i) => ({ x: 0, y: -i * 0.05 }));
    const out = pullStart(run, { x: 0, y: 0.1 });
    expect(out[0]!.y).toBeCloseTo(0.1, 12);
    expect(out[1]!.y - run[1]!.y).toBeLessThan(0.1);
    expect(out[1]!.y - run[1]!.y).toBeGreaterThan(0);
    expect(out[10]).toBe(run[10]!);
  });
});
