import { describe, expect, test } from "bun:test";
import { applyAdjustments, checkAdjustments, readSetting, SETTINGS, setSetting } from "./adjust.ts";
import { BUILTIN_HAND } from "./builtin.ts";
import { describeHand } from "./describe.ts";
import { HandError } from "./form.ts";
import { write } from "./write.ts";

const depth = (key: string, hand = BUILTIN_HAND) => describeHand(hand, { glyphs: [key] }).glyphs[0]!.depth;

describe("applyAdjustments", () => {
  test("makes the tail of y longer by a factor, and its inverse takes it back", () => {
    const r = applyAdjustments(BUILTIN_HAND, [{ glyph: "y", setting: "tail", change: 1.25 }]);
    expect(depth("y", r.hand)).toBeCloseTo(depth("y") * 1.25, 2);
    expect(r.hand.glyphs.a).toBe(BUILTIN_HAND.glyphs.a);
    expect(r.undo).toEqual([{ glyph: "y", setting: "tail", change: 0.8 }]);
    const back = applyAdjustments(r.hand, r.undo).hand;
    back.glyphs.y![0]!.paths.flat().forEach((q, i) => {
      const o = BUILTIN_HAND.glyphs.y![0]!.paths.flat()[i]!;
      expect(q.x).toBeCloseTo(o.x, 9);
      expect(q.y).toBeCloseTo(o.y, 9);
    });
  });

  test("reduces slant by degrees and widens the letter gap; undo runs in reverse order", () => {
    const r = applyAdjustments(BUILTIN_HAND, [
      { setting: "slant", change: -3 },
      { setting: "letterGap", change: 0.02 },
    ]);
    expect(r.hand.settings.slant).toBe(3);
    expect(r.hand.settings.letterGap).toBeCloseTo(0.06, 9);
    expect(r.undo.map((a) => a.setting)).toEqual(["letterGap", "slant"]);
    const back = applyAdjustments(r.hand, r.undo).hand;
    expect(back.settings.slant).toBe(6);
    expect(back.settings.letterGap).toBeCloseTo(0.04, 9);
  });

  test("glyph slant, width, raise and spread change every variant and invert", () => {
    const list = [
      { glyph: "α", setting: "slant", change: 5 },
      { glyph: "α", setting: "width", change: 1.1 },
      { glyph: "α", setting: "raise", change: 0.02 },
      { glyph: "α", setting: "spread", change: 2 },
    ];
    const r = applyAdjustments(BUILTIN_HAND, list);
    expect(r.hand.glyphs.alpha![0]!.advance).toBeCloseTo(BUILTIN_HAND.glyphs.alpha![0]!.advance * 1.1, 9);
    expect(r.hand.glyphs.alpha![0]!.jitter?.starts).toBeCloseTo(BUILTIN_HAND.settings.jitter.starts * 2, 9);
    const back = applyAdjustments(r.hand, r.undo).hand.glyphs.alpha![0]!;
    back.paths.flat().forEach((q, i) => {
      const o = BUILTIN_HAND.glyphs.alpha![0]!.paths.flat()[i]!;
      expect(q.x).toBeCloseTo(o.x, 9);
      expect(q.y).toBeCloseTo(o.y, 9);
    });
  });

  test("refuses a change that is too big, unknown, out of range or without effect, applying none of the list", () => {
    const bad = (list: Parameters<typeof applyAdjustments>[1], match: RegExp) => {
      expect(() => applyAdjustments(BUILTIN_HAND, list)).toThrow(match);
      expect(() => applyAdjustments(BUILTIN_HAND, list)).toThrow(HandError);
    };
    bad([{ setting: "slant", change: -40 }], /adjustments\[0\]\.slant.*at most 10/);
    bad([{ setting: "slant", change: 1 }, { setting: "colour", change: 1 }], /adjustments\[1\].*no hand setting/);
    bad([{ glyph: "y", setting: "tail", change: 3 }], /between 0.5 and 2/);
    bad([{ glyph: "a", setting: "tail", change: 1.2 }], /no ink below the baseline/);
    bad([{ glyph: "ü", setting: "width", change: 1.2 }], /no glyph/);
    bad([{ setting: "baselineWander", change: -0.03 }], /between 0 and 0.1/);
    bad([{ setting: "slant", change: Number.NaN }], /finite/);
  });

  test("checkAdjustments lists every problem without throwing", () => {
    const problems = checkAdjustments(BUILTIN_HAND, [
      { setting: "slant", change: 2 },
      { glyph: "a", setting: "tail", change: 1.2 },
      { setting: "wordGap", change: 9 },
    ]);
    expect(problems.map((p) => p.index)).toEqual([1, 2]);
  });

  test("the hand given is not changed", () => {
    const copy = structuredClone(BUILTIN_HAND);
    applyAdjustments(BUILTIN_HAND, [{ glyph: "y", setting: "tail", change: 1.5 }, { setting: "tool.pressure", change: 0.2 }]);
    expect(BUILTIN_HAND).toEqual(copy);
  });
});

describe("settings", () => {
  test("every setting reads, and setting it to its own value keeps the writing", () => {
    for (const s of SETTINGS) {
      const v = readSetting(BUILTIN_HAND, s.id);
      expect(v).toBeGreaterThanOrEqual(s.min);
      expect(v).toBeLessThanOrEqual(s.max);
      const h = setSetting(BUILTIN_HAND, s.id, v);
      expect(write("ay=2", h, { seed: 4 })).toEqual(write("ay=2", BUILTIN_HAND, { seed: 4 }));
    }
  });

  test("a tool setting copies the preset into the hand and changes the writing", () => {
    const h = setSetting(BUILTIN_HAND, "tool.inkLevel", 0.2);
    expect(h.tools?.pen?.inkLevel).toBe(0.2);
    expect(write("a", h, { seed: 1 }).strokes[0]!.meta.baseWidth).toBeLessThan(write("a", BUILTIN_HAND, { seed: 1 }).strokes[0]!.meta.baseWidth);
  });
});

describe("describeHand", () => {
  test("a compact summary: settings, tool and per-glyph numbers", () => {
    const d = describeHand(BUILTIN_HAND);
    expect(d.tool).toBe("pen");
    expect(d.settings.slant).toBe(6);
    const y = d.glyphs.find((g) => g.key === "y")!;
    expect(y).toMatchObject({ strokes: 2, fromBuiltin: 0, spread: 0 });
    expect(y.depth).toBeCloseTo(0.26, 3);
    expect(d.adjustable.glyph).toContain("tail");
    expect(JSON.stringify(d).length).toBeLessThan(20000);
  });

  test("an adjusted glyph reads as farther from the built-in form", () => {
    const h = applyAdjustments(BUILTIN_HAND, [{ glyph: "y", setting: "tail", change: 1.5 }]).hand;
    expect(describeHand(h, { glyphs: ["y"] }).glyphs[0]!.fromBuiltin!).toBeGreaterThan(0.01);
  });
});
