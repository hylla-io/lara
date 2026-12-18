import { type CreditPolicy, type Grade, type ReviewEvent, reviewEvents, type Scheduler } from "./mastery.ts";
import type { Fault, Graph, Result } from "./types.ts";

/** One graded try at a problem, as the person's session saw it. */
export interface Attempt {
  problem: string;
  correct: boolean;
  /** When it was graded, in ms since the epoch. */
  at: number;
  /** Hints shown before the answer; 0 when none. */
  hintsUsed?: number;
  /** True when the full solution was shown before the answer was given. */
  sawSolution?: boolean;
  /** Time taken, when known. */
  seconds?: number;
}

/** How an attempt becomes a grade. Data, so a person can tune it. */
export interface GradePolicy {
  /** A right answer with no hint in at most this share of the expected time is "easy". Default 0.5. */
  easyShare: number;
  /** Expected seconds per difficulty step (1 to 5). Default 120. */
  secondsPerDifficulty: number;
}

export const DEFAULT_GRADE_POLICY: GradePolicy = { easyShare: 0.5, secondsPerDifficulty: 120 };

/**
 * The FSRS grade of an attempt: wrong, or right only after the solution was shown, is 1
 * (again); right after hints is 2 (hard); right unaided is 3 (good), or 4 (easy) when also
 * quick for the problem's difficulty.
 */
export function gradeOf(attempt: Attempt, difficulty: number, policy: GradePolicy = DEFAULT_GRADE_POLICY): Grade {
  if (!attempt.correct || attempt.sawSolution === true) return 1;
  if ((attempt.hintsUsed ?? 0) > 0) return 2;
  const expected = Math.max(1, difficulty) * policy.secondsPerDifficulty;
  if (attempt.seconds !== undefined && attempt.seconds <= expected * policy.easyShare) return 4;
  return 3;
}

export interface RecordedAttempt {
  grade: Grade;
  /** The new histories: the old ones with this attempt's events added. The input is not changed. */
  histories: Map<string, ReviewEvent[]>;
  /** The events added, one per concept, direct reviews first. */
  events: { conceptId: string; event: ReviewEvent }[];
}

/**
 * Mastery update from one graded attempt. A right answer is a review of each concept of the
 * problem, and credit flows along encompasses edges (creditFlow). A wrong answer cannot say
 * which concept failed, so each of the problem's n concepts gets an "again" of credit 1 / n
 * and nothing flows. A concept reached twice keeps its strongest credit.
 */
export function recordAttempt(
  graph: Graph,
  histories: ReadonlyMap<string, readonly ReviewEvent[]>,
  attempt: Attempt,
  options: { gradePolicy?: GradePolicy; creditPolicy?: CreditPolicy } = {},
): Result<RecordedAttempt> {
  const problem = graph.problems.find((p) => p.id === attempt.problem);
  if (problem === undefined) {
    const fault: Fault = { code: "dangling-id", id: attempt.problem, message: `${attempt.problem}: an attempt names a problem that does not exist` };
    return { ok: false, faults: [fault] };
  }
  const grade = gradeOf(attempt, problem.difficulty, options.gradePolicy);
  const best = new Map<string, ReviewEvent>();
  const direct = new Set(problem.concepts);
  for (const c of problem.concepts) {
    const produced =
      grade === 1
        ? [{ conceptId: c, event: { at: attempt.at, grade, credit: 1 / problem.concepts.length } }]
        : reviewEvents(graph, { reviewed: c, grade, at: attempt.at, ...(options.creditPolicy ? { policy: options.creditPolicy } : {}) });
    for (const p of produced) {
      const seen = best.get(p.conceptId);
      if (seen === undefined || p.event.credit > seen.credit) best.set(p.conceptId, p.event);
    }
  }
  const events = [...best]
    .map(([conceptId, event]) => ({ conceptId, event }))
    .sort((a, b) => Number(direct.has(b.conceptId)) - Number(direct.has(a.conceptId)) || b.event.credit - a.event.credit || (a.conceptId < b.conceptId ? -1 : 1));
  const out = new Map<string, ReviewEvent[]>([...histories].map(([k, v]) => [k, [...v]]));
  for (const { conceptId, event } of events) out.set(conceptId, [...(out.get(conceptId) ?? []), event]);
  return { ok: true, value: { grade, histories: out, events } };
}

/** One concept's standing now, as a tutor or a page reads it. */
export interface ConceptStanding {
  /** Predicted chance of recall now, from 0 to 1. */
  strength: number;
  due: number;
  stability: number;
  reviews: number;
}

/** Every reviewed concept's standing at `now`, by id. Plain data, ready to hand to the tutor. */
export function standings(input: {
  histories: ReadonlyMap<string, readonly ReviewEvent[]>;
  scheduler: Scheduler;
  now: number;
}): Record<string, ConceptStanding> {
  const out: Record<string, ConceptStanding> = {};
  for (const [id, history] of input.histories) {
    if (history.length === 0) continue;
    const s = input.scheduler.state({ history, now: input.now });
    out[id] = { strength: s.strength, due: s.due, stability: s.stability, reviews: s.reviews };
  }
  return out;
}
