/**
 * Letters out of written words. The person wrote a known prompt ("jump", "the lazy dog") on guide
 * lines; this cuts the strokes into the prompt's letters, honestly: strokes that stack on each
 * other (an i and its dot, a t and its bar) are one piece, pieces are aligned to the known letters
 * by their widths and the gaps between them (a big gap where the prompt has a space), and every
 * letter is checked against where it should sit on the lines. A piece that holds two letters
 * (joined writing) or a letter that does not sit where it should is reported as unsure, with
 * plain words, so the person can be asked for just those letters alone. Spacing (letter gap, word
 * gap, drift, size) is measured from the sure letters. Plain data, no DOM.
 */
import { BUILTIN_HAND } from "./builtin.ts";
import { DEFAULT_METRICS, type Hand, type HandMetrics } from "./form.ts";
import type { Stroke } from "./linje.ts";
import { glyphsFor } from "./write.ts";

/** The lines the prompt was written on, in the strokes' units, y down. */
export interface SegmentGuides {
  readonly baseline: number;
  /** Height of the x-height line above the baseline. */
  readonly xHeight: number;
}

/**
 * "text": letters as written; "caps": an all-caps writer, whose small letters are capitals
 * written to the x-height; "math": symbols, which sit wherever maths puts them.
 */
export type SegmentMode = "text" | "caps" | "math";

export interface SegmentOptions {
  readonly text: string;
  readonly strokes: readonly Stroke[];
  readonly guides: SegmentGuides;
  readonly mode?: SegmentMode;
  /** The hand whose letter widths are expected; the built-in hand by default. */
  readonly hand?: Hand;
}

export interface SegmentBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** One letter of the prompt and the strokes that wrote it. */
export interface LetterPiece {
  readonly char: string;
  /** The letter's place among the prompt's characters (spaces counted). */
  readonly at: number;
  readonly word: number;
  /** Indexes into the strokes given. */
  readonly strokes: readonly number[];
  readonly box: SegmentBox;
  readonly sure: boolean;
}

/** Letters that could not be told apart or placed, with one plain sentence. */
export interface Unsure {
  readonly chars: readonly string[];
  readonly words: string;
}

/** What the sure letters of one written line say about spacing, in em. */
export interface SpacingSample {
  readonly letterGaps: readonly number[];
  readonly wordGaps: readonly number[];
  /** How far a letter that sits on the line ends below (positive) or above the baseline. */
  readonly bottoms: readonly number[];
  /** Heights of letters that reach only the x-height. */
  readonly heights: readonly number[];
  /** Lean of the line's upright parts, in degrees, forward positive; undefined with none. */
  readonly slant: number | undefined;
}

export interface Segmentation {
  readonly letters: readonly LetterPiece[];
  readonly unsure: readonly Unsure[];
  readonly spacing: SpacingSample;
  /** The em in the strokes' units: the guide's x-height over the hand's. */
  readonly em: number;
}

const TALL_LOWER = new Set("bdfhklt");
const DESCENDERS = new Set("gjpqy");
const DOTTED = new Set("ij");

type Pt = { x: number; y: number };
interface Piece {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  strokes: number[];
}

/** Lean as dx/dy over the near-upright segments, weighted by their height (handstil's fit does the same). */
function lean(paths: readonly (readonly Pt[])[]): { m: number; found: boolean } {
  let num = 0;
  let den = 0;
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const dx = path[i]!.x - path[i - 1]!.x;
      const dy = path[i]!.y - path[i - 1]!.y;
      if (Math.abs(dy) > 2 * Math.abs(dx) && dy !== 0) {
        num += dx * Math.sign(dy);
        den += Math.abs(dy);
      }
    }
  }
  return den === 0 ? { m: 0, found: false } : { m: num / den, found: true };
}

const median = (v: readonly number[]): number => {
  if (v.length === 0) return 0;
  const s = [...v].sort((a, b) => a - b);
  const h = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[h]! : (s[h - 1]! + s[h]!) / 2;
};

/** The ink width a letter is expected to have, in em, from the hand (or the built-in hand). */
function inkWidth(hand: Hand, char: string, mode: SegmentMode): number {
  const lower = /^[a-z]$/.test(char);
  const key = mode === "caps" && lower ? char.toUpperCase() : char;
  const found = glyphsFor(hand, key) ?? glyphsFor(BUILTIN_HAND, key);
  const g = found?.variants[0];
  if (!g) return 0.4;
  const xs = g.paths.flat().map((p) => p.x);
  const w = xs.length === 0 ? 0 : Math.max(...xs) - Math.min(...xs);
  const scaled = mode === "caps" && lower ? w * 0.72 : w;
  // A dot or a bar is narrow; a floor keeps it from counting as nothing.
  return Math.max(0.08, scaled);
}

/** Strokes that stack on each other become one piece; pieces in order left to right. */
function pieces(boxes: readonly SegmentBox[], xh: number, keep: readonly boolean[]): Piece[] {
  const order = boxes.map((b, i) => ({ b, i })).filter(({ i }) => keep[i]).sort((p, q) => p.b.minX + p.b.maxX - (q.b.minX + q.b.maxX));
  const out: Piece[] = [];
  const floor = 0.08 * xh;
  for (const { b, i } of order) {
    const w = Math.max(floor, b.maxX - b.minX);
    const small = Math.max(b.maxX - b.minX, b.maxY - b.minY) < 0.45 * xh;
    let best: Piece | undefined;
    let bestScore = 0;
    for (const p of out) {
      const overlap = Math.min(p.maxX, b.maxX) - Math.max(p.minX, b.minX);
      const pw = Math.max(floor, p.maxX - p.minX);
      const share = overlap / Math.min(w, pw);
      const cx = (b.minX + b.maxX) / 2;
      const over = small && cx >= p.minX - 0.15 * xh && cx <= p.maxX + 0.15 * xh;
      // A narrow stroke that touches a piece (the stem of an a, the bar of a t) belongs to it.
      const touches = overlap > -0.04 * xh && Math.min(b.maxX - b.minX, p.maxX - p.minX) < 0.3 * xh;
      const score = share > 0.5 ? share : over ? 0.5 : touches ? 0.4 : 0;
      if (score > bestScore) {
        best = p;
        bestScore = score;
      }
    }
    if (best) {
      best.minX = Math.min(best.minX, b.minX);
      best.maxX = Math.max(best.maxX, b.maxX);
      best.minY = Math.min(best.minY, b.minY);
      best.maxY = Math.max(best.maxY, b.maxY);
      best.strokes.push(i);
    } else out.push({ ...b, strokes: [i] });
  }
  // A piece can grow over a later one; join until none overlap by half.
  out.sort((p, q) => p.minX - q.minX);
  for (let k = 0; k + 1 < out.length; ) {
    const a = out[k]!;
    const b = out[k + 1]!;
    const overlap = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
    if (overlap > 0.5 * Math.min(Math.max(floor, a.maxX - a.minX), Math.max(floor, b.maxX - b.minX))) {
      out.splice(k, 2, { minX: Math.min(a.minX, b.minX), maxX: Math.max(a.maxX, b.maxX), minY: Math.min(a.minY, b.minY), maxY: Math.max(a.maxY, b.maxY), strokes: [...a.strokes, ...b.strokes] });
    } else k++;
  }
  for (const p of out) p.strokes.sort((a, b) => a - b);
  return out;
}

interface Letter {
  readonly char: string;
  readonly at: number;
  readonly word: number;
  /** Whether a space comes before it in the prompt. */
  readonly space: boolean;
  readonly width: number;
}

/** Where a letter's ink should be, in x-heights above (top) and below (bottom) the baseline. */
function placeProblem(char: string, mode: SegmentMode, box: SegmentBox, g: SegmentGuides): boolean {
  if (mode === "math") return false;
  const top = (g.baseline - box.minY) / g.xHeight;
  const bottom = (box.maxY - g.baseline) / g.xHeight;
  const lower = /^[a-z]$/.test(char);
  const capital = /^[A-Z0-9]$/.test(char);
  if (!lower && !capital) return false;
  const descends = lower && mode === "text" && DESCENDERS.has(char);
  if (descends && bottom < 0.2) return true;
  if (!descends && !(mode === "text" && char === "f") && bottom > 0.5) return true;
  const tall = capital || (mode === "text" && TALL_LOWER.has(char));
  if (tall) return top < 1.15;
  if (mode === "text" && DOTTED.has(char)) return top < 0.5;
  return top < 0.45 || top > 1.5;
}

const list = (chars: readonly string[]): string =>
  chars.length === 2 ? "your " + chars[0] + " from your " + chars[1] : "apart your " + chars.slice(0, -1).join(", ") + " and " + chars[chars.length - 1];

/**
 * Cuts the strokes of one written line into the prompt's letters. Spaces in the prompt are where
 * words break. Pieces that do not match one letter each are aligned by width and gap, at the least
 * cost; what stays uncertain is said in `unsure`.
 */
export function segmentWriting(options: SegmentOptions): Segmentation {
  const hand = options.hand ?? BUILTIN_HAND;
  const metrics: HandMetrics = hand.metrics ?? DEFAULT_METRICS;
  const mode = options.mode ?? "text";
  const g = options.guides;
  const xh = g.xHeight;
  const em = xh / metrics.xHeight;
  const raw = options.strokes.map((s) => s.samples.map((q) => ({ x: q.x, y: q.y })));
  const l = lean(raw);
  // Upright coordinates, so slanted letters do not overlap their neighbours.
  const up = raw.map((p) => p.map((q) => ({ x: q.x - l.m * (q.y - g.baseline), y: q.y })));
  const boxes: SegmentBox[] = up.map((p) =>
    p.length === 0 ? { minX: 0, maxX: 0, minY: g.baseline, maxY: g.baseline } : { minX: Math.min(...p.map((q) => q.x)), maxX: Math.max(...p.map((q) => q.x)), minY: Math.min(...p.map((q) => q.y)), maxY: Math.max(...p.map((q) => q.y)) },
  );
  const chars = Array.from(options.text);
  const letters: Letter[] = [];
  let word = 0;
  let space = false;
  chars.forEach((c, at) => {
    if (/\s/.test(c)) {
      if (letters.length > 0) space = true;
      return;
    }
    if (space) word++;
    letters.push({ char: c, at, word, space, width: inkWidth(hand, c, mode) * em });
    space = false;
  });
  const slant = l.found ? (Math.atan(-l.m) * 180) / Math.PI : undefined;
  const empty: Segmentation = { letters: [], unsure: [], spacing: { letterGaps: [], wordGaps: [], bottoms: [], heights: [], slant }, em };
  const ps = pieces(boxes, xh, raw.map((p) => p.length > 0));
  if (letters.length === 0 || ps.length === 0) {
    return letters.length === 0 ? empty : { ...empty, unsure: [{ chars: [...new Set(letters.map((x) => x.char))], words: "Nothing was written." }] };
  }

  // Widths are compared after one common scale, so a large or small hand is judged the same.
  const C = ps.length;
  const L = letters.length;
  const span = ps[C - 1]!.maxX - ps[0]!.minX;
  const gapsAll = ps.slice(1).map((p, i) => p.minX - ps[i]!.maxX);
  const words = letters[L - 1]!.word + 1;
  const sorted = [...gapsAll].sort((a, b) => b - a);
  let threshold = 0.45 * xh;
  if (words > 1 && sorted.length >= words - 1) {
    const last = sorted[words - 2]!;
    const next = sorted[words - 1] ?? 0;
    if (last > 1.3 * next) threshold = (last + next) / 2;
  }
  const expected = letters.reduce((a, x) => a + x.width, 0);
  const meanLetterGap = 0.15 * xh;
  const spaceGap = threshold * 1.6;
  const scale = Math.max(1e-9, (span - (L - words) * meanLetterGap - (words - 1) * spaceGap) / expected);
  const want = letters.map((x) => x.width * scale);

  // dp[i][j]: least cost of laying the first i pieces over the first j letters.
  const MAXK = 4;
  const INF = Number.POSITIVE_INFINITY;
  const dp: number[][] = Array.from({ length: C + 1 }, () => new Array<number>(L + 1).fill(INF));
  const from: ([number, number] | null)[][] = Array.from({ length: C + 1 }, () => new Array<[number, number] | null>(L + 1).fill(null));
  dp[0]![0] = 0;
  const unit = Math.max(1e-9, xh);
  for (let i = 0; i <= C; i++) {
    for (let j = 0; j <= L; j++) {
      const here = dp[i]![j]!;
      if (here === INF) continue;
      for (let a = 1; a <= MAXK && i + a <= C; a++) {
        for (let b = 1; b <= MAXK && j + b <= L; b++) {
          if (a > 1 && b > 1) continue;
          const first = ps[i]!;
          const lastP = ps[i + a - 1]!;
          const width = lastP.maxX - first.minX;
          const w = want.slice(j, j + b).reduce((s, v) => s + v, 0) + (b - 1) * meanLetterGap;
          let cost = ((width - w) / unit) ** 2;
          if (b > 1) cost += 0.6 * (b - 1);
          if (a > 1) {
            let inner = 0;
            for (let k = i + 1; k < i + a; k++) inner += Math.max(0, gapsAll[k - 1]! / unit);
            cost += 0.4 * (a - 1) + 2 * inner;
          }
          // The gap before this group: big where the prompt has a space, small where it does not.
          if (i > 0) {
            const gap = gapsAll[i - 1]!;
            cost += letters[j]!.space ? 3 * Math.max(0, (threshold - gap) / unit) : 3 * Math.max(0, (gap - threshold) / unit);
          }
          // A space inside a group of letters breaks the group.
          for (let k = j + 1; k < j + b; k++) if (letters[k]!.space) cost += 4;
          const total = here + cost;
          if (total < dp[i + a]![j + b]!) {
            dp[i + a]![j + b] = total;
            from[i + a]![j + b] = [i, j];
          }
        }
      }
    }
  }
  const groups: { pieces: Piece[]; letters: number[] }[] = [];
  if (dp[C]![L] === INF) {
    return { ...empty, unsure: [{ chars: [...new Set(letters.map((x) => x.char))], words: "I could not match your writing to the words." }] };
  }
  for (let i = C, j = L; i > 0 || j > 0; ) {
    const [pi, pj] = from[i]![j]!;
    groups.unshift({ pieces: ps.slice(pi, i), letters: Array.from({ length: j - pj }, (_, k) => pj + k) });
    i = pi;
    j = pj;
  }

  const out: LetterPiece[] = [];
  const unsure: Unsure[] = [];
  for (const grp of groups) {
    const box: SegmentBox = {
      minX: Math.min(...grp.pieces.map((p) => p.minX)),
      maxX: Math.max(...grp.pieces.map((p) => p.maxX)),
      minY: Math.min(...grp.pieces.map((p) => p.minY)),
      maxY: Math.max(...grp.pieces.map((p) => p.maxY)),
    };
    const strokes = grp.pieces.flatMap((p) => p.strokes).sort((a, b) => a - b);
    if (grp.letters.length > 1) {
      const cs = grp.letters.map((k) => letters[k]!.char);
      unsure.push({ chars: [...new Set(cs)], words: new Set(cs).size === 1 ? "Your " + cs[0] + "s ran together." : "I could not tell " + list([...new Set(cs)]) + "." });
      continue;
    }
    const x = letters[grp.letters[0]!]!;
    let inner = 0;
    for (let k = 1; k < grp.pieces.length; k++) inner = Math.max(inner, grp.pieces[k]!.minX - grp.pieces[k - 1]!.maxX);
    const broken = inner > 0.35 * xh;
    const misplaced = placeProblem(x.char, mode, box, g);
    const sure = !broken && !misplaced;
    if (!sure) unsure.push({ chars: [x.char], words: broken ? "Your " + x.char + " came apart in pieces." : "I could not find your " + x.char + " clearly." });
    out.push({ char: x.char, at: x.at, word: x.word, strokes, box, sure });
  }

  // Spacing from the sure letters only.
  const letterGaps: number[] = [];
  const wordGaps: number[] = [];
  const bottoms: number[] = [];
  const heights: number[] = [];
  for (let k = 0; k < out.length; k++) {
    const a = out[k]!;
    if (!a.sure) continue;
    const b = out[k + 1];
    if (b && b.sure && b.at === nextAt(letters, a.at)) {
      const gap = (b.box.minX - a.box.maxX) / em;
      (b.word === a.word ? letterGaps : wordGaps).push(gap);
    }
    if (mode === "math") continue;
    const lower = /^[a-z]$/.test(a.char);
    if (/^[a-zA-Z0-9]$/.test(a.char) && !(lower && mode === "text" && DESCENDERS.has(a.char))) bottoms.push((a.box.maxY - g.baseline) / em);
    if (lower && (mode === "caps" || (!TALL_LOWER.has(a.char) && !DESCENDERS.has(a.char) && !DOTTED.has(a.char)))) heights.push((a.box.maxY - a.box.minY) / em);
  }
  return { letters: out, unsure, spacing: { letterGaps, wordGaps, bottoms, heights, slant }, em };
}

function nextAt(letters: readonly Letter[], at: number): number {
  const i = letters.findIndex((x) => x.at === at);
  return letters[i + 1]?.at ?? -1;
}

/** Strokes of one letter piece, as a trainer sample on the same guide lines. */
export function pieceStrokes(strokes: readonly Stroke[], piece: Pick<LetterPiece, "strokes">): Stroke[] {
  return piece.strokes.map((i) => strokes[i]!).filter((s) => s.samples.length > 0);
}

export interface SpacingFit {
  readonly letterGap?: number;
  readonly wordGap?: number;
  readonly baselineWander?: number;
  readonly sizeJitter?: number;
  readonly slant?: number;
  /** How many measures each value rests on. */
  readonly counts: { readonly letterGaps: number; readonly wordGaps: number; readonly bottoms: number; readonly heights: number; readonly slants: number };
}

const SIDE_BEARING = 0.06;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const round = (v: number, d = 1000): number => Math.round(v * d) / d + 0;

/**
 * Hand settings from the spacing of many written lines: the median letter and word gap (the
 * hand's gaps sit between side bearings, so those are taken off), the spread of the baseline,
 * the spread of x-height letters' size, and the mean lean. A value needs three measures.
 */
export function fitSpacing(samples: readonly SpacingSample[]): SpacingFit {
  const lg = samples.flatMap((s) => s.letterGaps);
  const wg = samples.flatMap((s) => s.wordGaps);
  const bt = samples.flatMap((s) => s.bottoms);
  const ht = samples.flatMap((s) => s.heights);
  const sl = samples.flatMap((s) => (s.slant === undefined ? [] : [s.slant]));
  const sd = (v: readonly number[]): number => {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
  };
  const out: { -readonly [K in keyof SpacingFit]?: SpacingFit[K] } = {};
  const letterGap = lg.length >= 3 ? clamp(median(lg) - 2 * SIDE_BEARING, -0.1, 0.4) : undefined;
  if (letterGap !== undefined) out.letterGap = round(letterGap);
  if (wg.length >= 3) out.wordGap = round(clamp(median(wg) - 2 * SIDE_BEARING - (letterGap ?? 0.04), 0.1, 1));
  if (bt.length >= 3) out.baselineWander = round(clamp(sd(bt), 0, 0.1));
  if (ht.length >= 3) {
    const m = ht.reduce((a, b) => a + b, 0) / ht.length;
    out.sizeJitter = round(clamp(m > 0 ? sd(ht) / m : 0, 0, 0.2));
  }
  if (sl.length >= 3) out.slant = round(clamp(sl.reduce((a, b) => a + b, 0) / sl.length, -30, 30), 2);
  return { ...out, counts: { letterGaps: lg.length, wordGaps: wg.length, bottoms: bt.length, heights: ht.length, slants: sl.length } };
}
