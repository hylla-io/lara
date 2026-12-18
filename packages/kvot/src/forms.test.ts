import { describe, expect, test } from "bun:test";
import { parse } from "./parse.ts";
import { serialise } from "./serialise.ts";
import { layoutMath, type PlacedItem } from "./layout.ts";
import { roughGlyphs } from "./glyphs.ts";
import { fromJson, toJson } from "./json.ts";
import { toSympy } from "./sympy.ts";
import { bare, must } from "./testing.ts";

const row = (...items: unknown[]) => ({ kind: "row", items });
const id = (name: string) => ({ kind: "ident", name });

const CASES = "\\begin{cases} x & x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}";

describe("cases and array environments", () => {
  test("cases is a grid of value and condition", () => {
    const tree = must(CASES);
    const node = tree.items[0];
    expect(node?.kind === "matrix" ? [node.env, node.rows.length, node.rows[0]?.length] : []).toEqual(["cases", 2, 2]);
  });

  test("array keeps its column spec", () => {
    expect(bare(must("\\begin{array}{cl} a & b \\end{array}"))).toEqual(row({
      kind: "matrix", env: "array", columns: "cl", rows: [[row(id("a")), row(id("b"))]],
    }));
  });

  test("an array column spec with other letters is an error", () => {
    const r = parse("\\begin{array}{cq} a \\end{array}");
    expect(r.ok ? "" : r.error.message).toBe("array columns may use only l, c, r and |");
  });

  test("an array with no column spec is an error", () => {
    const r = parse("\\begin{array} a \\end{array}");
    expect(r.ok ? "" : r.error.message).toBe("expected { after \\begin{array}");
  });

  const canonical: [string, string][] = [
    [CASES, "\\begin{cases} x & x \\ge 0 \\\\ -x & \\text{otherwise} \\end{cases}"],
    ["\\begin{array}{c|l}a&b\\\\c&d\\end{array}", "\\begin{array}{c|l} a & b \\\\ c & d \\end{array}"],
    ["\\mathbb{R} \\mathcal{L} \\mathrm{d} \\mathbf{v}", "\\mathbb{R}\\mathcal{L}\\mathrm{d}\\mathbf{v}"],
  ];
  for (const [source, text] of canonical) {
    test("serialise " + text, () => {
      expect(serialise(must(source))).toBe(text);
      expect(bare(must(text))).toEqual(bare(must(source)));
    });
  }

  test("json accepts cases and array and checks the column spec", () => {
    const tree = must("\\begin{array}{r} 1 \\end{array} + " + CASES);
    expect(fromJson(toJson(tree))).toEqual({ ok: true, tree });
    const bad = { format: "kvot-math", version: 1, tree: { kind: "matrix", env: "array", columns: 3, rows: [] } };
    expect(fromJson(bad)).toEqual({ ok: false, message: "expected a string", path: "$.tree.columns" });
  });
});

describe("layout of cases and array", () => {
  const glyph = (items: readonly PlacedItem[], symbol: string, nth = 0): PlacedItem => {
    const it = items.filter((i) => i.symbol === symbol)[nth];
    if (!it) throw new Error("no " + symbol);
    return it;
  };

  test("cases has a stretched left brace, no right one, and left-aligned cells", () => {
    const { items } = layoutMath(must("\\begin{cases} a & b \\\\ ccc & d \\end{cases}"), { glyphs: roughGlyphs });
    const delims = items.filter((i) => i.kind === "delimiter");
    expect(delims.map((d) => d.symbol)).toEqual(["{"]);
    expect(glyph(items, "a").x).toBeCloseTo(glyph(items, "c").x);
    expect(glyph(items, "b").x).toBeCloseTo(glyph(items, "d").x);
  });

  test("array aligns each column by its spec and draws no delimiters", () => {
    const { items } = layoutMath(must("\\begin{array}{rl} a & e \\\\ bb & ff \\end{array}"), { glyphs: roughGlyphs });
    expect(items.some((i) => i.kind === "delimiter")).toBe(false);
    const a = glyph(items, "a");
    const b2 = glyph(items, "b", 1);
    expect(a.x + a.width).toBeCloseTo(b2.x + b2.width);
    expect(glyph(items, "e").x).toBeCloseTo(glyph(items, "f").x);
  });

  test("styled letters ask the glyph source for their font", () => {
    const fonts: string[] = [];
    layoutMath(must("\\mathrm{a}\\mathbf{b}\\mathbb{R}\\mathcal{L}"), {
      glyphs: { measure: (_s, style) => (fonts.push(style.font), { width: 0.5, height: 0.5, depth: 0 }) },
    });
    expect(fonts).toEqual(["upright", "bold", "double-struck", "script"]);
  });
});

describe("SymPy for cases, array and styled letters", () => {
  const ok: [string, string][] = [
    [CASES, "Piecewise((x, Ge(x, 0)), (-x, True))"],
    ["\\begin{cases} 1 & \\text{if } x > 0 \\\\ 0 & \\text{else} \\end{cases}", "Piecewise((1, Gt(x, 0)), (0, True))"],
    ["|x| = \\begin{cases} x, & x \\ge 0 \\\\ -x, & x < 0 \\end{cases}", "Eq(Abs(x), Piecewise((x, Ge(x, 0)), (-x, Lt(x, 0))))"],
    ["\\begin{array}{cc} 1 & 2 \\\\ 3 & 4 \\end{array}", "Matrix([[1, 2], [3, 4]])"],
    ["\\mathbb{R}", "S.Reals"],
    ["\\mathbb{Z}", "S.Integers"],
    ["\\mathrm{x} + 1", "x + 1"],
  ];
  for (const [source, code] of ok) test(source, () => expect(toSympy(must(source))).toEqual({ ok: true, code }));

  const not: [string, string][] = [
    ["\\begin{cases} 1 \\\\ 0 \\end{cases}", "each case needs a value and a condition"],
    ["\\begin{cases} 1 & x \\end{cases}", "a case condition must be a relation"],
    ["\\mathbf{v}", "styled text has no SymPy form"],
    ["\\mathcal{L}", "styled text has no SymPy form"],
  ];
  for (const [source, reason] of not) {
    test("not expressible: " + source, () => {
      const r = toSympy(must(source));
      expect(r.ok ? "" : r.reason).toBe(reason);
    });
  }
});
