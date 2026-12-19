import { expect, test } from "bun:test";
import { layoutMath, parseTolerant, roughGlyphs } from "kvot";
import { mathSource, mathSpeechSource } from "./math-svg.ts";

/** The baselines of the glyphs laid out, and where each "=" starts. */
function laidOut(latex: string): { baselines: number[]; equals: number[]; symbols: string; errors: number } {
  const { tree, errors } = parseTolerant(mathSource(latex, false));
  const layout = layoutMath(tree, { glyphs: roughGlyphs, display: true });
  const glyphs = layout.items.filter((i) => i.symbol !== undefined);
  const baselines = [...new Set(glyphs.map((g) => Math.round(g.y * 100) / 100))].sort((a, b) => a - b);
  return { baselines, equals: glyphs.filter((g) => g.symbol === "=").map((g) => Math.round(g.x * 1000) / 1000), symbols: glyphs.map((g) => g.symbol).join(""), errors: errors.length };
}

test("several written lines are drawn as stacked lines, lined up at the equals sign, in both forms a reader gives", () => {
  for (const latex of ["2x + 3 = 7\n2x = 4\nx = 2", "2x + 3 = 7 \\\\ 2x = 4 \\\\ x = 2"]) {
    const got = laidOut(latex);
    expect({ latex, lines: got.baselines.length, errors: got.errors }).toEqual({ latex, lines: 3, errors: 0 });
    expect(new Set(got.equals).size).toBe(1);
    expect(got.symbols.includes("\\")).toBe(false);
  }
});

test("one line, and mathematics inside a sentence, are drawn as given", () => {
  expect(mathSource("x^2 = 4", false)).toBe("x^2 = 4");
  expect(mathSource("a\nb", true)).toBe("a\nb");
  expect(laidOut("x = 1").baselines.length).toBe(1);
});

test("the spoken form reads line by line", () => {
  expect(mathSpeechSource("2x = 4\nx = 2")).toEqual(["2x = 4", "x = 2"]);
  expect(mathSpeechSource("x = 2")).toEqual(["x = 2"]);
});
