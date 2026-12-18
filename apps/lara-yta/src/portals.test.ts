import { describe, expect, test } from "bun:test";
import { anchorPoint, anchorView, EMPTY_TRAIL, goBack, goForward, jumpAt, leave, planJump, type Portal, portalsOf } from "./portals.ts";

const size = { width: 800, height: 600 };
const rects = new Map([["s1", { minX: 1000, minY: 1000, maxX: 1200, maxY: 1100 }]]);
const rectOf = (id: string) => rects.get(id) ?? null;

describe("anchors", () => {
  test("a place centres at its scale; a section fits the screen", () => {
    expect(anchorView({ kind: "place", x: 100, y: 100, scale: 2 }, rectOf, size)).toEqual({ x: -100, y: -50, scale: 2 });
    const v = anchorView({ kind: "section", sectionId: "s1" }, rectOf, size)!;
    expect(v.x).toBeLessThanOrEqual(1000);
    expect(v.x + size.width / v.scale).toBeGreaterThanOrEqual(1200);
    expect(anchorView({ kind: "section", sectionId: "gone" }, rectOf, size)).toBeNull();
    expect(anchorPoint({ kind: "section", sectionId: "s1" }, rectOf)).toEqual({ x: 1200, y: 1000 });
  });
  test("portals of a section, either end", () => {
    const p = (id: string, from: string, to: string): Portal => ({ id, from: { kind: "section", sectionId: from }, to: { kind: "section", sectionId: to }, label: id, by: "agent", created: 1 });
    expect(portalsOf([p("a", "s1", "s2"), p("b", "s3", "s1"), p("c", "s2", "s3")], "s1").map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("jump", () => {
  const from = { x: 0, y: 0, scale: 1 };
  const to = { x: 5000, y: 3000, scale: 2 };
  test("with reduced motion the first frame is the end", () => {
    const j = planJump(from, to, size, true);
    expect(j.durationMs).toBe(0);
    expect(jumpAt(j, 0)).toEqual({ view: to, done: true });
  });
  test("an animated jump starts where it was, ends where it goes, and sinks midway", () => {
    const j = planJump(from, to, size, false);
    expect(j.durationMs).toBeGreaterThan(0);
    expect(j.durationMs).toBeLessThanOrEqual(600);
    const a = jumpAt(j, 0).view;
    expect(a.x).toBeCloseTo(0);
    expect(a.scale).toBeCloseTo(1);
    const mid = jumpAt(j, j.durationMs / 2).view;
    expect(mid.scale).toBeLessThan(Math.sqrt(2));
    expect(jumpAt(j, j.durationMs)).toEqual({ view: to, done: true });
  });
});

describe("trail", () => {
  test("back and forward walk the jumps", () => {
    const a = { x: 0, y: 0, scale: 1 };
    const b = { x: 1, y: 1, scale: 1 };
    const c = { x: 2, y: 2, scale: 1 };
    let t = leave(EMPTY_TRAIL, a);
    t = leave(t, b);
    const back = goBack(t, c)!;
    expect(back.view).toEqual(b);
    const fwd = goForward(back.trail, back.view)!;
    expect(fwd.view).toEqual(c);
    expect(goBack(EMPTY_TRAIL, a)).toBeNull();
    expect(goForward(EMPTY_TRAIL, a)).toBeNull();
  });
  test("the trail is bounded", () => {
    let t = EMPTY_TRAIL;
    for (let i = 0; i < 10; i++) t = leave(t, { x: i, y: 0, scale: 1 }, 3);
    expect(t.back.map((v) => v.x)).toEqual([7, 8, 9]);
  });
});
