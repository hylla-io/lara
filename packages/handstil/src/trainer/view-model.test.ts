import { expect, test } from "bun:test";
import { DEFAULT_METRICS } from "../form.ts";
import { createTrainer, step } from "./state.ts";
import { ell } from "./test-samples.ts";
import { compareView, guideLines, previewFrame, sampleThumb, valueText, variationRowLabel, viewOf } from "./view-model.ts";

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

test("a slider's value text reads the same as the number beside it, with its unit", () => {
  expect(valueText(6, "degrees")).toBe("6 degrees");
  expect(valueText(1, "degrees")).toBe("1 degree");
  expect(valueText(0.04, "share")).toBe("4%");
  expect(valueText(0.6, "0 to 1")).toBe("0.6 of 1");
  expect(valueText(1.25, "times")).toBe("1.25 times");
  expect(valueText(0.0151, "em")).toBe("0.015 em");
  expect(valueText(-0, "em")).toBe("0 em");
});

test("the row of variations has one name, not one per picture", () => {
  expect(variationRowLabel("a", 12, 1.5)).toBe("12 fresh writings of a, varying at 1.5 times the hand's variation");
});

test("the preview redraw stops at once under reduced motion, else runs to its end", () => {
  const o = { total: 1500, pace: 8 };
  expect(previewFrame(0, { ...o, reduced: true })).toEqual({ limitMs: undefined, done: true });
  expect(previewFrame(700, { ...o, reduced: true })).toEqual({ limitMs: undefined, done: true });
  expect(previewFrame(100, { ...o, reduced: false })).toEqual({ limitMs: 800, done: false });
  expect(previewFrame(1500, { ...o, reduced: false })).toEqual({ limitMs: undefined, done: true });
});
