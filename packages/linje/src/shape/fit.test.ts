import { describe, expect, test } from "bun:test";
import { fitArc, fitCircle, fitEllipse, fitLine } from "./fit.ts";
import { ellipseAt, handDrawn } from "./test-shapes.ts";

const near = (a: number, b: number, tol: number): boolean => Math.abs(a - b) <= tol;

describe("least-squares fits", () => {
  test("the ellipse fit recovers centre, axes and rotation of a clean ellipse", () => {
    const e = fitEllipse(handDrawn(ellipseAt(40, -20, 90, 35, 0.6), { count: 80 }))!;
    expect(near(e.center.x, 40, 1e-6) && near(e.center.y, -20, 1e-6)).toBe(true);
    const [major, minor, rot] = e.rx >= e.ry ? [e.rx, e.ry, e.rotation] : [e.ry, e.rx, e.rotation + Math.PI / 2];
    expect(near(major, 90, 1e-6) && near(minor, 35, 1e-6)).toBe(true);
    const turn = ((rot - 0.6) % Math.PI + Math.PI) % Math.PI;
    expect(Math.min(turn, Math.PI - turn)).toBeLessThan(1e-6);
  });

  test("the ellipse fit follows the pen's direction", () => {
    const forward = fitEllipse(handDrawn(ellipseAt(0, 0, 50, 30, 0), { count: 60 }))!;
    const back = fitEllipse(handDrawn(ellipseAt(0, 0, 50, 30, 0, 0, -2 * Math.PI), { count: 60 }))!;
    expect(forward.direction).toBe(1);
    expect(back.direction).toBe(-1);
  });

  test("the circle fit is not pulled small by a short noisy arc", () => {
    const c = fitCircle(handDrawn(ellipseAt(0, 0, 100, 100, 0, 0, 1), { jitter: 0.5, count: 60 }))!;
    expect(Math.abs(c.radius - 100)).toBeLessThan(3);
  });

  test("the arc runs from the first point, with the pen's sign", () => {
    const a = fitArc(handDrawn(ellipseAt(0, 0, 50, 50, 0, 1, -1.5), { count: 40 }))!;
    expect(near(a.start, 1, 1e-6)).toBe(true);
    expect(near(a.sweep, -1.5, 1e-6)).toBe(true);
  });

  test("the line fit is cut at the pen's first and last points", () => {
    const l = fitLine([{ x: 0, y: 1 }, { x: 5, y: -1 }, { x: 10, y: 1 }])!;
    expect(near(l.from.x, 0, 1e-9) && near(l.to.x, 10, 1e-9)).toBe(true);
    expect(fitLine([{ x: 1, y: 1 }])).toBeUndefined();
  });

  test("too few points give no fit", () => {
    expect(fitEllipse([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeUndefined();
    expect(fitCircle([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeUndefined();
  });
});
