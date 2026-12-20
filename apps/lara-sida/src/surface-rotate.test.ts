import { describe, expect, test } from "bun:test";
import { angleWords, handleAngle, keyTurn, normalAngle, sampleToSurface, sheetSize, sheetTransform, snapUpright, strokeToSurface, toStage, toSurface, turnFor, twistBetween } from "./surface-rotate.ts";

const deg = (d: number): number => (d * Math.PI) / 180;
const close = (a: { x: number; y: number }, b: { x: number; y: number }): void => {
  expect(a.x).toBeCloseTo(b.x, 6);
  expect(a.y).toBeCloseTo(b.y, 6);
};

describe("surface rotation", () => {
  test("angles stay in (-180°, 180°]", () => {
    expect(normalAngle(deg(190))).toBeCloseTo(deg(-170));
    expect(normalAngle(deg(-190))).toBeCloseTo(deg(170));
    expect(normalAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(normalAngle(Number.NaN)).toBe(0);
  });

  test("the sheet covers the stage at any angle", () => {
    expect(sheetSize(300, 400)).toBe(500);
    const t = turnFor(300, 400, deg(37));
    for (const corner of [{ x: 0, y: 0 }, { x: 300, y: 0 }, { x: 0, y: 400 }, { x: 300, y: 400 }]) {
      const p = toSurface(corner, t);
      expect(p.x).toBeGreaterThanOrEqual(-1e-9);
      expect(p.x).toBeLessThanOrEqual(t.size + 1e-9);
      expect(p.y).toBeGreaterThanOrEqual(-1e-9);
      expect(p.y).toBeLessThanOrEqual(t.size + 1e-9);
    }
  });

  test("upright, the stage and the sheet differ only by the sheet's offset", () => {
    const t = turnFor(300, 400, 0);
    close(toSurface({ x: 10, y: 20 }, t), { x: 10 + 100, y: 20 + 50 });
  });

  test("toStage undoes toSurface at any angle", () => {
    for (const a of [0, 15, 90, -45, 179]) {
      const t = turnFor(1180, 820, deg(a));
      const p = { x: 123.4, y: 567.8 };
      close(toStage(toSurface(p, t), t), p);
    }
  });

  test("a line drawn along a sheet turned 30° is stored level", () => {
    const t = turnFor(800, 600, deg(30));
    const a = toStage({ x: 100, y: 400 }, t);
    const b = toStage({ x: 400, y: 400 }, t);
    // On the stage the line rises at 30°...
    expect(Math.atan2(b.y - a.y, b.x - a.x)).toBeCloseTo(deg(30));
    // ...and on the sheet it is level again.
    const s = strokeToSurface({ meta: { id: "s", tool: "pen", color: "#000", baseWidth: 2, seed: 1, device: "pencil" }, samples: [a, b].map((p, i) => ({ ...p, t: i, pressure: 0.5 })) }, t);
    expect(s.samples[0]!.y).toBeCloseTo(s.samples[1]!.y, 6);
    expect(s.samples[1]!.x - s.samples[0]!.x).toBeCloseTo(300, 6);
  });

  test("the pen's lean turns back with the sheet", () => {
    const t = turnFor(800, 600, deg(90));
    const s = sampleToSurface({ x: 400, y: 300, t: 0, pressure: 0.5, tiltX: 30, tiltY: 0, azimuth: deg(90) }, t);
    expect(s.azimuth).toBeCloseTo(0);
    expect(s.tiltX).toBeCloseTo(0);
    expect(Math.abs(s.tiltY!)).toBeCloseTo(30);
  });

  test("a twist of two fingers turns by the angle between them", () => {
    expect(twistBetween([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 0, y: 0 }, { x: 10, y: 10 }])).toBeCloseTo(deg(45));
    expect(twistBetween([{ x: 0, y: 0 }, { x: 10, y: 0 }], [{ x: 5, y: 5 }, { x: 15, y: 5 }])).toBeCloseTo(0);
  });

  test("the handle: straight up is 0, right is 90°", () => {
    expect(handleAngle({ x: 0, y: -10 }, { x: 0, y: 0 })).toBeCloseTo(0);
    expect(handleAngle({ x: 10, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(deg(90));
    expect(handleAngle({ x: -10, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(deg(-90));
  });

  test("keys turn by 5° (15° with shift); Home puts it upright; other keys do nothing", () => {
    expect(keyTurn("ArrowRight", 0)).toBeCloseTo(deg(5));
    expect(keyTurn("ArrowLeft", 0, true)).toBeCloseTo(deg(-15));
    expect(keyTurn("Home", deg(40))).toBe(0);
    expect(keyTurn("a", 0)).toBeNull();
  });

  test("near upright snaps upright; words say the angle", () => {
    expect(snapUpright(deg(2))).toBe(0);
    expect(snapUpright(deg(10))).toBeCloseTo(deg(10));
    expect(angleWords(0)).toBe("upright");
    expect(angleWords(deg(-20))).toBe("turned 20° to the left");
  });

  test("the sheet's CSS centres it and turns it", () => {
    expect(sheetTransform(turnFor(300, 400, deg(90)))).toEqual({ left: "-100px", top: "-50px", width: "500px", height: "500px", transform: "rotate(90deg)" });
  });
});
