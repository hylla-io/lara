/**
 * The names of the safety copies: a prefix and the time they were made, always 13 digits (epoch milliseconds; a smaller
 * number is written with zeros before it). A name with anything else after the prefix is no copy of Lära's: it is never
 * read, counted or removed.
 */
const TIME = /^\d{13}$/;

/** The time as a copy's name carries it. */
export const stampOf = (at: number): string => String(Math.max(0, Math.trunc(at))).padStart(13, "0");

/** The time in a copy's name after one of these prefixes; NaN for a name that is not one of Lära's. */
export function stampIn(name: string, prefixes: readonly string[]): number {
  for (const p of prefixes) if (name.startsWith(p) && TIME.test(name.slice(p.length))) return Number(name.slice(p.length));
  return Number.NaN;
}
