/**
 * Scoring readings against the truth: per item and contestant, then folded per condition. Pure.
 *
 * The rules:
 * - Lines: both sides are cut by blicka's pageLines, so a block or truth entry holding two
 *   written lines (a newline, or \\ in LaTeX outside an environment) is two lines. Figures and
 *   crossed-out blocks are left out, as the truth leaves them out.
 * - Labels: a list number before a line ("2."), in a label field, its own block or the line's
 *   start, is kept apart from the body. Lines compare by body; labels are counted on their own:
 *   of the truth lines with a label, those whose paired reading line has the same number.
 * - Two lines are the same (sameLine) when, of one kind, their normal forms are equal; of
 *   different kinds, when they are equal with all spaces and outer dollar signs gone, or their
 *   LaTeX normal forms are then equal. So "$x = 2$" as text matches the math line x=2.
 * - Lines right: the pairs of a longest common subsequence of same lines, in order. Math
 *   right: those pairs where both sides are math.
 * - Misreadings: each truth line left over is paired with the closest reading line left over
 *   (edit distance of normal forms, closest first, each reading line once, never further than
 *   the truth line is long); with none, it was not read, at a distance of its whole length.
 * - Page scores (cer, doubts) are blicka's score, with each matched truth line spelt as the
 *   reading spelt it, so typing differences that the normal forms ignore do not move marks.
 *   Doubt columns, judged with the truth: precision (of the marked characters, those wrong, or
 *   whose mark offered the truth), recall (wrong characters under a mark; with one character of
 *   slack as a second number), coverage (marked characters over all read) and F1 of precision
 *   and strict recall, so a reader that marks everything shows low precision and high coverage.
 * - A failed reading scores as an empty page. A lost one (possibly paid, result lost) shows in
 *   the per-item table but is left out of every summary: nothing is known of what it read.
 * - Only the newest result of each key counts, so a lost reading read again replaces it.
 */
import { type Block, editDistance, normaliseLatex, normaliseText, pageLines, sameLabel, type Score, score, summarise, type Truth } from "blicka";
import { type Condition, latestResults, type ResultLine } from "./results.ts";
import type { TestItem, TruthFile } from "./testset.ts";

export interface Line {
  readonly kind: "text" | "math";
  /** Text as written, or LaTeX, without its label. */
  readonly content: string;
  /** The list number before the line, as written ("2."). */
  readonly label?: string;
}

export interface Misreading {
  readonly itemId: string;
  readonly truth: string;
  /** The closest line read, or "" when nothing was read there. */
  readonly reading: string;
  readonly distance: number;
}

export interface ItemScore {
  readonly key: string;
  readonly condition: Condition;
  readonly contestant: string;
  readonly itemId: string;
  readonly outcome: ResultLine["outcome"];
  readonly truthLines: number;
  readonly linesRight: number;
  readonly mathLines: number;
  /** Math lines of the truth matched by an equivalent LaTeX line, after normalisation. */
  readonly mathRight: number;
  /** Truth lines with a label. */
  readonly labels: number;
  /** Of those, the ones whose paired reading line carries the same number. */
  readonly labelsRight: number;
  /** blicka's score of the page: distance, CER and the doubt marks. */
  readonly page: Score;
  readonly costUsd: number;
  readonly ms: number;
  readonly misreadings: readonly Misreading[];
}

type Lined = Pick<Block, "text" | "latex" | "label"> & { readonly kind: "text" | "math" };

function linesOf(entries: readonly Lined[]): Line[] {
  return pageLines(entries).map((u) => ({ kind: entries[u.block]!.kind, content: u.body, ...(u.label !== undefined ? { label: u.label } : {}) }));
}

export function truthLines(truth: Pick<TruthFile, "lines">): Line[] {
  return linesOf(
    truth.lines.map((l): Lined => ({
      ...(l.kind === "math" ? { kind: "math", latex: l.latex ?? "" } : { kind: "text", text: l.text ?? "" }),
      ...(l.label !== undefined ? { label: l.label } : {}),
    })),
  );
}

/** Text and math blocks as lines; figures and crossed-out work are not in the truth, so they are left out. */
export function readingLines(blocks: readonly Block[]): Line[] {
  return linesOf(blocks.flatMap((b): Lined[] => (b.kind === "math" ? [{ ...b, kind: "math", latex: b.latex ?? b.text ?? "" }] : b.kind === "text" ? [{ ...b, kind: "text" }] : [])));
}

const bare = (s: string): string => normaliseText(s).replace(/^\$+|\$+$/g, "").replace(/\s+/g, "");

export function normaliseLine(line: Line): string {
  return line.kind === "math" ? normaliseLatex(line.content) : normaliseText(line.content);
}

/** Same kind: equal normal forms. Different kinds: equal once spaces and outer dollar signs go. */
export function sameLine(a: Line, b: Line): boolean {
  if (a.kind === b.kind) return normaliseLine(a) === normaliseLine(b);
  return bare(a.content) === bare(b.content) || normaliseLatex(bare(a.content)) === normaliseLatex(bare(b.content));
}

/** Pairs of equal lines, in order: a longest common subsequence. Returns [truth index, read index]. */
export function alignLines(truth: readonly Line[], read: readonly Line[]): Array<readonly [number, number]> {
  const n = truth.length;
  const m = read.length;
  const table: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      table[i]![j] = sameLine(truth[i]!, read[j]!) ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    }
  }
  const pairs: Array<readonly [number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (sameLine(truth[i]!, read[j]!)) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) i++;
    else j++;
  }
  return pairs;
}

/**
 * The truth as blicka's score wants it. A truth line matched by an equal reading line takes the
 * reading's own spelling, so that doubt marks, which blicka places on the raw text, are not
 * judged against differences of typing (x^{2} against x^2) that the normal forms ignore.
 */
function toTruth(lines: readonly Line[], read: readonly Line[], pairs: ReadonlyArray<readonly [number, number]>): Truth {
  const spelt = new Map(pairs.filter(([t, r]) => lines[t]!.kind === read[r]!.kind).map(([t, r]) => [t, read[r]!.content]));
  return { blocks: lines.map((l, i) => ({ ...(l.kind === "math" ? { latex: spelt.get(i) ?? l.content } : { text: spelt.get(i) ?? l.content }), ...(l.label !== undefined ? { label: l.label } : {}) })) };
}

export function scoreResult(options: { item: TestItem; result: ResultLine }): ItemScore {
  const { item, result } = options;
  const truth = truthLines(item.truth);
  const blocks = result.outcome === "ok" ? (result.blocks ?? []).filter((b) => b.kind === "text" || b.kind === "math") : [];
  const read = readingLines(blocks);
  const pairs = alignLines(truth, read);
  const matchedT = new Set(pairs.map(([t]) => t));
  const matchedR = new Set(pairs.map(([, r]) => r));
  // Unmatched lines pair up closest first, each reading line once; a truth line left over was not read.
  const openT = truth.map((_, i) => i).filter((i) => !matchedT.has(i));
  const openR = read.map((_, i) => i).filter((i) => !matchedR.has(i));
  const candidates = openT
    .flatMap((t) => openR.map((r) => ({ t, r, d: editDistance(normaliseLine(read[r]!), normaliseLine(truth[t]!)) })))
    .filter((c) => c.d <= normaliseLine(truth[c.t]!).length)
    .sort((a, b) => a.d - b.d || a.t - b.t || a.r - b.r);
  const paired = new Map<number, { r: number; d: number }>();
  const usedR = new Set<number>();
  for (const c of candidates) {
    if (paired.has(c.t) || usedR.has(c.r)) continue;
    paired.set(c.t, { r: c.r, d: c.d });
    usedR.add(c.r);
  }
  const misreadings: Misreading[] = openT.map((t) => {
    const p = paired.get(t);
    const content = truth[t]!.content;
    return p ? { itemId: item.id, truth: content, reading: read[p.r]!.content, distance: p.d } : { itemId: item.id, truth: content, reading: "", distance: normaliseLine(truth[t]!).length };
  });
  const readFor = new Map<number, number>([...pairs, ...[...paired].map(([t, p]) => [t, p.r] as const)]);
  const labelled = truth.map((l, i) => [l, i] as const).filter(([l]) => l.label !== undefined);
  return {
    key: result.key,
    condition: result.condition,
    contestant: result.contestant,
    itemId: item.id,
    outcome: result.outcome,
    truthLines: truth.length,
    linesRight: pairs.length,
    mathLines: truth.filter((l) => l.kind === "math").length,
    mathRight: pairs.filter(([t, r]) => truth[t]!.kind === "math" && read[r]!.kind === "math").length,
    labels: labelled.length,
    labelsRight: labelled.filter(([l, i]) => readFor.has(i) && sameLabel(l.label, read[readFor.get(i)!]!.label)).length,
    page: score({ reading: { blocks }, truth: toTruth(truth, read, pairs) }),
    costUsd: result.costUsd,
    ms: result.ms,
    misreadings,
  };
}

/** Scores the newest result of each key whose item is in the set; results for other items are left out. */
export function scoreRun(options: { items: readonly TestItem[]; results: readonly ResultLine[] }): ItemScore[] {
  const byId = new Map(options.items.map((i) => [i.id, i]));
  return [...latestResults(options.results).values()].flatMap((result) => {
    const item = byId.get(result.itemId);
    return item ? [scoreResult({ item, result })] : [];
  });
}

export interface ContestantSummary {
  readonly condition: Condition;
  readonly contestant: string;
  readonly pages: number;
  readonly failed: number;
  /** Lines right over all truth lines. */
  readonly linesRight: number;
  /** Total distance over total truth length. */
  readonly cer: number;
  /** Math lines right over all math lines; undefined when the truth has none. */
  readonly mathRight: number | undefined;
  /** Labels right over all truth labels; undefined when the truth has none. */
  readonly labelsRight: number | undefined;
  /** Of the marked characters, the share wrong or whose mark offered the truth, pooled. */
  readonly doubtPrecision: number | undefined;
  /** Of the wrongly read characters, the share under a doubt mark, pooled. */
  readonly doubtRecall: number | undefined;
  /** As doubtRecall, counting a wrong character within one character of a mark too. */
  readonly doubtRecallWithSlack: number | undefined;
  /** Of all characters read, the share under a doubt mark, pooled. */
  readonly doubtCoverage: number | undefined;
  /** F1 of doubtPrecision and doubtRecall. */
  readonly doubtF1: number | undefined;
  readonly costPerPageUsd: number;
  readonly secondsPerPage: number;
}

/** Per condition and contestant; lost readings are not scored. */
export function summariseScores(scores: readonly ItemScore[]): ContestantSummary[] {
  const groups = new Map<string, ItemScore[]>();
  for (const s of scores) {
    if (s.outcome === "lost") continue;
    const k = `${s.condition}|${s.contestant}`;
    groups.set(k, [...(groups.get(k) ?? []), s]);
  }
  return [...groups.values()].map((group) => {
    const first = group[0]!;
    const set = summarise(group.map((s) => s.page));
    const sum = (f: (s: ItemScore) => number): number => group.reduce((n, s) => n + f(s), 0);
    const mathLines = sum((s) => s.mathLines);
    const labels = sum((s) => s.labels);
    return {
      condition: first.condition,
      contestant: first.contestant,
      pages: group.length,
      failed: group.filter((s) => s.outcome !== "ok").length,
      linesRight: sum((s) => s.linesRight) / Math.max(1, sum((s) => s.truthLines)),
      cer: set.cer,
      mathRight: mathLines === 0 ? undefined : sum((s) => s.mathRight) / mathLines,
      labelsRight: labels === 0 ? undefined : sum((s) => s.labelsRight) / labels,
      doubtPrecision: set.precision,
      doubtRecall: set.recall,
      doubtRecallWithSlack: set.recallWithSlack,
      doubtCoverage: set.coverage,
      doubtF1: set.f1,
      costPerPageUsd: sum((s) => s.costUsd) / group.length,
      secondsPerPage: sum((s) => s.ms) / group.length / 1000,
    };
  });
}

/** The worst misreadings of one contestant in one condition, by edit distance. */
export function worstMisreadings(scores: readonly ItemScore[], count = 3): Misreading[] {
  return scores
    .flatMap((s) => s.misreadings)
    .sort((a, b) => b.distance - a.distance || (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0))
    .slice(0, count);
}
