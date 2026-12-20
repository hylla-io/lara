import { describe, expect, test } from "bun:test";
import type { Stroke } from "linje";
import { sheetFor, TURN_DEAD_ZONE, UPRIGHT_SNAP } from "./notebook-turn.ts";
import { clientToSheet, sameSizeSheet, sheetOffset, startTwist, strokeOnSheet, twistTo, viewBoxPoint } from "./pad-turn.ts";

const DEG = Math.PI / 180;
const pad = { width: 600, height: 200 };
const close = (a: { x: number; y: number }, b: { x: number; y: number }, d = 6) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
};
/** A point on the stage along the turned sheet's horizontal through the stage's middle, t px from it. */
const along = (t: number, a: number) => ({ x: pad.width / 2 + Math.cos(a) * t, y: pad.height / 2 + Math.sin(a) * t });

describe("a pad's sheet", () => {
  test("the same-size sheet keeps the stage's size at any angle; the notebook's grows to the diagonal", () => {
    expect(sameSizeSheet(pad, 30 * DEG)).toEqual({ angle: 30 * DEG, width: 600, height: 200 });
    expect(sameSizeSheet(pad, 2 * Math.PI)).toEqual({ angle: 0, width: 600, height: 200 });
    expect(sheetOffset(sheetFor(pad, 0), pad)).toEqual({ x: 0, y: 0 });
    const s = sheetFor(pad, 30 * DEG);
    expect(sheetOffset(s, pad)).toEqual({ x: (s.width - 600) / 2, y: (s.height - 200) / 2 });
  });

  test("a pointer on a turned pad lands on the sheet upright: a line along the turned paper is level", () => {
    const box = { left: 40, top: 300, width: pad.width, height: pad.height };
    for (const sheetOf of [sheetFor, sameSizeSheet]) {
      for (const a of [0, 30 * DEG, -75 * DEG]) {
        const sheet = sheetOf(pad, a);
        const ps = [-120, 0, 160].map((t) => along(t, a)).map((p) => clientToSheet({ x: p.x + box.left, y: p.y + box.top }, box, sheet));
        for (const p of ps) expect(p.y).toBeCloseTo(sheet.height / 2, 6);
        expect(ps[2]!.x - ps[0]!.x).toBeCloseTo(280, 6);
      }
    }
    // Upright, the sheet is the stage.
    close(clientToSheet({ x: 140, y: 350 }, box, sheetFor(pad, 0)), { x: 100, y: 50 });
  });

  test("a stroke is kept upright on the sheet, its lean turned back with it; upright it is kept as it came", () => {
    const s: Stroke = { meta: { id: "s1" }, samples: [{ ...along(-100, 30 * DEG), t: 0, pressure: 0.5, tiltX: 20, tiltY: 0, azimuth: 1 }, { ...along(100, 30 * DEG), t: 16, pressure: 0.6 }] } as unknown as Stroke;
    const sheet = sheetFor(pad, 30 * DEG);
    const kept = strokeOnSheet(s, sheet, pad);
    expect(kept.samples[0]!.y).toBeCloseTo(sheet.height / 2, 6);
    expect(kept.samples[1]!.y).toBeCloseTo(sheet.height / 2, 6);
    expect(kept.samples[1]!.x - kept.samples[0]!.x).toBeCloseTo(200, 6);
    expect(kept.samples[0]!.pressure).toBe(0.5);
    expect(kept.samples[0]!.azimuth).toBeCloseTo(1 - 30 * DEG, 9);
    expect(kept.samples[0]!.tiltY).not.toBe(0);
    expect(kept.samples[1]!.tiltX).toBeUndefined();
    expect(strokeOnSheet(s, sheetFor(pad, 0), pad)).toBe(s);
  });

  test("a point of an SVG's box on its viewBox, centred as the browser draws it", () => {
    const vb = { x: -0.15, y: -1.2, width: 1.3, height: 1.6 };
    // A box wider than the picture: the picture is as tall as the box and centred across it.
    const box = { width: 600, height: 320 };
    const k = 320 / 1.6;
    close(viewBoxPoint({ x: 300, y: 160 }, box, vb), { x: -0.15 + 0.65, y: -1.2 + 0.8 });
    close(viewBoxPoint({ x: (600 - 1.3 * k) / 2, y: 0 }, box, vb), { x: -0.15, y: -1.2 });
    close(viewBoxPoint({ x: 0, y: 0 }, { width: 0, height: 0 }, vb), { x: -0.15, y: -1.2 });
  });
});

describe("a two-finger twist", () => {
  const twoAt = (a: number, half = 80) => [{ x: 300 - Math.cos(a) * half, y: 100 - Math.sin(a) * half }, { x: 300 + Math.cos(a) * half, y: 100 + Math.sin(a) * half }] as const;
  test("inside the dead zone it does not turn; past it, by how far it turned beyond it", () => {
    const [a, b] = twoAt(0);
    const p = startTwist(a, b, 0, pad);
    const [a1, b1] = twoAt(TURN_DEAD_ZONE * 0.8);
    expect(twistTo(p, a1, b1, pad).angle).toBe(0);
    const [a2, b2] = twoAt(TURN_DEAD_ZONE + 20 * DEG);
    const s = twistTo(p, a2, b2, pad);
    expect(s.angle).toBeCloseTo(20 * DEG, 9);
    // The fingers moving closer do not change the turn (a pad has no zoom).
    const [a3, b3] = twoAt(TURN_DEAD_ZONE + 20 * DEG, 30);
    expect(twistTo(s.pinch, a3, b3, pad).angle).toBeCloseTo(20 * DEG, 9);
  });

  test("it starts from the pad's own angle", () => {
    const [a, b] = twoAt(0);
    const p = startTwist(a, b, -40 * DEG, pad);
    const [a2, b2] = twoAt(-(TURN_DEAD_ZONE + 10 * DEG));
    expect(twistTo(p, a2, b2, pad).angle).toBeCloseTo(-50 * DEG, 9);
    expect(UPRIGHT_SNAP).toBeGreaterThan(0);
  });
});
