import type { Block, Concept, Edge, EdgeKind, Graph, Result } from "./types.ts";
import { findCycles } from "./cycles.ts";
import { adjacency } from "./check.ts";

/**
 * Every concept that must be learned before `id`: the transitive closure along prereq edges.
 * In graph order (position in graph.concepts). Does not include `id` itself.
 */
export function prerequisites(graph: Graph, id: string): string[] {
  const into = reverseAdjacency(graph.edges, "prereq");
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const node = stack.pop()!;
    for (const p of into.get(node) ?? []) {
      if (!seen.has(p)) {
        seen.add(p);
        stack.push(p);
      }
    }
  }
  seen.delete(id);
  return sortByGraphOrder(graph, seen);
}

export interface StudyOrderOptions {
  /** Study only what these concepts need, and the concepts themselves. Default: every concept. */
  targets?: readonly string[];
}

/**
 * A topological order over prereq edges. Ties break by the concept's position in
 * graph.concepts (the order of extraction, which follows the book), then by id.
 * A prereq cycle gives a fault naming the cycle.
 */
export function studyOrder(graph: Graph, options: StudyOrderOptions = {}): Result<string[]> {
  let wanted: Set<string>;
  if (options.targets) {
    wanted = new Set(options.targets);
    for (const t of options.targets) for (const p of prerequisites(graph, t)) wanted.add(p);
  } else {
    wanted = new Set(graph.concepts.map((c) => c.id));
  }
  const rank = rankOf(graph);
  const indegree = new Map<string, number>([...wanted].map((id) => [id, 0]));
  const out = new Map<string, string[]>();
  for (const e of graph.edges) {
    if (e.kind !== "prereq" || !wanted.has(e.from) || !wanted.has(e.to)) continue;
    indegree.set(e.to, (indegree.get(e.to) ?? 0) + 1);
    if (!out.has(e.from)) out.set(e.from, []);
    out.get(e.from)!.push(e.to);
  }
  const before = (a: string, b: string): number => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0);
  const ready = [...wanted].filter((id) => indegree.get(id) === 0);
  const order: string[] = [];
  while (ready.length > 0) {
    // A sorted array keeps this short; graphs of one person's books stay in the low thousands.
    ready.sort(before);
    const next = ready.shift()!;
    order.push(next);
    for (const to of out.get(next) ?? []) {
      const d = indegree.get(to)! - 1;
      indegree.set(to, d);
      if (d === 0) ready.push(to);
    }
  }
  if (order.length < wanted.size) {
    const sub = graph.edges.filter((e) => wanted.has(e.from) && wanted.has(e.to));
    const cycles = findCycles(adjacency(sub, "prereq"));
    return {
      ok: false,
      faults: cycles.map((c) => ({ code: "prereq-cycle", id: c[0]!, message: `prereq edges form a cycle: ${c.join(" -> ")}` })),
    };
  }
  return { ok: true, value: order };
}

/**
 * What can be learned next: concepts not yet mastered whose direct prerequisites are all
 * mastered. In graph order (position in graph.concepts).
 */
export function frontier(graph: Graph, mastered: Iterable<string>): string[] {
  const done = new Set(mastered);
  const into = reverseAdjacency(graph.edges, "prereq");
  const open = graph.concepts
    .map((c) => c.id)
    .filter((id) => !done.has(id) && (into.get(id) ?? []).every((p) => done.has(p)));
  return sortByGraphOrder(graph, open);
}

export interface Neighbour {
  id: string;
  edge: Edge;
  /** "out" when the edge runs from the asked concept, "in" when it runs to it. */
  direction: "out" | "in";
}

export interface NeighbourOptions {
  kinds?: readonly EdgeKind[];
  direction?: "out" | "in" | "both";
}

/** The concepts one edge away, in edge order. */
export function neighbours(graph: Graph, id: string, options: NeighbourOptions = {}): Neighbour[] {
  const kinds = options.kinds ? new Set(options.kinds) : undefined;
  const dir = options.direction ?? "both";
  const found: Neighbour[] = [];
  for (const edge of graph.edges) {
    if (kinds && !kinds.has(edge.kind)) continue;
    if (edge.from === id && dir !== "in") found.push({ id: edge.to, edge, direction: "out" });
    if (edge.to === id && dir !== "out") found.push({ id: edge.from, edge, direction: "in" });
  }
  return found;
}

/**
 * The part of a graph that comes from the given sources. A concept stays when one of its
 * spans is in them, and keeps only those spans. Problems, lessons and tours stay only when
 * every reference they hold stays. A valid graph gives a valid subgraph.
 */
export function subgraphForSources(graph: Graph, sourceIds: readonly string[]): Graph {
  const keepSources = new Set(sourceIds);
  const concepts: Concept[] = [];
  for (const c of graph.concepts) {
    const spans = c.spans.filter((s) => keepSources.has(s.source));
    if (spans.length === 0) continue;
    concepts.push({ ...c, spans, deep: c.deep.filter((b) => b.kind !== "quote" || !b.span || keepSources.has(b.span.source)) });
  }
  const keepConcepts = new Set(concepts.map((c) => c.id));
  // An edge keeps only the asserters still in the subgraph (a source asserter must be kept),
  // and stays while at least one remains.
  const edges = graph.edges.flatMap((e) => {
    if (!keepConcepts.has(e.from) || !keepConcepts.has(e.to)) return [];
    const assertedBy = e.assertedBy.filter((a) => a.by !== "source" || keepSources.has(a.id));
    return assertedBy.length === 0 ? [] : [assertedBy.length === e.assertedBy.length ? e : { ...e, assertedBy }];
  });
  const quotesKept = (blocks: readonly Block[]): boolean =>
    blocks.every((b) => b.kind !== "quote" || !b.span || keepSources.has(b.span.source));
  const problems = graph.problems.filter(
    (p) =>
      p.span !== undefined &&
      keepSources.has(p.span.source) &&
      p.concepts.every((c) => keepConcepts.has(c)) &&
      quotesKept([p.statement, p.solution, ...p.hints].flat()),
  );
  const keepProblems = new Set(problems.map((p) => p.id));
  const lessons = graph.lessons.filter((l) =>
    l.steps.every((s) =>
      s.kind === "concept" ? keepConcepts.has(s.concept) : s.kind === "problem" ? keepProblems.has(s.problem) : s.kind === "text" ? quotesKept(s.blocks) : true,
    ),
  );
  const tours = graph.tours.filter((t) => t.steps.every((s) => keepConcepts.has(s)));
  const merges = graph.merges.filter((m) => keepConcepts.has(m.canonical));
  return {
    ...graph,
    sources: graph.sources.filter((s) => keepSources.has(s.id)),
    concepts: concepts.map((c) => (c.mergedFrom && !merges.some((m) => m.canonical === c.id) ? withoutMergedFrom(c) : c)),
    edges, problems, lessons, tours, merges,
  };
}

function withoutMergedFrom(c: Concept): Concept {
  const { mergedFrom: _drop, ...rest } = c;
  return rest;
}

function reverseAdjacency(edges: readonly Edge[], kind: EdgeKind): Map<string, string[]> {
  const into = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind !== kind) continue;
    if (!into.has(e.to)) into.set(e.to, []);
    into.get(e.to)!.push(e.from);
  }
  return into;
}

function rankOf(graph: Graph): (id: string) => number {
  const pos = new Map(graph.concepts.map((c, i) => [c.id, i]));
  return (id) => pos.get(id) ?? Number.MAX_SAFE_INTEGER;
}

function sortByGraphOrder(graph: Graph, ids: Iterable<string>): string[] {
  const rank = rankOf(graph);
  return [...ids].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
}
