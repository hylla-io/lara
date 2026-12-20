import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND, readSetting, write } from "handstil";
import { createTrainer } from "handstil/trainer";
import { adjust, applyTweaks, patch, sliderMove, sliders, undo } from "./hand-edit.ts";
import { addSamples, newWalk, walkTrainer, withSpacing } from "./hand-walk.ts";

const walk0 = newWalk({ handed: "right", allCaps: false });
const sample = (text: string) => ({ strokes: write(text, BUILTIN_HAND, { seed: 3, x: 10, y: 200, size: 100 }).strokes, baseline: 200, xHeight: 50 });
const trained = () => addSamples(walkTrainer(createTrainer()), [{ key: "a", sample: sample("a") }]);

describe("tweaks by words or by hand", () => {
  test("a tweak changes the hand, is kept in the record, and undoes exactly", () => {
    const s = trained();
    const e = applyTweaks(s, walk0, [{ glyph: "a", tweak: "wider", steps: 2 }, { glyph: null, tweak: "word-gap", steps: 1 }]);
    expect(e.state.hand.glyphs.a).not.toEqual(s.hand.glyphs.a);
    expect(readSetting(e.state.hand, "wordGap")).toBeCloseTo(readSetting(s.hand, "wordGap") + 0.04);
    expect(e.walk.patches.a).toEqual([{ adjust: { setting: "width", change: 1.16 } }]);
    expect(e.walk.handEdits).toEqual([{ setting: "wordGap", change: 0.04 }]);
    const back = undo(e.state, e.undo);
    expect(back.state.hand).toBe(s.hand);
    expect(back.walk).toBe(walk0);
  });

  test("a letter's change is honoured when the letter is fitted again", () => {
    const s = trained();
    const e = adjust(s, walk0, [{ glyph: "a", setting: "width", change: 1.5 }]);
    const again = addSamples(e.state, [{ key: "a", sample: sample("a") }], e.walk.patches);
    const width = (g: { paths: readonly (readonly { x: number }[])[] }): number => {
      const xs = g.paths.flat().map((q) => q.x);
      return Math.max(...xs) - Math.min(...xs);
    };
    const plain = addSamples(s, [{ key: "a", sample: sample("a") }]);
    expect(width(again.hand.glyphs.a![0]!) / width(plain.hand.glyphs.a![0]!)).toBeCloseTo(1.5, 1);
  });

  test("a hand change stays on top of the spacing the walk fits", () => {
    const s = trained();
    const spacing = Array.from({ length: 3 }, () => ({ letterGaps: [0.2, 0.2, 0.2], wordGaps: [0.6, 0.6, 0.6], bottoms: [], heights: [], slant: undefined }));
    const fitted = withSpacing(s, { ...walk0, spacing });
    const mine = withSpacing(s, { ...walk0, spacing, handEdits: [{ setting: "letterGap", change: 0.03 }] });
    expect(mine.hand.settings.letterGap).toBeCloseTo(fitted.hand.settings.letterGap + 0.03);
    // Fitting again gives the same: the change is an offset, not added twice.
    expect(withSpacing(mine, { ...walk0, spacing, handEdits: [{ setting: "letterGap", change: 0.03 }] }).hand.settings.letterGap).toBeCloseTo(mine.hand.settings.letterGap);
  });

  test("rubbing out part of a shape and drawing it again", () => {
    const s = trained();
    const first = s.hand.glyphs.a![0]!.paths[0]![0]!;
    const e = patch(s, walk0, "a", [{ x: first.x, y: first.y, r: 0.05 }], [[{ x: first.x, y: first.y - 0.02 }, { x: first.x + 0.05, y: first.y }]]);
    expect(e.state.hand.glyphs.a![0]!.paths.at(-1)).toEqual([{ x: first.x, y: first.y - 0.02 }, { x: first.x + 0.05, y: first.y }]);
    expect(e.walk.patches.a?.length).toBe(1);
    expect(undo(e.state, e.undo).state.hand).toBe(s.hand);
  });
});

describe("the plain sliders", () => {
  test("each move is the difference from where it stands, and they add up", () => {
    let w = walk0;
    let s = trained();
    for (const [which, v] of [["slant", 5], ["round", 0.2], ["size", 1.2], ["slant", 2], ["size", 0.9]] as const) {
      const e = adjust(s, w, sliderMove(w, "a", which, v));
      s = e.state;
      w = e.walk;
    }
    expect(sliders(w, "a")).toEqual({ slant: 2, round: 0.2, size: 0.9 });
    expect(sliderMove(w, "a", "slant", 2)).toEqual([]);
    expect(sliderMove(w, "a", "slant", 99)).toEqual([{ glyph: "a", setting: "slant", change: 13 }]);
  });
});
