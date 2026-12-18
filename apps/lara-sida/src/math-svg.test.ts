import { expect, test } from "bun:test";
import { type GlyphFont, layoutMath, parseTolerant } from "kvot";
import { createMeasuredGlyphs, SYNTHETIC_SLANT, fontCss, fontsById, markedIds, type Measurer, mathSvgItems, pathInPixels, styledText, type SvgItem, type SvgText } from "./math-svg.ts";

/** A fake measurer: every character 50 px wide at 100 px, 70 up and 20 down; it counts its calls. */
function fake(): { measure: Measurer; calls: Array<[string, GlyphFont, number]> } {
  const calls: Array<[string, GlyphFont, number]> = [];
  return {
    calls,
    measure: (text, font, px) => {
      calls.push([text, font, px]);
      return { width: Array.from(text).length * 0.5 * px, actualBoundingBoxAscent: 0.7 * px, actualBoundingBoxDescent: 0.2 * px };
    },
  };
}

test("the glyph source turns pixels into em, caches, and measures no spaces", () => {
  const f = fake();
  const g = createMeasuredGlyphs(f.measure);
  expect(g.measure("x", { font: "italic", size: "text" })).toEqual({ width: 0.5, height: 0.7, depth: 0.2 });
  g.measure("x", { font: "italic", size: "script" });
  g.measure("x", { font: "upright", size: "text" });
  expect(g.measure(" ", { font: "upright", size: "text" })).toEqual({ width: 0.25, height: 0, depth: 0 });
  expect(f.calls).toEqual([["x", "italic", 100], ["x", "upright", 100]]);
});

test("a fraction becomes glyphs over a rule, laid out in SVG units", () => {
  const { tree } = parseTolerant("\\frac{a}{2}");
  const layout = layoutMath(tree, { glyphs: createMeasuredGlyphs(fake().measure), display: true });
  const pic = mathSvgItems({ layout, fonts: fontsById(tree), em: 20, pad: 4 });
  const texts = pic.items.filter((i): i is SvgText => i.kind === "text");
  const rules = pic.items.filter((i) => i.kind === "rect");
  expect(texts.map((t) => [t.text, t.font])).toEqual([["a", "italic"], ["2", "upright"]]);
  expect(rules.length).toBe(1);
  const rule = rules[0]!;
  if (rule.kind !== "rect") throw new Error("not a rule");
  const [num, den] = texts;
  // The numerator's baseline is above the rule, the denominator's below, and all is inside the picture.
  expect(num!.y < rule.y && den!.y > rule.y + rule.h).toBe(true);
  for (const t of texts) expect(t.x >= 0 && t.y > 0 && t.y < pic.height).toBe(true);
  expect(pic.width).toBe(Math.ceil(layout.width * 20 + 8));
});

test("fonts follow the tree: functions upright, letters italic, \\mathbf bold", () => {
  const { tree } = parseTolerant("\\sin x + \\mathbf{v}");
  const layout = layoutMath(tree, { glyphs: createMeasuredGlyphs(fake().measure) });
  const texts = mathSvgItems({ layout, fonts: fontsById(tree), em: 10 }).items.filter((i): i is SvgText => i.kind === "text");
  expect(texts.map((t) => t.text + ":" + t.font)).toEqual(["s:upright", "i:upright", "n:upright", "x:italic", "+:upright", "v:bold"]);
});

type PathItem = Extract<SvgItem, { kind: "path" }>;
const points = (d: string): number[][] => (d.match(/-?\d*\.?\d+/g) ?? []).map(Number).reduce<number[][]>((acc, n, i) => (i % 2 === 0 ? [...acc, [n]] : (acc[acc.length - 1]?.push(n), acc)), []);

test("a root is a stroked sign that ends on the middle of its bar, and a tall delimiter follows kvot's outline", () => {
  const { tree } = parseTolerant("\\sqrt{x} \\left( \\frac{a}{b} \\right)");
  const layout = layoutMath(tree, { glyphs: createMeasuredGlyphs(fake().measure), display: true });
  const items = mathSvgItems({ layout, fonts: fontsById(tree), em: 10 }).items;
  const paths = items.filter((i): i is PathItem => i.kind === "path");
  const root = paths[0];
  if (root === undefined) throw new Error("no root sign");
  expect(root.w).toBeGreaterThanOrEqual(1);
  const pts = points(root.d);
  expect(pts.length).toBe(4);
  // The sign goes down from its hook to the bottom, then up to the bar: the last point is its highest.
  const ys = pts.map((p) => p[1] ?? 0);
  expect(Math.max(...ys)).toBe(ys[2] ?? NaN);
  expect(Math.min(...ys)).toBe(ys[3] ?? NaN);
  const bar = items.find((i) => i.kind === "rect" && !i.mark);
  if (bar === undefined || bar.kind !== "rect") throw new Error("no bar");
  expect(Math.abs((pts[3]?.[0] ?? 0) - bar.x)).toBeLessThan(0.02);
  expect(Math.abs((pts[3]?.[1] ?? 0) - (bar.y + bar.h / 2))).toBeLessThan(0.02);
  // The parens around a fraction are taller than a glyph: drawn from kvot's outline, or stretched when it gives none.
  const parens = layout.items.filter((i) => i.kind === "delimiter");
  expect(parens.length).toBe(2);
  const outlined = parens.filter((p) => p.path !== undefined).length;
  expect(paths.length).toBe(1 + outlined);
  for (const t of items.filter((i): i is SvgText => i.kind === "text" && (i.text === "(" || i.text === ")"))) expect(t.stretch).toBeGreaterThanOrEqual(1);
});

test("kvot's outline is mapped point by point, and anything else is refused", () => {
  expect(pathInPixels("M0 -1Q0.5 0 0 1", (x, y) => [10 + x * 20, 30 + y * 20])).toBe("M10 10Q20 30 10 50");
  expect(pathInPixels("M0 0A1 1 0 0 1 2 2", (x, y) => [x, y])).toBeNull();
});

test("double-struck and script letters are the Unicode letters a serif font has", () => {
  expect(styledText("Z", "double-struck")).toBe("ℤ");
  expect(styledText("R", "double-struck")).toBe("ℝ");
  expect(styledText("A", "double-struck")).toBe("𝔸");
  expect(styledText("L", "script")).toBe("ℒ");
  expect(styledText("x", "italic")).toBe("x");
});

test("the CSS font names shape and weight; kvot's own marks are found", () => {
  expect(fontCss("italic", 20, "serif")).toBe("italic 20px serif");
  expect(fontCss("bold", 10, "serif")).toBe("bold 10px serif");
  expect(markedIds(parseTolerant("x").tree).size).toBe(0);
});

test("a slanted letter's overhang is its italic correction; a slant the browser adds is counted too", () => {
  // A face with its own italic: the italic x reaches 8 px past its 50 px advance, and differs from the upright one.
  const own: Measurer = (text, font, px) => ({ width: 0.5 * px, actualBoundingBoxAscent: 0.5 * px, actualBoundingBoxDescent: 0, actualBoundingBoxRight: (font === "italic" ? 0.58 : 0.48) * px });
  expect(createMeasuredGlyphs(own).measure("x", { font: "italic", size: "text" }).italic).toBeCloseTo(0.08, 6);
  // A math font with no italic face: the browser measures the upright letter and draws it skewed.
  const synthetic: Measurer = (_text, _font, px) => ({ width: 0.5 * px, actualBoundingBoxAscent: 0.5 * px, actualBoundingBoxDescent: 0, actualBoundingBoxRight: 0.48 * px });
  expect(createMeasuredGlyphs(synthetic).measure("x", { font: "italic", size: "text" }).italic).toBeCloseTo(0.48 + 0.5 * SYNTHETIC_SLANT - 0.5, 6);
  // An upright letter has none.
  expect(createMeasuredGlyphs(synthetic).measure("x", { font: "upright", size: "text" }).italic).toBeUndefined();
});
