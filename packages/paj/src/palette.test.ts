import { expect, test } from "bun:test";
import { asPalette, manim, palettes, paper } from "./palette.ts";
import { chalkTheme, paperTheme, stageTheme, theme, type Theme } from "./theme.ts";

test("the old palette names are the new themes, so old callers still build and draw", () => {
  // A palette is the theme object itself, seen through the wider old type.
  expect<Theme>(manim).toBe(stageTheme);
  expect<Theme>(paper).toBe(paperTheme);
  expect<Record<string, Theme>>(palettes).toEqual({ manim: stageTheme, paper: paperTheme });
});

test("the old colour fields read the theme's hues, and stay out of copies and JSON", () => {
  expect([manim.blue, manim.teal, manim.green, manim.yellow, manim.gold, manim.red, manim.purple]).toEqual([
    stageTheme.hues.blue,
    stageTheme.hues.teal,
    stageTheme.hues.green,
    stageTheme.hues.amber,
    stageTheme.hues.amber,
    stageTheme.hues.rose,
    stageTheme.hues.violet,
  ]);
  expect(paper.cycle).toEqual(["blue", "teal", "amber", "violet", "rose", "green"].map((h) => paperTheme.hues[h as keyof typeof paperTheme.hues]));
  expect(Object.keys(paper)).not.toContain("cycle");
  expect(JSON.parse(JSON.stringify(paper))).not.toHaveProperty("blue");
  expect({ ...manim }).not.toHaveProperty("red");
  // A theme made from a palette is a plain theme again; asPalette gives it the fields back.
  const warm = asPalette(theme(paper, { hues: { rose: "#a01010" } }));
  expect(warm.red).toBe("#a01010");
  const frozen = asPalette(Object.freeze({ ...chalkTheme }));
  expect(frozen.purple).toBe(chalkTheme.hues.violet);
  expect(asPalette(manim)).toBe(manim);
});
