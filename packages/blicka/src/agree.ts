/** Several readings of one page made into one, with doubt wherever they differ. */
import { editDistance, hunks, widen } from "./diff.ts";
import { addUsage, NO_USAGE } from "./model.ts";
import { mergeMarks } from "./marks.ts";
import { normaliseLatex, normaliseText } from "./normalise.ts";
import { type Block, blockContent, type Box, clamp01, type DoubtMark, READING_VERSION, type Reading } from "./reading.ts";

/** Two blocks below this likeness are not the same block. */
export const MATCH_THRESHOLD = 0.4;
/** The least doubt of a block the readings disagree on. */
export const DISAGREE_DOUBT = 0.5;
export const DISAGREE_WHY = "the readings differ here";

const norm = (b: Block, field: "text" | "latex"): string | undefined => {
  const v = b[field];
  if (v === undefined) return undefined;
  return field === "latex" ? normaliseLatex(v) : normaliseText(v);
};

function overlap(a: Box | undefined, b: Box | undefined): number | undefined {
  if (!a || !b) return undefined;
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const union = a.w * a.h + b.w * b.h - w * h;
  return union > 0 ? (w * h) / union : 0;
}

/** How alike two blocks are, 0..1: their content mostly, their place on the page when both say. */
export function likeness(a: Block, b: Block): number {
  const x = blockContent(a);
  const y = blockContent(b);
  const longest = Math.max(x.length, y.length);
  const content = longest === 0 ? 1 : 1 - editDistance(x, y) / longest;
  const place = overlap(a.box, b.box);
  const score = place === undefined ? content : 0.7 * content + 0.3 * place;
  return a.kind === b.kind ? score : score * 0.8;
}

/** Pairs blocks of a and b in order, best total likeness, never pairing below the threshold. */
export function alignBlocks(a: readonly Block[], b: readonly Block[]): Array<[number | undefined, number | undefined]> {
  const w = b.length + 1;
  const best = new Float64Array((a.length + 1) * w);
  const sim = (i: number, j: number) => {
    const s = likeness(a[i]!, b[j]!);
    return s >= MATCH_THRESHOLD ? s : -Infinity;
  };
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

function disagreements(field: "text" | "latex", base: string, other: string): DoubtMark[] {
  return hunks(base, other).map((raw) => {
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
  let agreeAll = true;
  let worst = 0;
  for (const o of others) {
    if (o.kind !== base.kind) agreeAll = false;
    for (const field of ["text", "latex"] as const) {
      const bv = base[field];
      const ov = o[field];
      if (bv === undefined && ov === undefined) continue;
      if (norm(base, field) === norm(o, field)) {
        if (bv === ov) marks.push(...o.doubts.filter((m) => m.in === field));
        continue;
      }
      agreeAll = false;
      if (bv === undefined || ov === undefined) continue;
      marks.push(...disagreements(field, bv, ov));
      worst = Math.max(worst, editDistance(bv, ov) / Math.max(1, bv.length, ov.length));
    }
  }
  const merged = (["text", "latex"] as const).flatMap((f) => {
    const v = base[f];
    return v === undefined ? [] : mergeMarks(v, marks.filter((m) => m.in === f));
  });
  marks = merged;
  const present = others.length + 1;
  const missing = 1 - present / total;
  let doubt: number;
  if (agreeAll) {
    doubt = [base, ...others].reduce((p, b) => p * b.doubt, 1);
  } else {
    doubt = Math.max(base.doubt, ...others.map((o) => o.doubt), DISAGREE_DOUBT + (1 - DISAGREE_DOUBT) * worst);
  }
  return { ...base, doubt: clamp01(Math.max(doubt, missing)), doubts: marks };
}

/**
 * Agreement of two or more readings of the same page. The first reading is the base: its blocks
 * and words are kept, and every place another reading differs becomes a doubt mark whose
 * alternative is that reading's words. Where every reading agrees, doubt falls to the product of
 * their doubts. A block missing from some readings keeps at least the share that miss it as doubt.
 */
export function agree(options: { readings: readonly Reading[] }): Reading {
  const { readings } = options;
  const base = readings[0];
  if (!base) throw new RangeError("blicka agree: give at least one reading");
  const total = readings.length;
  const matched: Block[][] = base.blocks.map(() => []);
  const extra: Array<{ after: number; block: Block }> = [];
  for (const r of readings.slice(1)) {
    let lastBase = -1;
    for (const [i, j] of alignBlocks(base.blocks, r.blocks)) {
      if (i !== undefined) lastBase = i;
      if (i !== undefined && j !== undefined) matched[i]!.push(r.blocks[j]!);
      else if (j !== undefined) extra.push({ after: lastBase, block: r.blocks[j]! });
    }
  }
  const out: Block[] = [];
  const extrasAfter = (i: number) => {
    for (const e of extra.filter((x) => x.after === i)) {
      out.push({ ...e.block, doubt: clamp01(Math.max(e.block.doubt, 1 - 1 / total)) });
    }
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
