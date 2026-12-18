import { describe, expect, test } from "bun:test";
import { adjustShape, ANGLE_STEP } from "./adjust.ts";
import type { CurveShape, EllipseShape, LineShape, PolylineShape } from "./types.ts";

const round = (v: number): number => Math.round(v * 1e6) / 1e6;

describe("adjusting a snapped shape", () => {
  const line: LineShape = { kind: "line", from: { x: 0, y: 0 }, to: { x: 100, y: 0 } };

  test("a line's end follows the pen", () => {
    const s = adjustShape(line, { grab: { x: 100, y: 0 }, to: { x: 110, y: 20 }, constrain: false }) as LineShape;
    expect(s.to).toEqual({ x: 110, y: 20 });
    expect(s.from).toEqual(line.from);
  });

  test("a constrained line turns in 15 degree steps", () => {
    const s = adjustShape(line, { grab: { x: 100, y: 0 }, to: { x: 100, y: 30 }, constrain: true }) as LineShape;
    const angle = Math.atan2(s.to.y, s.to.x);
    expect(round(angle / ANGLE_STEP) % 1).toBe(0);
    expect(round(angle)).toBe(round(Math.PI / 12));
  });

  const ellipse: EllipseShape = { kind: "ellipse", center: { x: 0, y: 0 }, rx: 60, ry: 40, rotation: 0.3, start: 0, direction: 1 };

  test("an ellipse grows with the pen's distance from its centre", () => {
    const s = adjustShape(ellipse, { grab: { x: 60, y: 0 }, to: { x: 90, y: 0 }, constrain: false }) as EllipseShape;
    expect([round(s.rx), round(s.ry)]).toEqual([90, 60]);
  });

  test("a constrained ellipse is a circle", () => {
    const s = adjustShape(ellipse, { grab: { x: 60, y: 0 }, to: { x: 60, y: 0 }, constrain: true }) as EllipseShape;
    expect(s.rx).toBe(s.ry);
    expect(s.rx).toBe(50);
  });

  const rectangle: PolylineShape = { kind: "polyline", name: "rectangle", closed: true, points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }] };

  test("moving a rectangle's corner keeps it a rectangle, the opposite corner fixed", () => {
    const s = adjustShape(rectangle, { grab: { x: 100, y: 50 }, to: { x: 120, y: 80 }, constrain: false }) as PolylineShape;
    expect(s.points.map((p) => [round(p.x), round(p.y)])).toEqual([[0, 0], [120, 0], [120, 80], [0, 80]]);
  });

  test("a constrained rectangle is a square", () => {
    const s = adjustShape(rectangle, { grab: { x: 100, y: 50 }, to: { x: 100, y: 50 }, constrain: true }) as PolylineShape;
    expect(s.points.map((p) => [round(p.x), round(p.y)])).toEqual([[0, 0], [100, 0], [100, 100], [0, 100]]);
  });

  test("a polyline's nearest corner follows the pen", () => {
    const open: PolylineShape = { kind: "polyline", name: "open", closed: false, points: [{ x: 0, y: 0 }, { x: 50, y: 50 }, { x: 100, y: 0 }] };
    const s = adjustShape(open, { grab: { x: 100, y: 0 }, to: { x: 110, y: 5 }, constrain: false }) as PolylineShape;
    expect(s.points[2]).toEqual({ x: 110, y: 5 });
    expect(s.points[1]).toEqual({ x: 50, y: 50 });
  });

  test("a curve turns and scales about its start so its end meets the pen", () => {
    const curve: CurveShape = { kind: "curve", segments: [{ p0: { x: 0, y: 0 }, c1: { x: 30, y: 40 }, c2: { x: 70, y: 40 }, p1: { x: 100, y: 0 } }] };
    const s = adjustShape(curve, { grab: { x: 100, y: 0 }, to: { x: 0, y: 200 }, constrain: false }) as CurveShape;
    const seg = s.segments[0]!;
    expect([round(seg.p0.x), round(seg.p0.y)]).toEqual([0, 0]);
    expect([round(seg.p1.x), round(seg.p1.y)]).toEqual([0, 200]);
  });

  test("adjusting starts from the snapped shape each time, so moving back restores it", () => {
    const away = adjustShape(ellipse, { grab: { x: 60, y: 0 }, to: { x: 300, y: 0 }, constrain: false });
    expect(away).not.toEqual(ellipse);
    expect(adjustShape(ellipse, { grab: { x: 60, y: 0 }, to: { x: 60, y: 0 }, constrain: false })).toEqual(ellipse);
  });
});
