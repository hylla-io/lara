/** Scoring a reading against the truth, for a test set of pages. Pure. */
import { editDistance, type Hunk, MEANINGLESS, significantHunks, widen } from "./diff.ts";
import { normaliseLatex, normaliseText } from "./normalise.ts";
import { type Block, blockContent, type Reading } from "./reading.ts";

/** The true content of a page, block by block, in reading order. */
export interface Truth {
  readonly blocks: readonly Pick<Block, "text" | "latex">[];
}

export interface MarkScore {
  readonly block: number;
  readonly at: readonly [number, number];
  readonly read: string;
  /** What the truth holds at the same place. */
  readonly truth: string;
  /** The marked characters hold an error. */
  readonly wrong: boolean;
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
  /** Of the marks, the share that sat on an error; undefined when there are no marks. */
  readonly markPrecision: number | undefined;
  /** Of the wrongly read characters, the share inside a mark; undefined when none were wrong. */
  readonly errorRecall: number | undefined;
  /** Of the marks on an error, the share whose alternatives held the truth; undefined when none. */
  readonly alternativeHit: number | undefined;
  /** Doubt marks in a field other than the block's content field, which are not scored. */
  readonly unplacedMarks: number;
  /** Characters of the reading that were misread; the denominator of errorRecall. */
  readonly wrongChars: number;
  /** Of those, how many sat inside a mark. */
  readonly wrongCovered: number;
}

const normBlock = (b: Pick<Block, "text" | "latex">): string =>
  b.latex !== undefined ? normaliseLatex(b.latex) : normaliseText(b.text ?? "");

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
 * Scores a reading. `exact`, `distance` and `cer` compare the normalised pages in reading
 * order, so a block in the wrong place costs. Marks are judged on misreading only: a block whose
 * normalised content equals a truth block (in any place) holds no wrong character, and among the
 * rest, differences of spacing and braces alone are not wrong.
 *
 * The rules:
 * - A block's content is its LaTeX when it has some, else its text; pages join blocks by "\n".
 * - cer is the edit distance over the normalised truth's length, at least 1: an empty truth
 *   with anything read has cer equal to the characters read.
 * - Wrong characters are those of the reading inside a significant hunk against the truth; a
 *   character the reading left out is charged to its neighbour (widen), so it can be marked.
 * - A mark counts in its block's content field only; a mark in the other field is unplaced and
 *   not scored. Its span is clamped to the field. It is "wrong" (on an error) when any
 *   character under it is wrong; an empty span is on no error.
 * - markPrecision: marks on an error over all marks. errorRecall: wrong characters under a mark
 *   over all wrong characters. alternativeHit: of the marks on an error, those whose
 *   alternatives hold the truth there (LaTeX by normal form; text with spaces ignored).
 * - Each is undefined when its denominator is 0.
 */
export function score(options: { reading: Pick<Reading, "blocks">; truth: Truth }): Score {
  const { reading, truth } = options;
  const readNorms = reading.blocks.map(normBlock);
  const truthNorms = truth.blocks.map(normBlock);
  const readNorm = readNorms.join("\n");
  const truthNorm = truthNorms.join("\n");
  const distance = editDistance(readNorm, truthNorm);

  // Blocks read exactly right, wherever they sit, are set aside; the rest are compared as one page.
  const usedTruth = new Set<number>();
  const exactBlock = readNorms.map((n) => {
    const j = truthNorms.findIndex((t, k) => !usedTruth.has(k) && t === n);
    if (j < 0) return false;
    usedTruth.add(j);
    return true;
  });
  const readRaw = reading.blocks.map(blockContent);
  const rest = readRaw.map((_, i) => i).filter((i) => !exactBlock[i]);
  const start = new Map<number, number>();
  let at = 0;
  for (const i of rest) {
    start.set(i, at);
    at += readRaw[i]!.length + 1;
  }
  const page = rest.map((i) => readRaw[i]!).join("\n");
  const truthPage = truth.blocks.filter((_, j) => !usedTruth.has(j)).map(blockContent).join("\n");
  const hs = significantHunks(page, truthPage, MEANINGLESS).map((h) => widen(h, page, truthPage));
  const wrongAt = new Uint8Array(page.length);
  for (const h of hs) wrongAt.fill(1, h.aStart, h.aEnd);

  const covered = new Uint8Array(page.length);
  const marks: MarkScore[] = [];
  let unplaced = 0;
  reading.blocks.forEach((b, i) => {
    const field = b.latex !== undefined ? "latex" : "text";
    const length = readRaw[i]!.length;
    for (const m of b.doubts) {
      if (m.in !== field) {
        unplaced++;
        continue;
      }
      const from = Math.max(0, Math.min(length, m.at[0]));
      const to = Math.max(from, Math.min(length, m.at[1]));
      const offset = start.get(i);
      let t: string;
      let wrong: boolean;
      if (offset === undefined) {
        t = readRaw[i]!.slice(from, to);
        wrong = false;
      } else {
        const s = offset + from;
        const e = offset + to;
        covered.fill(1, s, e);
        t = truthPage.slice(mapStart(hs, s), Math.max(mapStart(hs, s), mapEnd(hs, e)));
        wrong = wrongAt.subarray(s, e).some((x) => x === 1);
      }
      marks.push({
        block: i,
        at: m.at,
        read: m.read,
        truth: t,
        wrong,
        truthInAlternatives: m.alternatives.some((a) => same(a, t, field === "latex")),
      });
    }
  });
  let wrongChars = 0;
  let wrongCovered = 0;
  wrongAt.forEach((w, i) => {
    if (w === 1) {
      wrongChars++;
      if (covered[i] === 1) wrongCovered++;
    }
  });
  const onError = marks.filter((m) => m.wrong);
  return {
    exact: readNorm === truthNorm,
    distance,
    truthLength: truthNorm.length,
    cer: distance / Math.max(1, truthNorm.length),
    marks,
    markPrecision: ratio(onError.length, marks.length),
    errorRecall: ratio(wrongCovered, wrongChars),
    alternativeHit: ratio(onError.filter((m) => m.truthInAlternatives).length, onError.length),
    unplacedMarks: unplaced,
    wrongChars,
    wrongCovered,
  };
}

export interface SetScore {
  readonly pages: number;
  /** Share of pages read exactly. */
  readonly exactRate: number;
  /** Total distance over total truth length, so long pages weigh more. */
  readonly cer: number;
  readonly markPrecision: number | undefined;
  readonly errorRecall: number | undefined;
  readonly alternativeHit: number | undefined;
}

/** The scores of a test set folded into one. */
export function summarise(scores: readonly Score[]): SetScore {
  const marks = scores.flatMap((s) => s.marks);
  const onError = marks.filter((m) => m.wrong);
  return {
    pages: scores.length,
    exactRate: scores.length === 0 ? 0 : scores.filter((s) => s.exact).length / scores.length,
    cer: scores.reduce((n, s) => n + s.distance, 0) / Math.max(1, scores.reduce((n, s) => n + s.truthLength, 0)),
    markPrecision: ratio(onError.length, marks.length),
    errorRecall: ratio(
      scores.reduce((n, s) => n + s.wrongCovered, 0),
      scores.reduce((n, s) => n + s.wrongChars, 0),
    ),
    alternativeHit: ratio(onError.filter((m) => m.truthInAlternatives).length, onError.length),
  };
}
