import { describe, expect, test } from "bun:test";
import type { Block } from "./reading.ts";
import { looksAlike, score, summarise } from "./score.ts";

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
    expect(s.marks).toEqual([{ block: 0, at: [2, 3], read: "7", truth: "1", wrong: true, nearError: true, lookAlike: true, truthInAlternatives: true }]);
    expect(s.markNearError).toBe(1);
    expect(s.errorRecall).toBe(1);
    expect(s.alternativeHit).toBe(1);
  });

  test("a mark on a right character and an unmarked error", () => {
    const s = score({
      reading: { blocks: [math("a+b=c", [{ in: "latex", at: [0, 1], read: "a", alternatives: ["d"] }]), math("z")] },
      truth: { blocks: [{ latex: "a+b=e" }, { latex: "z" }] },
    });
    expect(s.marks[0]).toMatchObject({ wrong: false, truth: "a" });
    expect(s.markNearError).toBe(0);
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
    { name: "both empty", reading: [], truth: [], want: { exact: true, cer: 0, errorRecall: undefined, markNearError: undefined, wrongChars: 0 } },
    { name: "empty reading of a page", reading: [], truth: ["x=1"], want: { exact: false, distance: 3, cer: 1, wrongChars: 0 } },
    { name: "a reading of an empty page", reading: [math("x=1")], truth: [], want: { exact: false, distance: 3, cer: 3, wrongChars: 3 } },
    { name: "spacing only", reading: [math("x = 1 + 2")], truth: ["x=1+2"], want: { exact: true, wrongChars: 0, errorRecall: undefined } },
    { name: "braces only", reading: [math("x^{2}+\\frac{1}{2}")], truth: ["x^2+\\frac12"], want: { exact: true, cer: 0, wrongChars: 0, errorRecall: undefined } },
    {
      name: "spacing around a real error counts only the error",
      reading: [math("x = 7", mark7([4, 5]))],
      truth: ["x=1"],
      want: { exact: false, wrongChars: 1, wrongCovered: 1, errorRecall: 1, markNearError: 1, alternativeHit: 1 },
    },
    {
      name: "braces around a real error count only the error",
      reading: [math("x^{7}+1", mark7([3, 4]))],
      truth: ["x^1+1"],
      want: { wrongChars: 1, errorRecall: 1, markNearError: 1, alternativeHit: 1 },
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
      want: { markNearError: 0, wrongChars: 0 },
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
      name: "a mark in the other field is unplaced and not scored",
      reading: [math("x=7", [{ in: "text", at: [0, 1], read: "x", alternatives: [] }])],
      truth: ["x=1"],
      want: { unplacedMarks: 1, marks: [], markNearError: undefined, wrongChars: 1, errorRecall: 0 },
    },
    {
      name: "an empty mark is on no error",
      reading: [math("x=7", [{ in: "latex", at: [2, 2], read: "", alternatives: [] }])],
      truth: ["x=1"],
      want: { markNearError: 0, wrongChars: 1, wrongCovered: 0 },
    },
    {
      name: "a left-out character is charged to its neighbour, so a mark there catches it",
      reading: [math("x=", [{ in: "latex", at: [1, 2], read: "=", alternatives: ["=1"] }])],
      truth: ["x=1"],
      want: { wrongChars: 1, errorRecall: 1, markNearError: 1, alternativeHit: 1 },
    },
    {
      name: "a mark on a block read exactly is on no error",
      reading: [math("x = 1", [{ in: "latex", at: [4, 5], read: "1", alternatives: ["7"] }])],
      truth: ["x=1"],
      want: { exact: true, markNearError: 0, wrongChars: 0, errorRecall: undefined, alternativeHit: undefined },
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

describe("the handwritten page that read 0% in both doubt columns", () => {
  // One block holds two written lines; the doubted "G" sits beside the extra "L" that was the
  // only error; the doubted "Ä" was read right, but "A" is a true other reading of its shape.
  const reading: Block = {
    kind: "text",
    text: "1. THE QUICK BROWN JUMPS OVER THE LAZY DOLG.\nHYLLA, LÄRA, PAJ.",
    doubt: 0.3,
    doubts: [
      { in: "text", at: [7, 8], read: "Q", alternatives: ["a"] },
      { in: "text", at: [42, 43], read: "G", alternatives: ["A"] },
      { in: "text", at: [53, 54], read: "Ä", alternatives: ["A"] },
    ],
  };
  const truth = { blocks: [{ text: "1. THE QUICK BROWN JUMPS OVER THE LAZY DOG." }, { text: "HYLLA, LÄRA, PAJ." }] };
  const s = score({ reading: { blocks: [reading] }, truth });

  test("the one wrong character is beside a mark, so it is caught", () => {
    expect(s.wrongChars).toBe(1);
    expect(s.wrongUnder).toBe(0);
    expect(s.wrongCovered).toBe(1);
    expect(s.errorRecall).toBe(1);
  });

  test("each mark is judged on its own line, its offsets carried across the split", () => {
    expect(s.marks.map((m) => [m.read, m.truth, m.wrong, m.nearError, m.lookAlike])).toEqual([
      ["Q", "Q", false, false, false],
      ["G", "G", false, true, false],
      ["Ä", "Ä", false, false, true],
    ]);
    expect(s.unplacedMarks).toBe(0);
  });

  test("the two shares of the marks: beside an error, and a look-alike other reading", () => {
    expect(s.markNearError).toBeCloseTo(1 / 3);
    expect(s.markLookAlike).toBeCloseTo(1 / 3);
    expect(s.markUseful).toBeCloseTo(2 / 3);
  });
});

describe("lines and labels", () => {
  const text = (t: string, doubts: Block["doubts"] = [], label?: string): Block => ({ kind: "text", text: t, doubt: 0, doubts, ...(label ? { label } : {}) });
  const cases: Array<{ name: string; reading: Block[]; truth: Array<{ text?: string; latex?: string; label?: string }>; want: Partial<ReturnType<typeof score>> }> = [
    { name: "a number inside the LaTeX is a label, not a misreading", reading: [math("2. x^2=4")], truth: [{ latex: "x^2=4", label: "2." }], want: { exact: true, wrongChars: 0 } },
    { name: "a number in the label field matches one written in the truth", reading: [{ ...math("x^2=4"), label: "2." }], truth: [{ latex: "2.\\quad x^2=4" }], want: { exact: true } },
    { name: "a number as its own block is a label", reading: [text("2."), math("x^2=4")], truth: [{ latex: "x^2=4" }], want: { exact: true } },
    { name: "a wrong label does not move the page scores", reading: [math("3. x^2=4")], truth: [{ latex: "2. x^2=4" }], want: { exact: true, cer: 0 } },
    { name: "two written lines in one block align line by line", reading: [text("b\na")], truth: [{ text: "a" }, { text: "b" }], want: { wrongChars: 0 } },
    {
      name: "a mark on the second line of a joined block lands on its error",
      reading: [text("ok\nx7", [{ in: "text", at: [4, 5], read: "7", alternatives: ["1"] }])],
      truth: [{ text: "ok" }, { text: "x1" }],
      want: { wrongChars: 1, wrongUnder: 1, errorRecall: 1, markNearError: 1, alternativeHit: 1 },
    },
    {
      name: "a mark only on a label is unplaced",
      reading: [text("2. ab", [{ in: "text", at: [0, 1], read: "2", alternatives: ["7"] }])],
      truth: [{ text: "ab" }],
      want: { unplacedMarks: 1, marks: [] },
    },
    {
      name: "an error two characters from a mark is not caught",
      reading: [math("abXcd", [{ in: "latex", at: [0, 1], read: "a", alternatives: ["o"] }])],
      truth: [{ latex: "abcd" }],
      want: { wrongChars: 1, errorRecall: 0, markNearError: 0, markLookAlike: 0 },
    },
  ];
  for (const c of cases) test(c.name, () => expect(score({ reading: { blocks: c.reading }, truth: { blocks: c.truth } })).toMatchObject(c.want));
});

describe("looksAlike", () => {
  const cases: Array<[string, string, boolean]> = [
    ["Ä", "A", true], ["O", "o", true], ["0", "O", true], ["1", "7", true], ["S", "5", true],
    ["Q", "a", false], ["G", "A", false], ["x", "x", false], ["ab", "a", false],
  ];
  for (const [a, b, want] of cases) test(`${a} and ${b}`, () => expect(looksAlike(a, b)).toBe(want));
  test("a caller's own groups are used", () => expect(looksAlike("Q", "a", [["q", "a"]])).toBe(true));
});
