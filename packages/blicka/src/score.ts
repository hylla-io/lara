/** Scoring a reading against the truth, for a test set of pages. Pure. */
import { editDistance, type Hunk, MEANINGLESS, significantHunks, widen } from "./diff.ts";
import { type LineUnit, pageLines } from "./lines.ts";
import { normaliseLatex, normaliseText } from "./normalise.ts";
import type { Block, Reading } from "./reading.ts";

/** The true content of a page, block by block, in reading order. */
export interface Truth {
  readonly blocks: readonly Pick<Block, "text" | "latex" | "label">[];
}

export interface MarkScore {
  readonly block: number;
  readonly at: readonly [number, number];
  readonly read: string;
  /** What the truth holds at the same place. */
  readonly truth: string;
  /** The marked characters hold an error. */
  readonly wrong: boolean;
  /** An error sits under the mark or right next to it (one character either side). */
  readonly nearError: boolean;
  /** The truth is among the alternatives (after normalisation). */
  readonly truthInAlternatives: boolean;
  /**
   * The mark earned its place: a character under it is wrong, or the reading differs from the
   * truth and the truth is among its alternatives. Anything else is a false alarm.
   */
  readonly earned: boolean;
}

export interface Score {
  /** The normalised page equals the normalised truth. */
  readonly exact: boolean;
  /** Edit distance between the normalised pages. */
  readonly distance: number;
  readonly truthLength: number;
  /** Character error rate: distance over the normalised truth's length (over 1 when empty). */
  readonly cer: number;
  readonly marks: readonly MarkScore[];
  /** Of the marked characters, the share that earned a mark; undefined when nothing is marked. */
  readonly precision: number | undefined;
  /** Of the wrongly read characters, the share under a mark; undefined when none were wrong. */
  readonly recall: number | undefined;
  /** As recall, but a wrong character within one character of a mark counts too. */
  readonly recallWithSlack: number | undefined;
  /** Of all characters read, the share under a mark; undefined when nothing was read. */
  readonly coverage: number | undefined;
  /** The harmonic mean of precision and (strict) recall; undefined when either is. */
  readonly f1: number | undefined;
  /** Of the marks on an error, the share whose alternatives held the truth; undefined when none. */
  readonly alternativeHit: number | undefined;
  /** Doubt marks not scored: in the other field, or only on a label or a line break. */
  readonly unplacedMarks: number;
  /** Characters of the reading's line bodies, spaces left out; the denominator of coverage. */
  readonly readChars: number;
  /** Characters (not spaces) under at least one mark. */
  readonly markedChars: number;
  /** Of those, the ones that earned a mark. */
  readonly earnedChars: number;
  /** Characters of the reading that were misread; the denominator of recall. */
  readonly wrongChars: number;
  /** Of those, how many sat within one character of a mark. */
  readonly wrongCovered: number;
  /** Of those, how many sat under a mark. */
  readonly wrongUnder: number;
}

/**
 * Shapes handwriting lets stand for each other, beyond letter case and accents, which always do.
 * Not used in scoring, which judges marks against the truth; a caller passes a person's own groups.
 */
export const LOOK_ALIKES: readonly (readonly string[])[] = [
  ["0", "o"], ["1", "l", "i", "|"], ["1", "7"], ["5", "s"], ["2", "z"], ["9", "g", "q"], ["6", "b"], ["u", "v"], ["x", "×"], ["t", "+"],
];

/** Lower case with accents gone: "Ä" and "a" fold alike. */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** True when b is a different string that reads as a, by case, accents or a look-alike group. */
export function looksAlike(a: string, b: string, groups: readonly (readonly string[])[] = LOOK_ALIKES): boolean {
  if (a === b) return false;
  const fa = [...fold(a)];
  const fb = [...fold(b)];
  if (fa.length !== fb.length) return false;
  const lowered = groups.map((g) => g.map(fold));
  return fa.every((x, k) => x === fb[k] || lowered.some((g) => g.includes(x) && g.includes(fb[k]!)));
}

const normUnit = (u: Pick<LineUnit, "field" | "body">): string => (u.field === "latex" ? normaliseLatex(u.body) : normaliseText(u.body));

const same = (a: string, b: string, latex: boolean): boolean =>
  latex ? normaliseLatex(a) === normaliseLatex(b) : normaliseText(a).replace(/\s+/g, "") === normaliseText(b).replace(/\s+/g, "");

function mapStart(hs: readonly Hunk[], p: number): number {
  let shift = 0;
  for (const h of hs) {
    if (p < h.aStart) break;
    if (p < h.aEnd) return h.bStart;
    shift = h.bEnd - h.aEnd;
  }
  return p + shift;
}

function mapEnd(hs: readonly Hunk[], p: number): number {
  let shift = 0;
  for (const h of hs) {
    if (p <= h.aStart) break;
    if (p <= h.aEnd) return h.bEnd;
    shift = h.bEnd - h.aEnd;
  }
  return p + shift;
}

const ratio = (n: number, d: number): number | undefined => (d === 0 ? undefined : n / d);

/**
 * Scores a reading. Both sides are first cut into written lines (pageLines): a block holding two
 * written lines is two lines, and each line's list number ("2.") is a label, kept out of the
 * body and out of every measure here; labels are compared by the caller.
 *
 * The rules:
 * - A block's content is its LaTeX when it has some, else its text. Lines break at a newline,
 *   and in LaTeX outside an environment also at \\. Pages join line bodies by "\n".
 * - `exact`, `distance` and `cer` compare the normalised pages in reading order, so a line
 *   in the wrong place costs. cer is the distance over the normalised truth's length, at least 1.
 * - Marks are judged on misreading only: a line whose normalised body equals a truth line (in
 *   any place) holds no wrong character; among the rest, differences of spacing and braces alone
 *   are not wrong. A character the reading left out is charged to its neighbour (widen).
 * - A mark keeps its offsets into its block's field; they are carried into the lines it covers.
 *   A mark in the other field, or only on a label or a line break, is unplaced and not scored.
 * - A mark is "wrong" when a character under it is wrong, and "nearError" when one is under it
 *   or one character either side; an empty span is neither.
 * - The marks are judged with the truth in hand, character by character, so a reader that marks
 *   everything does not win. A marked character is earned when it is wrong, or when its mark's
 *   reading differs from the truth there and the truth is among the mark's alternatives. A mark
 *   on a character read right is a false alarm, however alike its alternatives look: case
 *   folding would make every letter a look-alike of its other case.
 * - precision: earned marked characters over marked characters. recall: wrong characters under
 *   a mark over wrong characters, with no slack; recallWithSlack also counts a wrong character
 *   one character from a mark. coverage: marked characters over all characters read, so wide
 *   or many marks show. Spaces are left out of precision and coverage. f1: the harmonic mean of precision and recall.
 *   alternativeHit: of the marks on an error, those whose alternatives hold the truth there.
 * - Each is undefined when its denominator is 0.
 */
export function score(options: { reading: Pick<Reading, "blocks">; truth: Truth }): Score {
  const { reading, truth } = options;
  const readUnits = pageLines(reading.blocks).filter((u) => normUnit(u) !== "");
  const truthUnits = pageLines(truth.blocks).filter((u) => normUnit(u) !== "");
  const readNorms = readUnits.map(normUnit);
  const truthNorms = truthUnits.map(normUnit);
  const readNorm = readNorms.join("\n");
  const truthNorm = truthNorms.join("\n");
  const distance = editDistance(readNorm, truthNorm);

  // Lines read exactly right, wherever they sit, are set aside; the rest are compared as one page.
  const usedTruth = new Set<number>();
  const exactUnit = readNorms.map((n) => {
    const j = truthNorms.findIndex((t, k) => !usedTruth.has(k) && t === n);
    if (j < 0) return false;
    usedTruth.add(j);
    return true;
  });
  const pageAt = new Map<LineUnit, number>();
  let at = 0;
  const rest = readUnits.filter((_, k) => !exactUnit[k]);
  for (const u of rest) {
    pageAt.set(u, at);
    at += u.body.length + 1;
  }
  const page = rest.map((u) => u.body).join("\n");
  const truthPage = truthUnits.filter((_, j) => !usedTruth.has(j)).map((u) => u.body).join("\n");
  const hs = significantHunks(page, truthPage, MEANINGLESS).map((h) => widen(h, page, truthPage));
  const wrongAt = new Uint8Array(page.length);
  for (const h of hs) wrongAt.fill(1, h.aStart, h.aEnd);
  const wrongIn = (s: number, e: number): boolean => wrongAt.subarray(Math.max(0, s), Math.max(0, e)).some((x) => x === 1);

  // Every character of every line read, exact lines too, so coverage and precision see all marks.
  // Spaces are not written, so they are neither counted nor marked.
  const fullAt = new Map<LineUnit, number>();
  let fullLength = 0;
  for (const u of readUnits) {
    fullAt.set(u, fullLength);
    fullLength += u.body.length;
  }
  const space = new Uint8Array(fullLength);
  for (const u of readUnits) for (let c = 0; c < u.body.length; c++) if (/\s/.test(u.body[c]!)) space[fullAt.get(u)! + c] = 1;
  const readChars = fullLength - space.reduce((n, x) => n + x, 0);
  const wrongFull = new Uint8Array(fullLength);
  for (const u of rest) {
    const p = pageAt.get(u)!;
    const f = fullAt.get(u)!;
    for (let c = 0; c < u.body.length; c++) if (wrongAt[p + c] === 1) wrongFull[f + c] = 1;
  }
  const marked = new Uint8Array(fullLength);
  const earnedAt = new Uint8Array(fullLength);

  const under = new Uint8Array(page.length);
  const near = new Uint8Array(page.length);
  const marks: MarkScore[] = [];
  let unplaced = 0;
  reading.blocks.forEach((b, i) => {
    const field = b.latex !== undefined ? "latex" : "text";
    const raw = (field === "latex" ? b.latex : b.text) ?? "";
    const units = readUnits.filter((u) => u.block === i);
    for (const m of b.doubts) {
      if (m.in !== field) {
        unplaced++;
        continue;
      }
      const from = Math.max(0, Math.min(raw.length, m.at[0]));
      const to = Math.max(from, Math.min(raw.length, m.at[1]));
      const hit = units.filter((u) => (from === to ? u.start <= from && from <= u.end : u.start < to && from < u.end));
      if (hit.length === 0) {
        unplaced++;
        continue;
      }
      const onPage = hit.filter((u) => pageAt.has(u));
      let t: string;
      let wrong = false;
      let nearError = false;
      if (onPage.length === 0) {
        t = raw.slice(from, to);
      } else {
        const first = onPage[0]!;
        const last = onPage[onPage.length - 1]!;
        const s = pageAt.get(first)! + Math.max(from, first.start) - first.start;
        const e = pageAt.get(last)! + Math.min(to, last.end) - last.start;
        t = truthPage.slice(mapStart(hs, s), Math.max(mapStart(hs, s), mapEnd(hs, e)));
        if (e > s) {
          under.fill(1, s, e);
          near.fill(1, Math.max(0, s - 1), Math.min(page.length, e + 1));
          wrong = wrongIn(s, e);
          nearError = wrongIn(s - 1, e + 1);
        }
      }
      const truthInAlternatives = m.alternatives.some((a) => same(a, t, field === "latex"));
      // A right reading whose alternatives hold the truth cannot happen; a wrong one that offered it earns every character.
      const offeredTruth = truthInAlternatives && !same(m.read, t, field === "latex");
      let earned = false;
      for (const u of hit) {
        const f = fullAt.get(u)!;
        for (let c = Math.max(from, u.start) - u.start; c < Math.min(to, u.end) - u.start; c++) {
          if (space[f + c] === 1) continue;
          marked[f + c] = 1;
          if (offeredTruth || wrongFull[f + c] === 1) {
            earnedAt[f + c] = 1;
            earned = true;
          }
        }
      }
      marks.push({ block: i, at: m.at, read: m.read, truth: t, wrong, nearError, truthInAlternatives, earned });
    }
  });
  let wrongChars = 0;
  let wrongCovered = 0;
  let wrongUnder = 0;
  wrongAt.forEach((w, i) => {
    if (w !== 1) return;
    wrongChars++;
    if (near[i] === 1) wrongCovered++;
    if (under[i] === 1) wrongUnder++;
  });
  const counts = {
    readChars,
    markedChars: marked.reduce((n, x) => n + x, 0),
    earnedChars: earnedAt.reduce((n, x) => n + x, 0),
    wrongChars,
    wrongCovered,
    wrongUnder,
  };
  return {
    exact: readNorm === truthNorm,
    distance,
    truthLength: truthNorm.length,
    cer: distance / Math.max(1, truthNorm.length),
    marks,
    ...measures(counts),
    alternativeHit: alternativeHit(marks),
    unplacedMarks: unplaced,
    ...counts,
  };
}

type Counts = Pick<Score, "readChars" | "markedChars" | "earnedChars" | "wrongChars" | "wrongCovered" | "wrongUnder">;

function measures(c: Counts): Pick<Score, "precision" | "recall" | "recallWithSlack" | "coverage" | "f1"> {
  const precision = ratio(c.earnedChars, c.markedChars);
  const recall = ratio(c.wrongUnder, c.wrongChars);
  const f1 = precision === undefined || recall === undefined ? undefined : precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return { precision, recall, recallWithSlack: ratio(c.wrongCovered, c.wrongChars), coverage: ratio(c.markedChars, c.readChars), f1 };
}

function alternativeHit(marks: readonly MarkScore[]): number | undefined {
  const onError = marks.filter((m) => m.wrong);
  return ratio(onError.filter((m) => m.truthInAlternatives).length, onError.length);
}

export interface SetScore {
  readonly pages: number;
  /** Share of pages read exactly. */
  readonly exactRate: number;
  /** Total distance over total truth length, so long pages weigh more. */
  readonly cer: number;
  readonly precision: number | undefined;
  readonly recall: number | undefined;
  readonly recallWithSlack: number | undefined;
  readonly coverage: number | undefined;
  readonly f1: number | undefined;
  readonly alternativeHit: number | undefined;
}

/** The scores of a test set folded into one: every share is pooled over marks or characters, not pages. */
export function summarise(scores: readonly Score[]): SetScore {
  const total = (k: keyof Counts): number => scores.reduce((n, s) => n + s[k], 0);
  return {
    pages: scores.length,
    exactRate: scores.length === 0 ? 0 : scores.filter((s) => s.exact).length / scores.length,
    cer: scores.reduce((n, s) => n + s.distance, 0) / Math.max(1, scores.reduce((n, s) => n + s.truthLength, 0)),
    ...measures({
      readChars: total("readChars"),
      markedChars: total("markedChars"),
      earnedChars: total("earnedChars"),
      wrongChars: total("wrongChars"),
      wrongCovered: total("wrongCovered"),
      wrongUnder: total("wrongUnder"),
    }),
    alternativeHit: alternativeHit(scores.flatMap((s) => s.marks)),
  };
}
