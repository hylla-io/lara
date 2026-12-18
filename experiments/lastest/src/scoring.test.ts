import { describe, expect, test } from "bun:test";
import type { Block } from "blicka";
import type { ResultLine } from "./results.ts";
import { alignLines, readingLines, sameLine, scoreResult, scoreRun, summariseScores, worstMisreadings } from "./scoring.ts";
import { itemOf } from "./testing.ts";

const item = itemOf("own-page-01", [
  { kind: "text", text: "Solve 1" },
  { kind: "math", latex: "x^{2} = 4" },
]);

function result(blocks: readonly Block[] | undefined, extra: Partial<ResultLine> = {}): ResultLine {
  return {
    v: 1, key: "plain|a|own-page-01", condition: "plain", contestant: "a", itemId: "own-page-01", opaqueId: "page-x",
    at: 0, ms: 2000, outcome: "ok", inputTokens: 0, outputTokens: 0, costUsd: 0.01, costKnown: true,
    ...(blocks ? { blocks } : {}), ...extra,
  };
}

const text = (t: string, doubts: Block["doubts"] = []): Block => ({ kind: "text", text: t, doubt: doubts.length > 0 ? 0.5 : 0, doubts });
const math = (l: string): Block => ({ kind: "math", latex: l, doubt: 0, doubts: [] });

describe("scoreResult", () => {
  test("a reading equal after normalisation is all right", () => {
    const s = scoreResult({ item, result: result([text("Solve  1"), math("x^2=4"), { kind: "figure", text: "a sketch", doubt: 0, doubts: [] }]) });
    expect(s).toMatchObject({ truthLines: 2, linesRight: 2, mathLines: 1, mathRight: 1, misreadings: [] });
    expect(s.page.cer).toBe(0);
  });

  test("a wrong digit in the math is a misreading, shown as truth against reading", () => {
    const s = scoreResult({ item, result: result([text("Solve 1"), math("x^2=9")]) });
    expect(s.linesRight).toBe(1);
    expect(s.mathRight).toBe(0);
    expect(s.page.cer).toBeGreaterThan(0);
    expect(s.misreadings).toEqual([{ itemId: "own-page-01", truth: "x^{2} = 4", reading: "x^2=9", distance: 1 }]);
  });

  test("doubt usefulness: errors under a doubt, and doubts that were right", () => {
    const right = scoreResult({ item, result: result([text("Solve 7", [{ in: "text", at: [6, 7], read: "7", alternatives: ["1"] }]), math("x^2=4")]) });
    expect(right.page.errorRecall).toBe(1);
    expect(right.page.markPrecision).toBe(1);
    const half = scoreResult({
      item,
      result: result([text("Solve 7", [{ in: "text", at: [0, 1], read: "S", alternatives: ["5"] }, { in: "text", at: [6, 7], read: "7", alternatives: ["1"] }]), math("x^2=4")]),
    });
    expect(half.page.markPrecision).toBe(0.5);
    const none = scoreResult({ item, result: result([text("Solve 7"), math("x^2=4")]) });
    expect(none.page.errorRecall).toBe(0);
    expect(none.page.markPrecision).toBeUndefined();
  });

  test("a reading line is shown against one truth line only", () => {
    const s = scoreResult({ item, result: result([math("x^2=9")]) });
    expect(s.misreadings.map((m) => [m.truth, m.reading])).toEqual([
      ["Solve 1", ""],
      ["x^{2} = 4", "x^2=9"],
    ]);
  });

  test("a failed reading scores nothing right", () => {
    const s = scoreResult({ item, result: result(undefined, { outcome: "failed", error: "ModelError:provider-error" }) });
    expect(s).toMatchObject({ linesRight: 0, mathRight: 0 });
    expect(s.page.cer).toBe(1);
    expect(s.misreadings.map((m) => m.reading)).toEqual(["", ""]);
  });

  test("text blocks split into lines, and a formula in dollars matches a math line", () => {
    expect(readingLines([text("a\n\nb")]).map((l) => l.content)).toEqual(["a", "b"]);
    expect(alignLines([{ kind: "math", content: "x=2" }], [{ kind: "text", content: "$x = 2$" }])).toEqual([[0, 0]]);
  });
});

describe("summariseScores", () => {
  test("folds pages per condition and contestant", () => {
    const good = scoreResult({ item, result: result([text("Solve 1"), math("x^2=4")]) });
    const bad = scoreResult({ item, result: result([text("Solve 1"), math("y")], { ms: 4000, costUsd: 0.03 }) });
    const [sum] = summariseScores([good, bad]);
    expect(sum).toMatchObject({ condition: "plain", contestant: "a", pages: 2, failed: 0, linesRight: 0.75, mathRight: 0.5 });
    expect(sum!.costPerPageUsd).toBeCloseTo(0.02);
    expect(sum!.secondsPerPage).toBe(3);
    expect(worstMisreadings([good, bad]).map((m) => m.reading)).toEqual(["y"]);
  });
});

describe("sameLine", () => {
  const m = (content: string) => ({ kind: "math" as const, content });
  const t = (content: string) => ({ kind: "text" as const, content });
  const cases: Array<[string, ReturnType<typeof m> | ReturnType<typeof t>, ReturnType<typeof m> | ReturnType<typeof t>, boolean]> = [
    ["math, spacing differs", m("x = 1"), m("x=1"), true],
    ["math, braces differ", m("x^{2}"), m("x^2"), true],
    ["math, a digit differs", m("x=1"), m("x=7"), false],
    ["text, runs of spaces", t("Solve  1"), t("Solve 1"), true],
    ["text, a word differs", t("Solve 1"), t("Solved 1"), false],
    ["text in dollars against math", t("$x = 2$"), m("x=2"), true],
    ["text without dollars against math", t("x = 2"), m("x=2"), true],
    ["text against math with braces", t("$x^{2}$"), m("x^2"), true],
    ["text against different math", t("$x = 3$"), m("x=2"), false],
  ];
  for (const [name, a, b, want] of cases) test(name, () => expect(sameLine(a, b)).toBe(want));
});

describe("alignLines", () => {
  const L = (...cs: string[]) => cs.map((content) => ({ kind: "math" as const, content }));
  const cases: Array<[string, string[], string[], Array<[number, number]>]> = [
    ["both empty", [], [], []],
    ["nothing read", ["a"], [], []],
    ["in order", ["a", "b"], ["a", "b"], [[0, 0], [1, 1]]],
    ["an extra line read", ["a", "b"], ["a", "z", "b"], [[0, 0], [1, 2]]],
    ["a line missed", ["a", "b", "c"], ["a", "c"], [[0, 0], [2, 1]]],
    // A tie keeps the later truth line; either way one line of two counts.
    ["swapped lines: only one counts", ["a", "b"], ["b", "a"], [[1, 0]]],
  ];
  for (const [name, truth, read, want] of cases) test(name, () => expect(alignLines(L(...truth), L(...read))).toEqual(want));
});

describe("lost and repeated results", () => {
  test("a lost reading is shown per item but left out of the summary", () => {
    const lost = scoreResult({ item, result: result(undefined, { outcome: "lost", costUsd: 0.5 }) });
    const good = scoreResult({ item, result: result([text("Solve 1"), math("x^2=4")], { contestant: "b", key: "plain|b|own-page-01" }) });
    expect(lost.outcome).toBe("lost");
    expect(summariseScores([lost, good]).map((s) => s.contestant)).toEqual(["b"]);
  });

  test("only the newest result of a key is scored", () => {
    const scores = scoreRun({ items: [item], results: [result(undefined, { outcome: "lost" }), result([text("Solve 1"), math("x^2=4")])] });
    expect(scores.map((s) => s.outcome)).toEqual(["ok"]);
  });
});
