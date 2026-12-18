/** The longest run of words that may be copied from a source that may not be shared. */
export const DEFAULT_MAX_QUOTED_WORDS = 8;

/** Words compared case-blind, with punctuation at either end dropped. */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/\s+/u)
    .map((w) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((w) => w !== "");
}

/** The length, in words, of the longest run of consecutive words of `written` that also appears in `source`. */
export function longestCopiedRun(written: string, source: string): number {
  const a = words(written);
  const b = words(source);
  let best = 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    const row = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        row[j] = prev[j - 1]! + 1;
        if (row[j]! > best) best = row[j]!;
      }
    }
    prev = row;
  }
  return best;
}

/** A fault line for each field whose copied run is longer than `max` words. */
export function copiedRunFaults(fields: readonly { name: string; text: string }[], source: string, max: number): string[] {
  const out: string[] = [];
  for (const f of fields) {
    const run = longestCopiedRun(f.text, source);
    if (run > max)
      out.push(`${f.name} copies ${run} words in a row from the book; this source may not be shared, so write at most ${max} words in a row from it and paraphrase the rest`);
  }
  return out;
}
