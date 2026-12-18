import type { ProbeAnswer } from "./placement.ts";
import { studyOrder } from "./ops.ts";
import type { Fault, Graph, Problem, Result } from "./types.ts";

export interface TrackPlacementInput {
  /** The track's goal concepts; their study order is the line placement searches. */
  goal: readonly string[];
  /** Answers so far, in the order given. */
  answers: readonly ProbeAnswer[];
  /** Most questions to ask. Default: enough for a binary search of the whole line. */
  maxQuestions?: number;
  /** The difficulty a probe aims at: "can do the plain case". Default 2. */
  targetDifficulty?: number;
}

export interface TrackPlacement {
  /** The track's concepts in study order. */
  order: string[];
  /** Concepts before the start: taken as known. */
  known: string[];
  /** Where the track should start; null when every concept was taken as known. */
  start: string | null;
  /** The next question to ask, or null when placement is done. */
  nextProbe: { problem: string; conceptId: string } | null;
  asked: number;
  done: boolean;
}

/**
 * Where a track should start, from few questions: a binary search along the track's study
 * order. A right answer on a concept takes it and everything before it as known; a wrong one
 * puts the start at or before it. So a line of n concepts needs about log2(n + 1) questions.
 * The search assumes study order is a line of rising need, which a graph of several branches
 * only approximates: a wrong answer on one branch also moves the start before concepts of a
 * parallel branch. A concept with no problem is skipped for the nearest one in range that has
 * one. Each answer counts at the latest concept of its problem in the order.
 */
export function trackPlacement(graph: Graph, input: TrackPlacementInput): Result<TrackPlacement> {
  const order = studyOrder(graph, { targets: input.goal });
  if (!order.ok) return order;
  const line = order.value;
  const index = new Map(line.map((id, i) => [id, i]));
  const problems = new Map(graph.problems.map((p) => [p.id, p]));
  const faults: Fault[] = [];
  let lo = 0;
  let hi = line.length;
  for (const a of input.answers) {
    const p = problems.get(a.problem);
    const at = p === undefined ? -1 : Math.max(-1, ...p.concepts.map((c) => index.get(c) ?? -1));
    if (at < 0) {
      faults.push({ code: "dangling-id", id: a.problem, message: `${a.problem}: an answer names a problem outside this track` });
      continue;
    }
    if (a.correct) lo = Math.max(lo, at + 1);
    else hi = Math.min(hi, at);
  }
  if (faults.length > 0) return { ok: false, faults };
  // Answers that disagree (right after a wrong one further down) leave the start at the wrong one.
  if (lo > hi) lo = hi;

  const max = input.maxQuestions ?? Math.ceil(Math.log2(line.length + 1));
  const asked = new Set(input.answers.map((a) => a.problem));
  const target = input.targetDifficulty ?? 2;
  const probeFor = (conceptId: string): Problem | undefined =>
    graph.problems
      .map((p, i) => ({ p, i }))
      .filter(({ p }) => p.concepts.includes(conceptId) && !asked.has(p.id))
      .sort((a, b) => Math.abs(a.p.difficulty - target) - Math.abs(b.p.difficulty - target) || a.i - b.i)[0]?.p;

  let nextProbe: TrackPlacement["nextProbe"] = null;
  if (lo < hi && input.answers.length < max) {
    const mid = Math.floor((lo + hi) / 2);
    // Search outward from the middle, nearer first, lower first on a tie.
    for (let d = 0; d < hi - lo && nextProbe === null; d++) {
      for (const i of [mid - d, mid + d]) {
        if (i < lo || i >= hi || (d === 0 && i !== mid)) continue;
        const p = probeFor(line[i]!);
        if (p !== undefined) {
          nextProbe = { problem: p.id, conceptId: line[i]! };
          break;
        }
      }
    }
  }
  return {
    ok: true,
    value: {
      order: line, known: line.slice(0, lo), start: line[lo] ?? null, nextProbe,
      asked: input.answers.length, done: nextProbe === null,
    },
  };
}
