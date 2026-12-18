import type { Grade, ReviewEvent, Scheduler } from "./mastery.ts";
import { studyOrder } from "./ops.ts";
import type { Fault, Graph, Problem, Result } from "./types.ts";

const DAY = 86_400_000;

/** What one item of study costs. Data, so a person can tune it. */
export interface PlanCosts {
  /** Minutes to read a new concept, problems apart. Default 12. */
  newConcept: number;
  /** Minutes to recall a concept under review, problems apart. Default 2. */
  review: number;
  /** Minutes per problem. Default 6. */
  problem: number;
  /** Problems per new concept, at most as many as exist. Default 2. */
  problemsPerNew: number;
  /** Problems per review, at most as many as exist. Default 1. */
  problemsPerReview: number;
}

export const DEFAULT_PLAN_COSTS: PlanCosts = { newConcept: 12, review: 2, problem: 6, problemsPerNew: 2, problemsPerReview: 1 };

export interface PlanReviews {
  scheduler: Scheduler;
  /** Review history per concept, as kept so far. */
  histories: ReadonlyMap<string, readonly ReviewEvent[]>;
}

export interface PlanInput {
  goal: readonly string[];
  mastered: Iterable<string>;
  minutesPerDay: number;
  days: number;
  /** When day 0 starts, in ms since the epoch. The caller passes time in; karta reads no clock. */
  start: number;
  /** The scheduler and histories that say which reviews fall due. Without it, the plan holds new concepts only. */
  reviews?: PlanReviews;
  costs?: PlanCosts;
}

export interface PlanItem {
  kind: "new" | "review";
  conceptId: string;
  /** Problems to work, easiest first for a new concept, rotating through harder ones on review. */
  problems: string[];
  minutes: number;
}

export interface PlanDay {
  day: number;
  /** Start of the day, in ms since the epoch. */
  at: number;
  items: PlanItem[];
  minutes: number;
  /** Problems in the day's session, all items together. */
  problemCount: number;
}

export interface StudyPlan {
  days: PlanDay[];
  /** Concepts the goal needs that the plan did not reach, in study order. */
  notReached: string[];
}

/**
 * An ordered study plan. New concepts come in study order toward the goal (each one on the
 * frontier when its turn comes, since study order puts every prerequisite first), skipping
 * what is mastered. Each day, reviews due by its start come first in the budget, earliest due
 * first, then in graph order; the new concepts that still fit follow; the day's items alternate review and new.
 * A review not done stays due. The plan assumes every planned item is done with grade "good"
 * at the start of its day, so a new concept's first review and later reviews fall due by the
 * scheduler. Without `reviews`, the plan holds no reviews.
 */
export function plan(graph: Graph, input: PlanInput): Result<StudyPlan> {
  const costs = input.costs ?? DEFAULT_PLAN_COSTS;
  const faults: Fault[] = [];
  const known = new Set(graph.concepts.map((c) => c.id));
  for (const g of input.goal) if (!known.has(g)) faults.push({ code: "dangling-id", id: g, message: `${g}: the goal names a concept that does not exist` });
  if (!Number.isInteger(input.days) || input.days < 1) faults.push({ code: "bad-plan", id: "days", message: `days is ${input.days}, it must be a whole number of at least 1` });
  // Every item must fit an empty day, or the plan could stall on one concept for ever.
  const largest = Math.max(itemMinutes(costs, "new", costs.problemsPerNew), itemMinutes(costs, "review", costs.problemsPerReview));
  if (!(input.minutesPerDay >= largest))
    faults.push({ code: "bad-plan", id: "minutesPerDay", message: `minutesPerDay is ${input.minutesPerDay}, less than the ${largest} minutes one item can take` });
  if (faults.length > 0) return { ok: false, faults };
  const order = studyOrder(graph, { targets: input.goal });
  if (!order.ok) return order;

  const mastered = new Set(input.mastered);
  const queue = order.value.filter((id) => !mastered.has(id));
  const histories = new Map<string, ReviewEvent[]>([...(input.reviews?.histories ?? new Map<string, readonly ReviewEvent[]>())].map(([k, v]) => [k, [...v]]));
  const used = new Map<string, number>();
  const pick = (id: string, count: number): string[] => {
    const pool = problemsFor(graph.problems, id);
    if (pool.length === 0) return [];
    const from = used.get(id) ?? 0;
    const n = Math.min(count, pool.length);
    used.set(id, from + n);
    return Array.from({ length: n }, (_, k) => pool[(from + k) % pool.length]!.id);
  };
  const good: Grade = 3;
  const position = new Map(graph.concepts.map((c, i) => [c.id, i]));
  const rank = (id: string): number => position.get(id) ?? Number.MAX_SAFE_INTEGER;
  const days: PlanDay[] = [];
  for (let day = 0; day < input.days; day++) {
    const at = input.start + day * DAY;
    let left = input.minutesPerDay;
    const reviews: PlanItem[] = [];
    if (input.reviews) {
      const sched = input.reviews.scheduler;
      const due = [...histories]
        .filter(([, h]) => h.length > 0)
        .map(([id, h]) => ({ id, due: sched.state({ history: h, now: at }).due }))
        .filter((d) => d.due <= at)
        .sort((a, b) => a.due - b.due || rank(a.id) - rank(b.id) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const d of due) {
        const minutes = itemMinutes(costs, "review", Math.min(costs.problemsPerReview, problemsFor(graph.problems, d.id).length));
        if (minutes > left) continue;
        left -= minutes;
        reviews.push({ kind: "review", conceptId: d.id, problems: pick(d.id, costs.problemsPerReview), minutes });
      }
    }
    const fresh: PlanItem[] = [];
    while (queue.length > 0) {
      const id = queue[0]!;
      const minutes = itemMinutes(costs, "new", Math.min(costs.problemsPerNew, problemsFor(graph.problems, id).length));
      if (minutes > left) break;
      queue.shift();
      left -= minutes;
      fresh.push({ kind: "new", conceptId: id, problems: pick(id, costs.problemsPerNew), minutes });
    }
    for (const item of [...reviews, ...fresh]) histories.set(item.conceptId, [...(histories.get(item.conceptId) ?? []), { at, grade: good, credit: 1 }]);
    const items = interleave(reviews, fresh);
    days.push({ day, at, items, minutes: items.reduce((s, i) => s + i.minutes, 0), problemCount: items.reduce((s, i) => s + i.problems.length, 0) });
  }
  return { ok: true, value: { days, notReached: queue } };
}

function itemMinutes(costs: PlanCosts, kind: "new" | "review", problems: number): number {
  return (kind === "new" ? costs.newConcept : costs.review) + problems * costs.problem;
}

/** The problems that exercise a concept, easiest first, then in graph order. */
function problemsFor(problems: readonly Problem[], id: string): Problem[] {
  return problems
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.concepts.includes(id))
    .sort((a, b) => a.p.difficulty - b.p.difficulty || a.i - b.i)
    .map(({ p }) => p);
}

/** review, new, review, new, ...; what is left of the longer list follows. */
function interleave<T>(a: readonly T[], b: readonly T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]!);
    if (i < b.length) out.push(b[i]!);
  }
  return out;
}
