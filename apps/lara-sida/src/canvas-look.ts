/**
 * The canvas's look as plain data. The colours are lara.css's tokens: the page never writes a
 * colour of its own, it reads the stylesheet's (again when the theme changes) and paints with
 * them. Also the ink colours the Pen panel offers, the old menu's line widths (only to fold a kept one into the pen
 * once), and the menu button's corner in the settings' short form and in lara-yta's chrome terms.
 */
import type { Corner } from "lara-yta";
import { PEN_WIDTH, type PenProfile } from "./pen-profile.ts";
import type { ChromeCorner } from "./canvas-api.ts";

/** The lara.css tokens the canvas paints with. */
export const CANVAS_TOKENS = ["--pen", "--pen-blue", "--pen-red", "--pen-green", "--ink-3", "--accent", "--rule"] as const;
export type CanvasToken = (typeof CANVAS_TOKENS)[number];

/** The colours the canvas paints with, read from the stylesheet. */
export interface CanvasColours {
  /** Ink in the page's own colour (strokes stored as "currentColor"). */
  readonly ink: string;
  /** Section outlines and quiet marks. */
  readonly muted: string;
  readonly accent: string;
  /** The paper's dots, lines and grid. */
  readonly rule: string;
  /** Each stored stroke colour the menu offers, to the colour it paints in now. */
  readonly inks: Readonly<Record<string, string>>;
}

/** What the canvas paints with before the stylesheet is read: lara.css's light values. */
const FALLBACK: Readonly<Record<CanvasToken, string>> = {
  "--pen": "#1d2a4a",
  "--pen-blue": "#2b55c9",
  "--pen-red": "#b4233a",
  "--pen-green": "#1d7a3c",
  "--ink-3": "#66625a",
  "--accent": "#2b55c9",
  "--rule": "rgba(27,26,24,.10)",
};

export interface InkChoice {
  readonly id: string;
  /** The button's name. */
  readonly label: string;
  /** What a stroke stores: the page's ink, or a token any page can resolve. */
  readonly stroke: string;
  readonly token: CanvasToken;
}

/** The ink colours the menu offers: the page's ink first, which follows light and dark. */
export const INK_CHOICES: readonly InkChoice[] = [
  { id: "ink", label: "Ink, blue-black", stroke: "currentColor", token: "--pen" },
  { id: "blue", label: "Blue", stroke: "var(--pen-blue)", token: "--pen-blue" },
  { id: "red", label: "Red", stroke: "var(--pen-red)", token: "--pen-red" },
  { id: "green", label: "Green", stroke: "var(--pen-green)", token: "--pen-green" },
];

/**
 * The old menu's line widths (Fine, Medium, Bold), times the pen's own width. No control sets one any more: the pen's
 * width is the pen profile's alone, the same in training and the notebook. A width a device still keeps under
 * WIDTH_KEY is folded into the pen's width once (foldOldWidth), so the line does not change under the person.
 */
export interface WidthChoice {
  readonly id: string;
  readonly label: string;
  /** Times the tool's own width. */
  readonly factor: number;
  /** The swatch's bar height in CSS pixels. */
  readonly bar: number;
}

export const WIDTH_CHOICES: readonly WidthChoice[] = [
  { id: "fine", label: "Fine line", factor: 0.6, bar: 2 },
  { id: "medium", label: "Medium line", factor: 1, bar: 4 },
  { id: "bold", label: "Bold line", factor: 1.8, bar: 7 },
];

export const inkChoice = (id: string | null | undefined): InkChoice => INK_CHOICES.find((c) => c.id === id) ?? INK_CHOICES[0]!;
export const widthChoice = (id: string | null | undefined): WidthChoice => WIDTH_CHOICES.find((c) => c.id === id) ?? WIDTH_CHOICES[1]!;

/**
 * The pen once an old kept width (WIDTH_KEY's value) is folded into it: its width times the old factor, to the pen's
 * own step and range, so the line drawn stays as thick as it was. Null when nothing is to change (none kept, Medium, or
 * a value not known); the key is forgotten either way.
 */
export function foldOldWidth(kept: string | null, pen: PenProfile): PenProfile | null {
  const c = WIDTH_CHOICES.find((x) => x.id === kept);
  if (c === undefined || c.factor === 1) return null;
  const w = Math.round((pen.width * c.factor) / PEN_WIDTH.step) * PEN_WIDTH.step;
  const width = Math.min(PEN_WIDTH.max, Math.max(PEN_WIDTH.min, Number(w.toFixed(1))));
  return width === pen.width ? null : { ...pen, width };
}

/** The canvas's colours from a reader of the stylesheet's computed tokens; an empty answer keeps the light value. */
export function canvasColours(read: (token: CanvasToken) => string): CanvasColours {
  const get = (t: CanvasToken): string => read(t).trim() || FALLBACK[t];
  const inks: Record<string, string> = {};
  for (const c of INK_CHOICES) inks[c.stroke] = get(c.token);
  return { ink: get("--pen"), muted: get("--ink-3"), accent: get("--accent"), rule: get("--rule"), inks };
}

const TO_YTA: Readonly<Record<ChromeCorner, Corner>> = { tl: "top-left", tr: "top-right", bl: "bottom-left", br: "bottom-right" };

export const ytaCorner = (c: ChromeCorner): Corner => TO_YTA[c];

export function cornerCode(c: Corner): ChromeCorner {
  return c === "top-left" ? "tl" : c === "top-right" ? "tr" : c === "bottom-left" ? "bl" : "br";
}

/**
 * The colour a stroke is painted in: "currentColor" and the offered tokens follow the theme; any
 * other stored colour is painted as it is; a token this page does not know takes the page's ink.
 */
export function inkColour(stroke: string, colours: Pick<CanvasColours, "ink" | "inks">): string {
  if (stroke === "currentColor") return colours.ink;
  const known = colours.inks[stroke];
  if (known !== undefined) return known;
  return stroke.startsWith("var(") ? colours.ink : stroke;
}
