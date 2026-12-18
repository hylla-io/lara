import { describe, expect, test } from "bun:test";
import { driftAt, driftFields, mixDrift } from "./drift.ts";

describe("drift along a line", () => {
  const fields = driftFields(7);

  test("neighbouring letters drift together, far ones apart", () => {
    let near = 0;
    let far = 0;
    for (let i = 0; i < 200; i++) {
      const x = i * 0.37;
      const a = driftAt(fields, { x, line: 0, word: 0 }).slant;
      near += Math.abs(a - driftAt(fields, { x: x + 0.5, line: 0, word: 0 }).slant);
      far += Math.abs(a - driftAt(fields, { x: x + 25, line: 0, word: 0 }).slant);
    }
    expect(near * 4).toBeLessThan(far);
  });

  test("one word shares an offset; another word gets another", () => {
    const a = driftAt(fields, { x: 3, line: 0, word: 2 });
    const b = driftAt(fields, { x: 3, line: 0, word: 2 });
    const c = driftAt(fields, { x: 3, line: 0, word: 3 });
    expect(a).toEqual(b);
    expect(a.size).not.toBe(c.size);
  });

  test("the same seed gives the same drift; another seed another", () => {
    expect(driftAt(driftFields(7), { x: 1.3, line: 1, word: 0 })).toEqual(driftAt(fields, { x: 1.3, line: 1, word: 0 }));
    expect(driftAt(driftFields(8), { x: 1.3, line: 1, word: 0 })).not.toEqual(driftAt(fields, { x: 1.3, line: 1, word: 0 }));
  });

  test("mixDrift moves a letter's own value toward the drift by the amount", () => {
    expect(mixDrift(1, 3, 0)).toBe(1);
    expect(mixDrift(1, 3, 1)).toBe(3);
    expect(mixDrift(1, 3, 0.25)).toBe(1.5);
  });
});
