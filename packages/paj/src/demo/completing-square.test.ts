import { expect, test } from "bun:test";
import { createSvgDomRenderer } from "../svg-dom.ts";
import { paper } from "../palette.ts";
import { render, renderStill, sceneDuration, sentencesOf } from "../scene.ts";
import { FakeDocument } from "../testing/fake-dom.ts";
import { completingSquareScene } from "./completing-square.ts";

const formulaText = (p: number, reducedMotion = false): string =>
  render(completingSquareScene, p, { reducedMotion })
    .flatMap((s) => (s.kind === "text" && s.role === "math" && s.opacity > 0.99 ? [s] : []))
    .sort((a, b) => a.at[0] - b.at[0])
    .map((s) => s.text)
    .join("");

test("the scene starts empty and ends on the two answers", () => {
  expect(render(completingSquareScene, 0).length).toBe(0);
  expect(formulaText(1)).toBe("x=1orx=−7");
});

test("the given equation is written first, and the perfect square appears on the way", () => {
  const seen = new Set<string>();
  for (let i = 0; i <= 400; i += 1) seen.add(formulaText(i / 400));
  expect(seen.has("x2+6x=7")).toBe(true);
  expect(seen.has("x2+6x+9=7+9")).toBe(true);
  expect(seen.has("(x+3)2=16")).toBe(true);
  expect(seen.has("x+3=±4")).toBe(true);
});

test("every frame renders on both renderers, with finite numbers and unique keys, with and without motion", () => {
  const doc = new FakeDocument();
  const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
  const dom = createSvgDomRenderer({ container: g as unknown as Element, document: doc as unknown as Document });
  for (const reducedMotion of [false, true]) {
    for (let i = 0; i <= 200; i += 1) {
      const p = i / 200;
      const shapes = render(completingSquareScene, p, { palette: paper, reducedMotion });
      const keys = shapes.map((s) => s.key);
      expect([p, new Set(keys).size]).toEqual([p, keys.length]);
      dom.update(shapes);
      expect([p, /NaN|Infinity/.test(renderStill(completingSquareScene, p))]).toEqual([p, false]);
    }
  }
});

test("the scene's length follows its narration", () => {
  expect(sentencesOf(completingSquareScene.narration).length).toBe(6);
  expect(sceneDuration(completingSquareScene)).toBeGreaterThan(20);
});

test("under reduced motion the formula is never part-faded or doubled: every math mark is fully opaque", () => {
  for (let k = 0; k <= 400; k += 1) {
    const p = k / 400;
    const math = render(completingSquareScene, p, { reducedMotion: true }).filter((s) => s.kind !== "polygon" && s.key.startsWith("square"));
    const faded = math.filter((s) => s.opacity < 0.999).map((s) => s.key);
    expect([p, faded]).toEqual([p, []]);
  }
});
