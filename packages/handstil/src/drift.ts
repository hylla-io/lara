/**
 * Variation correlated in time. A hand does not choose each letter's slant, size and height on
 * the baseline afresh: they drift slowly along a line, and a word, planned and written as one
 * unit (G. P. van Galen, "Handwriting: Issues for a psychomotor theory", Human Movement Science
 * 10(2-3), 165-191, 1991, doi:10.1016/0167-9457(91)90003-G), shares a small offset of its own.
 * The drift is smooth gradient noise (K. Perlin, "An image synthesizer", SIGGRAPH '85, Computer
 * Graphics 19(3), 287-296, 1985, doi:10.1145/325165.325247) read at a low frequency along the
 * line's position, so neighbouring letters vary together and far ones independently. Both
 * references checked against the publishers' records.
 */
import { createNoise, createRandom, hashSeed, type Noise } from "./linje.ts";

/** One value per thing that drifts, each about -1..1 before it is scaled by its amount. */
export interface Drift {
  readonly slant: number;
  readonly size: number;
  readonly baseline: number;
}

export interface DriftFields {
  readonly slant: Noise;
  readonly size: Noise;
  readonly baseline: Noise;
  readonly seed: number;
}

export function driftFields(seed: number): DriftFields {
  const field = (name: string): Noise => createNoise({ seed: hashSeed(seed, "handstil", "drift", name) });
  return { slant: field("slant"), size: field("size"), baseline: field("baseline"), seed };
}

/** Cycles of drift per em along the line: about one rise and fall every eight em. */
const FREQUENCY = 0.12;
/** Share of the drift's range a word's own offset may take. */
const WORD = 0.35;

/** The drift at `x` em along line `line`, in word `word` of the text. */
export function driftAt(fields: DriftFields, at: { x: number; line: number; word: number }): Drift {
  const t = at.x * FREQUENCY + at.line * 13.7 + 0.5;
  const r = createRandom(hashSeed(fields.seed, "word", at.word));
  const w = (): number => WORD * (2 * r.next() - 1);
  return {
    slant: 1.6 * fields.slant.noise1(t) + w(),
    size: 1.6 * fields.size.noise1(t) + w(),
    baseline: 1.6 * fields.baseline.noise1(t) + w(),
  };
}

/** A letter's own value moved toward the shared drift by `amount` (0..1). */
export function mixDrift(own: number, drift: number, amount: number): number {
  return own + (drift - own) * amount;
}
