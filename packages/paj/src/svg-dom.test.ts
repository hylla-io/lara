import { expect, test } from "bun:test";
import { createPen } from "./pen.ts";
import { manim } from "./palette.ts";
import type { Shape } from "./shapes.ts";
import { createSvgDomRenderer, SVG_NS } from "./svg-dom.ts";
import { FakeDocument, type FakeElement } from "./testing/fake-dom.ts";
import { mapper } from "./vec.ts";

const setup = () => {
  const doc = new FakeDocument();
  const g = doc.createElementNS(SVG_NS, "g");
  const r = createSvgDomRenderer({ container: g as unknown as Element, document: doc as unknown as Document });
  return { g, r };
};

const frame = (p: number, withDot = true): readonly Shape[] => {
  const pen = createPen({ map: mapper({ origin: [0, 0], scale: 1 }), palette: manim });
  pen.line([0, 0], [100, 0], { fraction: p });
  pen.dot([10, 10], { opacity: withDot ? 1 : 0 });
  pen.text([0, 0], "<b>" + Math.round(p * 10) + "</b>");
  return pen.shapes();
};

test("elements are updated in place between frames", () => {
  const { g, r } = setup();
  r.update(frame(0.5));
  const first = [...g.children];
  expect(first.map((e) => e.tagName)).toEqual(["LINE", "CIRCLE", "TEXT"]);
  r.update(frame(0.8));
  expect(g.children).toEqual(first);
  expect(g.children[0]?.getAttribute("x2")).toBe("80.0");
  expect(g.children[2]?.textContent).toBe("<b>8</b>");
  expect(g.children[2]?.children.length).toBe(0);
});

test("only changed attributes are written", () => {
  const { g, r } = setup();
  r.update(frame(0.5));
  const circle = g.children[1] as FakeElement;
  const before = circle.writes;
  r.update(frame(0.6));
  expect(circle.writes).toBe(before);
});

test("shapes that vanish are removed and come back in order", () => {
  const { g, r } = setup();
  r.update(frame(0.5, false));
  expect(g.children.map((e) => e.tagName)).toEqual(["LINE", "TEXT"]);
  r.update(frame(0.5, true));
  expect(g.children.map((e) => e.tagName)).toEqual(["LINE", "CIRCLE", "TEXT"]);
  expect(r.size).toBe(3);
  r.clear();
  expect(g.children).toEqual([]);
});

test("removed attributes are removed, and a duplicate key is refused", () => {
  const { g, r } = setup();
  const pen = (dashed: boolean) => {
    const p = createPen({ map: mapper({ origin: [0, 0], scale: 1 }), palette: manim });
    p.line([0, 0], [1, 1], { dashed });
    return p.shapes();
  };
  r.update(pen(true));
  expect(g.children[0]?.getAttribute("stroke-dasharray")).toBe("8 8");
  r.update(pen(false));
  expect(g.children[0]?.getAttribute("stroke-dasharray")).toBeNull();
  const p = createPen({ map: mapper({ origin: [0, 0], scale: 1 }), palette: manim });
  p.dot([0, 0], { key: "k" });
  p.dot([1, 1], { key: "k" });
  expect(() => r.update(p.shapes())).toThrow("two shapes share the key");
});
