/**
 * Reading all-caps writing as ordinary text: a person who writes every letter as a capital, a
 * small letter being a smaller capital. The reader gives capitals; here each letter's ink height
 * decides its case: a large capital reads as a capital, a small one as a small letter. Pure; the
 * notebook's reader path (lara-sida, lara-server) calls foldCapsFromInk once a section is read.
 */
import { BUILTIN_HAND } from "./builtin.ts";
import type { Hand } from "./form.ts";
import type { Stroke } from "./linje.ts";
import { smallRatio } from "./roles.ts";
import { segmentWriting } from "./segment.ts";

/** One read character and how tall its ink is (any unit, the same for all). */
export interface ReadLetter {
  readonly char: string;
  /** Ink height; undefined when the reader did not say where the letter is. */
  readonly height: number | undefined;
}

const isLetter = (c: string): boolean => c.toLowerCase() !== c.toUpperCase();

/**
 * Case from size. With `capHeight` (the line's capital height) a letter is large when it reaches
 * past the middle between a small and a large capital; without it, the letters are split into the
 * two sizes they fall into. A letter of unknown size, or a line all of one size, keeps the case the
 * reader gave it.
 */
export function foldCaps(letters: readonly ReadLetter[], options: { readonly ratio?: number; readonly capHeight?: number } = {}): string {
  const ratio = options.ratio ?? smallRatio(BUILTIN_HAND);
  const sized = letters.filter((l) => isLetter(l.char) && l.height !== undefined && l.height > 0).map((l) => l.height!);
  let cut: number | undefined;
  if (options.capHeight !== undefined && options.capHeight > 0) cut = (options.capHeight * (1 + ratio)) / 2;
  else if (sized.length >= 2) {
    const hi = Math.max(...sized);
    const lo = Math.min(...sized);
    // Two sizes only when the smallest is clearly smaller: past half the way to a small capital.
    if (lo < hi * (1 - (1 - ratio) / 2)) cut = (hi + hi * ratio) / 2;
  }
  return letters
    .map((l) => {
      if (!isLetter(l.char) || l.height === undefined || cut === undefined) return l.char;
      const c = l.height >= cut ? l.char.toUpperCase() : l.char.toLowerCase();
      // A letter whose other case is not one character (ß, ŉ) keeps the reader's: the text's length never changes, so marks into it stay true.
      return c.length === l.char.length ? c : l.char;
    })
    .join("");
}

/** Guide lines guessed from ink alone: the line most letters sit on, and how tall the capitals are. */
export function guessGuides(strokes: readonly Stroke[], ratio: number): { baseline: number; xHeight: number; capHeight: number } | null {
  const bottoms: number[] = [];
  const tops: number[] = [];
  for (const s of strokes) {
    if (s.samples.length === 0) continue;
    bottoms.push(Math.max(...s.samples.map((q) => q.y)));
    tops.push(Math.min(...s.samples.map((q) => q.y)));
  }
  if (bottoms.length === 0) return null;
  bottoms.sort((a, b) => a - b);
  tops.sort((a, b) => a - b);
  const baseline = bottoms[Math.floor(bottoms.length * 0.8)] ?? bottoms[bottoms.length - 1]!;
  const capHeight = Math.max(1e-6, baseline - tops[Math.floor(tops.length * 0.1)]!);
  return { baseline, xHeight: capHeight * ratio, capHeight };
}

/**
 * The reader's text of an all-caps writing, in ordinary case, using the ink: the text is laid over
 * the strokes (handstil's segmentWriting), each letter's height is measured, and large capitals
 * read as capitals, small ones as small letters. Letters it cannot place keep the reader's case.
 */
export function foldCapsFromInk(text: string, strokes: readonly Stroke[], options: { readonly hand?: Hand } = {}): string {
  const hand = options.hand ?? BUILTIN_HAND;
  const ratio = smallRatio(hand);
  const g = guessGuides(strokes, ratio);
  if (!g) return text;
  const seg = segmentWriting({ text, strokes, guides: { baseline: g.baseline, xHeight: g.xHeight }, mode: "math", hand });
  const heights = new Map(seg.letters.filter((l) => l.sure).map((l) => [l.at, l.box.maxY - l.box.minY] as const));
  return foldCaps(Array.from(text).map((char, at) => ({ char, height: heights.get(at) })), { ratio, capHeight: g.capHeight });
}
