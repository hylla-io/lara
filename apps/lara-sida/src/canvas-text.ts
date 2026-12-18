/**
 * A typed text block on the canvas, as data. Its text is one string: highlights sit between ==
 * marks and inline math between $ signs, so the server stores it as a region's text result and
 * search finds its words. The page draws it from runs; nothing in it is ever set as HTML.
 */
import type { CanvasRect, Region, RegionResult } from "./canvas-api.ts";

/** The longest text the server keeps in a result. */
export const TEXT_MAX = 20_000;
const MARK = "==";

export interface TextRun {
  readonly text: string;
  readonly math: boolean;
  readonly highlight: boolean;
}

/** A text block: a region with no ink whose result is text. */
export function isTextBlock(region: Pick<Region, "strokeIds" | "result">): boolean {
  return region.strokeIds.length === 0 && region.result?.kind === "text";
}

export const textBlockResult = (text: string): RegionResult => ({ kind: "text", text: text.slice(0, TEXT_MAX) });

/** Where a new block goes: its top left at the tap, a comfortable width on screen at any zoom. */
export function textBlockRect(at: { readonly x: number; readonly y: number }, scale: number): CanvasRect {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return { x: at.x, y: at.y, w: 360 / k, h: 96 / k };
}

/** The [start, end) of each $…$ on one line, dollar signs included. */
function mathSpans(s: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of s.matchAll(/\$[^$\n]+\$/g)) out.push([m.index, m.index + m[0].length]);
  return out;
}

/** The == marks outside math, paired in order; an odd last one stays as typed. */
function markPairs(s: string, spans: readonly [number, number][]): [number, number][] {
  const marks: number[] = [];
  let i = 0;
  while (i < s.length - 1) {
    const inMath = spans.find(([a, b]) => i >= a && i < b);
    if (inMath) {
      i = inMath[1];
      continue;
    }
    if (s.startsWith(MARK, i)) {
      marks.push(i);
      i += MARK.length;
    } else i += 1;
  }
  const pairs: [number, number][] = [];
  for (let k = 0; k + 1 < marks.length; k += 2) pairs.push([marks[k]!, marks[k + 1]!]);
  return pairs;
}

/** The text as runs to show: plain or math, highlighted or not; the marks themselves are not shown. */
export function textRuns(s: string): TextRun[] {
  const spans = mathSpans(s);
  const pairs = markPairs(s, spans);
  const isMark = new Set(pairs.flat());
  const runs: TextRun[] = [];
  const push = (r: TextRun): void => {
    const prev = runs[runs.length - 1];
    if (prev && !prev.math && !r.math && prev.highlight === r.highlight) runs[runs.length - 1] = { ...prev, text: prev.text + r.text };
    else runs.push(r);
  };
  let highlight = false;
  let i = 0;
  while (i < s.length) {
    const span = spans.find(([a]) => a === i);
    if (span) {
      push({ text: s.slice(span[0] + 1, span[1] - 1), math: true, highlight });
      i = span[1];
    } else if (isMark.has(i)) {
      highlight = !highlight;
      i += MARK.length;
    } else {
      push({ text: s[i]!, math: false, highlight });
      i += 1;
    }
  }
  return runs.filter((r) => r.text !== "");
}

/** The text with its highlight marks taken out, math kept between $ signs: what a hand writes. */
export const unmarked = (s: string): string => textRuns(s).map((r) => (r.math ? "$" + r.text + "$" : r.text)).join("");

/**
 * Highlight the selection, or take the highlight off when the selection lies inside one. A
 * selection that cuts into math or into another highlight grows to hold it whole, so marks never
 * land inside math and highlights join. Answers the new text and the selection over the same words.
 */
export function toggleHighlight(s: string, from: number, to: number): { readonly text: string; readonly start: number; readonly end: number } {
  let start = Math.max(0, Math.min(s.length, Math.min(from, to)));
  let end = Math.max(0, Math.min(s.length, Math.max(from, to)));
  if (start === end) return { text: s, start, end };
  const spans = mathSpans(s);
  const pairs = markPairs(s, spans);
  const inside = pairs.find(([a, b]) => start >= a + MARK.length && end <= b);
  if (inside) {
    const [a, b] = inside;
    const text = s.slice(0, a) + s.slice(a + MARK.length, b) + s.slice(b + MARK.length);
    return { text, start: start - MARK.length, end: end - MARK.length };
  }
  for (const [a, b] of spans) if (a < end && b > start) (start = Math.min(start, a)), (end = Math.max(end, b));
  for (const [a, b] of pairs) if (a < end && b + MARK.length > start) (start = Math.min(start, a)), (end = Math.max(end, b + MARK.length));
  const drop = new Set(pairs.flat().filter((m) => m >= start && m < end));
  let inner = "";
  for (let i = start; i < end; ) {
    if (drop.has(i)) i += MARK.length;
    else inner += s[i++];
  }
  const text = s.slice(0, start) + MARK + inner + MARK + s.slice(end);
  return { text, start: start + MARK.length, end: start + MARK.length + inner.length };
}
