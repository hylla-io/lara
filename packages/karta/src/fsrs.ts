import type { Grade, ItemState, ReviewEvent, Scheduler } from "./mastery.ts";

// FSRS-4.5, the Free Spaced Repetition Scheduler, as published by Jarrett Ye and the
// open-spaced-repetition project: "The Algorithm" on the FSRS wiki
// (github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm, the FSRS-4.5 section), from
// J. Ye, J. Su and Y. Cao, "A Stochastic Shortest Path Algorithm for Optimizing Spaced
// Repetition Scheduling", KDD 2022. Pure functions: time is passed in, nothing reads a clock.

/** The 17 default weights of FSRS-4.5, as its wiki and reference schedulers ship them. */
export const FSRS45_WEIGHTS: readonly number[] = [
  0.4872, 1.4003, 3.7145, 13.8206, 5.1618, 1.2298, 0.8975, 0.031, 1.6474, 0.1367, 1.0461, 2.1072, 0.0793, 0.3246, 1.587, 0.2272,
  2.8755,
];

/** The forgetting curve's exponent and factor in FSRS-4.5: R(S, S) = 0.9 exactly. */
export const FSRS_DECAY = -0.5;
export const FSRS_FACTOR = 19 / 81;

const DAY = 86_400_000;

/** One item's memory state in FSRS. */
export interface FsrsCard {
  /** Days until recall falls to 0.9. */
  stability: number;
  /** From 1 (easy) to 10 (hard). */
  difficulty: number;
  /** The last review, in ms since the epoch. */
  last: number;
  reviews: number;
  lapses: number;
}

const w = (weights: readonly number[], i: number): number => {
  const v = weights[i];
  if (v === undefined) throw new Error(`FSRS-4.5 needs 17 weights; weight ${i} is missing`);
  return v;
};
const clampDifficulty = (d: number): number => Math.min(10, Math.max(1, d));

/** Recall chance after `elapsedDays` at stability `stability`: (1 + F t / S)^D. */
export function fsrsRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return (1 + (FSRS_FACTOR * Math.max(0, elapsedDays)) / stability) ** FSRS_DECAY;
}

/** Days until recall falls to `retention`: S / F * (r^(1/D) - 1). At 0.9 it equals S. */
export function fsrsInterval(stability: number, retention = 0.9): number {
  return (stability / FSRS_FACTOR) * (retention ** (1 / FSRS_DECAY) - 1);
}

function initialDifficulty(weights: readonly number[], grade: Grade): number {
  return clampDifficulty(w(weights, 4) - (grade - 3) * w(weights, 5));
}

/** The card after its first review. */
export function fsrsFirst(grade: Grade, at: number, weights: readonly number[] = FSRS45_WEIGHTS): FsrsCard {
  return { stability: w(weights, grade - 1), difficulty: initialDifficulty(weights, grade), last: at, reviews: 1, lapses: grade === 1 ? 1 : 0 };
}

/** The card after one more review at `at`, by the FSRS-4.5 update rules. */
export function fsrsNext(card: FsrsCard, grade: Grade, at: number, weights: readonly number[] = FSRS45_WEIGHTS): FsrsCard {
  const elapsed = Math.max(0, at - card.last) / DAY;
  const r = fsrsRetrievability(elapsed, card.stability);
  const s = card.stability;
  const d = card.difficulty;
  // Difficulty moves by the grade, then reverts a little toward the first difficulty of "good".
  const moved = d - w(weights, 6) * (grade - 3);
  const difficulty = clampDifficulty(w(weights, 7) * initialDifficulty(weights, 3) + (1 - w(weights, 7)) * moved);
  let stability: number;
  if (grade === 1) {
    const forgot = w(weights, 11) * d ** -w(weights, 12) * ((s + 1) ** w(weights, 13) - 1) * Math.exp(w(weights, 14) * (1 - r));
    // A lapse never raises stability; the guard matters only for a very short stability.
    stability = Math.min(forgot, s);
  } else {
    const hard = grade === 2 ? w(weights, 15) : 1;
    const easy = grade === 4 ? w(weights, 16) : 1;
    stability = s * (Math.exp(w(weights, 8)) * (11 - d) * s ** -w(weights, 9) * (Math.exp(w(weights, 10) * (1 - r)) - 1) * hard * easy + 1);
  }
  return { stability: Math.max(stability, 0.01), difficulty, last: at, reviews: card.reviews + 1, lapses: card.lapses + (grade === 1 ? 1 : 0) };
}

export interface Fsrs45Options {
  /** Recall chance at which an item falls due. Default 0.9, FSRS's own default. */
  retention?: number;
  weights?: readonly number[];
}

/**
 * FSRS-4.5 as a karta Scheduler. Partial credit, which FSRS does not have, is karta's own
 * extension: a review of credit c moves stability and difficulty by c of the way FSRS would
 * move them for a full review (a first review starts at c of its initial stability). Events
 * with no credit are skipped.
 */
export function fsrs45Scheduler(options: Fsrs45Options = {}): Scheduler {
  const retention = options.retention ?? 0.9;
  const weights = options.weights ?? FSRS45_WEIGHTS;
  if (weights.length < 17) throw new Error(`FSRS-4.5 needs 17 weights, got ${weights.length}`);
  return {
    name: "fsrs-4.5",
    state({ history, now }): ItemState {
      const card = replay(history, weights);
      if (card === undefined) return { due: now, strength: 0, stability: 0, reviews: 0 };
      return {
        due: card.last + fsrsInterval(card.stability, retention) * DAY,
        strength: fsrsRetrievability((now - card.last) / DAY, card.stability),
        stability: card.stability,
        reviews: card.reviews,
      };
    },
  };
}

/** The card a history leads to, or undefined when no event carries credit. */
export function fsrsReplay(history: readonly ReviewEvent[], weights: readonly number[] = FSRS45_WEIGHTS): FsrsCard | undefined {
  return replay(history, weights);
}

function replay(history: readonly ReviewEvent[], weights: readonly number[]): FsrsCard | undefined {
  const events = [...history].filter((e) => e.credit > 0).sort((a, b) => a.at - b.at);
  let card: FsrsCard | undefined;
  for (const e of events) {
    const c = Math.min(1, e.credit);
    if (card === undefined) {
      const first = fsrsFirst(e.grade, e.at, weights);
      card = { ...first, stability: Math.max(0.01, first.stability * c) };
      continue;
    }
    const full = fsrsNext(card, e.grade, e.at, weights);
    card = {
      ...full,
      stability: Math.max(0.01, card.stability + c * (full.stability - card.stability)),
      difficulty: card.difficulty + c * (full.difficulty - card.difficulty),
    };
  }
  return card;
}
