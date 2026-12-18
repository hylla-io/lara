import { describe, expect, test } from "bun:test";
import { BUILTIN_HAND } from "./builtin.ts";
import { HandError } from "./form.ts";
import { handFromJson, handToJson, validateHand, validateTool } from "./validate.ts";

describe("hand JSON", () => {
  test("the built-in hand survives a round trip unchanged", () => {
    expect(handFromJson(handToJson(BUILTIN_HAND))).toEqual(BUILTIN_HAND);
  });
  test("a hand with its own tools round-trips", () => {
    const hand = { ...BUILTIN_HAND, tools: { mine: { ...validateTool({ kind: "pencil", width: 0.05, handAngle: 40, azimuth: 10, pressure: 0.6, inkLevel: 1, leadSharpness: 0.2, color: "#333" }) } } };
    expect(handFromJson(handToJson(hand)).tools).toEqual(hand.tools);
  });
  test.each([
    ["not json", "{", "hand"],
    ["an unknown version", JSON.stringify({ ...BUILTIN_HAND, version: 3 }), "version"],
    ["another format", JSON.stringify({ ...BUILTIN_HAND, format: "x" }), "format"],
    ["bad pressure", JSON.stringify({ ...BUILTIN_HAND, glyphs: { a: [{ advance: 0.5, paths: [[{ x: 0, y: 0, p: 2 }]] }] } }), "glyphs.a[0].paths[0][0].p"],
    ["no variants", JSON.stringify({ ...BUILTIN_HAND, glyphs: { a: [] } }), "glyphs.a"],
    ["bad slant", JSON.stringify({ ...BUILTIN_HAND, settings: { ...BUILTIN_HAND.settings, slant: 90 } }), "settings.slant"],
    ["missing jitter", JSON.stringify({ ...BUILTIN_HAND, settings: { ...BUILTIN_HAND.settings, jitter: { starts: 0 } } }), "settings.jitter.ends"],
  ])("%s is refused at its field", (_name, text, path) => {
    try {
      handFromJson(text);
      throw new Error("accepted");
    } catch (e) {
      expect(e).toBeInstanceOf(HandError);
      expect((e as HandError).path).toBe(path);
    }
  });
  test("too many points in one path is refused", () => {
    const pts = Array.from({ length: 2001 }, () => ({ x: 0, y: 0 }));
    expect(() => validateHand({ ...BUILTIN_HAND, glyphs: { a: [{ advance: 1, paths: [pts] }] } })).toThrow(HandError);
  });
});
