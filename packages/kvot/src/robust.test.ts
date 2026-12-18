import { describe, expect, test } from "bun:test";
import { parseTolerant } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { layoutMath } from "./layout.ts";
import { roughGlyphs } from "./glyphs.ts";
import { toJson } from "./json.ts";
import { toSympy } from "./sympy.ts";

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
  "{", "}", "(", ")", "[", "]", "|", "\\|", "^", "_", "'", "&", "\\\\", "\\", "%", " ", "\n", "x", "1", "+", "=",
  "\\frac", "\\sqrt", "\\left", "\\right", "\\begin{matrix}", "\\end{matrix}", "\\begin{cases}", "\\begin{array}{c}",
  "\\end{array}", "\\text{", "\\mid", "\\{", "\\}", "\\lvert", "\\rvert", "\\kvoterror", "\\sum", "\\int", "\\mathbb",
  "\\middle", ".", "\\foo", "\\operatorname{", "\\end{foo}",
];

function randomSource(next: () => number): string {
  const length = Math.floor(next() * 120);
  let out = "";
  for (let k = 0; k < length; k++) {
    if (next() < 0.3) out += String.fromCharCode(Math.floor(next() * 0x10000));
    else out += PIECES[Math.floor(next() * PIECES.length)] ?? "";
  }
  return out;
}

/** Every reader of the tree, so a deep or odd tree cannot crash any of them. */
function readAll(source: string): void {
  const { tree } = parseTolerant(source);
  serialise(tree);
  layoutMath(tree, { glyphs: roughGlyphs, display: true });
  toJson(tree);
  toSympy(tree);
}

describe("parseTolerant never throws", () => {
  const deep: [string, string, string?][] = [
    ["20,000 open braces", "{".repeat(20000)],
    ["20,000 closed braces", "{".repeat(20000) + "x" + "}".repeat(20000)],
    ["20,000 parentheses", "(".repeat(20000)],
    ["20,000 bars", "|".repeat(20000)],
    ["20,000 sized fences", "\\left(".repeat(20000)],
    ["20,000 fractions", "\\frac{".repeat(20000)],
    ["20,000 superscripts", "x^{".repeat(20000)],
    ["20,000 roots", "\\sqrt[".repeat(20000)],
    ["20,000 matrices", "\\begin{matrix}".repeat(20000), "missing \\end{matrix}"],
  ];
  for (const [name, source, message = "formula nested too deeply"] of deep) {
    test(name, () => {
      const { tree, errors } = parseTolerant(source);
      expect(tree.kind).toBe("row");
      expect(errors.some((e) => e.message === message)).toBe(true);
      expect(() => readAll(source)).not.toThrow();
    });
  }

  test("long runs of bars parse, each bar looked up once", () => {
    for (const source of ["|a".repeat(10000), "a|".repeat(10000), "|a|b".repeat(5000), "||a||b".repeat(3000)]) {
      expect(() => readAll(source)).not.toThrow();
    }
  });

  test("nesting under the limit still parses cleanly", () => {
    expect(parseTolerant("{".repeat(100) + "x" + "}".repeat(100)).errors).toEqual([]);
  });

  test("random strings from a seed", () => {
    const next = mulberry32(20261217);
    for (let k = 0; k < 2000; k++) {
      const source = randomSource(next);
      try {
        readAll(source);
      } catch (e) {
        throw new Error("case " + k + " threw: " + String(e));
      }
    }
  });

  test("random code units from a seed", () => {
    const next = mulberry32(7);
    for (let k = 0; k < 500; k++) {
      let source = "";
      const length = Math.floor(next() * 200);
      for (let j = 0; j < length; j++) source += String.fromCharCode(Math.floor(next() * 0x10000));
      expect(() => readAll(source)).not.toThrow();
    }
  });
});
