/**
 * Doubts as data: a field split into plain runs and doubted spans, and the edit a person makes
 * by choosing an alternative or typing the right reading.
 */
import type { Block, DoubtMark } from "blicka";

export type Field = "text" | "latex";

export interface Segment {
  readonly text: string;
  /** Index into the block's doubts, for a doubted span. */
  readonly doubt?: number;
}

/**
 * The field cut at its doubts, in order. Marks that overlap one already taken are left out of
 * the cut (the earlier one wins), so every character appears once.
 */
export function splitDoubts(text: string, doubts: readonly DoubtMark[], field: Field): Segment[] {
  const marks = doubts
    .map((d, index) => ({ d, index }))
    .filter(({ d }) => d.in === field && d.at[0] >= 0 && d.at[1] > d.at[0] && d.at[1] <= text.length)
    .sort((a, b) => a.d.at[0] - b.d.at[0] || a.index - b.index);
  const out: Segment[] = [];
  let pos = 0;
  for (const { d, index } of marks) {
    const [a, b] = d.at;
    if (a < pos) continue;
    if (a > pos) out.push({ text: text.slice(pos, a) });
    out.push({ text: text.slice(a, b), doubt: index });
    pos = b;
  }
  if (pos < text.length || out.length === 0) out.push({ text: text.slice(pos) });
  return out;
}

/** The marks of a field that `splitDoubts` shows, so a count matches what is underlined. */
export function shownDoubts(block: Block): number {
  let n = 0;
  for (const field of ["text", "latex"] as const) {
    const value = block[field];
    if (value !== undefined) n += splitDoubts(value, block.doubts, field).filter((s) => s.doubt !== undefined).length;
  }
  return n;
}

/**
 * The block with doubt `index` replaced by `replacement`. The chosen mark goes; marks after it
 * in the same field shift by the change in length; marks that overlapped it go too.
 */
export function resolveDoubt(block: Block, index: number, replacement: string): Block {
  const mark = block.doubts[index];
  if (!mark) return block;
  const value = block[mark.in];
  if (value === undefined) return block;
  const [a, b] = mark.at;
  const nextValue = value.slice(0, a) + replacement + value.slice(b);
  const delta = replacement.length - (b - a);
  const doubts: DoubtMark[] = [];
  block.doubts.forEach((d, i) => {
    if (i === index) return;
    if (d.in !== mark.in) return doubts.push(d);
    if (d.at[1] <= a) return doubts.push(d);
    if (d.at[0] >= b) return doubts.push({ ...d, at: [d.at[0] + delta, d.at[1] + delta] });
  });
  return { ...block, [mark.in]: nextValue, doubts };
}
