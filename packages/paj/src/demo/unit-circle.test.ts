import { expect, test } from "bun:test";
import { createSvgDomRenderer } from "../svg-dom.ts";
import { paper } from "../palette.ts";
import { render, renderStill, sceneDuration, sentencesOf } from "../scene.ts";
import { FakeDocument } from "../testing/fake-dom.ts";
import { unitCircleScene } from "./unit-circle.ts";

test("the demo draws nothing at the start and the whole picture at the end", () => {
  expect(render(unitCircleScene, 0).length).toBeLessThanOrEqual(1);
  const end = render(unitCircleScene, 1);
  const kinds = new Set(end.map((s) => s.kind));
  expect([...kinds].sort()).toEqual(["dot", "line", "path", "text"]);
  const texts = end.flatMap((s) => (s.kind === "text" ? [s.text] : []));
  expect(texts).toEqual(["θ", "y = sin θ", "one period: 2π"]);
});

test("every frame renders on both renderers without error, with finite numbers", () => {
  const doc = new FakeDocument();
  const g = doc.createElementNS("http://www.w3.org/2000/svg", "g");
  const dom = createSvgDomRenderer({ container: g as unknown as Element, document: doc as unknown as Document });
  for (let i = 0; i <= 200; i += 1) {
    const p = i / 200;
    const shapes = render(unitCircleScene, p, { palette: paper });
    dom.update(shapes);
    const svg = renderStill(unitCircleScene, p);
    expect([p, /NaN|Infinity/.test(svg)]).toEqual([p, false]);
  }
});

test("the demo's length follows its narration", () => {
  expect(sceneDuration(unitCircleScene)).toBeGreaterThan(15);
  expect(sentencesOf(unitCircleScene.narration).length).toBe(5);
});
