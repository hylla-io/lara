import { expect, test } from "bun:test";
import { type GlyphFont, layoutMath, parseTolerant } from "kvot";
import { createMeasuredGlyphs, fontCss, fontsById, markedIds, type Measurer, mathSvgItems, type SvgText } from "./math-svg.ts";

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

test("a root draws a path, and a tall delimiter is stretched about its centre", () => {
  const { tree } = parseTolerant("\\sqrt{x} \\left( \\frac{a}{b} \\right)");
  const layout = layoutMath(tree, { glyphs: createMeasuredGlyphs(fake().measure), display: true });
  const items = mathSvgItems({ layout, fonts: fontsById(tree), em: 10 }).items;
  expect(items.some((i) => i.kind === "path" && i.d.startsWith("M"))).toBe(true);
  const parens = items.filter((i): i is SvgText => i.kind === "text" && (i.text === "(" || i.text === ")"));
  expect(parens.length).toBe(2);
  for (const p of parens) expect(p.stretch).toBeGreaterThanOrEqual(1);
});

test("the CSS font names shape and weight; kvot's own marks are found", () => {
  expect(fontCss("italic", 20, "serif")).toBe("italic 20px serif");
  expect(fontCss("bold", 10, "serif")).toBe("bold 10px serif");
  expect(markedIds(parseTolerant("x").tree).size).toBe(0);
});
