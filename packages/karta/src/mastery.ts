import type { Graph } from "./types.ts";

/** 1 again (forgot), 2 hard, 3 good, 4 easy: the four grades FSRS and Anki use. */
export type Grade = 1 | 2 | 3 | 4;

export interface ReviewEvent {
  /** Milliseconds since the epoch. The caller passes time in; karta never reads a clock. */
  at: number;
  grade: Grade;
  /** 1 for a direct review; less for credit that flowed from a review of another concept. */
  credit: number;
}

export interface ItemState {
  /** When the next review is due, in ms since the epoch. */
  due: number;
  /** Predicted chance of recall at `now`, from 0 to 1. */
  strength: number;
  /** Days until predicted recall falls to the target. */
  stability: number;
  reviews: number;
}

/** Given one item's review history and the time now, when is it due and how strong is it. */
export interface Scheduler {
  readonly name: string;
  state(input: { history: readonly ReviewEvent[]; now: number }): ItemState;
}

const DAY = 86_400_000;

export interface SimpleSchedulerOptions {
  /** Recall chance at which an item is due. Default 0.9. */
  targetRecall?: number;
  /** Stability in days after the first good review. Default 1. */
  firstStability?: number;
  /** Stability multiplier per grade. Defaults: again 0.3, hard 1.2, good 2.5, easy 4. */
  growth?: Record<Grade, number>;
}

/**
 * A PLACEHOLDER for FSRS, not FSRS. Its numbers are round guesses, fitted to nothing.
 * Model: recall after t days is targetRecall^(t / stability). Each review multiplies
 * stability by its grade's factor, scaled by the review's credit: a partial credit c moves
 * stability by 1 + c * (factor - 1). Use an FSRS library through fsrsScheduler for real use.
 */
export function simpleScheduler(options: SimpleSchedulerOptions = {}): Scheduler {
  const target = options.targetRecall ?? 0.9;
  const first = options.firstStability ?? 1;
  const growth = options.growth ?? { 1: 0.3, 2: 1.2, 3: 2.5, 4: 4 };
  return {
    name: "simple-placeholder",
    state({ history, now }) {
      const events = [...history].sort((a, b) => a.at - b.at);
      let stability = 0;
      let last: number | undefined;
      for (const e of events) {
        const c = Math.min(1, Math.max(0, e.credit));
        if (stability === 0) stability = first * (e.grade === 1 ? growth[1] : growth[e.grade] / growth[3]) * Math.max(c, 0.1);
        else stability *= 1 + c * (growth[e.grade] - 1);
        stability = Math.max(stability, 0.01);
        last = e.at;
      }
      if (last === undefined) return { due: now, strength: 0, stability: 0, reviews: 0 };
      const elapsedDays = Math.max(0, now - last) / DAY;
      return {
        due: last + stability * DAY,
        strength: target ** (elapsedDays / stability),
        stability,
        reviews: events.length,
      };
    },
  };
}

/**
 * The seam for an FSRS library. Wrap the library's card type and functions in this shape;
 * fsrsScheduler replays the history through it. Partial credit is passed on as is; how a
 * library treats it is the adapter's choice.
 */
export interface FsrsLike<Card> {
  readonly name: string;
  newCard(at: number): Card;
  review(input: { card: Card; grade: Grade; at: number; credit: number }): Card;
  due(card: Card): number;
  stability(card: Card): number;
  retrievability(card: Card, now: number): number;
}

export function fsrsScheduler<Card>(fsrs: FsrsLike<Card>): Scheduler {
  return {
    name: fsrs.name,
    state({ history, now }) {
      const events = [...history].sort((a, b) => a.at - b.at);
      const firstEvent = events[0];
      if (!firstEvent) return { due: now, strength: 0, stability: 0, reviews: 0 };
      let card = fsrs.newCard(firstEvent.at);
      for (const e of events) card = fsrs.review({ card, grade: e.grade, at: e.at, credit: e.credit });
      return { due: fsrs.due(card), strength: fsrs.retrievability(card, now), stability: fsrs.stability(card), reviews: events.length };
    },
  };
}

/** How credit flows along encompasses edges. Data, so a person can tune it. */
export interface CreditPolicy {
  /** Fraction passed along one encompasses edge with no weight. Default 0.5. */
  fraction: number;
  /** Credit below this stops flowing. Default 0.1. */
  minCredit: number;
  /** Most edges credit crosses. Default 3. */
  maxDepth: number;
  /** Grades that flow. Default good and easy: failing an advanced concept says little about its parts. */
  grades: readonly Grade[];
}

export const DEFAULT_CREDIT_POLICY: CreditPolicy = { fraction: 0.5, minCredit: 0.1, maxDepth: 3, grades: [3, 4] };

export interface Credit {
  conceptId: string;
  credit: number;
  /** The concepts the credit passed through, from the reviewed one to this one. */
  path: string[];
}

/**
 * Partial credit for what a reviewed concept encompasses. Along each path the credit is the
 * product of edge weights (or policy.fraction); a concept reached by several paths gets the
 * best one. Sorted by credit, then id. The reviewed concept itself is not in the result.
 */
export function creditFlow(
  graph: Graph,
  input: { reviewed: string; grade: Grade; policy?: CreditPolicy },
): Credit[] {
  const policy = input.policy ?? DEFAULT_CREDIT_POLICY;
  if (!policy.grades.includes(input.grade)) return [];
  const best = new Map<string, Credit>();
  const frontier: Credit[] = [{ conceptId: input.reviewed, credit: 1, path: [input.reviewed] }];
  for (let depth = 0; depth < policy.maxDepth && frontier.length > 0; depth++) {
    const next: Credit[] = [];
    for (const at of frontier) {
      for (const e of graph.edges) {
        if (e.kind !== "encompasses" || e.from !== at.conceptId || at.path.includes(e.to)) continue;
        const credit = at.credit * (e.weight ?? policy.fraction);
        if (credit < policy.minCredit) continue;
        const seen = best.get(e.to);
        if (seen && seen.credit >= credit) continue;
        const reached = { conceptId: e.to, credit, path: [...at.path, e.to] };
        best.set(e.to, reached);
        next.push(reached);
      }
    }
    frontier.splice(0, frontier.length, ...next);
  }
  best.delete(input.reviewed);
  return [...best.values()].sort((a, b) => b.credit - a.credit || (a.conceptId < b.conceptId ? -1 : 1));
}

/** The review events one review produces: the direct one and the flowed credit. */
export function reviewEvents(
  graph: Graph,
  input: { reviewed: string; grade: Grade; at: number; policy?: CreditPolicy },
): { conceptId: string; event: ReviewEvent }[] {
  const flowed = creditFlow(graph, input).map((c) => ({ conceptId: c.conceptId, event: { at: input.at, grade: input.grade, credit: c.credit } }));
  return [{ conceptId: input.reviewed, event: { at: input.at, grade: input.grade, credit: 1 } }, ...flowed];
}

/** Concepts whose strength now is at least `threshold` (default 0.8). Feeds frontier(). */
export function masteredSet(input: {
  histories: ReadonlyMap<string, readonly ReviewEvent[]>;
  scheduler: Scheduler;
  now: number;
  threshold?: number;
}): Set<string> {
  const threshold = input.threshold ?? 0.8;
  const out = new Set<string>();
  for (const [id, history] of input.histories) {
    if (input.scheduler.state({ history, now: input.now }).strength >= threshold) out.add(id);
  }
  return out;
}
