import { describe, expect, test } from "bun:test";
import { contrast, PAPER_COLOURS, parseRgb } from "./paper.ts";
import { RULE_BAND, ruleColour } from "./paper-rule.ts";

const ratio = (a: string, b: string): number => contrast(parseRgb(a)!, parseRgb(b)!);

describe("ruleColour", () => {
  // The six papers, and the app's own paper in light and dark (lara.css --paper).
  const papers = [...PAPER_COLOURS.flatMap((c) => (c.bg === null ? [] : [c.bg])), "#fbfaf7", "#16171a"];
  for (const p of papers) {
    test("calm but seen on " + p, () => {
      const r = ratio(ruleColour(p), p);
      expect(r).toBeGreaterThanOrEqual(RULE_BAND.min);
      expect(r).toBeLessThanOrEqual(RULE_BAND.max);
      // Near the aim, not just inside the band.
      expect(Math.abs(r - 1.5)).toBeLessThan(0.08);
    });
  }
  test("darker than a light paper, lighter than a dark one", () => {
    const lum = (h: string) => parseRgb(h)!.reduce((a, b) => a + b, 0);
    expect(lum(ruleColour("#ffffff"))).toBeLessThan(lum("#ffffff"));
    expect(lum(ruleColour("#000000"))).toBeGreaterThan(0);
  });
  test("reads rgb() as the computed style gives it", () => {
    expect(ruleColour("rgb(246, 239, 220)")).toBe(ruleColour("#f6efdc"));
  });
  test("a colour that does not read gets a middle grey", () => {
    expect(ruleColour("var(--paper)")).toBe("#8a8a8a");
  });
  test("a solid colour, as #rrggbb", () => {
    expect(ruleColour("#26282e")).toMatch(/^#[0-9a-f]{6}$/u);
  });
});
