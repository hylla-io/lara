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
  /** An alternative is a look-alike of what was read: another valid reading of the same shape. */
  readonly lookAlike: boolean;
  /** The truth is among the alternatives (after normalisation). */
  readonly truthInAlternatives: boolean;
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
  /** Of the marks, the share on or beside an error; undefined when there are no marks. */
  readonly markNearError: number | undefined;
  /** Of the marks, the share whose alternatives hold a look-alike; undefined when there are no marks. */
  readonly markLookAlike: number | undefined;
  /** Of the marks, the share with either; undefined when there are no marks. */
  readonly markUseful: number | undefined;
  /** Of the wrongly read characters, the share within one character of a mark; undefined when none were wrong. */
  readonly errorRecall: number | undefined;
  /** Of the marks on an error, the share whose alternatives held the truth; undefined when none. */
  readonly alternativeHit: number | undefined;
  /** Doubt marks not scored: in the other field, or only on a label or a line break. */
  readonly unplacedMarks: number;
  /** Characters of the reading that were misread; the denominator of errorRecall. */
  readonly wrongChars: number;
  /** Of those, how many sat within one character of a mark. */
  readonly wrongCovered: number;
  /** Of those, how many sat under a mark. */
  readonly wrongUnder: number;
}

/**
 * Shapes handwriting lets stand for each other, beyond letter case and accents, which always do.
 * A caller adds a person's own (a style sheet's confusables) through `lookAlikes`.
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
 *   or one character either side; an empty span is neither. It is "lookAlike" when an
 *   alternative differs from what was read only by case, accents or a look-alike group.
 * - errorRecall: wrong characters within one character of a mark, over all wrong characters.
 *   markNearError and markLookAlike: such marks over all marks; markUseful: either.
 *   alternativeHit: of the marks on an error, those whose alternatives hold the truth there.
 * - Each is undefined when its denominator is 0.
 */
export function score(options: { reading: Pick<Reading, "blocks">; truth: Truth; lookAlikes?: readonly (readonly string[])[] }): Score {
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
      marks.push({
        block: i,
        at: m.at,
        read: m.read,
        truth: t,
        wrong,
        nearError,
        lookAlike: m.alternatives.some((a) => looksAlike(m.read, a, options.lookAlikes ?? LOOK_ALIKES)),
        truthInAlternatives: m.alternatives.some((a) => same(a, t, field === "latex")),
      });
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
  return {
    exact: readNorm === truthNorm,
    distance,
    truthLength: truthNorm.length,
    cer: distance / Math.max(1, truthNorm.length),
    marks,
    ...markShares(marks),
    errorRecall: ratio(wrongCovered, wrongChars),
    unplacedMarks: unplaced,
    wrongChars,
    wrongCovered,
    wrongUnder,
  };
}

function markShares(marks: readonly MarkScore[]): Pick<Score, "markNearError" | "markLookAlike" | "markUseful" | "alternativeHit"> {
  const onError = marks.filter((m) => m.wrong);
  return {
    markNearError: ratio(marks.filter((m) => m.nearError).length, marks.length),
    markLookAlike: ratio(marks.filter((m) => m.lookAlike).length, marks.length),
    markUseful: ratio(marks.filter((m) => m.nearError || m.lookAlike).length, marks.length),
    alternativeHit: ratio(onError.filter((m) => m.truthInAlternatives).length, onError.length),
  };
}

export interface SetScore {
  readonly pages: number;
  /** Share of pages read exactly. */
  readonly exactRate: number;
  /** Total distance over total truth length, so long pages weigh more. */
  readonly cer: number;
  readonly markNearError: number | undefined;
  readonly markLookAlike: number | undefined;
  readonly markUseful: number | undefined;
  readonly errorRecall: number | undefined;
  readonly alternativeHit: number | undefined;
}

/** The scores of a test set folded into one: every share is pooled over marks or characters, not pages. */
export function summarise(scores: readonly Score[]): SetScore {
  return {
    pages: scores.length,
    exactRate: scores.length === 0 ? 0 : scores.filter((s) => s.exact).length / scores.length,
    cer: scores.reduce((n, s) => n + s.distance, 0) / Math.max(1, scores.reduce((n, s) => n + s.truthLength, 0)),
    ...markShares(scores.flatMap((s) => s.marks)),
    errorRecall: ratio(
      scores.reduce((n, s) => n + s.wrongCovered, 0),
      scores.reduce((n, s) => n + s.wrongChars, 0),
    ),
  };
}
