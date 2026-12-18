/** Writing with the naturalness features and per-letter variation: each one switches, and the same seed is the same writing. */
import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { fitGlyph } from "./fit.ts";
import { DEFAULT_SETTINGS, type Glyph, type Hand, NATURAL_FEATURES } from "./form.ts";
import { ell } from "./trainer/test-samples.ts";
import { handFromJson, handToJson } from "./validate.ts";
import { type SettingsOverride, write } from "./write.ts";

const fitted = fitGlyph({ samples: Array.from({ length: 8 }, (_, i) => ell(i + 1, { noise: 8, lean: 4 + (i % 4) * 2 })), points: 24 }).glyph;
const hand: Hand = { ...BUILTIN_HAND, glyphs: { ...BUILTIN_HAND.glyphs, l: [fitted] } };
const text = "hello little lull\nall ill";
const off = Object.fromEntries(NATURAL_FEATURES.map((k) => [k, { on: false }])) as NonNullable<SettingsOverride["natural"]>;

const xy = (w: ReturnType<typeof write>) => w.strokes.map((s) => s.samples.map((q) => [q.x, q.y]));

describe("the same seed", () => {
  test("writes the same, bit for bit, with every feature on, and after a save and load", () => {
    expect(fitted.modes?.length ?? 0).toBeGreaterThan(0);
    const a = write(text, hand, { seed: 42, settings: { joined: true } });
    expect(write(text, hand, { seed: 42, settings: { joined: true } })).toEqual(a);
    expect(write(text, handFromJson(handToJson(hand)), { seed: 42, settings: { joined: true } })).toEqual(a);
    expect(write(text, hand, { seed: 43, settings: { joined: true } })).not.toEqual(a);
  });
});

describe("each feature switches", () => {
  test.each(NATURAL_FEATURES.map((f) => [f]))("%s on and off writes differently, and off is amount 0", (feature) => {
    const opts = { seed: 5 };
    const on = write(text, hand, opts);
    const without = write(text, hand, { ...opts, settings: { natural: { [feature]: { on: false } } } });
    const zero = write(text, hand, { ...opts, settings: { natural: { [feature]: { amount: 0 } } } });
    expect(without).not.toEqual(on);
    expect(zero).toEqual(without);
  });

  test("speed moves timing and pressure but not the ink's path", () => {
    const a = write("lull", hand, { seed: 3 });
    const b = write("lull", hand, { seed: 3, settings: { natural: { speed: { on: false } } } });
    expect(xy(a)).toEqual(xy(b));
    expect(a.strokes[0]!.samples.map((q) => q.t)).not.toEqual(b.strokes[0]!.samples.map((q) => q.t));
    for (const s of a.strokes) for (let i = 1; i < s.samples.length; i++) expect(s.samples[i]!.t).toBeGreaterThanOrEqual(s.samples[i - 1]!.t);
  });

  test("speed keeps the hand's mean pace", () => {
    const a = write("l", hand, { seed: 3, settings: { natural: off } });
    const b = write("l", hand, { seed: 3, settings: { natural: { ...off, speed: { on: true, amount: 1 } } } });
    const ratio = a.strokes[0]!.samples.at(-1)!.t / b.strokes[0]!.samples.at(-1)!.t;
    expect(ratio).toBeGreaterThan(0.5);
    expect(ratio).toBeLessThan(2);
  });

  test("with all jitter off, only context moves letters, and only between them", () => {
    const still = { jitterScale: 0, slant: 0 };
    const a = write("l", hand, { seed: 1, settings: still });
    const b = write("l", hand, { seed: 1, settings: { ...still, natural: off } });
    expect(xy(a)).toEqual(xy(b));
  });
});

describe("variation per letter", () => {
  const plain: Glyph = BUILTIN_HAND.glyphs.o![0]!;
  const withVar = (variation: Glyph["variation"]): Hand => ({ ...BUILTIN_HAND, glyphs: { ...BUILTIN_HAND.glyphs, o: [{ ...plain, ...(variation ? { variation } : {}) }] } });
  const spread = (h: Hand): number => {
    const firsts = Array.from({ length: 16 }, (_, s) => write("o", h, { seed: s, settings: { baselineWander: 0 } }).strokes[0]!.samples[0]!);
    const mx = firsts.reduce((a, q) => a + q.x, 0) / firsts.length;
    const my = firsts.reduce((a, q) => a + q.y, 0) / firsts.length;
    return Math.sqrt(firsts.reduce((a, q) => a + (q.x - mx) ** 2 + (q.y - my) ** 2, 0) / firsts.length);
  };

  test("a letter set to 0 is the same every time; one set higher varies more", () => {
    expect(spread(withVar({ all: 0 }))).toBeLessThan(1e-9);
    expect(spread(withVar({ all: 2 }))).toBeGreaterThan(spread(withVar(undefined)) * 1.5);
  });

  test("each kind has its own amount", () => {
    const seeds = [1, 2, 3, 4];
    const opts = (seed: number) => ({ seed, settings: { natural: off } });
    const base = seeds.map((s) => xy(write("o", withVar({ slant: 0, size: 0, baseline: 0 }), opts(s))));
    for (const kind of ["slant", "size", "baseline"] as const) {
      const moved = seeds.map((s) => xy(write("o", withVar({ slant: 0, size: 0, baseline: 0, [kind]: 3 }), opts(s))));
      expect(moved).not.toEqual(base);
    }
  });

  test("the new hand-wide amounts have defaults", () => {
    expect(DEFAULT_SETTINGS.jitter).toMatchObject({ size: 0.03, slant: 1.5, baseline: 0.01 });
  });
});
