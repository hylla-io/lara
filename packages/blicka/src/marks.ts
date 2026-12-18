/** Doubt marks on one field: merging marks that overlap. */
import type { DoubtMark } from "./reading.ts";

function widenAlternative(field: string, mark: DoubtMark, start: number, end: number, alt: string): string {
  return field.slice(start, mark.at[0]) + alt + field.slice(mark.at[1], end);
}

/**
 * The marks of one field with overlapping marks joined: a joined mark covers both spans, its
 * alternatives are each mark's alternatives set in the wider span, and its reasons are kept.
 */
export function mergeMarks(field: string, marks: readonly DoubtMark[]): DoubtMark[] {
  const sorted = [...marks].sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  const out: DoubtMark[] = [];
  let group: DoubtMark[] = [];
  let end = -1;
  const flush = () => {
    if (group.length === 0) return;
    const start = group[0]!.at[0];
    const stop = Math.max(...group.map((m) => m.at[1]));
    const read = field.slice(start, stop);
    const alts: string[] = [];
    for (const m of group) for (const a of m.alternatives) alts.push(widenAlternative(field, m, start, stop, a));
    const whys = [...new Set(group.map((m) => m.why).filter((w): w is string => w !== undefined))];
    const mark: DoubtMark = {
      in: group[0]!.in,
      at: [start, stop],
      read,
      alternatives: [...new Set(alts)].filter((a) => a !== read),
    };
    out.push(whys.length > 0 ? { ...mark, why: whys.join("; ") } : mark);
    group = [];
  };
  for (const m of sorted) {
    if (group.length > 0 && m.at[0] >= end) flush();
    group.push(m);
    end = Math.max(group.length === 1 ? m.at[1] : end, m.at[1]);
  }
  flush();
  return out;
}
