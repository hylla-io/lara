import { describe, expect, test } from "bun:test";
import { ADJUSTABLE_SETTINGS, checkAdjustments, GLYPH_CHANGES, SETTINGS } from "./adjust.ts";
import { BUILTIN_HAND } from "./builtin.ts";

describe("the list of adjustable settings", () => {
  test("names every hand setting and every glyph change once in its scope", () => {
    const names = ADJUSTABLE_SETTINGS.map((a) => a.name);
    expect(new Set(ADJUSTABLE_SETTINGS.map((a) => `${a.scope}:${a.name}`)).size).toBe(names.length);
    // "slant" is both: the hand's lean without a glyph, one letter's lean with one.
    expect(ADJUSTABLE_SETTINGS.filter((a) => a.name === "slant").map((a) => a.scope)).toEqual(["hand", "glyph"]);
    expect(names.sort()).toEqual([...SETTINGS.map((s) => s.id), ...Object.keys(GLYPH_CHANGES)].sort());
    expect(names).toContain("jitter.slant");
    expect(names).toContain("natural.drift");
    expect(names).toContain("variation.baseline");
  });

  test("each has one plain line of description and a range with min below max", () => {
    for (const a of ADJUSTABLE_SETTINGS) {
      expect(a.description.length).toBeGreaterThan(10);
      expect(a.description).not.toContain("\n");
      expect(a.change.min).toBeLessThan(a.change.max);
      expect(a.value === undefined).toBe(a.scope === "glyph");
    }
  });

  test("the change range is the one applyAdjustments checks: its ends pass the size check, beyond them fails", () => {
    const sizeProblem = /at most|must be between .* \(|a factor cannot be 0/;
    for (const a of ADJUSTABLE_SETTINGS) {
      const glyph = a.scope === "glyph" ? { glyph: "y" } : {};
      for (const change of [a.change.min, a.change.max]) {
        const problems = checkAdjustments(BUILTIN_HAND, [{ ...glyph, setting: a.name, change }]);
        for (const p of problems) expect(p.problem).not.toMatch(sizeProblem);
      }
      const over = a.change.max + Math.max(0.01, Math.abs(a.change.max) * 0.01);
      expect(checkAdjustments(BUILTIN_HAND, [{ ...glyph, setting: a.name, change: over }])).toHaveLength(1);
    }
  });
});
