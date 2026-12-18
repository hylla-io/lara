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

describe("score case table", () => {
  const mark7 = (at: [number, number]) => [{ in: "latex" as const, at, read: "7", alternatives: ["1"] }];
  const cases: Array<{
    name: string;
    reading: Block[];
    truth: string[];
    want: Partial<ReturnType<typeof score>>;
  }> = [
    { name: "both empty", reading: [], truth: [], want: { exact: true, cer: 0, errorRecall: undefined, markPrecision: undefined, wrongChars: 0 } },
    { name: "empty reading of a page", reading: [], truth: ["x=1"], want: { exact: false, distance: 3, cer: 1, wrongChars: 0 } },
    { name: "a reading of an empty page", reading: [math("x=1")], truth: [], want: { exact: false, distance: 3, cer: 3, wrongChars: 3 } },
    { name: "spacing only", reading: [math("x = 1 + 2")], truth: ["x=1+2"], want: { exact: true, wrongChars: 0, errorRecall: undefined } },
    { name: "braces only", reading: [math("x^{2}+\\frac{1}{2}")], truth: ["x^2+\\frac12"], want: { exact: true, cer: 0, wrongChars: 0, errorRecall: undefined } },
    {
      name: "spacing around a real error counts only the error",
      reading: [math("x = 7", mark7([4, 5]))],
      truth: ["x=1"],
      want: { exact: false, wrongChars: 1, wrongCovered: 1, errorRecall: 1, markPrecision: 1, alternativeHit: 1 },
    },
    {
      name: "braces around a real error count only the error",
      reading: [math("x^{7}+1", mark7([3, 4]))],
      truth: ["x^1+1"],
      want: { wrongChars: 1, errorRecall: 1, markPrecision: 1, alternativeHit: 1 },
    },
    {
      name: "reordered blocks cost in cer but are not misread",
      reading: [math("b=2"), math("a=1")],
      truth: ["a=1", "b=2"],
      want: { exact: false, wrongChars: 0, errorRecall: undefined },
    },
    {
      name: "a mark on a reordered right block is not on an error",
      reading: [math("y=7", mark7([2, 3])), math("a=1")],
      truth: ["a=1", "y=7"],
      want: { markPrecision: 0, wrongChars: 0 },
    },
    {
      name: "more blocks read than written: the extra is wrong",
      reading: [math("a=1"), math("zz")],
      truth: ["a=1"],
      want: { exact: false, wrongChars: 2 },
    },
    {
      name: "fewer blocks read than written: nothing read is wrong",
      reading: [math("a=1")],
      truth: ["a=1", "b=2"],
      want: { exact: false, distance: 4, wrongChars: 0 },
    },
    {
      name: "one block read as two is not a misreading",
      reading: [{ kind: "text", text: "the cat", doubt: 0, doubts: [] }, { kind: "text", text: "sat", doubt: 0, doubts: [] }],
      truth: ["the cat\nsat"],
      want: { exact: true, wrongChars: 0 },
    },
    {
      name: "a mark beyond the content is clamped",
      reading: [math("x=7", mark7([2, 9]))],
      truth: ["x=1"],
      want: { wrongChars: 1, wrongCovered: 1 },
    },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const blocks = c.truth.map((t) => (t.includes("\n") ? { text: t } : { latex: t }));
      expect(score({ reading: { blocks: c.reading }, truth: { blocks } })).toMatchObject(c.want);
    });
  }

  test("summarise pools recall over characters, not pages", () => {
    const big = score({ reading: { blocks: [math("abcd", [{ in: "latex", at: [0, 4], read: "abcd", alternatives: [] }])] }, truth: { blocks: [{ latex: "wxyz" }] } });
    const small = score({ reading: { blocks: [math("a")] }, truth: { blocks: [{ latex: "b" }] } });
    expect(summarise([big, small]).errorRecall).toBeCloseTo(4 / 5);
  });
});
