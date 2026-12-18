import { describe, expect, test } from "bun:test";
import type { GlyphSource, GlyphStyle } from "./glyphs.ts";
import { roughGlyphs } from "./glyphs.ts";
import { layoutMath, type PlacedItem } from "./layout.ts";
import { ids, must } from "./testing.ts";

/** Every glyph is the same small square, so positions are easy to reason about. */
const squares: GlyphSource & { calls: GlyphStyle[] } = {
  calls: [],
  measure(_symbol, style) {
    this.calls.push(style);
    return { width: 0.5, height: 0.5, depth: 0 };
  },
};

const lay = (source: string, display = false) => layoutMath(must(source), { glyphs: roughGlyphs, display });
const find = (items: readonly PlacedItem[], symbol: string): PlacedItem => {
  const it = items.find((i) => i.symbol === symbol);
  if (!it) throw new Error("no " + symbol);
  return it;
};
const findAll = (items: readonly PlacedItem[], symbol: string) => items.filter((i) => i.symbol === symbol);

describe("layout", () => {
  test("a row is glyphs side by side, with medium space around a binary operator", () => {
    const out = layoutMath(must("ab+c"), { glyphs: squares });
    expect(out.items.map((i) => i.symbol)).toEqual(["a", "b", "+", "c"]);
    [0, 0.5, 1 + 4 / 18, 1.5 + 8 / 18].forEach((x, i) => expect(out.items[i]?.x).toBeCloseTo(x));
    expect(out.width).toBeCloseTo(2 + 8 / 18);
    expect(out.items.every((i) => i.y === 0 && i.scale === 1)).toBe(true);
  });

  test("letters ask for italic, digits and operators for upright", () => {
    squares.calls.length = 0;
    layoutMath(must("x+1"), { glyphs: squares });
    expect(squares.calls.map((c) => c.font)).toEqual(["italic", "upright", "upright"]);
  });

  test("a fraction has a bar between numerator above and denominator below", () => {
    const { items } = lay("\\frac{a}{b}");
    const bar = items.find((i) => i.kind === "rule");
    const a = find(items, "a");
    const b = find(items, "b");
    expect(bar).toBeDefined();
    if (!bar) return;
    expect(a.y + a.depth).toBeLessThan(bar.y - bar.height);
    expect(b.y - b.height).toBeGreaterThan(bar.y + bar.depth);
    expect(bar.width).toBeGreaterThanOrEqual(Math.max(a.width, b.width));
    expect(a.scale).toBe(0.7);
  });

  test("display fractions keep text size", () => {
    expect(find(lay("\\frac{a}{b}", true).items, "a").scale).toBe(1);
    expect(find(lay("\\dfrac{a}{b}").items, "a").scale).toBe(1);
  });

  test("scripts are raised, lowered and shrunk", () => {
    const { items } = lay("x_i^2");
    const x = find(items, "x");
    const two = find(items, "2");
    const i = find(items, "i");
    expect(two.y).toBeLessThan(0);
    expect(i.y).toBeGreaterThan(0);
    expect(two.scale).toBe(0.7);
    expect(two.x).toBeGreaterThanOrEqual(x.x + x.width);
    expect(two.y + two.depth).toBeLessThan(i.y - i.height);
  });

  test("a radical sign stretches over its body and a rule covers it", () => {
    const { items } = lay("\\sqrt{\\frac{a}{b}}");
    const sign = items.find((i) => i.kind === "radical");
    const rules = items.filter((i) => i.kind === "rule");
    const a = find(items, "a");
    expect(sign).toBeDefined();
    if (!sign) return;
    expect(sign.height).toBeGreaterThan(a.height - a.y);
    expect(rules).toHaveLength(2);
    const top = rules.reduce((p, r) => (r.y < p.y ? r : p));
    expect(top.y).toBeLessThan(a.y - a.height);
    expect(top.x).toBe(sign.x + sign.width);
  });

  test("a root index sits small and to the upper left", () => {
    const { items } = lay("\\sqrt[3]{x}");
    const three = find(items, "3");
    const sign = items.find((i) => i.kind === "radical");
    expect(three.scale).toBe(0.5);
    expect(three.y).toBeLessThan(0);
    expect(sign && three.x < sign.x + sign.width).toBe(true);
  });

  test("display sums put limits above and below; text sums put them aside", () => {
    const display = lay("\\sum_{i=1}^{n} i", true).items;
    const op = find(display, "∑");
    const n = find(display, "n");
    const one = find(display, "1");
    expect(op.scale).toBeCloseTo(1.4);
    expect(n.y).toBeLessThan(op.y - op.height);
    expect(one.y).toBeGreaterThan(op.y + op.depth);
    expect(n.x).toBeGreaterThanOrEqual(op.x);
    expect(n.x + n.width).toBeLessThanOrEqual(op.x + op.width);
    const text = lay("\\sum_{i=1}^{n} i").items;
    const op2 = find(text, "∑");
    expect(find(text, "n").x).toBeGreaterThanOrEqual(op2.x + op2.width);
  });

  test("integrals keep limits at the side even in display", () => {
    const items = lay("\\int_0^1 x", true).items;
    const op = find(items, "∫");
    expect(find(items, "1").x).toBeGreaterThanOrEqual(op.x + op.width);
  });

  test("lim sets its limit below in display", () => {
    const items = lay("\\lim_{x \\to 0} x", true).items;
    const arrow = find(items, "→");
    const m = find(items, "m");
    expect(arrow.y).toBeGreaterThan(m.y + m.depth);
  });

  test("left and right delimiters stretch; plain ones do not", () => {
    const sized = lay("\\left( \\frac{a}{b} \\right)").items.filter((i) => i.kind === "delimiter");
    const plain = lay("( \\frac{a}{b} )").items.filter((i) => i.kind === "delimiter");
    expect(sized).toHaveLength(2);
    expect(plain).toHaveLength(2);
    const [s] = sized;
    const [p] = plain;
    expect(s && p && s.height + s.depth > p.height + p.depth).toBe(true);
    expect(p?.height).toBe(0.75);
  });

  test("matrix cells sit in a grid inside stretched delimiters", () => {
    const { items } = lay("\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}");
    const [a, b, c, d] = ["a", "b", "c", "d"].map((s) => find(items, s));
    if (!a || !b || !c || !d) throw new Error("missing cell");
    expect(a.y).toBe(b.y);
    expect(c.y).toBe(d.y);
    expect(c.y).toBeGreaterThan(a.y);
    expect(b.x).toBeGreaterThan(a.x);
    expect(Math.abs(a.x + a.width / 2 - (c.x + c.width / 2))).toBeLessThan(1e-9);
    const delims = items.filter((i) => i.kind === "delimiter");
    expect(delims.map((i) => i.symbol)).toEqual(["(", ")"]);
    expect(delims[0]?.height ?? 0).toBeGreaterThan(a.height - a.y);
  });

  test("aligned lines line up at the relation", () => {
    const { items } = lay("\\begin{aligned} x &= 1 \\\\ yyy &= 22 \\end{aligned}");
    const eqs = findAll(items, "=");
    expect(eqs).toHaveLength(2);
    expect(eqs[0]?.x).toBeCloseTo(eqs[1]?.x ?? NaN);
    expect(eqs[1]?.y ?? 0).toBeGreaterThan(eqs[0]?.y ?? 0);
    const x = find(items, "x");
    const lastY = findAll(items, "y").at(-1);
    expect(x.x + x.width).toBeCloseTo((lastY?.x ?? 0) + (lastY?.width ?? 0));
  });

  test("every placed item names a node of the tree", () => {
    const tree = must("\\left| \\frac{\\sqrt[3]{x_1^2}}{\\sum_{k=0}^{n} k!} \\right| \\le \\begin{bmatrix} \\alpha \\end{bmatrix} \\text{ok}");
    const known = new Set(ids(tree));
    const { items } = layoutMath(tree, { glyphs: roughGlyphs, display: true });
    expect(items.length).toBeGreaterThan(10);
    for (const it of items) expect(known.has(it.nodeId)).toBe(true);
  });

  test("an error node is drawn from its source so a half formula still shows", () => {
    const tree = must("x");
    const items = layoutMath({ ...tree, items: [...tree.items, { kind: "error", message: "m", source: "\\q", start: 1, end: 3, id: "e" }] }, { glyphs: squares }).items;
    expect(items.filter((i) => i.nodeId === "e").map((i) => i.symbol)).toEqual(["\\", "q"]);
  });

  test("a long error source is cut to a few glyphs, so deep or long input stays cheap to draw", () => {
    const tree = must("x");
    const source = "a".repeat(5000);
    const items = layoutMath({ ...tree, items: [{ kind: "error", message: "m", source, start: 0, end: 5000, id: "e" }] }, { glyphs: squares }).items;
    const drawn = items.filter((i) => i.nodeId === "e").map((i) => i.symbol);
    expect(drawn).toHaveLength(25);
    expect(drawn.at(-1)).toBe("…");
  });

  test("the box contains every item", () => {
    const out = lay("\\int_0^{\\infty} e^{-x^2} \\, dx = \\frac{\\sqrt{\\pi}}{2}", true);
    for (const it of out.items) {
      expect(it.x).toBeGreaterThanOrEqual(-1e-9);
      expect(it.x + it.width).toBeLessThanOrEqual(out.width + 1e-9);
      expect(it.height - it.y).toBeLessThanOrEqual(out.height + 1e-9);
      expect(it.y + it.depth).toBeLessThanOrEqual(out.depth + 1e-9);
    }
  });
});

describe("spacing on measured boxes: scripts and roots keep clear of their neighbours", () => {
  /** Rough glyphs, with every italic letter overhanging its advance as a slanted letter does. */
  const slanted: GlyphSource = {
    measure(symbol, style) {
      const m = roughGlyphs.measure(symbol, style);
      return style.font === "italic" ? { ...m, italic: 0.12 } : m;
    },
  };
  const defined = <T>(v: T | undefined): T => {
    if (v === undefined) throw new Error("missing");
    return v;
  };
  const right = (i: PlacedItem): number => i.x + i.width;
  const top = (i: PlacedItem): number => i.y - i.height;
  const bottom = (i: PlacedItem): number => i.y + i.depth;

  for (const source of [roughGlyphs, slanted]) {
    const name = source === roughGlyphs ? "rough" : "slanted";
    test(name + ": a superscript starts past its base's ink", () => {
      const { items } = layoutMath(must("x^2"), { glyphs: source });
      expect(find(items, "2").x - right(find(items, "x"))).toBeGreaterThanOrEqual(0.03);
    });

    test(name + ": under a root, x squared clears the bar and the sign", () => {
      for (const display of [false, true]) {
        const { items } = layoutMath(must("\\sqrt{x^2+1}"), { glyphs: source, display });
        const bar = defined(items.find((i) => i.kind === "rule"));
        const sign = defined(items.find((i) => i.kind === "radical"));
        expect(top(find(items, "2")) - bottom(bar)).toBeGreaterThanOrEqual(0.05);
        expect(find(items, "x").x - right(sign)).toBeGreaterThanOrEqual(0.03);
        // The bar covers the whole body.
        expect(right(bar)).toBeGreaterThanOrEqual(right(find(items, "1")));
      }
    });

    test(name + ": f prime keeps clear of the f and of the bracket after it", () => {
      for (const tex of ["f'(x)", "f''(x)", "g'(t)"]) {
        const { items } = layoutMath(must(tex), { glyphs: source });
        const base = defined(items.find((i) => i.kind === "glyph" && /[fg]/.test(i.symbol ?? "")));
        const primes = findAll(items, "′");
        const open = defined(items.find((i) => i.symbol === "("));
        expect(defined(primes[0]).x - right(base)).toBeGreaterThanOrEqual(0.03);
        expect(open.x - right(defined(primes[primes.length - 1]))).toBeGreaterThanOrEqual(0.03);
      }
    });
  }
});
