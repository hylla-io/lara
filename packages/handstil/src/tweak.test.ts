import { describe, expect, test } from "bun:test";
import { applyAdjustments, readSetting } from "./adjust.ts";
import { BUILTIN_HAND } from "./builtin.ts";
import type { Glyph } from "./form.ts";
import { checkTweaks, GLYPH_TWEAKS, HAND_TWEAKS, patchGlyph, type Tweak, tweakAdjustments, tweakWords, TWEAK_SCHEMA } from "./tweak.ts";

const hand = BUILTIN_HAND;
/** Equal up to float rounding, and a variation of "as the hand" (all: 1), which is the same as none. */
const near = (v: unknown): unknown =>
  JSON.parse(JSON.stringify(v, (k, x: unknown) => (typeof x === "number" ? Math.round(x * 1e6) / 1e6 : k === "variation" && JSON.stringify(x) === '{"all":1}' ? undefined : x)));

describe("tweaks", () => {
  test("words for the person", () => {
    expect(tweakWords({ glyph: "a", tweak: "rounder", steps: -1 })).toBe("a: flatter");
    expect(tweakWords({ glyph: null, tweak: "word-gap", steps: 2 })).toBe("more space between words, more");
  });

  test("the check names every problem, and passes a good list", () => {
    expect(checkTweaks(hand, [{ glyph: "a", tweak: "rounder", steps: 1 }, { glyph: null, tweak: "word-gap", steps: 2 }])).toEqual([]);
    expect(checkTweaks(hand, [{ glyph: "a", tweak: "bolder", steps: 1 }])[0]).toContain("tweak must be one of");
    expect(checkTweaks(hand, [{ glyph: "a", tweak: "wider", steps: 0 }])[0]).toContain("steps");
    expect(checkTweaks(hand, [{ glyph: "a", tweak: "wider", steps: 1.5 }])[0]).toContain("steps");
    expect(checkTweaks(hand, [{ glyph: "a", tweak: "word-gap", steps: 1 }])[0]).toContain("glyph null");
    expect(checkTweaks(hand, [{ glyph: null, tweak: "wider", steps: 1 }])[0]).toContain("needs the letter");
    expect(checkTweaks(hand, [{ glyph: "€€", tweak: "wider", steps: 1 }])[0]).toContain("no letter");
    expect(checkTweaks(hand, Array.from({ length: 9 }, () => ({ glyph: null, tweak: "size", steps: 1 })))).toEqual(["at most 8 tweaks"]);
    expect(checkTweaks(hand, "no")).toEqual(["tweaks must be a list"]);
  });

  test("the schema allows only the vocabulary and small steps", () => {
    const item = TWEAK_SCHEMA.properties.tweaks.items.properties;
    expect(item.tweak.enum).toContain("rounder");
    expect(item.steps.maximum).toBe(3);
    expect(TWEAK_SCHEMA.properties.tweaks.maxItems).toBe(8);
  });

  test("every tweak applies, and its undo gives the hand back exactly", () => {
    const tweaks: Tweak[] = [
      ...GLYPH_TWEAKS.map((t) => ({ glyph: "g", tweak: t, steps: 2 })),
      ...HAND_TWEAKS.map((t) => ({ glyph: null, tweak: t, steps: -1 })),
    ];
    for (const t of tweaks) {
      const adj = tweakAdjustments(hand, [t]);
      const done = applyAdjustments(hand, adj);
      expect(done.hand).not.toEqual(hand);
      // Up to float rounding in the inverse of a scale.
      expect(near(applyAdjustments(done.hand, done.undo).hand)).toEqual(near(hand));
    }
  });

  test("a hand setting moves only as far as its range", () => {
    const at = { ...hand, settings: { ...hand.settings, letterGap: 0.39 } };
    const adj = tweakAdjustments(at, [{ glyph: null, tweak: "letter-gap", steps: 3 }]);
    expect(readSetting(applyAdjustments(at, adj).hand, "letterGap")).toBe(0.4);
    const top = { ...hand, settings: { ...hand.settings, letterGap: 0.4 } };
    expect(tweakAdjustments(top, [{ glyph: null, tweak: "letter-gap", steps: 1 }])).toEqual([]);
  });

  test("a bad list throws", () => {
    expect(() => tweakAdjustments(hand, [{ glyph: null, tweak: "wider", steps: 1 }])).toThrow("needs the letter");
  });
});

describe("patchGlyph", () => {
  const line: Glyph = { paths: [[{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 0.2, y: 0 }, { x: 0.3, y: 0 }, { x: 0.4, y: 0 }]], advance: 0.5, entry: { x: 0, y: 0 }, exit: { x: 0.4, y: 0 }, modes: [{ sd: 0.1, paths: [[0, 1, 2, 3, 4].map(() => ({ x: 0, y: 0 }))] }] };

  test("a spot rubbed out of the middle cuts the path in two; the redrawn part is added", () => {
    const g = patchGlyph(line, [{ x: 0.2, y: 0, r: 0.05 }], [[{ x: 0.1, y: 0 }, { x: 0.2, y: -0.1 }, { x: 0.3, y: 0 }]]);
    expect(g.paths.length).toBe(3);
    expect(g.paths[0]).toEqual([{ x: 0, y: 0 }, { x: 0.1, y: 0 }]);
    expect(g.paths[1]).toEqual([{ x: 0.3, y: 0 }, { x: 0.4, y: 0 }]);
    expect(g.modes).toBeUndefined();
    expect(g.exit).toEqual({ x: 0.3, y: 0 });
  });

  test("rubbing out everything with nothing drawn is refused", () => {
    expect(() => patchGlyph(line, [{ x: 0.2, y: 0, r: 1 }], [])).toThrow("nothing is left");
  });
});
