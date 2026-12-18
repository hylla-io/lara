import { expect, test } from "bun:test";
import type { Shape, TextShape } from "../shapes.ts";
import { highlight, matchItems, morph, writeOn, writeWindow } from "./animate.ts";
import { mixColor } from "./color.ts";
import { drawMath } from "./draw.ts";
import { findSubterms, math } from "./object.ts";
import type { StrokeGlyphs } from "./strokes.ts";

const texts = (s: readonly Shape[]): TextShape[] => s.flatMap((x) => (x.kind === "text" ? [x] : []));
const byText = (s: readonly Shape[], t: string): TextShape[] => texts(s).filter((x) => x.text === t);

test("write windows overlap, go in order, and the last ends at 1", () => {
  expect(writeWindow(0, 1)).toEqual([0, 1]);
  const w = Array.from({ length: 10 }, (_, i) => writeWindow(i, 10));
  expect(w[0]?.[0]).toBe(0);
  expect(w[9]?.[1]).toBeCloseTo(1);
  for (let i = 1; i < 10; i += 1) expect((w[i]?.[0] ?? 0) > (w[i - 1]?.[0] ?? 0)).toBe(true);
});

test("writeOn shows nothing at 0, the whole formula at 1, and the left items first", () => {
  const f = math("x^2 + 6x = 7", { at: [0, 100] });
  expect(writeOn(f, 0)).toEqual([]);
  expect(writeOn(f, 1)).toEqual(drawMath(f));
  const mid = texts(writeOn(f, 0.4));
  const first = mid.find((s) => s.key === "math.0");
  const last = mid.find((s) => s.key === "math." + (f.items.length - 1));
  expect(first?.opacity ?? 0).toBeGreaterThan(last?.opacity ?? 0);
});

test("writeOn makes each item rise into place", () => {
  const f = math("a", { at: [0, 100], size: 20 });
  const moving = texts(writeOn(f, 0.3))[0];
  const final = texts(drawMath(f))[0];
  expect(moving?.at[1] ?? 0).toBeGreaterThan(final?.at[1] ?? 0);
});

test("writeOn with reduced motion has no part-way state: nothing before the midpoint, the whole formula from it", () => {
  const f = math("x^2 + 6x = 7", { at: [0, 100] });
  const still = drawMath(f);
  for (let k = 0; k <= 100; k += 1) {
    const p = k / 100;
    expect([p, writeOn(f, p, { reducedMotion: true })]).toEqual([p, p < 0.5 ? [] : still]);
  }
});

test("writeOn draws a handwritten glyph's strokes progressively", () => {
  const hand: StrokeGlyphs = {
    has: () => true,
    draw: () => ({ paths: ["M0 0 L10 0", "M0 5 L10 5"], width: 10, height: 10, depth: 0 }),
  };
  const f = math("x", { at: [0, 0], strokes: hand });
  const count = (p: number): number => writeOn(f, p).filter((s) => s.kind === "path").length;
  expect([count(0), count(0.15), count(1)]).toEqual([0, 1, 2]);
});

test("ids carried across a rewrite match the surviving items, the rest fall back to symbol and order", () => {
  const a = math("x^2 + 2x + 1", { at: [0, 0] });
  const b = math("(x+1)^2", { at: [0, 0], idsFrom: a });
  const m = matchItems(a, b);
  const sym = (i: number, side: "a" | "b"): string => (side === "a" ? a : b).items[i]?.symbol ?? "";
  const pairs = m.pairs.map(([f, t]) => sym(f, "a") + "@" + f + ">" + sym(t, "b") + "@" + t);
  // the x of x^2, the exponent 2 and the 1 keep their identity
  expect(pairs).toContain("x@0>x@1");
  expect(pairs).toContain("2@1>2@5");
  expect(m.come.map((i) => sym(i, "b")).sort()).toEqual(["(", ")"]);
  expect(m.gone.map((i) => sym(i, "a")).sort()).toEqual(["+", "2", "x"]);
});

test("without carried ids, items match by symbol in reading order", () => {
  const a = math("a+b", { at: [0, 0] });
  const b = math("b+a", { at: [0, 0] });
  expect(matchItems(a, b).pairs).toEqual([[2, 0], [1, 1], [0, 2]]);
});

test("morph starts as the first formula and ends as the second, and matched items glide", () => {
  const a = math("x^2 + 2x + 1", { at: [100, 100], key: "a" });
  const b = math("(x+1)^2", { at: [100, 200], key: "b", idsFrom: a });
  const at0 = morph(a, b, 0);
  const at1 = morph(a, b, 1);
  expect(texts(at0).map((s) => s.text).sort()).toEqual(texts(drawMath(a)).map((s) => s.text).sort());
  expect(texts(at1).map((s) => s.text).sort()).toEqual(texts(drawMath(b)).map((s) => s.text).sort());
  const x = (shapes: readonly Shape[]): TextShape | undefined => texts(shapes).find((s) => s.key === "a.0");
  expect(x(morph(a, b, 0.5))?.at[1]).toBeGreaterThan(x(at0)?.at[1] ?? 0);
  expect(x(morph(a, b, 0.5))?.at[1]).toBeLessThan(x(at1)?.at[1] ?? 0);
  expect(byText(morph(a, b, 0.5), "(")[0]?.opacity ?? 0).toBeLessThan(1);
  const keys = morph(a, b, 0.5).map((s) => s.key);
  expect(new Set(keys).size).toBe(keys.length);
});

test("morph with reduced motion never overlaps the two formulas: the first until the midpoint, the second from it", () => {
  const a = math("x+1", { at: [0, 0] });
  const b = math("1+x", { at: [0, 50], idsFrom: a });
  const first = drawMath(a);
  const second = drawMath(b);
  for (let k = 0; k <= 100; k += 1) {
    const p = k / 100;
    const shapes = morph(a, b, p, { reducedMotion: true });
    // Every frame is one formula, whole and fully opaque, in its own place.
    expect([p, shapes]).toEqual([p, p < 0.5 ? first : second]);
  }
});

test("highlight pulses the subterm's colour and leaves the rest alone", () => {
  const f = math("(x+3)^2 = 16", { at: [0, 0] });
  const [id] = findSubterms(f, "x+3");
  const opts = { ink: "#000000", color: "#ff0000" } as const;
  const mid = highlight(f, id ?? "", 0.5, opts);
  expect(byText(mid, "x")[0]?.color).toBe("#ff0000");
  expect(byText(mid, "=")[0]?.color).toBe("#000000");
  expect(byText(highlight(f, id ?? "", 0, opts), "x")[0]?.color).toBe("#000000");
  const pred = highlight(f, (it) => it.symbol === "=", 0.5, opts);
  expect(byText(pred, "=")[0]?.color).toBe("#ff0000");
});

test("a box highlight draws a frame around the subterm, then fades", () => {
  const f = math("(x+3)^2 = 16", { at: [0, 0] });
  const [id] = findSubterms(f, "x+3");
  const box = (p: number) => highlight(f, id ?? "", p, { style: "box" }).find((s) => s.key === "math.box");
  expect(box(0)).toBeUndefined();
  const full = box(0.5);
  expect(full?.kind === "path" ? full.points.length : 0).toBe(5);
  expect(box(1)).toBeUndefined();
});

test("colours mix between hex values, and other colours switch at the midpoint", () => {
  expect(mixColor("#000000", "#ffffff", 0.5)).toBe("#808080");
  expect(mixColor("#000", "#fff", 1)).toBe("#ffffff");
  expect(mixColor("red", "#fff", 0.4)).toBe("red");
  expect(mixColor("red", "#fff", 0.6)).toBe("#fff");
});
