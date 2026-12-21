import { expect, test } from "bun:test";
import { contrastRatio } from "@hylla-io/paj";
import { CANVAS_TOKENS, canvasColours, cornerCode, foldOldWidth, INK_CHOICES, inkChoice, inkColour, WIDTH_CHOICES, widthChoice, ytaCorner } from "./canvas-look.ts";
import { DEFAULT_PEN, PEN_WIDTH } from "./pen-profile.ts";

const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const laraCss = strip(await Bun.file(new URL("../site/lara.css", import.meta.url)).text());
const canvasCss = strip(await Bun.file(new URL("../site/canvas.css", import.meta.url)).text());

/** The custom properties of the first rule with exactly this selector. */
function tokens(selector: string): Record<string, string> {
  const m = [...laraCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find((r) => r[1]!.trim() === selector);
  const out: Record<string, string> = {};
  for (const [, k, v] of (m?.[2] ?? "").matchAll(/(--[\w-]+)\s*:\s*([^;]+)/g)) out[k!] = v!.trim();
  return out;
}

test("the canvas paints with lara.css's tokens, and its ink reads on the paper in light and dark", () => {
  const light = tokens(":root");
  const dark = { ...light, ...tokens(":root[data-theme=dark]") };
  for (const t of [light, dark]) {
    for (const name of CANVAS_TOKENS) expect(t[name]).toBeDefined();
    const c = canvasColours((name) => t[name] ?? "");
    const paper = t["--paper"]!;
    expect(contrastRatio(c.ink, paper)).toBeGreaterThan(7);
    expect(contrastRatio(c.muted, paper)).toBeGreaterThan(4.5);
    expect(contrastRatio(c.accent, paper)).toBeGreaterThan(3);
    for (const ink of INK_CHOICES) expect(contrastRatio(c.inks[ink.stroke]!, paper)).toBeGreaterThan(4.5);
  }
  expect(canvasColours((name) => tokens(":root[data-theme=dark]")[name] ?? "").ink).toBe("#e8ecf6");
});

test("a token the stylesheet does not answer keeps the light value", () => {
  const c = canvasColours(() => "");
  expect(c.ink).toBe("#1d2a4a");
  expect(c.rule).toContain("rgba");
});

test("the page writes no colour of its own: canvas.css uses tokens, and has no :root block", () => {
  expect(canvasCss).not.toMatch(/:root\s*\{/);
  expect(canvasCss).not.toMatch(/#[0-9a-f]{3,8}\b/i);
});

test("corners translate both ways; stored ink follows the theme, and other colours paint as stored", () => {
  for (const c of ["tl", "tr", "bl", "br"] as const) expect(cornerCode(ytaCorner(c))).toBe(c);
  expect(ytaCorner("tr")).toBe("top-right");
  const colours = { ink: "#111", inks: { currentColor: "#111", "var(--pen-red)": "#f00" } };
  expect(inkColour("currentColor", colours)).toBe("#111");
  expect(inkColour("var(--pen-red)", colours)).toBe("#f00");
  expect(inkColour("var(--nothing)", colours)).toBe("#111");
  expect(inkColour("#00ff00", colours)).toBe("#00ff00");
});

test("ink and width choices: unknown ids fall back to the page's ink and the medium line; every stored colour fits linje's 64", () => {
  expect(inkChoice("red").stroke).toBe("var(--pen-red)");
  expect(inkChoice("nope").id).toBe("ink");
  expect(inkChoice(null).stroke).toBe("currentColor");
  expect(widthChoice("bold").factor).toBeGreaterThan(1);
  expect(widthChoice(undefined).factor).toBe(1);
  for (const c of INK_CHOICES) expect(c.stroke.length).toBeLessThanOrEqual(64);
  expect(new Set(WIDTH_CHOICES.map((w) => w.id)).size).toBe(WIDTH_CHOICES.length);
});

/** The declarations of every rule whose selector is exactly this one, media queries included. */
const ruleOf = (css: string, selector: string): string =>
  [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter((m) => m[1]!.trim() === selector).map((m) => m[2]!).join(";");

test("the floating menu button never glides when it is placed at load", () => {
  // A glide at load put the button somewhere between two corners when a press came.
  expect(ruleOf(laraCss, ".float")).not.toContain("transition");
  expect(canvasCss).not.toMatch(/menu-btn[^{]*\{[^}]*transition/);
});

test("an unsure word keeps its place in the text, and its target is at least 44 by 44 points", () => {
  const after = ruleOf(canvasCss, "button.doubt::after");
  expect(after).toContain("width: max(100%, 44px)");
  expect(after).toContain("height: max(100%, 44px)");
  expect(ruleOf(canvasCss, "button.doubt")).toContain("position: relative");
});

test("an old kept line width is folded into the pen once, so the line keeps its thickness", () => {
  // Bold drew the pen's 3 px at 1.8 times: the pen now is 5.4 px, and nothing multiplies it again.
  expect(foldOldWidth("bold", DEFAULT_PEN)).toEqual({ ...DEFAULT_PEN, width: 5.4 });
  expect(foldOldWidth("fine", DEFAULT_PEN)).toEqual({ ...DEFAULT_PEN, width: 1.8 });
  // Within the pen's own range: a wide pen made bold stops at the widest; a thin one made fine at the thinnest.
  expect(foldOldWidth("bold", { ...DEFAULT_PEN, width: 5 })?.width).toBe(PEN_WIDTH.max);
  expect(foldOldWidth("fine", { ...DEFAULT_PEN, width: 1.5 })).toBeNull();
  // Nothing to fold: none kept, Medium, or a value not known.
  expect(foldOldWidth(null, DEFAULT_PEN)).toBeNull();
  expect(foldOldWidth("medium", DEFAULT_PEN)).toBeNull();
  expect(foldOldWidth("huge", DEFAULT_PEN)).toBeNull();
});
