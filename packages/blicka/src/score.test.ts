import { describe, expect, test } from "bun:test";
import type { Block } from "./reading.ts";
import { score, summarise } from "./score.ts";

const math = (latex: string, doubts: Block["doubts"] = []): Block => ({ kind: "math", latex, doubt: 0, doubts });

describe("score", () => {
  test("exact after normalisation", () => {
    const s = score({ reading: { blocks: [math("x^{2} \\, + 1")] }, truth: { blocks: [{ latex: "x^2+1" }] } });
    expect(s.exact).toBe(true);
    expect(s.cer).toBe(0);
  });

  test("character error rate and a useful mark", () => {
    const s = score({
      reading: { blocks: [math("x=7+2", [{ in: "latex", at: [2, 3], read: "7", alternatives: ["1"] }])] },
      truth: { blocks: [{ latex: "x=1+2" }] },
    });
    expect(s.exact).toBe(false);
    expect(s.cer).toBeCloseTo(1 / 5);
    expect(s.marks).toEqual([{ block: 0, at: [2, 3], read: "7", truth: "1", wrong: true, truthInAlternatives: true }]);
    expect(s.markPrecision).toBe(1);
    expect(s.errorRecall).toBe(1);
    expect(s.alternativeHit).toBe(1);
  });

  test("a mark on a right character and an unmarked error", () => {
    const s = score({
      reading: { blocks: [math("a+b=c", [{ in: "latex", at: [0, 1], read: "a", alternatives: ["d"] }]), math("z")] },
      truth: { blocks: [{ latex: "a+b=e" }, { latex: "z" }] },
    });
    expect(s.marks[0]).toMatchObject({ wrong: false, truth: "a" });
    expect(s.markPrecision).toBe(0);
    expect(s.errorRecall).toBe(0);
    expect(s.alternativeHit).toBeUndefined();
  });

  test("summarise weighs by length", () => {
    const a = score({ reading: { blocks: [math("ab")] }, truth: { blocks: [{ latex: "ab" }] } });
    const b = score({ reading: { blocks: [math("x")] }, truth: { blocks: [{ latex: "y" }] } });
    const sum = summarise([a, b]);
    expect(sum.exactRate).toBe(0.5);
    expect(sum.cer).toBeCloseTo(1 / 3);
  });
});
