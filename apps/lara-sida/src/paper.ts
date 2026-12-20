/**
 * The paper of a page, as plain data: its colour and its ruling, chosen per page, with a choice
 * kept for new pages. And the rule for ink on dark paper: the stored stroke colour never changes;
 * the colour shown is mapped so it keeps contrast with the paper.
 *
 * The rule (shownInk): a colour that has at least 3:1 contrast with the paper (WCAG's ratio for
 * graphics) is shown as it is. Else its lightness is turned over (HSL lightness L becomes 1 - L;
 * hue and saturation stay), so blue-black ink on black paper is shown pale blue and red stays red.
 * If that is still under 3:1, it is shown white or black, whichever stands out more.
 */
import { type Paper, PAPERS } from "./canvas-prefs.ts";

export const PAPER_COLOURS = [
  { id: "auto", label: "Light or dark, as the app is", bg: null },
  { id: "white", label: "White", bg: "#ffffff" },
  { id: "cream", label: "Cream", bg: "#f6efdc" },
  { id: "grey", label: "Grey", bg: "#e4e4e0" },
  { id: "dark", label: "Dark", bg: "#26282e" },
  { id: "black", label: "Black, for OLED", bg: "#000000" },
] as const;
export type PaperColour = (typeof PAPER_COLOURS)[number]["id"];

export interface PaperChoice {
  readonly colour: PaperColour;
  readonly style: Paper;
}

/** Where a page's paper is kept on this device, and the choice for new pages. */
export const paperKey = (page: string): string => "lara-paper:" + page;
export const PAPER_NEW_KEY = "lara-paper-new";

const isColour = (v: unknown): v is PaperColour => PAPER_COLOURS.some((c) => c.id === v);
const isStyle = (v: unknown): v is Paper => (PAPERS as readonly unknown[]).includes(v);

/** A kept choice; null when there is none or it does not read. */
export function parsePaperChoice(text: string | null): PaperChoice | null {
  if (text === null) return null;
  try {
    const v = JSON.parse(text) as { colour?: unknown; style?: unknown };
    if (typeof v !== "object" || v === null) return null;
    return { colour: isColour(v.colour) ? v.colour : "auto", style: isStyle(v.style) ? v.style : "plain" };
  } catch {
    return null;
  }
}

/**
 * The paper new pages start on: this device's own choice ("Only on this device"), else the one synced for every
 * device (settings' paper, "Use for new pages"), else none.
 */
export function paperForNew(local: PaperChoice | null, synced: PaperChoice | undefined): PaperChoice | null {
  return local ?? synced ?? null;
}

/** A page's paper: its own choice, else the choice for new pages, else the app's colour with the older one-for-all ruling. */
export function paperOf(own: PaperChoice | null, forNew: PaperChoice | null, olderStyle: Paper): PaperChoice {
  return own ?? forNew ?? { colour: "auto", style: olderStyle };
}

/** The paper's colour, or null when it follows the app (light or dark). */
export const paperBg = (colour: PaperColour): string | null => PAPER_COLOURS.find((c) => c.id === colour)?.bg ?? null;

// ---- colour ---------------------------------------------------------------------------------------

type Rgb = readonly [number, number, number];

/** #rgb, #rrggbb or rgb()/rgba() as 0-255 channels; null for anything else (a name, a variable). */
export function parseRgb(css: string): Rgb | null {
  const s = css.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/u.exec(s);
  if (hex) {
    const h = hex[1]!;
    const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
    return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
  }
  const fn = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/u.exec(s);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3])].map((n) => Math.max(0, Math.min(255, n))) as unknown as Rgb;
  return null;
}

const lin = (c: number): number => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb): number => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);

/** WCAG contrast of two colours, 1 to 21. */
export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Whether a paper colour is dark (white text would stand out on it more than black). */
export function isDark(bg: string): boolean {
  const c = parseRgb(bg);
  return c !== null && contrast(c, [255, 255, 255]) > contrast(c, [0, 0, 0]);
}

const hex = (c: Rgb): string => "#" + c.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("");

function flipLightness([r, g, b]: Rgb): Rgb {
  const [R, G, B] = [r / 255, g / 255, b / 255];
  const max = Math.max(R, G, B);
  const min = Math.min(R, G, B);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    if (max === R) h = ((G - B) / d) % 6;
    else if (max === G) h = (B - R) / d + 2;
    else h = (R - G) / d + 4;
    h *= 60;
  }
  const L = 1 - l;
  const C = (1 - Math.abs(2 * L - 1)) * s;
  const X = C * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = L - C / 2;
  const [r1, g1, b1] = h < 60 ? [C, X, 0] : h < 120 ? [X, C, 0] : h < 180 ? [0, C, X] : h < 240 ? [0, X, C] : h < 300 ? [X, 0, C] : [C, 0, X];
  return [(r1! + m) * 255, (g1! + m) * 255, (b1! + m) * 255];
}

/** The least contrast ink keeps with its paper (WCAG 1.4.11, graphics). */
export const INK_CONTRAST = 3;

/** The colour a stroke is shown in on this paper (see the rule at the top). A colour that does not read is shown as it is. */
export function shownInk(colour: string, bg: string): string {
  const c = parseRgb(colour);
  const p = parseRgb(bg);
  if (c === null || p === null || contrast(c, p) >= INK_CONTRAST) return colour;
  const flipped = flipLightness(c);
  if (contrast(flipped, p) >= INK_CONTRAST) return hex(flipped);
  return contrast([255, 255, 255], p) >= contrast([0, 0, 0], p) ? "#ffffff" : "#000000";
}

/** The ruling's colour on this paper: a pale line on dark paper, a dark one on light. */
export const ruleOn = (bg: string, light: string): string => (isDark(bg) ? "rgba(255,255,255,.55)" : light);
