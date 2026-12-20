/**
 * Order keys: short strings of 0-9, A-Z, a-z that sort as text (code unit order), read as
 * fractions, so a key can always be made between two others without touching either. A key never
 * ends in "0", so there is always room before it.
 */
import { MAX_ORDER_KEY } from "./model.ts";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const KEY = /^[0-9A-Za-z]*[1-9A-Za-z]$/;

export const isOrderKey = (v: unknown): v is string => typeof v === "string" && v.length <= MAX_ORDER_KEY && KEY.test(v);

const digit = (c: string | undefined): number => (c === undefined ? 0 : DIGITS.indexOf(c));

/** The midpoint of a and b (b null: 1), a &lt; b, neither ending in 0. */
function midpoint(a: string, b: string | null): string {
  if (b !== null) {
    let n = 0;
    while ((a[n] ?? "0") === b[n]) n++;
    if (n > 0) return b.slice(0, n) + midpoint(a.slice(n), b.slice(n));
  }
  const da = digit(a[0]);
  const db = b === null || b.length === 0 ? DIGITS.length : digit(b[0]);
  if (db - da > 1) return DIGITS[Math.round((da + db) / 2)]!;
  if (b !== null && b.length > 1) return b.slice(0, 1);
  return DIGITS[da]! + midpoint(a.slice(1), null);
}

/** A key after a, as short as can be: the next first digit, so appending keeps keys short. */
function after(a: string): string {
  if (a === "") return midpoint("", null);
  const d = digit(a[0]);
  return d < DIGITS.length - 1 ? DIGITS[d + 1]! : DIGITS[d]! + after(a.slice(1));
}

/** A key after a (null: the start) and before b (null: the end). Throws when a is not before b or either is no key. */
export function keyBetween(a: string | null, b: string | null): string {
  if (a !== null && !isOrderKey(a)) throw new RangeError("not an order key: " + a);
  if (b !== null && !isOrderKey(b)) throw new RangeError("not an order key: " + b);
  if (a !== null && b !== null && a >= b) throw new RangeError("the first key must sort before the second");
  return b === null ? after(a ?? "") : midpoint(a ?? "", b);
}

/** A key after every key given. */
export function keyAfterAll(keys: readonly string[]): string {
  let last: string | null = null;
  for (const k of keys) if (last === null || k > last) last = k;
  return keyBetween(last, null);
}
