/**
 * The canvas's rare settings as data, kept on this device: the paper's ruling, drawn under the ink
 * in canvas units so it moves and scales with the canvas; whether a finger draws; and the words of
 * clearing a page.
 */

export const PAPERS = ["plain", "dots", "lines", "grid"] as const;
export type Paper = (typeof PAPERS)[number];
export const PAPER_NAMES: Readonly<Record<Paper, string>> = { plain: "Plain", dots: "Dots", lines: "Lines", grid: "Grid" };
export const PAPER_KEY = "lara-canvas-paper";
/** Where the notebook keeps the settings it last read (GET /api/settings), so the next open, and the Library's previews, have them at once. */
export const SETTINGS_KEY = "lara-canvas-settings";
/** The ink colour picked in the Pen panel (canvas-look.ts INK_CHOICES), by id. */
export const INK_KEY = "lara-canvas-ink";
/** An old line width (canvas-look.ts WIDTH_CHOICES) no control sets any more: read once, folded into the pen, forgotten. */
export const WIDTH_KEY = "lara-canvas-width";

export function parsePaper(v: string | null): Paper {
  return (PAPERS as readonly (string | null)[]).includes(v) ? (v as Paper) : "plain";
}

/** The ruling in a rect of canvas units: lines as [x1, y1, x2, y2] and dots as [x, y], and the spacing used. */
export interface PaperMarks {
  readonly step: number;
  readonly lines: readonly (readonly [number, number, number, number])[];
  readonly dots: readonly (readonly [number, number])[];
}

/** The spacing of the ruling in canvas units at zoom 1. */
export const PAPER_STEP = 32;
/** Closer than this on screen, the ruling skips every other line, so a far zoom stays quiet. */
const MIN_SCREEN_GAP = 12;
const MAX_MARKS = 12_000;

/** The spacing the ruling takes over a rect at a scale: wider when the lines would crowd. Reads no marks. */
export function paperStep(paper: Paper, r: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }, scale: number): number {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const w = Math.max(0, r.maxX - r.minX);
  const h = Math.max(0, r.maxY - r.minY);
  const count = (s: number): number => (paper === "dots" ? (w / s + 1) * (h / s + 1) : paper === "grid" ? w / s + h / s + 2 : h / s + 1);
  let step = PAPER_STEP;
  while (step < 1e9 && (step * k < MIN_SCREEN_GAP || count(step) > MAX_MARKS)) step *= 2;
  return step;
}

/**
 * `step`, when given, is the spacing of a ruling already drawn over a larger rect: a part of the
 * paper drawn again (a few tiles) then lines up with the rest.
 */
export function paperMarks(paper: Paper, r: { readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number }, scale: number, step?: number): PaperMarks {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const w = Math.max(0, r.maxX - r.minX);
  const h = Math.max(0, r.maxY - r.minY);
  if (step === undefined || !(step > 0)) step = paperStep(paper, r, k);
  if (paper === "plain" || w === 0 || h === 0) return { step, lines: [], dots: [] };
  const x0 = Math.ceil(r.minX / step) * step;
  const y0 = Math.ceil(r.minY / step) * step;
  const lines: [number, number, number, number][] = [];
  const dots: [number, number][] = [];
  if (paper === "dots") {
    for (let y = y0; y <= r.maxY; y += step) for (let x = x0; x <= r.maxX; x += step) dots.push([x, y]);
  } else {
    for (let y = y0; y <= r.maxY; y += step) lines.push([r.minX, y, r.maxX, y]);
    if (paper === "grid") for (let x = x0; x <= r.maxX; x += step) lines.push([x, r.minY, x, r.maxY]);
  }
  return { step, lines, dots };
}

/** "on" when one finger moves the page while the pen is in use; off unless chosen. */
export const ONE_FINGER_PAN_KEY = "lara-one-finger-pans";

export function parseOneFingerPan(v: string | null): boolean {
  return v === "on";
}

/** How long, in seconds, the pen counts as in use after it was last seen; one of the offered choices, 8 unless chosen. */
export const PEN_IN_USE_KEY = "lara-pen-in-use-s";
/** "Show measures" (Settings › Advanced): "on" shows the pen's and the saving's numbers in the notebook's menu. */
export const MEASURES_KEY = "lara-measures";
export const PEN_IN_USE_CHOICES = [4, 8, 15, 30] as const;

export function parsePenInUse(v: string | null): number {
  const n = Number(v);
  return (PEN_IN_USE_CHOICES as readonly number[]).includes(n) ? n : 8;
}

export const FINGER_KEY = "lara-finger-draws";
export type FingerSetting = "on" | "off";

export function parseFinger(v: string | null): FingerSetting | null {
  return v === "on" || v === "off" ? v : null;
}

/**
 * Whether one finger draws: only when chosen ("Draw with a finger": ≡ › More › Pen and fingers, or Settings › Pen and
 * fingers, or the finger hint's offer), on every device, a phone too. Off unless chosen.
 */
export function fingerDraws(setting: FingerSetting | null): boolean {
  return setting === "on";
}

/**
 * The "pen seen" the input rules are given for a touch: with a stroke in progress the device's own
 * answer (a finger then shapes a snapped line or is a palm); otherwise the setting decides, since
 * those rules let one finger draw only where no pen was seen.
 */
export function touchPenSeen(o: { readonly penSeen: boolean; readonly fingerDraws: boolean; readonly drawing: boolean; readonly fingerDrawing?: boolean }): boolean {
  // A second finger on a finger's own stroke pans and pinches: only the Pencil's stroke is shaped by a finger.
  return o.drawing ? o.penSeen && o.fingerDrawing !== true : !o.fingerDraws;
}

export function clearQuestion(strokes: number): string {
  return "Clear all " + strokes + (strokes === 1 ? " stroke" : " strokes") + " from this page? Undo brings them back.";
}
