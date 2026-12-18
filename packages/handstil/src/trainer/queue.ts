/** The order in which the trainer asks for characters, from the built-in hand's keys. */
import { BUILTIN_HAND, SYMBOL_ALIASES } from "../builtin.ts";

export type QueueGroup = "digit" | "lower" | "upper" | "sign" | "greek";

export interface QueueItem {
  /** The glyph key in the hand, such as "a" or "alpha". */
  readonly key: string;
  /** What the person writes, such as "a" or "α". */
  readonly char: string;
  readonly group: QueueGroup;
}

const GREEK = new Set(["alpha", "beta", "gamma", "delta", "theta", "lambda", "mu", "pi", "sigma", "phi", "omega", "Delta"]);

/** The character for a key: itself, or the first Unicode alias of a symbol name. */
export function charFor(key: string): string {
  if (Array.from(key).length === 1) return key;
  const found = Object.entries(SYMBOL_ALIASES).find(([alias, k]) => k === key && Array.from(alias).length === 1);
  return found ? found[0] : key;
}

function groupOf(key: string): QueueGroup {
  if (/^[0-9]$/.test(key)) return "digit";
  if (/^[a-z]$/.test(key)) return "lower";
  if (/^[A-Z]$/.test(key)) return "upper";
  return GREEK.has(key) ? "greek" : "sign";
}

const ORDER: readonly QueueGroup[] = ["digit", "lower", "upper", "sign", "greek"];

/** Digits, lower-case letters, capitals, then signs and Greek letters: every key of the built-in hand. */
export const DEFAULT_QUEUE: readonly QueueItem[] = ORDER.flatMap((group) =>
  Object.keys(BUILTIN_HAND.glyphs)
    .filter((k) => groupOf(k) === group)
    .map((key) => ({ key, char: charFor(key), group })),
);

export function queueItem(key: string): QueueItem {
  return { key, char: charFor(key), group: groupOf(key) };
}
