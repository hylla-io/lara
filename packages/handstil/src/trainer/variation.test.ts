import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "../builtin.ts";
import { HAND_FORMAT_VERSION } from "../form.ts";
import { createTrainer, entryOf, step, type TrainerAction, type TrainerState } from "./state.ts";
import { loadTrainer, saveTrainer } from "./store.ts";
import { ell } from "./test-samples.ts";
import { letterVariation, VARIATION_COUNT, variationRow } from "./view-model.ts";

const run = (s: TrainerState, ...actions: TrainerAction[]): TrainerState => actions.reduce(step, s);
const fitted = () => run(createTrainer({ queue: ["l", "o"] }), ...[1, 2, 3, 4].map((n): TrainerAction => ({ type: "add", sample: ell(n, { noise: 6 }) })));

describe("the per-letter panel", () => {
  test("starts from what fit measured, and the slider sets the fitted ideal", () => {
    const s = fitted();
    const before = letterVariation(s);
    expect(before.glyph).toBe(entryOf(s).fitted!);
    expect(before.kinds.find((k) => k.kind === "curvature")!.value).toBe(entryOf(s).fitted!.variation!.curvature!);
    const v = step(s, { type: "vary", kind: "all", value: 1.6 });
    expect(entryOf(v).fitted!.variation!.all).toBe(1.6);
    expect(letterVariation(v).all).toBe(1.6);
    expect(v.hand).toBe(s.hand);
  });

  test("after accept, and for a letter not trained yet, the hand's glyph changes", () => {
    const accepted = run(fitted(), { type: "accept" }, { type: "previous" }, { type: "vary", kind: "slant", value: 2 });
    expect(accepted.hand.glyphs.l![0]!.variation!.slant).toBe(2);
    const untrained = step(createTrainer({ queue: ["o"] }), { type: "vary", kind: "size", value: 0 });
    expect(untrained.hand.glyphs.o![0]!.variation!.size).toBe(0);
  });

  test("a value out of range is refused with a reason", () => {
    const s = fitted();
    const v = step(s, { type: "vary", kind: "all", value: 9 });
    expect(v.entries).toBe(s.entries);
    expect(v.notice).toMatch(/^Not done: a letter's variation is from 0 to 5/);
  });

  test("twelve fresh variations: different from each other, the same for the same seed, new after a new seed", () => {
    const s = fitted();
    const row = variationRow(s);
    expect(row.length).toBe(VARIATION_COUNT);
    expect(new Set(row.map((r) => JSON.stringify(r.written.strokes))).size).toBe(VARIATION_COUNT);
    expect(variationRow(s)).toEqual(row);
    expect(variationRow(step(s, { type: "newSeed" }))[0]!.written).not.toEqual(row[0]!.written);
    const still = variationRow(step(s, { type: "vary", kind: "all", value: 0 }));
    expect(new Set(still.map((r) => JSON.stringify(r.written.strokes.map((k) => k.samples.map((q) => [q.x, q.y]))))).size).toBeLessThan(VARIATION_COUNT);
  });

  test("a naturalness switch lands in the hand", () => {
    const s = step(createTrainer({ queue: ["l"] }), { type: "natural", feature: "drift", on: false });
    expect(s.hand.settings.natural.drift.on).toBe(false);
  });
});

describe("saved progress across versions", () => {
  test("a version 1 save loads, its glyph jitter read as multipliers over its own hand", () => {
    const s = fitted();
    const json = JSON.parse(saveTrainer(s));
    const { natural: _n, ...settings } = json.hand.settings;
    const { size: _a, slant: _b, baseline: _c, ...jitter } = settings.jitter;
    const { variation: _v, modes: _m, ...glyph } = json.entries.l.fitted;
    const v1 = {
      ...json,
      version: 1,
      hand: { ...json.hand, version: 1, settings: { ...settings, jitter: { ...jitter, starts: 0.02 } } },
      entries: { l: { ...json.entries.l, fitted: { ...glyph, jitter: { starts: 0.04 } } } },
    };
    const back = loadTrainer(JSON.stringify(v1));
    expect(back.version).toBe(2);
    expect(back.hand.version).toBe(HAND_FORMAT_VERSION);
    expect(entryOf(back).fitted!.variation).toEqual({ starts: 2 });
    expect(back.hand.glyphs.o).toEqual(BUILTIN_HAND.glyphs.o!);
  });
});
