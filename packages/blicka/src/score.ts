/** Scoring a reading against the truth, for a test set of pages. Pure. */
import { editDistance, type Hunk, hunks, widen } from "./diff.ts";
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

export function score(options: { reading: Pick<Reading, "blocks">; truth: Truth }): Score {
  const { reading, truth } = options;
  const readNorm = reading.blocks.map(normBlock).join("\n");
  const truthNorm = truth.blocks.map(normBlock).join("\n");
  const distance = editDistance(readNorm, truthNorm);

  // Marks are placed on the raw content, where their offsets point.
  const readRaw = reading.blocks.map(blockContent);
  const truthRaw = truth.blocks.map(blockContent);
  const page = readRaw.join("\n");
  const truthPage = truthRaw.join("\n");
  const hs = hunks(page, truthPage);
  const wrongAt = new Uint8Array(page.length);
  for (const raw of hs) {
    const h = widen(raw, page, truthPage);
    wrongAt.fill(1, h.aStart, h.aEnd);
  }
  const covered = new Uint8Array(page.length);
  const marks: MarkScore[] = [];
  let unplaced = 0;
  let offset = 0;
  reading.blocks.forEach((b, i) => {
    const field = b.latex !== undefined ? "latex" : "text";
    for (const m of b.doubts) {
      if (m.in !== field) {
        unplaced++;
        continue;
      }
      const s = offset + m.at[0];
      const e = offset + m.at[1];
      covered.fill(1, s, e);
      const t = truthPage.slice(mapStart(hs, s), Math.max(mapStart(hs, s), mapEnd(hs, e)));
      const wrong = wrongAt.subarray(s, e).some((x) => x === 1);
      marks.push({
        block: i,
        at: m.at,
        read: m.read,
        truth: t,
        wrong,
        truthInAlternatives: m.alternatives.some((a) => same(a, t, field === "latex")),
      });
    }
    offset += readRaw[i]!.length + 1;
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
  const recall = scores.filter((s) => s.errorRecall !== undefined);
  return {
    pages: scores.length,
    exactRate: scores.length === 0 ? 0 : scores.filter((s) => s.exact).length / scores.length,
    cer: scores.reduce((n, s) => n + s.distance, 0) / Math.max(1, scores.reduce((n, s) => n + s.truthLength, 0)),
    markPrecision: ratio(onError.length, marks.length),
    errorRecall: recall.length === 0 ? undefined : recall.reduce((n, s) => n + s.errorRecall!, 0) / recall.length,
    alternativeHit: ratio(onError.filter((m) => m.truthInAlternatives).length, onError.length),
  };
}
