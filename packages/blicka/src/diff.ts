/** Character alignment by edit distance (Levenshtein), with the changed regions. */

/** A region where a and b differ: a[aStart, aEnd) became b[bStart, bEnd). */
export interface Hunk {
  readonly aStart: number;
  readonly aEnd: number;
  readonly bStart: number;
  readonly bEnd: number;
}

/** Above this many cells the alignment is refused, bounding the work a hostile input can cause. */
export const MAX_CELLS = 4_000_000;

/** A string, or a list of tokens: anything compared item by item. */
export type Sequence = ArrayLike<string>;

function table(a: Sequence, b: Sequence): Uint32Array {
  if ((a.length + 1) * (b.length + 1) > MAX_CELLS) {
    throw new RangeError(`blicka diff: inputs too long (${a.length} x ${b.length})`);
  }
  const w = b.length + 1;
  const d = new Uint32Array((a.length + 1) * w);
  for (let j = 0; j <= b.length; j++) d[j] = j;
  for (let i = 1; i <= a.length; i++) {
    d[i * w] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i * w + j] = Math.min(d[(i - 1) * w + j]! + 1, d[i * w + j - 1]! + 1, d[(i - 1) * w + j - 1]! + cost);
    }
  }
  return d;
}

/** The number of single-character inserts, deletes and substitutions that turn a into b. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + cost);
    }
    prev = row;
  }
  return prev[b.length]!;
}

/** The regions where a and b differ, in order, from one minimal alignment. */
export function hunks(a: Sequence, b: Sequence): Hunk[] {
  if (a === b) return [];
  const d = table(a, b);
  const w = b.length + 1;
  const pairs: Array<[number, number]> = []; // matched positions, collected backwards
  let i = a.length;
  let j = b.length;
  while (i > 0 && j > 0) {
    const here = d[i * w + j]!;
    if (a[i - 1] === b[j - 1] && here === d[(i - 1) * w + j - 1]!) {
      pairs.push([i - 1, j - 1]);
      i--;
      j--;
    } else if (here === d[(i - 1) * w + j - 1]! + 1) {
      i--;
      j--;
    } else if (here === d[(i - 1) * w + j]! + 1) {
      i--;
    } else {
      j--;
    }
  }
  pairs.reverse();
  pairs.push([a.length, b.length]);
  const out: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  for (const [pa, pb] of pairs) {
    if (pa > ai || pb > bi) out.push({ aStart: ai, aEnd: pa, bStart: bi, bEnd: pb });
    ai = pa + 1;
    bi = pb + 1;
  }
  return out;
}

/**
 * The hunks of a and b with characters that carry no meaning trimmed from both ends of each
 * side; a hunk left empty on both sides is dropped. For LaTeX pass MEANINGLESS, so spacing and
 * brace changes are not counted as differences.
 */
export function significantHunks(a: Sequence, b: Sequence, ignore: RegExp): Hunk[] {
  const out: Hunk[] = [];
  for (const h of hunks(a, b)) {
    let { aStart, aEnd, bStart, bEnd } = h;
    while (aStart < aEnd && ignore.test(a[aStart]!)) aStart++;
    while (aEnd > aStart && ignore.test(a[aEnd - 1]!)) aEnd--;
    while (bStart < bEnd && ignore.test(b[bStart]!)) bStart++;
    while (bEnd > bStart && ignore.test(b[bEnd - 1]!)) bEnd--;
    if (aStart === aEnd && bStart === bEnd) continue;
    out.push({ aStart, aEnd, bStart, bEnd });
  }
  return out;
}

/** Characters (or tokens) that never change what LaTeX or text says. */
export const MEANINGLESS = /^[\s{}]$/;

/** Widens an empty side by one neighbouring character, so a mark always covers something. */
export function widen(h: Hunk, a: string, b: string): Hunk {
  if (h.aEnd > h.aStart || a.length === 0) return h;
  if (h.aStart > 0) return { aStart: h.aStart - 1, aEnd: h.aEnd, bStart: Math.max(0, h.bStart - 1), bEnd: h.bEnd };
  return { aStart: 0, aEnd: 1, bStart: h.bStart, bEnd: Math.min(b.length, h.bEnd + 1) };
}
