/** Several readings of one page made into one, with doubt wherever they differ. */
import { editDistance, MEANINGLESS, significantHunks, widen } from "./diff.ts";
import { settleDoubt } from "./doubt.ts";
import { addUsage, NO_USAGE } from "./model.ts";
import { mergeMarks } from "./marks.ts";
import { normaliseLatex, normaliseText } from "./normalise.ts";
import { type Block, type Box, clamp01, type DoubtMark, READING_VERSION, type Reading } from "./reading.ts";

/** Two blocks below this likeness are not the same block. */
export const MATCH_THRESHOLD = 0.4;
/** The least doubt of a block the readings disagree on. */
export const DISAGREE_DOUBT = 0.5;
export const DISAGREE_WHY = "the readings differ here";
export const MISSING_WHY = "not every reading saw this block";
export const KIND_WHY = "the readings differ on what kind of block this is";
export const FIELD_WHY = "the readings differ on whether this block holds words or mathematics";

const norm = (b: Pick<Block, "text" | "latex">, field: "text" | "latex"): string | undefined => {
  const v = b[field];
  if (v === undefined) return undefined;
  return field === "latex" ? normaliseLatex(v) : normaliseText(v);
};

/** The block's content as compared: normalised LaTeX when it has some, else normalised text. */
const content = (b: Block): string => norm(b, "latex") ?? norm(b, "text") ?? "";

function overlap(a: Box | undefined, b: Box | undefined): number | undefined {
  if (!a || !b) return undefined;
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const union = a.w * a.h + b.w * b.h - w * h;
  return union > 0 ? (w * h) / union : 0;
}

/** How alike two blocks are, 0..1: their normalised content mostly, their place on the page when both say. */
export function likeness(a: Block, b: Block): number {
  const x = content(a);
  const y = content(b);
  const longest = Math.max(x.length, y.length);
  const same = longest === 0 ? 1 : 1 - editDistance(x, y) / longest;
  const place = overlap(a.box, b.box);
  const score = place === undefined ? same : 0.7 * same + 0.3 * place;
  return a.kind === b.kind ? score : score * 0.8;
}

/** Pairs blocks of a and b in order, best total likeness, never pairing below the threshold. */
export function alignBlocks(a: readonly Block[], b: readonly Block[]): Array<[number | undefined, number | undefined]> {
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w);
  const sims = a.map((x) => b.map((y) => {
    const s = likeness(x, y);
    return s >= MATCH_THRESHOLD ? s : -Infinity;
  }));
  const sim = (i: number, j: number) => sims[i]![j]!;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      best[i * w + j] = Math.max(best[(i - 1) * w + j]!, best[i * w + j - 1]!, best[(i - 1) * w + j - 1]! + sim(i - 1, j - 1));
    }
  }
  const pairs: Array<[number | undefined, number | undefined]> = [];
  let i = a.length;
  let j = b.length;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && best[i * w + j] === best[(i - 1) * w + j - 1]! + sim(i - 1, j - 1)) {
      pairs.push([--i, --j]);
    } else if (i > 0 && (j === 0 || best[i * w + j] === best[(i - 1) * w + j])) {
      pairs.push([--i, undefined]);
    } else {
      pairs.push([undefined, --j]);
    }
  }
  return pairs.reverse();
}

/**
 * Pairs every block of b with a block of a: first in order (alignBlocks), then the blocks left
 * over, most alike first, so a block the other reading put elsewhere is still the same block.
 * Returns, for each block of b, the index of its block in a, or undefined.
 */
function pairAll(a: readonly Block[], b: readonly Block[]): Array<number | undefined> {
  const of: Array<number | undefined> = b.map(() => undefined);
  const usedA = new Set<number>();
  for (const [i, j] of alignBlocks(a, b)) {
    if (i !== undefined && j !== undefined) {
      of[j] = i;
      usedA.add(i);
    }
  }
  const left: Array<{ i: number; j: number; s: number }> = [];
  b.forEach((y, j) => {
    if (of[j] !== undefined) return;
    a.forEach((x, i) => {
      if (usedA.has(i)) return;
      const s = likeness(x, y);
      if (s >= MATCH_THRESHOLD) left.push({ i, j, s });
    });
  });
  left.sort((p, q) => q.s - p.s || p.i - q.i || p.j - q.j);
  for (const { i, j } of left) {
    if (usedA.has(i) || of[j] !== undefined) continue;
    of[j] = i;
    usedA.add(i);
  }
  return of;
}

function disagreements(field: "text" | "latex", base: string, other: string): DoubtMark[] {
  return significantHunks(base, other, MEANINGLESS).map((raw) => {
    const h = widen(raw, base, other);
    return {
      in: field,
      at: [h.aStart, h.aEnd] as const,
      read: base.slice(h.aStart, h.aEnd),
      alternatives: [other.slice(h.bStart, h.bEnd)],
      why: DISAGREE_WHY,
    };
  });
}

/** One block from the base block and the matching blocks of the other readings. */
function combine(base: Block, others: readonly Block[], total: number): Block {
  let marks: DoubtMark[] = [...base.doubts];
  const whys = new Set<string>(base.why !== undefined ? [base.why] : []);
  let agreeAll = true;
  let worst = 0;
  for (const o of others) {
    if (o.kind !== base.kind) {
      agreeAll = false;
      whys.add(KIND_WHY);
    }
    for (const field of ["text", "latex"] as const) {
      const bv = base[field];
      const ov = o[field];
      if (bv === undefined && ov === undefined) continue;
      const bn = norm(base, field);
      const on = norm(o, field);
      if (bn === on) {
        if (bv === ov) marks.push(...o.doubts.filter((m) => m.in === field));
        continue;
      }
      agreeAll = false;
      if (bv === undefined || ov === undefined || bn === undefined || on === undefined) {
        whys.add(FIELD_WHY);
        continue;
      }
      const found = disagreements(field, bv, ov);
      if (found.length === 0) whys.add(DISAGREE_WHY);
      marks.push(...found);
      worst = Math.max(worst, editDistance(bn, on) / Math.max(1, bn.length, on.length));
    }
  }
  marks = (["text", "latex"] as const).flatMap((f) => {
    const v = base[f];
    return v === undefined ? [] : mergeMarks(v, marks.filter((m) => m.in === f));
  });
  const missing = 1 - (others.length + 1) / total;
  if (missing > 0) whys.add(MISSING_WHY);
  const doubt = agreeAll
    ? [base, ...others].reduce((p, b) => p * b.doubt, 1)
    : Math.max(base.doubt, ...others.map((o) => o.doubt), DISAGREE_DOUBT + (1 - DISAGREE_DOUBT) * worst);
  const { why: _why, ...rest } = base;
  return settleDoubt({
    ...rest,
    doubt: clamp01(Math.max(doubt, missing)),
    doubts: marks,
    ...(whys.size > 0 ? { why: [...whys].join("; ") } : {}),
  });
}

/**
 * Agreement of two or more readings of the same page. The first reading is the base: its blocks
 * and words are kept, and every place another reading differs becomes a doubt mark whose
 * alternative is that reading's words. A block another reading put in a different place is still
 * matched to its base block. Where every reading agrees, doubt falls to the product of their
 * doubts. A block missing from some readings keeps at least the share that miss it as doubt;
 * the same extra block seen by several readings is one block. Spacing and braces that change
 * nothing are not differences. Every block's doubt agrees with its marks (settleDoubt).
 *
 * The rules, per block:
 * - Pairing: blocks pair in order by likeness (normalised content, 0.7 of it, and box overlap,
 *   0.3, when both have a box; a different kind scales it by 0.8); a pair below
 *   MATCH_THRESHOLD is no pair. Blocks left over then pair most alike first, wherever they sit.
 * - Agreement (same kind, same normalised text and LaTeX in every reading): doubt is the
 *   product of the readings' doubts. Another reading's marks are kept only when its raw field
 *   equals the base's, since their offsets point into that string.
 * - Disagreement: each differing span of the base becomes a mark whose alternative is the
 *   other reading's span (an empty span is widened by one character); doubt is the highest of
 *   the readings' doubts and DISAGREE_DOUBT + (1 - DISAGREE_DOUBT) x the worst normalised
 *   edit ratio. A different kind (KIND_WHY) or words against mathematics (FIELD_WHY) gives a
 *   reason and at least DISAGREE_DOUBT, with no mark.
 * - Missing: a block that k of n readings saw has doubt at least 1 - k/n and MISSING_WHY.
 * - Overlapping marks merge (mergeMarks); reasons join with "; "; then settleDoubt.
 * - Usage adds up; the model names join with "+", each once.
 */
export function agree(options: { readings: readonly Reading[] }): Reading {
  const { readings } = options;
  const base = readings[0];
  if (!base) throw new RangeError("blicka agree: give at least one reading");
  const total = readings.length;
  const matched: Block[][] = base.blocks.map(() => []);
  /** Blocks no base block matched, grouped across readings; each group is placed after `after`. */
  const extras: Array<{ after: number; blocks: Block[]; from: Set<number> }> = [];
  readings.slice(1).forEach((r, ri) => {
    const of = pairAll(base.blocks, r.blocks);
    let lastBase = -1;
    r.blocks.forEach((block, j) => {
      const i = of[j];
      if (i !== undefined) {
        matched[i]!.push(block);
        lastBase = Math.max(lastBase, i);
        return;
      }
      const group = extras
        .filter((g) => !g.from.has(ri) && likeness(g.blocks[0]!, block) >= MATCH_THRESHOLD)
        .sort((p, q) => likeness(q.blocks[0]!, block) - likeness(p.blocks[0]!, block))[0];
      if (group) {
        group.blocks.push(block);
        group.from.add(ri);
      } else {
        extras.push({ after: lastBase, blocks: [block], from: new Set([ri]) });
      }
    });
  });
  const out: Block[] = [];
  const extrasAfter = (i: number) => {
    for (const g of extras.filter((x) => x.after === i)) out.push(combine(g.blocks[0]!, g.blocks.slice(1), total));
  };
  extrasAfter(-1);
  base.blocks.forEach((b, i) => {
    out.push(combine(b, matched[i]!, total));
    extrasAfter(i);
  });
  return {
    version: READING_VERSION,
    blocks: out,
    usage: readings.reduce((u, r) => addUsage(u, r.usage), NO_USAGE),
    model: [...new Set(readings.map((r) => r.model))].join("+"),
  };
}
