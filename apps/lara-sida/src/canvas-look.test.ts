import { expect, test } from "bun:test";
import { contrastRatio, houseDark, houseLight } from "@hylla-io/paj";
import { cornerCode, houseVars, inkColour, ytaCorner } from "./canvas-look.ts";

test("the page's colours are paj's house chrome for the scheme, and ink reads on the ground in both", () => {
  expect(houseVars(false)["--bg"]).toBe(houseLight.bg);
  expect(houseVars(true)["--accent"]).toBe(houseDark.accent);
  for (const dark of [false, true]) {
    const v = houseVars(dark);
    expect(contrastRatio(v["--ink"]!, v["--bg"]!)).toBeGreaterThan(7);
    expect(contrastRatio(v["--muted"]!, v["--bg"]!)).toBeGreaterThan(4.5);
    expect(contrastRatio(v["--accent"]!, v["--bg"]!)).toBeGreaterThan(3);
  }
});

test("corners translate both ways, and stored ink in currentColor follows the page's ink", () => {
  for (const c of ["tl", "tr", "bl", "br"] as const) expect(cornerCode(ytaCorner(c))).toBe(c);
  expect(ytaCorner("tr")).toBe("top-right");
  expect(inkColour("currentColor", "#111")).toBe("#111");
  expect(inkColour("#ff0000", "#111")).toBe("#ff0000");
});

// The page's style sheet, read as text: what no function decides, but the page must hold.
const canvasCss = (await Bun.file(new URL("../site/canvas.css", import.meta.url)).text()).replace(/\/\*[\s\S]*?\*\//g, "");
/** The declarations of every rule whose selector is exactly this one, media queries included. */
const ruleOf = (selector: string): string =>
  [...canvasCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === selector).map((m) => m[2]!).join(";");

test("the menu button glides only as it settles after a drag, never when it is placed at load", () => {
  // A glide at load put the button somewhere between two corners when a press came.
  expect(ruleOf(".menu")).not.toContain("transition");
  expect(ruleOf(".menu.settling")).toContain("transition");
});

test("an unsure word keeps its place in the text, and its target is at least 44 by 44 points", () => {
  const after = ruleOf("button.doubt::after");
  expect(after).toContain("width: max(100%, 44px)");
  expect(after).toContain("height: max(100%, 44px)");
  expect(ruleOf("button.doubt")).toContain("position: relative");
});
