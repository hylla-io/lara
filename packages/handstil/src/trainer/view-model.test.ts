import { expect, test } from "bun:test";
import { DEFAULT_METRICS } from "../form.ts";
import { createTrainer, step } from "./state.ts";
import { ell } from "./test-samples.ts";
import { compareView, guideLines, sampleThumb, viewOf } from "./view-model.ts";

test("guide lines put the x-height and cap height above the baseline in em", () => {
  const g = guideLines(DEFAULT_METRICS, 100);
  expect(g.baseline).toBeCloseTo(72, 9);
  expect(g.baseline - g.xLine).toBeCloseTo(30, 9);
  expect(g.baseline - g.capLine).toBeCloseTo(42, 9);
});

test("the view says where the person is and what is possible", () => {
  let s = createTrainer({ queue: ["l", "i"] });
  expect(viewOf(s)).toMatchObject({ char: "l", position: 1, total: 2, need: 3, canAccept: false, canBlend: false, pending: null });
  for (const n of [1, 2, 3]) s = step(s, { type: "add", sample: ell(n) });
  const v = viewOf(s);
  expect(v).toMatchObject({ samples: 3, need: 0, status: "ideal fitted", canAccept: true, canBlend: true });
  expect(v.progress).toBe("Character 1 of 2: l, ideal fitted. 0 accepted.");
  const c = compareView(s);
  expect(c.samples.length).toBe(3);
  expect(c.ideal[0]).toMatch(/^M[-0-9.]+ [-0-9.]+L/);
  expect(sampleThumb(ell(1)).paths.length).toBe(1);
});
