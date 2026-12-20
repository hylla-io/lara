import { describe, expect, test } from "bun:test";
import { fitGlyph } from "../fit.ts";
import { createTrainer, entryOf, step, type TrainerSample } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { ell } from "./test-samples.ts";

/** The same writing kept in units `k` times as large, with its guides: what a page at another zoom would keep if it kept screen pixels. */
const scaled = (s: TrainerSample, k: number, scale?: number): TrainerSample => ({
  ...s,
  strokes: s.strokes.map((st) => ({ ...st, samples: st.samples.map((q) => ({ ...q, x: q.x * k, y: q.y * k })) })),
  baseline: s.baseline * k,
  xHeight: s.xHeight * k,
  ...(scale !== undefined ? { scale } : {}),
});

describe("a sample's scale (the zoom it was written at)", () => {
  test("the fit puts each sample in em by its own x-height: the units and the zoom change nothing", () => {
    const a = [ell(1), ell(2), ell(3)];
    const b = a.map((s, i) => scaled(s, i + 1.5, i + 1.5));
    const fa = fitGlyph({ samples: a, points: 16 });
    const fb = fitGlyph({ samples: b, points: 16 });
    fa.glyph.paths[0]!.forEach((q, j) => {
      expect(fb.glyph.paths[0]![j]!.x).toBeCloseTo(q.x, 3);
      expect(fb.glyph.paths[0]![j]!.y).toBeCloseTo(q.y, 3);
    });
  });

  test("is kept with the progress, and a bad one is refused", () => {
    const s = step(createTrainer({ queue: ["l"] }), { type: "add", sample: { ...ell(4), scale: 2.5 } });
    const back = loadTrainer(saveTrainer(s));
    expect(entryOf(back).samples[0]!.scale).toBe(2.5);
    const plain = loadTrainer(saveTrainer(step(createTrainer({ queue: ["l"] }), { type: "add", sample: ell(5) })));
    expect("scale" in entryOf(plain).samples[0]!).toBe(false);
    const bad = JSON.parse(saveTrainer(s)) as { entries: { l: { samples: { scale: unknown }[] } } };
    bad.entries.l.samples[0]!.scale = -1;
    expect(() => loadTrainer(JSON.stringify(bad))).toThrow(/scale/);
  });
});
