import { describe, expect, test } from "bun:test";
import { DEFAULT_METRICS, HandError } from "./form.ts";
import { guideLines } from "./guide.ts";
import { validateStroke } from "./linje.ts";
import { dropDuplicates, fromTraced, lineFromBox, smoothPath, splitJumps, TRACED_LIMITS, type TracedLetter } from "./traced.ts";
import { createTrainer, entryOf, step } from "./trainer/state.ts";

const imageSize = { width: 1000, height: 500 };
const guide = guideLines(DEFAULT_METRICS, 320);

/** An "l" traced from a photo: a stem from y 0.2 to 0.4 at x near 0.1 + shift, leaning a little. */
function tracedEll(shift: number, wobble = 0): TracedLetter {
  const pts = Array.from({ length: 15 }, (_, i) => ({ x: 0.1 + shift + 0.004 * (1 - i / 14) + wobble * ((i % 3) - 1) * 0.001, y: 0.2 + (0.2 * i) / 14 }));
  return { char: "l", box: { x: 0.09 + shift, y: 0.2, width: 0.03, height: 0.2 }, strokes: [pts] };
}

describe("fromTraced", () => {
  test("gives samples on the trainer's guide lines that it fits into an ideal", () => {
    const { samples, problems } = fromTraced([tracedEll(0), tracedEll(0.1, 1), tracedEll(0.2, 2)], { imageSize });
    expect(problems).toEqual([]);
    expect(samples.map((s) => s.char)).toEqual(["l", "l", "l"]);
    const s = samples[0]!.sample;
    expect(s.baseline).toBeCloseTo(guide.baseline, 9);
    expect(s.xHeight).toBeCloseTo(guide.baseline - guide.xLine, 9);
    const ys = s.strokes[0]!.samples.map((q) => q.y);
    // An l reaches from the baseline up to the ascender.
    expect(Math.max(...ys)).toBeCloseTo(guide.baseline, 0);
    expect(guide.baseline - Math.min(...ys)).toBeCloseTo(DEFAULT_METRICS.ascent * guide.em, -1);
    let t = createTrainer({ queue: ["l"] });
    for (const x of samples) t = step(t, { type: "add", sample: x.sample });
    expect(entryOf(t).status).toBe("fitted");
  });

  test("every stroke is a valid pen stroke, with time from the speed model and a neutral pressure", () => {
    const { samples } = fromTraced([tracedEll(0)], { imageSize });
    for (const stroke of samples[0]!.sample.strokes) {
      expect(() => validateStroke(stroke)).not.toThrow();
      for (const q of stroke.samples) {
        expect(q.pressure).toBeGreaterThanOrEqual(0.4);
        expect(q.pressure).toBeLessThanOrEqual(0.6);
      }
      const ts = stroke.samples.map((q) => q.t);
      expect(ts.at(-1)!).toBeGreaterThan(0);
    }
  });

  test("a bad letter is left out with a plain reason; the good ones stay", () => {
    const bad = [
      { char: "", box: { x: 0, y: 0, width: 0.1, height: 0.1 }, strokes: [[{ x: 0, y: 0 }]] },
      { char: "a", box: { x: 0.95, y: 0, width: 0.1, height: 0.1 }, strokes: [[{ x: 0.96, y: 0.05 }]] },
      { char: "a", box: { x: 0, y: 0, width: 0.1, height: 0.1 }, strokes: [[{ x: 2, y: 0 }]] },
      "a",
      tracedEll(0),
    ];
    const r = fromTraced(bad, { imageSize });
    expect(r.samples.map((s) => s.index)).toEqual([4]);
    expect(r.problems.map((p) => p.index)).toEqual([0, 1, 2, 3]);
    expect(r.problems[1]!.problem).toBe("Letter 2: the box must have a size and lie inside the image.");
    expect(r.problems[2]!.problem).toMatch(/^Letter 3, stroke 1, point 1: x and y must be fractions/);
  });

  test("too much to read at all, or a bad image size, is refused", () => {
    expect(() => fromTraced([], { imageSize: { width: 0, height: 10 } })).toThrow(HandError);
    expect(() => fromTraced({}, { imageSize })).toThrow(/must be a list/);
    expect(() => fromTraced(Array.from({ length: TRACED_LIMITS.letters + 1 }, () => tracedEll(0)), { imageSize })).toThrow(/send them in parts/);
    const huge = Array.from({ length: 60 }, () => ({ ...tracedEll(0), strokes: Array.from({ length: 2 }, () => Array.from({ length: 1000 }, () => ({ x: 0.1, y: 0.3 }))) }));
    expect(() => fromTraced(huge, { imageSize })).toThrow(/points in all/);
  });

  test("a descender's baseline is above its box's bottom; a sign takes its line's baseline", () => {
    const y = lineFromBox("y", { top: 100, bottom: 178 }, DEFAULT_METRICS)!;
    expect(y.baseline).toBeCloseTo(150, 6);
    expect(y.xHeight).toBeCloseTo(50, 6);
    expect(lineFromBox("+", { top: 0, bottom: 10 }, DEFAULT_METRICS)).toBeUndefined();
    const plus: TracedLetter = { char: "+", box: { x: 0.3, y: 0.3, width: 0.05, height: 0.05 }, strokes: [[{ x: 0.3, y: 0.325 }, { x: 0.35, y: 0.325 }]] };
    const r = fromTraced([tracedEll(0), plus], { imageSize });
    const ys = r.samples[1]!.sample.strokes[0]!.samples.map((q) => q.y);
    // The plus sits above the l's baseline by the photo's own distance, scaled to the box.
    expect(ys[0]!).toBeLessThan(guide.baseline);
  });
});

describe("cleaning a traced line", () => {
  test("duplicate points go, the last point stays", () => {
    expect(dropDuplicates([{ x: 0, y: 0 }, { x: 0, y: 0.001 }, { x: 1, y: 0 }, { x: 1.0001, y: 0 }], 0.01)).toEqual([{ x: 0, y: 0 }, { x: 1.0001, y: 0 }]);
  });
  test("an absurd jump splits the line", () => {
    expect(splitJumps([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 50, y: 0 }, { x: 51, y: 0 }], 5).map((r) => r.length)).toEqual([2, 2]);
  });
  test("smoothing evens a zigzag and keeps the ends", () => {
    const out = smoothPath([{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 1 }]);
    expect(out[0]).toEqual({ x: 0, y: 0 });
    expect(out[3]).toEqual({ x: 3, y: 1 });
    expect(out[1]!.y).toBe(0.5);
  });
});
