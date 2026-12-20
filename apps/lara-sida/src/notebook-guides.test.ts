import { describe, expect, test } from "bun:test";
import { BASE_AT, baselines, boxFromDrag, corners, fitBaseline, fromBox, type GuideBox, guideMarks, inside, moveRigid, nudgeFor, PITCH, resizeBox, rowAt, startingPitch, toBox, turnBox } from "./notebook-guides.ts";

const DEG = Math.PI / 180;
const box = (over: Partial<GuideBox> = {}): GuideBox => ({ cx: 300, cy: 200, w: 400, h: 200, angle: 0, kind: "lines", pitch: 40, xRatio: 0.4, straighten: true, ...over });
const close = (a: { x: number; y: number }, b: { x: number; y: number }, d = 6) => {
  expect(a.x).toBeCloseTo(b.x, d);
  expect(a.y).toBeCloseTo(b.y, d);
};

/** A written line in the box's frame: letters on a baseline that leans and sits off the guide, a descender and a crossbar among them. */
function writtenLine(base: number, slope: number, from = 20, letters = 12): { x: number; y: number }[][] {
  const out: { x: number; y: number }[][] = [];
  for (let k = 0; k < letters; k++) {
    const u = from + k * 25;
    const foot = base + slope * (u + 8);
    const drop = k === 4 ? 14 : 0; // a g: its tail below the line
    out.push([{ x: u, y: foot - 16 }, { x: u + 4, y: foot - 8 }, { x: u + 8, y: foot + drop }]);
    if (k === 7) out.push([{ x: u - 4, y: foot - 12 }, { x: u + 10, y: foot - 12 }]); // a t's crossbar
  }
  return out;
}

describe("a box of guides", () => {
  test("starts from a drag, upright; a slip makes none", () => {
    expect(boxFromDrag({ x: 10, y: 10 }, { x: 410, y: 210 }, { pitch: 40, xRatio: 0.4 })).toMatchObject({ cx: 210, cy: 110, w: 400, h: 200, angle: 0, kind: "lines", straighten: false });
    expect(boxFromDrag({ x: 10, y: 10 }, { x: 15, y: 300 }, { pitch: 40, xRatio: 0.4 })).toBeNull();
  });

  test("its spacing comes from the trained hand when there is one", () => {
    expect(startingPitch(null)).toEqual({ pitch: PITCH.fallback, xRatio: 0.4 });
    const s = startingPitch({ settings: { size: 30, lineHeight: 1.5 }, metrics: { xHeight: 0.45 } });
    expect(s.pitch).toBe(44);
    expect(s.xRatio).toBeCloseTo(13.5 / 45, 6);
    expect(startingPitch({ settings: { size: 400, lineHeight: 2 }, metrics: { xHeight: 0.5 } }).pitch).toBe(PITCH.max);
  });

  test("its frame goes both ways, turned or not", () => {
    for (const angle of [0, 10 * DEG, -35 * DEG]) {
      const b = box({ angle });
      for (const p of [{ x: 0, y: 0 }, { x: 123, y: 45 }]) close(fromBox(toBox(p, b), b), p);
      close(toBox({ x: b.cx, y: b.cy }, b), { x: 200, y: 100 });
    }
    expect(inside({ x: 300, y: 200 }, box())).toBe(true);
    expect(inside({ x: 501, y: 200 }, box())).toBe(false);
    // Turned 90°, its long side stands up.
    const c = corners(box({ angle: 90 * DEG }));
    close(c[0], { x: 400, y: 0 });
  });

  test("lines: a baseline and an x-height band per row, inside the box", () => {
    const b = box();
    expect(baselines(b)).toEqual([28, 68, 108, 148, 188]);
    const m = guideMarks(b);
    expect(m.lines.length).toBe(5);
    expect(m.bands.length).toBe(5);
    expect(m.faint[0]![0]!.y).toBeCloseTo(b.cy - 100 + 28 - 16, 9);
    for (const [p, q] of [...m.lines, ...m.faint]) for (const r of [p, q]) expect(inside(r, b) || Math.abs(toBox(r, b).x - b.w) < 1e-6).toBe(true);
  });

  test("grid and dots", () => {
    const g = guideMarks(box({ kind: "grid" }));
    expect(g.lines.length + g.faint.length).toBe(9 + 19);
    expect(g.dots.length).toBe(0);
    const d = guideMarks(box({ kind: "dots" }));
    expect(d.dots.length).toBe(9 * 19);
    expect(d.lines.length + d.faint.length).toBe(0);
  });

  test("moved, resized from a fixed corner, turned", () => {
    const b = box({ angle: 20 * DEG });
    const tl = corners(b)[0];
    const r = resizeBox(b, 40, -60);
    expect([r.w, r.h]).toEqual([440, 140]);
    close(corners(r)[0], tl);
    expect(resizeBox(b, -1000, 0).w).toBe(24);
    expect(turnBox(b, 190 * DEG).angle).toBeCloseTo(-170 * DEG, 9);
    expect(rowAt(fromBox({ x: 50, y: 85 }, b), b)).toBe(2);
    expect(rowAt({ x: -999, y: 0 }, b)).toBeNull();
  });
});

describe("keep my lines straight", () => {
  test("the baseline of a leaning line is fitted, with descenders and crossbars left out", () => {
    const f = fitBaseline(writtenLine(70, 0.05), 10)!;
    expect(f.slope).toBeCloseTo(0.05, 6);
    expect(f.a).toBeCloseTo(70, 6);
    expect(fitBaseline(writtenLine(70, 0.05).slice(0, 2), 10)).toBeNull();
    // A line steeper than writing leans is not a line.
    expect(fitBaseline(writtenLine(70, 0.5), 10)).toBeNull();
  });

  test("the nudge turns and shifts the line, rigidly, onto the nearest guide", () => {
    for (const angle of [0, 15 * DEG]) {
      const b = box({ angle });
      const line = writtenLine(74, -0.04);
      const fit = fitBaseline(line, 10)!;
      const m = nudgeFor(fit, b)!;
      expect(m.angle).toBeCloseTo(Math.atan(0.04), 9);
      // Every point moves by the same turn and shift: distances between points are kept.
      const page = line.map((s) => s.map((q) => fromBox(q, b)));
      const moved = page.map((s) => s.map((q) => moveRigid(q, m)));
      const d = (p: { x: number; y: number }, q: { x: number; y: number }) => Math.hypot(p.x - q.x, p.y - q.y);
      expect(d(moved[0]![0]!, moved[9]![2]!)).toBeCloseTo(d(page[0]![0]!, page[9]![2]!), 9);
      // Fitted again, the line lies level on the guide at 68.
      const again = fitBaseline(moved.map((s) => s.map((q) => toBox(q, b))), 10)!;
      expect(again.slope).toBeCloseTo(0, 9);
      const um = (again.u0 + again.u1) / 2;
      expect(again.a + again.slope * um).toBeCloseTo(BASE_AT * 40 + 40, 6);
      // A line already on its guide is left alone.
      expect(nudgeFor(again, b)).toBeNull();
    }
  });
});
