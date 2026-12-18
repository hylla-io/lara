import { describe, expect, test } from "bun:test";
import { parseTolerant } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { equalShape } from "./shape.ts";

/** Round-trip code reads serialise's own text in trusted mode, where the stored error form is read. */
const TRUSTED = { trusted: true } as const;

/** A small seeded generator, so a failing case can be found again. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PIECES = [
  "{", "}", "(", ")", "[", "]", "|", "\\|", "^", "_", "'", "&", "\\\\", "\\", " ", "x", "1", "+", "=", "\\frac", "\\sqrt",
  "\\left", "\\right", "\\begin{matrix}", "\\end{matrix}", "\\begin{cases}", "\\begin{array}{c}", "\\end{array}", "\\text{",
  "\\mid", "\\{", "\\}", "\\lvert", "\\rvert", "\\sum", "\\mathbb", ".", "\\foo", "P", "a", "b", "\\in", ",",
];

/** Malformed inputs: each error node must come back from its own LaTeX unchanged. */
const BROKEN: readonly string[] = [
  "x^", "{", "\\frac{a}", "\\sqrt[", "\\sqrt[3", "(a", "|a", "\\left( a", "\\left( x \\right", "\\left", "\\foo + 1",
  "a } b", "x^a^b", "x^2'", "a & b", "a \\\\ b", "{(a} + b", "\\text{ab", "\\begin{foo} a \\end{foo}",
  "\\begin{matrix} a", "\\begin{matrix} a \\end{pmatrix}", "\\begin{array}{q} a \\end{array}", "y = \\frac{a+",
  "\\end{x}", "a @ b", "\\", "\\right)", "\\operatorname{", "x_{a", "{".repeat(20000),
];

describe("error nodes survive a round trip", () => {
  for (const source of BROKEN) {
    test(source.length > 40 ? source.slice(0, 20) + "..." : source, () => {
      const first = parseTolerant(source);
      expect(first.errors.length).toBeGreaterThan(0);
      const text = serialise(first.tree);
      const again = parseTolerant(text, TRUSTED);
      expect(again.errors.map((e) => e.message)).toEqual(first.errors.map((e) => e.message));
      expect(equalShape(again.tree, first.tree)).toBe(true);
      expect(serialise(again.tree)).toBe(text);
    });
  }

  /** The messages are compared as a set: canonical text writes a subscript before a superscript, so order can change. */
  test("random malformed strings from a seed keep their tree, errors and text", () => {
    const next = mulberry32(1);
    for (let k = 0; k < 3000; k++) {
      let source = "";
      const n = Math.floor(next() * 12);
      for (let j = 0; j < n; j++) source += PIECES[Math.floor(next() * PIECES.length)] ?? "";
      const first = parseTolerant(source);
      const text = serialise(first.tree);
      const again = parseTolerant(text, TRUSTED);
      const same = equalShape(again.tree, first.tree) && serialise(again.tree) === text &&
        again.errors.map((e) => e.message).sort().join("\n") === first.errors.map((e) => e.message).sort().join("\n");
      if (!same) throw new Error("case " + k + " does not survive: " + JSON.stringify(source));
    }
  });

  test("the written form is \\kvoterror{message}{source}, with \\, { and } escaped", () => {
    expect(serialise(parseTolerant("\\foo").tree)).toBe("\\kvoterror{unknown command \\\\foo}{\\\\foo}");
    expect(serialise(parseTolerant("{a").tree)).toBe("{a\\kvoterror{missing \\}}{}");
  });

  test("a written error reads back as an error with its own message", () => {
    const { tree, errors } = parseTolerant("1 + \\kvoterror{bad \\{ x}{\\\\q\\}}", TRUSTED);
    expect(errors.map((e) => e.message)).toEqual(["bad { x"]);
    const node = tree.items[2];
    expect(node?.kind === "error" ? [node.message, node.source] : []).toEqual(["bad { x", "\\q}"]);
  });
});
