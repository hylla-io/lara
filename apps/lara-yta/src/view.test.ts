import { describe, expect, test } from "bun:test";
import {
  centreOn, clampView, DEFAULT_LIMITS, fingerDown, fingerMove, fingerUp, fitRect, HOME, NO_GESTURE, panBy,
  routeInput, startInertia, stepInertia, toCanvas, toScreen, visibleRect, zoomAbout,
} from "./view.ts";

describe("view", () => {
  test("screen to canvas and back are inverses", () => {
    const v = { x: 100, y: -50, scale: 2.5 };
    const p = { x: 37, y: 411 };
    const back = toScreen(v, toCanvas(v, p));
    expect(back.x).toBeCloseTo(37, 9);
    expect(back.y).toBeCloseTo(411, 9);
    expect(toCanvas(v, { x: 0, y: 0 })).toEqual({ x: 100, y: -50 });
  });

  test("zoom about a point keeps that point still", () => {
    const v = { x: 10, y: 20, scale: 1 };
    const at = { x: 300, y: 200 };
    const before = toCanvas(v, at);
    const z = zoomAbout(v, at, 2);
    expect(z.scale).toBe(2);
    const after = toCanvas(z, at);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });

  test("zoom and position stay inside the limits", () => {
    expect(zoomAbout(HOME, { x: 0, y: 0 }, 1000).scale).toBe(DEFAULT_LIMITS.maxScale);
    expect(zoomAbout(HOME, { x: 0, y: 0 }, 0.0001).scale).toBe(DEFAULT_LIMITS.minScale);
    expect(clampView({ x: 1e12, y: -1e12, scale: 1 }).x).toBe(DEFAULT_LIMITS.extent);
    expect(clampView({ x: 1e12, y: -1e12, scale: 1 }).y).toBe(-DEFAULT_LIMITS.extent);
  });

  test("a pan moves the canvas with the hand", () => {
    const v = panBy({ x: 0, y: 0, scale: 2 }, 20, -10);
    expect(v).toEqual({ x: -10, y: 5, scale: 2 });
  });

  test("visible rect, fit and centre", () => {
    expect(visibleRect({ x: 5, y: 5, scale: 2 }, { width: 200, height: 100 })).toEqual({ minX: 5, minY: 5, maxX: 105, maxY: 55 });
    const f = fitRect({ minX: 0, minY: 0, maxX: 100, maxY: 50 }, { width: 400, height: 400 }, 0);
    expect(f.scale).toBe(2);
    const c = toCanvas(f, { x: 200, y: 200 });
    expect(c.x).toBeCloseTo(50);
    expect(c.y).toBeCloseTo(25);
    const o = centreOn({ x: 10, y: 10 }, 1, { width: 100, height: 100 });
    expect(o).toEqual({ x: -40, y: -40, scale: 1 });
  });
});

describe("routing", () => {
  test("the Pencil draws, a finger moves, a palm under a writing pen does nothing", () => {
    expect(routeInput("pen", false)).toBe("draw");
    expect(routeInput("touch", false)).toBe("move");
    expect(routeInput("touch", true)).toBe("ignore");
    expect(routeInput("pen", true)).toBe("draw");
    expect(routeInput("mouse", false)).toBe("draw");
  });
});

describe("gestures", () => {
  test("one finger pans", () => {
    let g = fingerDown(NO_GESTURE, HOME, { id: 1, x: 100, y: 100 });
    const r = fingerMove(g, { id: 1, x: 130, y: 90 });
    expect(r.view).toEqual({ x: -30, y: 10, scale: 1 });
  });

  test("a pinch zooms about the midpoint and follows it", () => {
    let g = fingerDown(NO_GESTURE, HOME, { id: 1, x: 100, y: 100 });
    g = fingerDown(g, HOME, { id: 2, x: 200, y: 100 });
    const anchor = toCanvas(HOME, { x: 150, y: 100 });
    let r = fingerMove(g, { id: 2, x: 300, y: 100 });
    // Spread doubled; the midpoint moved from 150 to 200.
    expect(r.view.scale).toBeCloseTo(2);
    const under = toCanvas(r.view, { x: 200, y: 100 });
    expect(under.x).toBeCloseTo(anchor.x);
    expect(under.y).toBeCloseTo(anchor.y);
    r = fingerMove(r.gesture, { id: 1, x: 100, y: 120 });
    expect(r.gesture.now.length).toBe(2);
  });

  test("lifting one of two fingers carries on as a pan without a jump", () => {
    let g = fingerDown(NO_GESTURE, HOME, { id: 1, x: 100, y: 100 });
    g = fingerDown(g, HOME, { id: 2, x: 200, y: 100 });
    const r = fingerMove(g, { id: 2, x: 300, y: 100 });
    g = fingerUp(r.gesture, r.view, 2);
    expect(g.view0).toEqual(r.view);
    const still = fingerMove(g, { id: 1, x: 100, y: 100 });
    expect(still.view).toEqual(r.view);
  });

  test("a third finger is left out; an unknown lift changes nothing", () => {
    let g = fingerDown(NO_GESTURE, HOME, { id: 1, x: 0, y: 0 });
    g = fingerDown(g, HOME, { id: 2, x: 10, y: 0 });
    expect(fingerDown(g, HOME, { id: 3, x: 5, y: 5 })).toBe(g);
    expect(fingerUp(g, HOME, 9)).toBe(g);
  });
});

describe("inertia", () => {
  const drag = [
    { t: 0, x: 0, y: 0 },
    { t: 50, x: 50, y: 0 },
    { t: 100, x: 100, y: 0 },
  ];
  test("a fling carries on and slows to a stop", () => {
    let i = startInertia(drag, false);
    expect(i).not.toBeNull();
    let v = HOME;
    let steps = 0;
    let lastX = v.x;
    while (i && steps < 1000) {
      const s = stepInertia(i, v, 16);
      expect(s.view.x).toBeLessThan(lastX);
      lastX = s.view.x;
      v = s.view;
      i = s.inertia;
      steps++;
    }
    expect(i).toBeNull();
    expect(steps).toBeGreaterThan(5);
    expect(steps).toBeLessThan(1000);
  });
  test("reduced motion means no fling", () => {
    expect(startInertia(drag, true)).toBeNull();
  });
  test("a slow lift is a stop", () => {
    expect(startInertia([{ t: 0, x: 0, y: 0 }, { t: 100, x: 2, y: 0 }], false)).toBeNull();
  });
});
