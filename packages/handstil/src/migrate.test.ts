import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { DEFAULT_SETTINGS, type Hand, HAND_FORMAT_VERSION, NATURAL_FEATURES } from "./form.ts";
import { handFromJson, handToJson } from "./validate.ts";
import { write } from "./write.ts";

/** A version 1 Hand file written out by hand in that version's form, not derived from the current one. */
const V1_FILE = await Bun.file(`${import.meta.dir}/test-data/hand-v1.json`).text();

/** The file's text with its settings changed, still in the version 1 form. */
function v1With(settings: Record<string, unknown>): string {
  const raw = JSON.parse(V1_FILE) as { settings: Record<string, unknown> };
  return JSON.stringify({ ...raw, settings: { ...raw.settings, ...settings } });
}

/** The hand with every naturalness strength at 0, which is how version 1 wrote. */
function strengthsZero(hand: Hand): Hand {
  const natural = { ...hand.settings.natural };
  for (const k of NATURAL_FEATURES) natural[k] = { on: true, amount: 0 };
  return { ...hand, settings: { ...hand.settings, natural } };
}

describe("a version 1 Hand file", () => {
  test("the fixture is in the version 1 form", () => {
    const raw = JSON.parse(V1_FILE) as { version: number; settings: Record<string, unknown> & { jitter: object } };
    expect(raw.version).toBe(1);
    expect("natural" in raw.settings).toBe(false);
    expect(Object.keys(raw.settings.jitter).sort()).toEqual(["curvature", "ends", "gaps", "pressure", "starts", "width"]);
  });

  test("loads as the current version and keeps every field it had", () => {
    const hand = handFromJson(V1_FILE);
    expect(hand.version).toBe(HAND_FORMAT_VERSION);
    expect(hand.name).toBe("Old notebook hand");
    expect(hand.settings).toMatchObject({ slant: 8, size: 40, tool: "pencil", liftMs: 120 });
    expect(hand.settings.jitter).toMatchObject({ starts: 0.02, ends: 0.01, curvature: 0.01, width: 0.05, gaps: 0.02, pressure: 0.1 });
    expect(hand.glyphs.i).toHaveLength(2);
    expect(hand.glyphs.i![1]!.paths[0]![1]!.c).toBe(true);
    expect(hand.tools?.pencil?.leadSharpness).toBe(0.6);
  });

  test("keeps the naturalness features off, at their default strengths", () => {
    const natural = handFromJson(V1_FILE).settings.natural;
    for (const k of NATURAL_FEATURES) expect(natural[k]).toEqual({ on: false, amount: DEFAULT_SETTINGS.natural[k].amount });
  });

  test("gets no size, slant or baseline jitter, which version 1 did not have", () => {
    expect(handFromJson(V1_FILE).settings.jitter).toMatchObject({ size: 0, slant: 0, baseline: 0 });
  });

  test("writes as with every new feature at strength 0", () => {
    const hand = handFromJson(V1_FILE);
    expect(write("lilo oil", hand, { seed: 7 })).toEqual(write("lilo oil", strengthsZero(hand), { seed: 7 }));
  });

  test("a file that names naturalness or the new jitter keeps what it says", () => {
    const natural = { ...DEFAULT_SETTINGS.natural, drift: { on: true, amount: 0.3 } };
    const jitter = { starts: 0.02, ends: 0.01, curvature: 0.01, width: 0.05, gaps: 0.02, pressure: 0.1, slant: 2 };
    const hand = handFromJson(v1With({ natural, jitter }));
    expect(hand.settings.natural.drift).toEqual({ on: true, amount: 0.3 });
    expect(hand.settings.natural.speed.on).toBe(true);
    expect(hand.settings.jitter).toMatchObject({ slant: 2, size: 0, baseline: 0 });
  });

  test("its measured jitter becomes multipliers over the hand's", () => {
    const l = handFromJson(V1_FILE).glyphs.l![0]!;
    expect(l.variation).toEqual({ starts: 2, ends: 0.5, curvature: 0 });
    expect("jitter" in l).toBe(false);
    expect(handFromJson(V1_FILE).glyphs.o![0]!.variation).toBeUndefined();
  });

  test("the same seed writes the same, and a save and load changes nothing", () => {
    const hand = handFromJson(V1_FILE);
    const again = handFromJson(handToJson(hand));
    expect(again).toEqual(hand);
    expect(write("lol", again, { seed: 4 })).toEqual(write("lol", handFromJson(V1_FILE), { seed: 4 }));
  });

  test("a bad field is still refused at that field", () => {
    expect(() => handFromJson(v1With({ slant: 90 }))).toThrow(/settings\.slant/);
  });

  test("the built-in hand, a version 2 hand, keeps its features on", () => {
    const hand = handFromJson(handToJson(BUILTIN_HAND));
    for (const k of NATURAL_FEATURES) expect(hand.settings.natural[k].on).toBe(BUILTIN_HAND.settings.natural[k].on);
  });
});
