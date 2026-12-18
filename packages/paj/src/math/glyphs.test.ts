import { expect, test } from "bun:test";
import { roughGlyphs } from "kvot";
import { canvasGlyphs, type TextMeasurer } from "./glyphs.ts";

class FakeContext implements TextMeasurer {
  font = "";
  readonly fonts: string[] = [];
  constructor(private readonly boxes: boolean) {}
  measureText(text: string) {
    this.fonts.push(this.font);
    const w = 50 * Array.from(text).length;
    return this.boxes ? { width: w, actualBoundingBoxAscent: 70, actualBoundingBoxDescent: 20 } : { width: w };
  }
}

test("a canvas source measures in em from a 100 px probe, in the asked style, once per symbol", () => {
  const ctx = new FakeContext(true);
  const glyphs = canvasGlyphs({ context: ctx, family: "Serif" });
  const m = glyphs.measure("x", { font: "italic", size: "text" });
  expect(m).toEqual({ width: 0.5, height: 0.7, depth: 0.2 });
  glyphs.measure("x", { font: "italic", size: "script" });
  glyphs.measure("2", { font: "upright", size: "text" });
  expect(ctx.fonts).toEqual(["italic 100px Serif", "100px Serif"]);
});

test("without bounding boxes it falls back to rough metrics", () => {
  const glyphs = canvasGlyphs({ context: new FakeContext(false) });
  const style = { font: "upright", size: "text" } as const;
  expect(glyphs.measure("+", style)).toEqual(roughGlyphs.measure("+", style));
});
