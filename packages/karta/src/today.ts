import type { ReviewEvent, Scheduler } from "./mastery.ts";
import { studyOrder } from "./ops.ts";
import type { Fault, Graph, Problem, Result } from "./types.ts";

/**
 * A line of study the person follows: a course toward goal concepts (trig, calculus 1, proofs),
 * or a pool of puzzles worked in order (olympiad problems, Dudeney). Weight is its share of the
 * new work of a day.
 */
export interface Track {
  id: string;
  title: string;
  /** Concepts the track leads to; study order toward them gives the new concepts. */
  goal?: readonly string[];
  /** Problem ids worked in this order, for a puzzle track. */
  puzzles?: readonly string[];
  /** Share of new work, relative to the other tracks. Default 1. */
  weight?: number;
}

/** Minutes per item. Data, so a person can tune it. */
export interface TodayCosts {
  /** A new concept with its first problems. Default 24 (read 12, two problems of 6). */
  newConcept: number;
  /** A review with one problem. Default 8. */
  review: number;
  /** One puzzle. Default 15. */
  puzzle: number;
  /** At most this share of the day goes to reviews before new work is offered. Default 0.5. */
  reviewShare: number;
}

export const DEFAULT_TODAY_COSTS: TodayCosts = { newConcept: 24, review: 8, puzzle: 15, reviewShare: 0.5 };

export interface TodayInput {
  tracks: readonly Track[];
  histories: ReadonlyMap<string, readonly ReviewEvent[]>;
  scheduler: Scheduler;
  /** The time now, in ms since the epoch. */
  now: number;
  /** Minutes the person has today. */
  minutes: number;
  /** Concepts placed as known without a review history (a placement check). */
  known?: Iterable<string>;
  /** Puzzles already solved. */
  solved?: Iterable<string>;
  costs?: TodayCosts;
}

export type TodayItem =
  | { kind: "review"; conceptId: string; minutes: number; strength: number; why: string }
  | { kind: "new"; conceptId: string; trackId: string; minutes: number; why: string }
  | { kind: "puzzle"; problemId: string; trackId: string; minutes: number; why: string };

export interface Today {
  /** In the order to do them. */
  items: TodayItem[];
  minutes: number;
  /** Reviews due that did not fit today. */
  reviewsLeft: number;
}

/**
 * The next best things to do today, within the minutes given. Reviews due come first, the
 * weakest first, up to costs.reviewShare of the day (at least one when one fits), so forgetting
 * is caught before new work. New work is then shared among the tracks by weight: each time, the
 * track with the fewest minutes per unit of weight so far offers its next item (the next concept
 * in study order not learned, or the next puzzle not solved); a track whose next item does not
 * fit is done for the day. Minutes left after that go to the remaining reviews.
 */
export function today(graph: Graph, input: TodayInput): Result<Today> {
  const costs = input.costs ?? DEFAULT_TODAY_COSTS;
  const faults: Fault[] = [];
  const concepts = new Set(graph.concepts.map((c) => c.id));
  const problems = new Map<string, Problem>(graph.problems.map((p) => [p.id, p]));
  for (const t of input.tracks) {
    for (const g of t.goal ?? []) if (!concepts.has(g)) faults.push({ code: "dangling-id", id: g, message: `${g}: track ${t.id} names a concept that does not exist` });
    for (const p of t.puzzles ?? []) if (!problems.has(p)) faults.push({ code: "dangling-id", id: p, message: `${p}: track ${t.id} names a problem that does not exist` });
    if (t.weight !== undefined && !(t.weight > 0)) faults.push({ code: "bad-track", id: t.id, message: `${t.id}: weight is ${t.weight}, it must be above 0` });
  }
  if (!(input.minutes >= 0)) faults.push({ code: "bad-plan", id: "minutes", message: `minutes is ${input.minutes}, it must be 0 or more` });
  if (faults.length > 0) return { ok: false, faults };

  const rank = new Map(graph.concepts.map((c, i) => [c.id, i]));
  const due = [...input.histories]
    .filter(([, h]) => h.length > 0)
    .map(([id, h]) => ({ id, ...input.scheduler.state({ history: h, now: input.now }) }))
    .filter((s) => s.due <= input.now)
    .sort((a, b) => a.strength - b.strength || (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || (a.id < b.id ? -1 : 1));

  let left = input.minutes;
  const items: TodayItem[] = [];
  const reviewItem = (d: (typeof due)[number]): TodayItem => ({
    kind: "review", conceptId: d.id, minutes: costs.review, strength: d.strength,
    why: `due for review; recall now about ${Math.round(d.strength * 100)}%`,
  });
  const reviewCap = Math.max(costs.review, input.minutes * costs.reviewShare);
  let reviewSpent = 0;
  while (due.length > 0 && costs.review <= left && reviewSpent + costs.review <= reviewCap) {
    items.push(reviewItem(due.shift()!));
    left -= costs.review;
    reviewSpent += costs.review;
  }

  const learned = new Set<string>([...(input.known ?? [])]);
  for (const [id, h] of input.histories) if (h.length > 0) learned.add(id);
  const solved = new Set(input.solved ?? []);
  const queues = new Map<string, TodayItem[]>();
  for (const t of input.tracks) {
    const q: TodayItem[] = [];
    if (t.goal !== undefined && t.goal.length > 0) {
      const order = studyOrder(graph, { targets: t.goal });
      if (!order.ok) return order;
      for (const id of order.value) if (!learned.has(id)) q.push({ kind: "new", conceptId: id, trackId: t.id, minutes: costs.newConcept, why: `next new concept in ${t.title}` });
    }
    for (const p of t.puzzles ?? []) if (!solved.has(p)) q.push({ kind: "puzzle", problemId: p, trackId: t.id, minutes: costs.puzzle, why: `next puzzle in ${t.title}` });
    queues.set(t.id, q);
  }
  const spent = new Map<string, number>(input.tracks.map((t) => [t.id, 0]));
  const open = new Set(input.tracks.map((t) => t.id));
  const taken = new Set<string>();
  while (open.size > 0) {
    const track = input.tracks
      .filter((t) => open.has(t.id))
      .reduce((a, b) => ((spent.get(b.id) ?? 0) / (b.weight ?? 1) < (spent.get(a.id) ?? 0) / (a.weight ?? 1) ? b : a));
    const q = queues.get(track.id)!;
    // A concept two tracks share is taken once, by the first track to reach it.
    while (q.length > 0 && q[0]!.kind === "new" && taken.has((q[0] as { conceptId: string }).conceptId)) q.shift();
    const next = q[0];
    if (next === undefined || next.minutes > left) {
      open.delete(track.id);
      continue;
    }
    q.shift();
    items.push(next);
    if (next.kind === "new") taken.add(next.conceptId);
    left -= next.minutes;
    spent.set(track.id, (spent.get(track.id) ?? 0) + next.minutes);
  }

  while (due.length > 0 && costs.review <= left) {
    items.push(reviewItem(due.shift()!));
    left -= costs.review;
  }
  return { ok: true, value: { items, minutes: input.minutes - left, reviewsLeft: due.length } };
}
