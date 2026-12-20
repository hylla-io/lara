import { expect, test } from "bun:test";
import { contrast, INK_CONTRAST, isDark, PAPER_COLOURS, paperBg, paperOf, parsePaperChoice, parseRgb, shownInk } from "./paper.ts";

test("ink keeps its colour where it stands out, and is turned light on dark paper", () => {
  const navy = "#1d2a4a";
  expect(shownInk(navy, "#ffffff")).toBe(navy);
  expect(shownInk(navy, "#f6efdc")).toBe(navy);
  for (const bg of ["#000000", "#26282e"]) {
    const shown = shownInk(navy, bg);
    expect(shown).not.toBe(navy);
    expect(contrast(parseRgb(shown)!, parseRgb(bg)!)).toBeGreaterThanOrEqual(INK_CONTRAST);
    // The hue stays: still blue, not grey.
    const [r, , b] = parseRgb(shown)!;
    expect(b).toBeGreaterThan(r);
  }
  // Red ink on black: still red, lighter.
  const red = shownInk("#b4233a", "#000000");
  expect(parseRgb(red)![0]).toBeGreaterThan(parseRgb(red)![2]);
  // Pale ink (dark mode's) on white paper turns dark.
  expect(contrast(parseRgb(shownInk("#dfe6ff", "#ffffff"))!, [255, 255, 255])).toBeGreaterThanOrEqual(INK_CONTRAST);
  // A colour that does not read is left as it is.
  expect(shownInk("currentColor", "#000000")).toBe("currentColor");
});

test("every paper colour but auto is a colour; dark and black are dark", () => {
  expect(PAPER_COLOURS.map((c) => c.id)).toEqual(["auto", "white", "cream", "grey", "dark", "black"]);
  expect(paperBg("auto")).toBeNull();
  expect(["white", "cream", "grey", "dark", "black"].map((c) => isDark(paperBg(c as "white")!))).toEqual([false, false, false, true, true]);
});

test("a page's paper: its own, else the choice for new pages, else the app's colour and the older ruling", () => {
  expect(paperOf(null, null, "dots")).toEqual({ colour: "auto", style: "dots" });
  expect(paperOf(null, { colour: "cream", style: "lines" }, "dots")).toEqual({ colour: "cream", style: "lines" });
  expect(paperOf({ colour: "black", style: "grid" }, { colour: "cream", style: "lines" }, "dots")).toEqual({ colour: "black", style: "grid" });
  expect(parsePaperChoice('{"colour":"dark","style":"grid"}')).toEqual({ colour: "dark", style: "grid" });
  expect(parsePaperChoice('{"colour":"neon","style":"x"}')).toEqual({ colour: "auto", style: "plain" });
  expect(parsePaperChoice("not json")).toBeNull();
  expect(parsePaperChoice(null)).toBeNull();
});
