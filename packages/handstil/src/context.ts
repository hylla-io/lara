/**
 * Context between neighbouring letters. A letter's start depends on where the pen left the one
 * before it: after a high exit, as in "o" or "v", the next letter begins higher and closer; after
 * a low exit it begins lower. A. J. W. M. Thomassen and L. R. B. Schomaker, "Between-letter
 * context effects in handwriting trajectories", in H. S. R. Kao, G. P. van Galen and R. Hoosain
 * (eds.), Graphonomics: Contemporary Research in Handwriting, North-Holland, 1986, 253-272.
 * Checked against library and author records; the chapter has no DOI. The chapter finds that a
 * stroke's form shifts with its neighbours, much as sounds do in speech; the direction of the
 * shift modelled below is this module's own simple reading of that, not a figure from it.
 *
 * Here the pen's travel in the air from one letter's exit to the next one's entry is drawn
 * toward a typical length, and the entry is pulled toward the exit's height.
 */

/** The horizontal air travel, in em, between letters that a hand tends toward. */
const AIR = 0.1;
/** The most the gap or the entry moves, in em. */
const LIMIT = 0.08;

export interface ContextShift {
  /** Added to the gap before the letter, in em. */
  readonly gap: number;
  /** Added to the letter's entry point, fading along its first stroke, in em. */
  readonly pull: { readonly x: number; readonly y: number };
}

const clamp = (v: number): number => Math.max(-LIMIT, Math.min(LIMIT, v));

/** The shift for a letter whose entry lies at `entry` after a letter that left at `exit`, both in em on one line. */
export function contextShift(options: {
  exit: { readonly x: number; readonly y: number };
  entry: { readonly x: number; readonly y: number };
  amount: number;
}): ContextShift {
  const { exit, entry, amount } = options;
  if (amount <= 0) return { gap: 0, pull: { x: 0, y: 0 } };
  const air = entry.x - exit.x;
  return { gap: clamp(amount * 0.5 * (AIR - air)), pull: { x: 0, y: clamp(amount * 0.3 * (exit.y - entry.y)) } };
}

/** Moves the start of a run by `pull`, fading to nothing over `reach` em of its length. */
export function pullStart<T extends { readonly x: number; readonly y: number }>(run: readonly T[], pull: { x: number; y: number }, reach = 0.15): T[] {
  let d = 0;
  return run.map((q, i) => {
    if (i > 0) d += Math.hypot(q.x - run[i - 1]!.x, q.y - run[i - 1]!.y);
    const w = Math.max(0, 1 - d / reach) ** 2;
    return w === 0 ? q : { ...q, x: q.x + pull.x * w, y: q.y + pull.y * w };
  });
}
