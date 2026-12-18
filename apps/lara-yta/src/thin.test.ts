import { describe, expect, test } from "bun:test";
import type { Stroke } from "linje";
import { synthPage } from "./synth.ts";
import { drawnDifference, keepIndices, keepsTilt, quantize, THIN_LEVELS, thinStroke } from "./thin.ts";
import { line, strokeOf } from "./test-support.ts";

describe("keepIndices", () => {
  test("a straight line keeps its ends only", () => {
    const pts = line([0, 0], [100, 0], 50).map(([x, y]) => ({ x, y, w: 1 }));
    expect(keepIndices(pts, 0.1, 0.1)).toEqual([0, 49]);
  });
  test("a corner is kept", () => {
    const pts = [...line([0, 0], [50, 0], 26), ...line([50, 2], [50, 50], 25)].map(([x, y]) => ({ x, y, w: 1 }));
    const kept = keepIndices(pts, 0.5, 1);
    expect(kept).toContain(25);
    expect(kept.length).toBeLessThan(6);
  });
  test("a width change that shows is kept on a straight line; one that does not is dropped", () => {
    const pts = line([0, 0], [100, 0], 41).map(([x, y], i) => ({ x, y, w: i === 20 ? 2 : 1 }));
    expect(keepIndices(pts, 0.1, 0.5)).toContain(20);
    expect(keepIndices(pts, 0.1, 1.5)).toEqual([0, 40]);
  });
  test("zero tolerances keep everything", () => {
    const pts = line([0, 0], [1, 0], 5).map(([x, y]) => ({ x, y, w: 1 }));
    expect(keepIndices(pts, 0, 0)).toEqual([0, 1, 2, 3, 4]);
  });
  test("a long stroke does not overflow the stack", () => {
    // A curve that bends ever harder toward one end splits unevenly, which is what deepens recursion.
    const pts = Array.from({ length: 100_000 }, (_, i) => ({ x: i / 100, y: (i / 10_000) ** 6, w: 1 }));
    expect(keepIndices(pts, 0.01, 0.01).length).toBeGreaterThan(10);
  });
});

describe("quantize", () => {
  test("rounds cleanly and stays in range", () => {
    expect(quantize(0.30000001, 0.1)).toBe(0.3);
    expect(quantize(Math.PI / 2, 0.01, 0, Math.PI / 2)).toBe(1.57);
    expect(quantize(-0.04, 0.1)).toBe(0);
    expect(Object.is(quantize(-0.04, 0.1), -0)).toBe(false);
  });
});

describe("thinStroke", () => {
  const page = synthPage({ words: 20, rate: 230, tool: "pencil", seed: 3 });
  const pen = synthPage({ words: 20, rate: 230, tool: "pen", seed: 3 });

  test("full keeps every sample and every channel", () => {
    const s = page[0]!;
    const t = thinStroke(s, THIN_LEVELS.full);
    expect(t.stroke.samples.length).toBe(s.samples.length);
    expect(t.stroke.samples[5]!.twist).toBeDefined();
    expect(drawnDifference(s, t)).toBeLessThan(0.02);
  });

  test("each level keeps fewer samples than the one above, within its drawn tolerance", () => {
    const counts = { full: 0, default: 0, least: 0 };
    const worst = { full: 0, default: 0, least: 0 };
    for (const s of page) {
      for (const level of ["full", "default", "least"] as const) {
        const t = thinStroke(s, THIN_LEVELS[level]);
        counts[level] += t.stroke.samples.length;
        worst[level] = Math.max(worst[level], drawnDifference(s, t));
      }
    }
    expect(counts.default).toBeLessThan(counts.full * 0.5);
    expect(counts.least).toBeLessThan(counts.default);
    // Tolerances are tied to the width (2.4): default under about a sixth of it, least under a third.
    expect(worst.default).toBeLessThan(0.4);
    expect(worst.least).toBeLessThan(0.8);
  });

  test("tilt is kept for the pencil, dropped for the pen; twist is dropped below full", () => {
    expect(keepsTilt(THIN_LEVELS.default, "pencil")).toBe(true);
    expect(keepsTilt(THIN_LEVELS.default, "pen")).toBe(false);
    const p = thinStroke(page[0]!, THIN_LEVELS.default).stroke.samples[0]!;
    expect(p.altitude).toBeDefined();
    expect(p.twist).toBeUndefined();
    const q = thinStroke(pen[0]!, THIN_LEVELS.default).stroke.samples[0]!;
    expect(q.altitude).toBeUndefined();
    expect(q.tiltX).toBeUndefined();
  });

  test("coordinates land on the grid and time never goes back", () => {
    const t = thinStroke(page[1]!, THIN_LEVELS.least).stroke;
    let last = -1;
    for (const s of t.samples) {
      expect(Math.abs(s.x / 0.25 - Math.round(s.x / 0.25))).toBeLessThan(1e-9);
      expect(s.t).toBeGreaterThanOrEqual(last);
      last = s.t;
    }
  });

  test("pressure from a finger or mouse, which draws nothing, becomes one constant", () => {
    const s: Stroke = { ...strokeOf("m", line([0, 0], [10, 10], 10), { pressure: (i) => i / 10 }), meta: { ...strokeOf("m", []).meta, device: "mouse" } };
    const t = thinStroke(s, THIN_LEVELS.default).stroke;
    expect(new Set(t.samples.map((x) => x.pressure)).size).toBe(1);
  });

  test("the first and last samples are always kept", () => {
    const s = page[2]!;
    const t = thinStroke(s, THIN_LEVELS.least);
    expect(t.kept[0]).toBe(0);
    expect(t.kept[t.kept.length - 1]).toBe(s.samples.length - 1);
  });
});
