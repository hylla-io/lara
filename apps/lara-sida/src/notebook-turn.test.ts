import { describe, expect, test } from "bun:test";
import { azimuthOnSheet, parseTurn, pinchStep, settleAngle, sheetCss, sheetFor, sheetToStage, stageToCanvas, stageToSheet, startPinch, tiltOnSheet, TURN_DEAD_ZONE, turnKey, turnText, viewKeeping } from "./notebook-turn.ts";

const stage = { width: 1180, height: 820 };
const DEG = Math.PI / 180;
const close = (a: { x: number; y: number }, b: { x: number; y: number }, d = 6) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
};
/** Two fingers about a middle point, a given distance apart, at an angle. */
const pair = (mx: number, my: number, half: number, a: number) => [{ x: mx - Math.cos(a) * half, y: my - Math.sin(a) * half }, { x: mx + Math.cos(a) * half, y: my + Math.sin(a) * half }] as const;

describe("the sheet", () => {
  test("upright it is the stage; turned, the square over the stage's diagonal, centred", () => {
    expect(sheetFor(stage, 0)).toEqual({ angle: 0, width: 1180, height: 820 });
    const s = sheetFor(stage, 20 * DEG);
    expect(s.width).toBe(Math.ceil(Math.hypot(1180, 820)));
    expect(sheetCss(stage, sheetFor(stage, 0))).toEqual({ left: "0px", top: "0px", width: "1180px", height: "820px", transform: "" });
    const css = sheetCss(stage, s);
    expect(css.transform).toBe("rotate(20deg)");
    expect(parseFloat(css.left)).toBeCloseTo((1180 - s.width) / 2, 1);
  });

  test("a stage point and its sheet point go both ways, upright and turned", () => {
    for (const a of [0, 15 * DEG, -100 * DEG, Math.PI]) {
      const s = sheetFor(stage, a);
      for (const p of [{ x: 0, y: 0 }, { x: 1180, y: 820 }, { x: 300, y: 611 }]) close(sheetToStage(stageToSheet(p, s, stage), s, stage), p);
    }
    // Upright, a stage point is the sheet point.
    close(stageToSheet({ x: 300, y: 611 }, sheetFor(stage, 0), stage), { x: 300, y: 611 });
  });

  test("every corner of the stage lies on the turned sheet", () => {
    for (const a of [10, 45, 90, 135, -170].map((d) => d * DEG)) {
      const s = sheetFor(stage, a);
      for (const p of [{ x: 0, y: 0 }, { x: 1180, y: 0 }, { x: 0, y: 820 }, { x: 1180, y: 820 }]) {
        const q = stageToSheet(p, s, stage);
        expect(q.x).toBeGreaterThanOrEqual(-1e-6);
        expect(q.y).toBeGreaterThanOrEqual(-1e-6);
        expect(q.x).toBeLessThanOrEqual(s.width + 1e-6);
        expect(q.y).toBeLessThanOrEqual(s.height + 1e-6);
      }
    }
  });

  test("turning keeps the page point at the stage's centre where it was", () => {
    const v = { x: 100, y: -40, scale: 1.5 };
    const from = sheetFor(stage, 0);
    const to = sheetFor(stage, 30 * DEG);
    const v2 = viewKeeping(v, from, to, stage);
    close(stageToCanvas({ x: 590, y: 410 }, v2, to, stage), stageToCanvas({ x: 590, y: 410 }, v, from, stage));
    // And any point asked for.
    const v3 = viewKeeping(v, from, to, stage, { x: 100, y: 700 });
    close(stageToCanvas({ x: 100, y: 700 }, v3, to, stage), stageToCanvas({ x: 100, y: 700 }, v, from, stage));
  });
});

describe("two fingers: pan, zoom and turn in one gesture", () => {
  const view = { x: 0, y: 0, scale: 1 };

  test("a plain pan moves the page under the fingers and never turns it", () => {
    const [a, b] = pair(500, 400, 100, 0);
    const p = startPinch(a, b, view, sheetFor(stage, 0), stage);
    // The fingers drift a little (5°) while they pan 120 px right.
    const [a2, b2] = pair(620, 400, 100, 5 * DEG);
    const s = pinchStep(p, a2, b2, stage);
    expect(s.angle).toBe(0);
    expect(s.view.scale).toBeCloseTo(1, 9);
    expect(s.view.x).toBeCloseTo(-120, 6);
  });

  test("a pinch zooms about the fingers' middle", () => {
    const [a, b] = pair(500, 400, 100, 0);
    const p = startPinch(a, b, view, sheetFor(stage, 0), stage);
    const [a2, b2] = pair(500, 400, 200, 0);
    const s = pinchStep(p, a2, b2, stage);
    expect(s.view.scale).toBeCloseTo(2, 9);
    close(stageToCanvas({ x: 500, y: 400 }, s.view, sheetFor(stage, s.angle), stage), { x: 500, y: 400 });
  });

  test("a twist past the dead zone turns the page by what it turned beyond, with no jump, and keeps the middle under the fingers", () => {
    const [a, b] = pair(500, 400, 120, 0);
    let p = startPinch(a, b, view, sheetFor(stage, 0), stage);
    const mid0 = stageToCanvas({ x: 500, y: 400 }, view, sheetFor(stage, 0), stage);
    let last = 0;
    for (const d of [2, 4, 6, 8, 9, 12, 20, 30]) {
      const [a2, b2] = pair(500, 400, 120, d * DEG);
      const s = pinchStep(p, a2, b2, stage);
      p = s.pinch;
      // Never more than the fingers moved since the last step.
      expect(Math.abs(s.angle - last)).toBeLessThanOrEqual(10 * DEG + 1e-9);
      last = s.angle;
      close(stageToCanvas({ x: 500, y: 400 }, s.view, sheetFor(stage, s.angle), stage), mid0, 5);
    }
    expect(last).toBeCloseTo(30 * DEG - TURN_DEAD_ZONE, 9);
    // Turned back past where it engaged, it keeps following the fingers (no snap mid-gesture).
    const [a3, b3] = pair(500, 400, 120, 0);
    expect(pinchStep(p, a3, b3, stage).angle).toBeCloseTo(-TURN_DEAD_ZONE, 9);
  });

  test("the zoom stays in range", () => {
    const [a, b] = pair(500, 400, 100, 0);
    const p = startPinch(a, b, view, sheetFor(stage, 0), stage);
    const [a2, b2] = pair(500, 400, 1000, 0);
    expect(pinchStep(p, a2, b2, stage, (s) => Math.min(4, s)).view.scale).toBe(4);
  });

  test("let go near upright, the page stands upright", () => {
    expect(settleAngle(3 * DEG)).toBe(0);
    expect(settleAngle(-3.9 * DEG)).toBe(0);
    expect(settleAngle(6 * DEG)).toBeCloseTo(6 * DEG, 9);
  });
});

describe("keys and what is kept", () => {
  test("[ and ] turn by 5° (Shift 15°), \\ stands it upright", () => {
    expect(turnKey("]", 0, false)).toBeCloseTo(5 * DEG, 9);
    expect(turnKey("[", 0, true)).toBeCloseTo(-15 * DEG, 9);
    expect(turnKey("[", 5 * DEG, false)).toBe(0);
    expect(turnKey("\\", 1, false)).toBe(0);
    expect(turnKey("a", 0, false)).toBeNull();
  });

  test("the turn is kept as a number; upright keeps nothing", () => {
    expect(turnText(0)).toBeNull();
    expect(parseTurn(turnText(0.3))).toBeCloseTo(0.3, 6);
    expect(parseTurn("nope")).toBe(0);
    expect(parseTurn(null)).toBe(0);
  });

  test("the pen's lean turns back with the sheet", () => {
    expect(tiltOnSheet(20, 0, 0)).toEqual({ tiltX: 20, tiltY: 0 });
    const t = tiltOnSheet(20, 0, Math.PI / 2);
    expect(t.tiltX).toBeCloseTo(0, 6);
    expect(Math.abs(t.tiltY)).toBeCloseTo(20, 6);
    expect(azimuthOnSheet(0.5, 1)).toBeCloseTo(2 * Math.PI - 0.5, 9);
  });
});
