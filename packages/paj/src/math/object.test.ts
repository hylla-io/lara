import { expect, test } from "bun:test";
import { drawMath } from "./draw.ts";
import { findSubterms, itemsOf, math } from "./object.ts";
import type { StrokeGlyphs } from "./strokes.ts";

test("a formula becomes items in stage pixels, on the baseline at 'at', in reading order", () => {
  const f = math("x^2 + 1", { at: [100, 200], size: 40 });
  expect(f.items.map((i) => i.symbol)).toEqual(["x", "2", "+", "1"]);
  expect(f.items[0]).toMatchObject({ x: 100, y: 200, size: 40, italic: true, key: "math.0" });
  expect(f.items[1]?.size).toBeCloseTo(28);
  expect(f.items[1]?.y).toBeLessThan(200);
  expect(f.items.map((i) => i.italic)).toEqual([true, false, false, false]);
  expect(f.errors).toEqual([]);
});

test("align moves the formula so 'at' is its middle or end", () => {
  const a = math("a+b", { at: [300, 50], size: 20 });
  const m = math("a+b", { at: [300, 50], size: 20, align: "middle" });
  const e = math("a+b", { at: [300, 50], size: 20, align: "end" });
  expect(m.origin[0]).toBeCloseTo(300 - a.width / 2);
  expect(e.origin[0]).toBeCloseTo(300 - a.width);
});

test("drawMath gives text for glyphs, a line for a fraction bar, a path for a radical, with the ink", () => {
  const shapes = drawMath(math("\\frac{1}{\\sqrt{x}}", { at: [0, 100] }), { ink: "#123456" });
  const kinds = shapes.map((s) => s.kind).sort();
  expect(kinds).toEqual(["line", "line", "path", "text", "text"]);
  expect(shapes.every((s) => "color" in s && s.color === "#123456")).toBe(true);
  const keys = shapes.map((s) => s.key);
  expect(new Set(keys).size).toBe(keys.length);
  expect(JSON.stringify(shapes)).not.toMatch(/NaN|Infinity/);
});

test("a function name is one upright word, a variable italic", () => {
  const f = drawMath(math("\\sin x", { at: [0, 0] }));
  expect(f.map((s) => (s.kind === "text" ? [s.text, s.fontStyle] : "?"))).toEqual([["sin", "normal"], ["x", "italic"]]);
});

test("every named operator is drawn as one upright word, never as spaced letters", () => {
  for (const name of ["lim", "sin", "cos", "tan", "log", "ln", "exp", "max", "min", "sup", "inf", "det", "dim", "ker", "gcd"]) {
    const f = drawMath(math("\\" + name + "_{n} a", { at: [0, 0] }));
    const word = f.find((s) => s.kind === "text" && s.text === name);
    expect([name, word?.kind === "text" ? word.fontStyle : null]).toEqual([name, "normal"]);
    expect(f.some((s) => s.kind === "text" && s.text === name[0])).toBe(false);
  }
  const custom = drawMath(math("\\operatorname{rank} A", { at: [0, 0] }));
  expect(custom.filter((s) => s.kind === "text").map((s) => (s.kind === "text" ? s.text : ""))).toEqual(["rank", "A"]);
});

test("a stretched paren is drawn as a curve, a small one as text", () => {
  const big = drawMath(math("\\left(\\frac{a}{b}\\right)", { at: [0, 0] }));
  expect(big.filter((s) => s.kind === "path").length).toBe(2);
  const small = drawMath(math("(a)", { at: [0, 0] }));
  expect(small.filter((s) => s.kind === "text").map((s) => (s.kind === "text" ? s.text : ""))).toEqual(["(", "a", ")"]);
});

test("a stroke source draws the glyphs it has as paths in place, and the others stay text", () => {
  const calls: string[] = [];
  const hand: StrokeGlyphs = {
    has: (s) => s === "x",
    draw(symbol, o) {
      calls.push(symbol + "@" + o.size + "#" + o.seed);
      return { paths: ["M0 0 L10 -10", "M0 -10 L10 0"], width: 10, height: 10, depth: 0 };
    },
  };
  const f = math("x+1", { at: [50, 100], size: 20, strokes: hand });
  expect(calls).toEqual(["x@20#0"]);
  const x = f.items[0];
  expect(x?.strokes?.[0]?.[0]?.[1]).toBe(100);
  const shapes = drawMath(f);
  expect(shapes.map((s) => s.kind)).toEqual(["path", "path", "text", "text"]);
});

test("findSubterms and itemsOf pick out a subterm's items", () => {
  const f = math("(x+3)^2 = 16", { at: [0, 0] });
  const [id] = findSubterms(f, "x+3");
  expect(id).toBeDefined();
  expect(itemsOf(f, id ?? "").map((i) => i.symbol)).toEqual(["x", "+", "3"]);
  expect(findSubterms(f, "y")).toEqual([]);
});

test("a broken formula still lays out, with its errors", () => {
  const f = math("x^", { at: [0, 0] });
  expect(f.errors.length).toBeGreaterThan(0);
  expect(f.items.length).toBeGreaterThan(0);
});
