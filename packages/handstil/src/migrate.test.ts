import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { DEFAULT_SETTINGS, HAND_FORMAT_VERSION } from "./form.ts";
import { handFromJson } from "./validate.ts";
import { write } from "./write.ts";

/** The built-in hand as a version 1 file wrote it: no naturalness, no size, slant or baseline jitter, jitter in em on a glyph. */
function v1Hand(): Record<string, unknown> {
  const { natural: _n, ...settings } = BUILTIN_HAND.settings;
  const { size: _s, slant: _sl, baseline: _b, ...jitter } = settings.jitter;
  const l = { ...BUILTIN_HAND.glyphs.l![0]!, jitter: { starts: 0.03, ends: 0.0075, curvature: 0 } };
  return { ...BUILTIN_HAND, version: 1, settings: { ...settings, jitter }, glyphs: { ...BUILTIN_HAND.glyphs, l: [l] } };
}

describe("an old Hand file", () => {
  test("loads as the current version, with defaults for what it lacks", () => {
    const hand = handFromJson(JSON.stringify(v1Hand()));
    expect(hand.version).toBe(HAND_FORMAT_VERSION);
    expect(hand.settings.natural).toEqual(DEFAULT_SETTINGS.natural);
    expect(hand.settings.jitter).toMatchObject({ size: 0.03, slant: 1.5, baseline: 0.01, starts: 0.015 });
  });

  test("its measured jitter becomes multipliers over the hand's", () => {
    const l = handFromJson(JSON.stringify(v1Hand())).glyphs.l![0]!;
    expect(l.variation).toEqual({ starts: 2, ends: 0.5, curvature: 0 });
    expect("jitter" in l).toBe(false);
  });

  test("writes, and the same seed writes the same", () => {
    const hand = handFromJson(JSON.stringify(v1Hand()));
    expect(write("lol", hand, { seed: 4 })).toEqual(write("lol", handFromJson(JSON.stringify(v1Hand())), { seed: 4 }));
  });

  test("a version 1 file with a bad field is still refused at that field", () => {
    const bad = v1Hand();
    expect(() => handFromJson(JSON.stringify({ ...bad, settings: { ...(bad.settings as object), slant: 90 } }))).toThrow(/settings\.slant/);
  });
});
