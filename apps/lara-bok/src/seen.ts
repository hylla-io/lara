import { words } from "./quote.ts";

/**
 * At most this many word n-gram hashes are kept, about the words of a 600-page book; past it the
 * oldest are dropped first. Each hash is a number, so the store stays near 10 MB.
 */
export const DEFAULT_SEEN_GRAMS = 250_000;

/** Text the model has been shown, for the copied-run check across windows. */
export interface SeenText {
  /** True when text holds a run of more words in a row than the store's limit from any text added. */
  copies(text: string): boolean;
}

/**
 * Every run of n = maxQuotedWords + 1 words of the windows shown so far, as 53-bit hashes. A
 * written text with one of those runs copies more than maxQuotedWords words in a row.
 */
export class SeenGrams implements SeenText {
  readonly n: number;
  readonly bound: number;
  private readonly counts = new Map<number, number>();
  private readonly ring: Float64Array;
  private head = 0;
  private size = 0;

  constructor(maxQuotedWords: number, bound: number = DEFAULT_SEEN_GRAMS) {
    if (!Number.isInteger(bound) || bound < 1) throw new Error("SeenGrams: the bound must be a whole number of at least 1");
    this.n = maxQuotedWords + 1;
    this.bound = bound;
    this.ring = new Float64Array(bound);
  }

  /** How many hashes are held now; never more than the bound. */
  get held(): number {
    return this.size;
  }

  add(text: string): void {
    for (const h of grams(words(text), this.n)) {
      if (this.size === this.bound) this.drop();
      this.ring[(this.head + this.size) % this.bound] = h;
      this.size++;
      this.counts.set(h, (this.counts.get(h) ?? 0) + 1);
    }
  }

  copies(text: string): boolean {
    return grams(words(text), this.n).some((h) => this.counts.has(h));
  }

  private drop(): void {
    const h = this.ring[this.head]!;
    this.head = (this.head + 1) % this.bound;
    this.size--;
    const c = (this.counts.get(h) ?? 1) - 1;
    if (c === 0) this.counts.delete(h);
    else this.counts.set(h, c);
  }
}

function grams(ws: readonly string[], n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i + n <= ws.length; i++) out.push(hash53(ws.slice(i, i + n).join(" ")));
  return out;
}

/** Two FNV-1a passes with different seeds, as one integer below 2^53: collisions are negligible at the bound. */
export function hash53(s: string): number {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x5bd1e995;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 15;
  }
  return (b >>> 11) * 0x100000000 + (a >>> 0);
}
