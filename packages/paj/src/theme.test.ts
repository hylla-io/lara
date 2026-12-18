import { describe, expect, test } from "bun:test";
import {
  chalkTheme,
  contrastRatio,
  DEFAULT_THEMES,
  houseDark,
  houseLight,
  hueOf,
  paperTheme,
  stageTheme,
  theme,
  themeFor,
  themes,
  type ChromeTokens,
  type HueName,
  type HueRole,
  type Theme,
} from "./theme.ts";

const all: readonly Theme[] = [stageTheme, paperTheme, chalkTheme];
const hueNames: readonly HueName[] = ["blue", "teal", "amber", "violet", "rose", "green"];
const fmt = (n: number): string => n.toFixed(2);

test("the contrast formula gives the known WCAG values", () => {
  expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 9);
  expect(contrastRatio("#fff", "#ffffff")).toBeCloseTo(1, 9);
  // The classic borderline grey: just under 4.5 on white.
  expect(fmt(contrastRatio("#777777", "#ffffff"))).toBe("4.48");
  expect(Number.isNaN(contrastRatio("rgba(0,0,0,.5)", "#fff"))).toBe(true);
});

test("the reader's computed ratios for the stage, paper and chalk themes hold", () => {
  const table: Array<[Theme, Record<string, string>]> = [
    [stageTheme, { ink: "15.73", axis: "6.52", blue: "8.77", teal: "9.52", amber: "9.16", violet: "8.28", rose: "8.08", green: "10.24" }],
    [paperTheme, { ink: "16.52", axis: "5.27", blue: "6.15", teal: "5.43", amber: "4.99", violet: "6.17", rose: "6.15", green: "5.11" }],
    [chalkTheme, { ink: "15.85", axis: "7.12", blue: "7.75", teal: "9.87", amber: "9.86", violet: "8.31", rose: "7.58", green: "9.97" }],
  ];
  for (const [t, want] of table) {
    const got: Record<string, string> = { ink: fmt(contrastRatio(t.ink, t.background)), axis: fmt(contrastRatio(t.axis, t.background)) };
    for (const h of hueNames) got[h] = fmt(contrastRatio(t.hues[h], t.background));
    // Rounding may differ by one in the last place from the reader's tool.
    for (const k of Object.keys(want)) expect([t.name, k, Math.abs(Number(got[k]) - Number(want[k])) <= 0.011]).toEqual([t.name, k, true]);
  }
});

describe("every stage colour a person must see passes on its theme's stage", () => {
  for (const t of all) {
    test(t.name + ": strokes 3:1, text 4.5:1", () => {
      // Strokes: every hue, the axis and the accent are drawn as lines.
      const strokes: Array<[string, string]> = [["axis", t.axis], ["accent", t.accent], ...hueNames.map((h): [string, string] => [h, t.hues[h]])];
      for (const [k, c] of strokes) {
        const r = contrastRatio(c, t.background);
        expect([t.name, "stroke", k, r >= 3 ? "ok" : fmt(r)]).toEqual([t.name, "stroke", k, "ok"]);
      }
      // Text: ink and muted, and every hue, because scenes write labels in hues; on the stage and on a panel.
      const texts: Array<[string, string]> = [["ink", t.ink], ["muted", t.muted], ["accent", t.accent], ...hueNames.map((h): [string, string] => [h, t.hues[h]])];
      for (const ground of [t.background, t.surface]) {
        for (const [k, c] of texts) {
          const r = contrastRatio(c, ground);
          expect([t.name, "text", k, ground, r >= 4.5 ? "ok" : fmt(r)]).toEqual([t.name, "text", k, ground, "ok"]);
        }
      }
    });
  }
});

describe("the player chrome passes on its page and its card", () => {
  const chromes: Array<[string, ChromeTokens]> = all.map((t) => [t.name, t.chrome]);
  for (const [name, c] of chromes) {
    test(name, () => {
      for (const ground of [c.bg, c.surface]) {
        for (const k of ["ink", "ink2", "muted", "accent", "ok", "warn", "danger"] as const) {
          const r = contrastRatio(c[k], ground);
          expect([name, k, ground, r >= 4.5 ? "ok" : fmt(r)]).toEqual([name, k, ground, "ok"]);
        }
        const f = contrastRatio(c.focus, ground);
        expect([name, "focus", ground, f >= 3 ? "ok" : fmt(f)]).toEqual([name, "focus", ground, "ok"]);
      }
      const onAccent = contrastRatio(c.onAccent, c.accent);
      expect([name, "onAccent", onAccent >= 4.5 ? "ok" : fmt(onAccent)]).toEqual([name, "onAccent", "ok"]);
    });
  }
});

test("themes are plain data with the house tokens", () => {
  for (const t of all) expect(JSON.parse(JSON.stringify(t))).toEqual(t);
  expect(Object.keys(themes)).toEqual(["stage", "paper", "chalk"]);
  expect(houseLight).toMatchObject({ bg: "#faf9f6", surface: "#ffffff", ink: "#1b1a18", accent: "#2b55c9", ok: "#1d7a3c", warn: "#9a5b00", danger: "#b4233a" });
  expect(houseDark).toMatchObject({ bg: "#111214", surface: "#1a1b1e", ink: "#edebe6", accent: "#8fb0ff", ok: "#73d394", warn: "#f0bd5c", danger: "#ff8597" });
  expect(stageTheme.motion.ease).toEqual([0.2, 0.8, 0.2, 1]);
  expect(paperTheme.radii).toMatchObject({ card: 12, chip: 8, pill: 999 });
  // No web font anywhere: the stacks end in generic families.
  for (const t of all) for (const f of [t.type.heading, t.type.body, t.type.mono, t.type.math]) expect(/(serif|sans-serif|monospace)$/.test(f)).toBe(true);
});

test("theme(base, overrides) changes any colour and leaves the base alone", () => {
  const mine = theme(stageTheme, { name: "mine", background: "#000000", hues: { amber: "#ffcc00" }, roles: { highlight: "rose" }, chrome: { accent: "#ffffff" }, type: { size: { caption: 20 } } });
  expect(mine).toMatchObject({ name: "mine", background: "#000000", ink: stageTheme.ink });
  expect(mine.hues).toEqual({ ...stageTheme.hues, amber: "#ffcc00" });
  expect(hueOf(mine, "c")).toBe("#ffcc00");
  expect(hueOf(mine, "highlight")).toBe(stageTheme.hues.rose);
  expect(mine.chrome).toEqual({ ...stageTheme.chrome, accent: "#ffffff" });
  expect(mine.type.size).toEqual({ ...stageTheme.type.size, caption: 20 });
  expect(stageTheme.background).toBe("#111214");
  expect(stageTheme.hues.amber).toBe("#f2a463");
  expect(theme(paperTheme)).toEqual(paperTheme);
});

test("roles name hues, so one scene reads the same on every theme", () => {
  const cases: Array<[HueRole | "ink" | "axis", (t: Theme) => string]> = [
    ["a", (t) => t.hues.blue],
    ["b", (t) => t.hues.teal],
    ["highlight", (t) => t.hues.amber],
    ["good", (t) => t.hues.green],
    ["bad", (t) => t.hues.rose],
    ["ink", (t) => t.ink],
    ["axis", (t) => t.axis],
  ];
  for (const t of all) for (const [role, want] of cases) expect([t.name, role, hueOf(t, role)]).toEqual([t.name, role, want(t)]);
});

test("the default pair is paper by day and stage by night", () => {
  expect(themeFor(DEFAULT_THEMES, false)).toBe(paperTheme);
  expect(themeFor(DEFAULT_THEMES, true)).toBe(stageTheme);
});
