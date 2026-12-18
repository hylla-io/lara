/**
 * The canvas's look as plain data: the house colours paj's themes export, as the CSS variables
 * the page's style reads, and the menu button's corner in the settings' short form and in
 * lara-yta's chrome terms.
 */
import { type ChromeTokens, houseDark, houseLight } from "@hylla-io/paj";
import type { Corner } from "lara-yta";
import type { ChromeCorner } from "./canvas-api.ts";

/** The CSS variables of the canvas page, from the house chrome of the colour scheme. */
export function houseVars(dark: boolean): Readonly<Record<string, string>> {
  const t: ChromeTokens = dark ? houseDark : houseLight;
  return {
    "--bg": t.bg,
    "--panel": t.surface,
    "--ink": t.ink,
    "--muted": t.muted,
    "--line": t.line,
    "--accent": t.accent,
    "--on-accent": t.onAccent,
    "--danger": t.danger,
    "--ok": t.ok,
    "--shadow": t.shadow,
  };
}

const TO_YTA: Readonly<Record<ChromeCorner, Corner>> = { tl: "top-left", tr: "top-right", bl: "bottom-left", br: "bottom-right" };

export const ytaCorner = (c: ChromeCorner): Corner => TO_YTA[c];

export function cornerCode(c: Corner): ChromeCorner {
  return c === "top-left" ? "tl" : c === "top-right" ? "tr" : c === "bottom-left" ? "bl" : "br";
}

/** The ink colour a stroke is drawn in: "currentColor" follows the page's ink, so writing reads in both schemes. */
export function inkColour(stroke: string, pageInk: string): string {
  return stroke === "currentColor" ? pageInk : stroke;
}
