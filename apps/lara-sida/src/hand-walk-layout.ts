/**
 * Where the walk's lines sit: ruled lines at a natural handwriting size (hand-surface.ts), as many
 * as the prompt needs. A prompt longer than a line is wrapped at its spaces onto the next line,
 * as on paper; each line has its own guides (cap, x-height, baseline, descender). Written strokes
 * are given back to the line they were written on. Pure.
 */
import { DEFAULT_METRICS, type HandMetrics } from "handstil";
import type { Stroke } from "linje";
import type { Handed } from "./hand-walk.ts";

/** One ruled line on the page, in page units, y down. */
export interface RuledLine {
  /** The part of the prompt written on this line. */
  readonly text: string;
  /** Where the line starts and ends. */
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  readonly xLine: number;
  readonly capLine: number;
  readonly descender: number;
  readonly xHeight: number;
}

/** The room one written character takes, in x-heights: a generous handwriting width, spaces included. */
export const CHAR_ADVANCE = 1.3;
/** From one baseline to the next, in x-heights: room for capitals above and tails below. */
export const LINE_PITCH = 3.6;
/** A line is never shorter than this many characters, nor longer. */
export const MIN_LINE_CHARS = 6;
export const MAX_LINE_CHARS = 48;

/** The width a line gets for a stage `stageWidth` CSS pixels wide at a zoom, leaving room for the controls. */
export function lineWidthFor(stageWidth: number, zoom: number, xHeight: number, reserve = 92): number {
  const per = xHeight * CHAR_ADVANCE;
  const fit = (Math.max(0, stageWidth - reserve) / Math.max(0.01, zoom)) / per;
  return Math.ceil(Math.min(MAX_LINE_CHARS, Math.max(MIN_LINE_CHARS, Math.floor(fit))) * per);
}

/** A prompt of this many words or fewer is one ruled line, however big the writing or small the screen. */
export const FEW_WORDS = 3;

/**
 * The width a prompt's lines get: lineWidthFor's, but never so short that words stand one to a line. A prompt of a few
 * words keeps one line; a longer one is wide enough for any two words side by side, so no line but the last holds a lone
 * word. The page moves along a line wider than the screen, as on paper.
 */
export function promptLineWidth(text: string, stageWidth: number, zoom: number, xHeight: number, reserve = 92): number {
  const fit = lineWidthFor(stageWidth, zoom, xHeight, reserve);
  const words = text.trim().split(/ +/).filter((w) => w !== "");
  const len = (s: string): number => Array.from(s).length;
  const need = words.length <= FEW_WORDS ? len(words.join(" ")) : Math.max(0, ...words.slice(1).map((w, i) => len(words[i] + " " + w)));
  return Math.max(fit, Math.ceil(need * xHeight * CHAR_ADVANCE));
}

/** The prompt's words in lines of at most `chars` characters; a word longer than a line has a line of its own. */
export function wrapWords(text: string, chars: number): string[] {
  const words = text.split(/ +/).filter((w) => w !== "");
  const out: string[] = [];
  let line = "";
  for (const w of words) {
    const next = line === "" ? w : line + " " + w;
    if (line !== "" && Array.from(next).length > chars) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line !== "" || out.length === 0) out.push(line);
  return out;
}

/** The ruled lines for a prompt: the first baseline at y 0, each line `width` long from x 0. */
export function walkLines(text: string, width: number, xHeight: number, metrics: HandMetrics = DEFAULT_METRICS): RuledLine[] {
  const chars = Math.max(1, Math.floor(width / (xHeight * CHAR_ADVANCE) + 1e-9));
  const unit = xHeight / metrics.xHeight;
  return wrapWords(text, chars).map((t, i) => {
    const baseline = Math.round(i * LINE_PITCH * xHeight * 100) / 100;
    return { text: t, x0: 0, x1: width, baseline, xLine: baseline - xHeight, capLine: baseline - unit * metrics.capHeight, descender: baseline + unit * metrics.descent, xHeight };
  });
}

/** The line a stroke was written on: the one whose x-height band its middle is nearest. */
export function lineOf(stroke: Pick<Stroke, "samples">, lines: readonly RuledLine[]): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (const q of stroke.samples) {
    lo = Math.min(lo, q.y);
    hi = Math.max(hi, q.y);
  }
  if (lo === Infinity || lines.length === 0) return 0;
  const mid = (lo + hi) / 2;
  let best = 0;
  for (let i = 1; i < lines.length; i++) {
    const d = (l: RuledLine): number => Math.abs(mid - (l.baseline - l.xHeight / 2));
    if (d(lines[i]!) < d(lines[best]!)) best = i;
  }
  return best;
}

/** The strokes of each line, in the order written. */
export function strokesByLine(strokes: readonly Stroke[], lines: readonly RuledLine[]): Stroke[][] {
  const out: Stroke[][] = lines.map(() => []);
  for (const s of strokes) out[lineOf(s, lines)]?.push(s);
  return out;
}

/** The controls sit on the side away from the writing hand, where the palm does not rest. */
export const controlsSide = (handed: Handed): "left" | "right" => (handed === "left" ? "right" : "left");
