import { describe, expect, test } from "bun:test";
import { digest, digestText } from "./digest.ts";
import { letterPoints, page, region, stroke } from "./test-fixture.ts";
import type { PageView } from "./view.ts";

const ink = (id: string, x: number, y: number) => stroke(id, letterPoints(x, y, 20, 3));

function busyPage(n: number): PageView {
  const strokes = [];
  const regions = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 10) * 300;
    const y = Math.floor(i / 10) * 300;
    strokes.push(ink("s" + i, x, y));
    regions.push(region("r" + i, { x, y, w: 40 + i, h: 30 }, ["s" + i], { state: "converted", result: { kind: "text", text: "line " + i + " ".repeat(5) + "x".repeat(200) } }));
  }
  return page({ strokes, regions, visible: { x: 0, y: 0, w: 900, h: 600 } });
}

describe("the scene digest", () => {
  test("lists each kind of thing by the ref an action takes", () => {
    const view = page({
      title: "Vectors",
      paper: { colour: "cream", style: "grid" },
      visible: { x: 0, y: 0, w: 1000, h: 800 },
      strokes: [ink("a", 0, 0), ink("b", 30, 0), ink("c", 500, 500)],
      regions: [
        region("r1", { x: 490, y: 490, w: 60, h: 40 }, ["c"], { state: "converted", result: { kind: "latex", latex: "x^2" }, show: "result" }),
        region("t1", { x: 100, y: 300, w: 200, h: 50 }, [], { state: "converted", result: { kind: "text", text: "A note" } }),
      ],
      portals: [{ id: "p1", from: { x: 5.4, y: 6.6 }, to: { page: "p2", x: 0, y: 0 }, label: "proof", by: "person" }],
      neat: [{ id: "n1", rect: { x: 0, y: 0, w: 60, h: 30 }, cover: { strokeIds: ["a", "b"] }, shapes: [{ k: "line", a: [0, 0], b: [50, 0] }], labels: [], show: "neat", by: "agent" }],
    });
    const d = digest(view, { projects: [{ id: "maths", name: "Mathematics" }] });
    expect(d.sections).toEqual([{ ref: "section:r1", rect: { x: 490, y: 490, w: 60, h: 40 }, kind: "latex", state: "converted", show: "result", strokes: 1, latex: "x^2" }]);
    expect(d.textBoxes).toEqual([{ ref: "text:t1", rect: { x: 100, y: 300, w: 200, h: 50 }, text: "A note" }]);
    expect(d.ink.length).toBe(1);
    expect(d.ink[0]).toMatchObject({ ref: expect.stringMatching(/^group:g/), strokes: 2, neat: "neat:n1" });
    expect(d.neat).toEqual([{ ref: "neat:n1", rect: { x: 0, y: 0, w: 60, h: 30 }, covers: "2 strokes", show: "neat", shapes: 1, labels: 0 }]);
    expect(d.portals).toEqual([{ ref: "portal:p1", at: [5, 7], to: { page: "p2", x: 0, y: 0 }, label: "proof" }]);
    expect(d.title).toBe("Vectors");
    expect(d.paper).toEqual({ colour: "cream", style: "grid" });
    expect(d.projects).toEqual([{ id: "maths", name: "Mathematics" }]);
    expect(d.omitted).toBeUndefined();
  });

  test("an empty page is a small digest with bounds", () => {
    const d = digest(page());
    expect(d).toEqual({ page: "p1", bounds: { x: 0, y: 0, w: 1000, h: 1000 }, sections: [], ink: [], textBoxes: [], neat: [], portals: [] });
  });

  for (const budget of [1500, 4000, 9000, 30000]) {
    test("stays within a budget of " + budget + " characters and says what it left out", () => {
      const d = digest(busyPage(60), { budget });
      expect(JSON.stringify(d).length).toBeLessThanOrEqual(budget);
      const shown = d.sections.length;
      const left = d.omitted?.sections ?? 0;
      expect(shown + left).toBe(60);
      if (left > 0) expect(d.omitted!.note).toContain("left out");
    });
  }

  test("nearest the screen and biggest go in first", () => {
    const text = { state: "converted" as const, result: { kind: "text", text: "z".repeat(300) } };
    const two = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
      page({ visible: { x: 0, y: 0, w: 1000, h: 1000 }, strokes: [ink("a", 0, 0), ink("b", 0, 0)], regions: [region("far", a, ["a"], text), region("near", b, ["b"], text)] });
    const budget = 1100;
    // Same size: the one by the middle of the screen.
    const byPlace = digest(two({ x: 5000, y: 5000, w: 50, h: 50 }, { x: 480, y: 480, w: 50, h: 50 }), { budget });
    expect(byPlace.sections.map((s) => s.ref)).toEqual(["section:near"]);
    expect(byPlace.omitted?.sections).toBe(1);
    // Same place: the bigger one.
    const bySize = digest(two({ x: 400, y: 400, w: 200, h: 200 }, { x: 480, y: 480, w: 20, h: 20 }), { budget });
    expect(bySize.sections.map((s) => s.ref)).toEqual(["section:far"]);
  });

  test("long texts are cut before items are dropped, and counted", () => {
    const view = page({ regions: [region("r1", { x: 0, y: 0, w: 10, h: 10 }, ["x"], { state: "converted", result: { kind: "text", text: "y".repeat(5000) } })], strokes: [ink("x", 0, 0)] });
    const d = digest(view, { budget: 2000, textCap: 100 });
    expect(d.sections.length).toBe(1);
    expect(d.sections[0]!.text!.length).toBe(101);
    expect(d.sections[0]!.text!.endsWith("…")).toBe(true);
    expect(d.omitted?.cutTexts).toBe(1);
    expect(digest(view, { budget: 20000 }).sections[0]!.text!.length).toBe(5000);
  });

  test("the picture rides along outside the budget; the text form names its part of the page", () => {
    const picture = { mediaType: "image/png" as const, data: "x".repeat(5000), rect: { x: 0, y: 0, w: 100, h: 100 } };
    const d = digest(page(), { budget: 1000, picture });
    expect(d.picture).toBe(picture);
    const text = digestText(d);
    expect(text).not.toContain("xxxx");
    expect(JSON.parse(text).picture).toEqual({ rect: { x: 0, y: 0, w: 100, h: 100 }, note: expect.stringContaining("image") });
  });

  test("the same page gives the same digest", () => {
    expect(digestText(digest(busyPage(30)))).toBe(digestText(digest(busyPage(30))));
  });
});
