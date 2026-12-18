import type { Edge, Graph, Result } from "./types.ts";

/** One answer to a probe problem. */
export interface ProbeAnswer {
  problem: string;
  correct: boolean;
}

/** How far an answer's evidence travels. Data, so a person can tune it. */
export interface PlacementPolicy {
  /** Confidence a right answer gives that each of the problem's concepts is mastered. Default 0.9. */
  right: number;
  /** Confidence a wrong answer gives that the problem's concepts are not mastered, shared among them. Default 0.8. */
  wrong: number;
  /** Factor per prereq edge, and per encompasses edge with no weight. Default 0.85. */
  decay: number;
  /** Evidence below this stops travelling. Default 0.2. */
  minConfidence: number;
  /** A concept is placed as mastered when its estimate is at least this. Default 0.7. */
  threshold: number;
}

export const DEFAULT_PLACEMENT_POLICY: PlacementPolicy = { right: 0.9, wrong: 0.8, decay: 0.85, minConfidence: 0.2, threshold: 0.7 };

export interface ConceptEstimate {
  conceptId: string;
  /** Chance the concept is mastered, from 0 to 1; 0.5 when nothing is known. */
  mastered: number;
  /** The strongest evidence for, and against, from 0 to 1. */
  support: number;
  doubt: number;
}

export interface Placement {
  /** Every concept, in graph order. */
  estimates: ConceptEstimate[];
  /** Concepts whose estimate reaches the threshold, in graph order. */
  mastered: string[];
  /** The unanswered problem whose answer would settle the most doubt; null when none is left or none would help. */
  nextProbe: string | null;
}

/**
 * Places a learner from a few answers. A right answer supports the problem's concepts, and
 * travels down to what they need: their prerequisites (against prereq edges) and what they
 * encompass (along encompasses edges). A wrong answer doubts the problem's concepts, and
 * travels up to what needs them: concepts they are a prerequisite of, and concepts that
 * encompass them. Each edge multiplies the confidence by policy.decay, or by an encompasses
 * edge's weight; a concept keeps its strongest support and its strongest doubt, and its
 * estimate is 0.5 + (support - doubt) / 2.
 *
 * The next probe is chosen by a fixed rule, with no randomness: for each unanswered problem,
 * the expected doubt it would settle is p * (uncertainty reached by a right answer) +
 * (1 - p) * (uncertainty reached by a wrong one), where p is the mean estimate of its concepts
 * and a concept's uncertainty is 1 - |2 * estimate - 1|. Highest wins; ties go to the
 * difficulty nearest 3, then the smaller id.
 */
export function placement(graph: Graph, answers: readonly ProbeAnswer[], policy: PlacementPolicy = DEFAULT_PLACEMENT_POLICY): Result<Placement> {
  const problems = new Map(graph.problems.map((p) => [p.id, p]));
  const faults = answers
    .filter((a) => !problems.has(a.problem))
    .map((a) => ({ code: "dangling-id", id: a.problem, message: `${a.problem}: an answer names a problem that does not exist` }));
  if (faults.length > 0) return { ok: false, faults };

  const walk = walker(graph.edges, policy);
  const evidence = (list: readonly ProbeAnswer[]) => {
    const support = new Map<string, number>();
    const doubt = new Map<string, number>();
    for (const a of list) {
      const concepts = problems.get(a.problem)!.concepts;
      const start = a.correct ? policy.right : policy.wrong / concepts.length;
      const into = a.correct ? support : doubt;
      for (const c of concepts)
        for (const [id, conf] of walk(c, start, a.correct ? "down" : "up")) into.set(id, Math.max(into.get(id) ?? 0, conf));
    }
    return graph.concepts.map((c): ConceptEstimate => {
      const s = support.get(c.id) ?? 0;
      const d = doubt.get(c.id) ?? 0;
      return { conceptId: c.id, mastered: 0.5 + (s - d) / 2, support: s, doubt: d };
    });
  };
  const estimates = evidence(answers);
  const byId = new Map(estimates.map((e) => [e.conceptId, e]));
  const uncertainty = (id: string): number => 1 - Math.abs(2 * (byId.get(id)?.mastered ?? 0.5) - 1);

  const answered = new Set(answers.map((a) => a.problem));
  let best: { id: string; score: number; difficulty: number } | null = null;
  for (const p of graph.problems) {
    if (answered.has(p.id)) continue;
    const p1 = p.concepts.reduce((sum, c) => sum + (byId.get(c)?.mastered ?? 0.5), 0) / p.concepts.length;
    const reach = (dir: "down" | "up"): number => {
      const seen = new Map<string, number>();
      for (const c of p.concepts) for (const [id, conf] of walk(c, 1, dir)) seen.set(id, Math.max(seen.get(id) ?? 0, conf));
      return [...seen].reduce((sum, [id, conf]) => sum + conf * uncertainty(id), 0);
    };
    const score = p1 * reach("down") + (1 - p1) * reach("up");
    if (score <= 1e-9) continue;
    const better =
      best === null || score > best.score + 1e-9 ||
      (Math.abs(score - best.score) <= 1e-9 &&
        (Math.abs(p.difficulty - 3) < Math.abs(best.difficulty - 3) || (Math.abs(p.difficulty - 3) === Math.abs(best.difficulty - 3) && p.id < best.id)));
    if (better) best = { id: p.id, score, difficulty: p.difficulty };
  }

  return {
    ok: true,
    value: {
      estimates,
      mastered: estimates.filter((e) => e.mastered >= policy.threshold).map((e) => e.conceptId),
      nextProbe: best?.id ?? null,
    },
  };
}

/**
 * The concepts evidence reaches from `start`, with the best confidence along any path, the
 * start itself included. "down" goes to prerequisites and encompassed concepts; "up" goes to
 * dependents and encompassing concepts.
 */
function walker(edges: readonly Edge[], policy: PlacementPolicy) {
  const steps = (id: string, dir: "down" | "up"): [string, number][] =>
    edges.flatMap((e): [string, number][] => {
      const factor = e.kind === "encompasses" ? (e.weight ?? policy.decay) : policy.decay;
      if (e.kind === "prereq") return dir === "down" ? (e.to === id ? [[e.from, factor]] : []) : e.from === id ? [[e.to, factor]] : [];
      if (e.kind === "encompasses") return dir === "down" ? (e.from === id ? [[e.to, factor]] : []) : e.to === id ? [[e.from, factor]] : [];
      return [];
    });
  return (start: string, confidence: number, dir: "down" | "up"): Map<string, number> => {
    const best = new Map<string, number>([[start, confidence]]);
    const queue = [start];
    while (queue.length > 0) {
      const at = queue.shift()!;
      for (const [next, factor] of steps(at, dir)) {
        const conf = best.get(at)! * factor;
        if (conf < policy.minConfidence || conf <= (best.get(next) ?? 0)) continue;
        best.set(next, conf);
        queue.push(next);
      }
    }
    return best;
  };
}
