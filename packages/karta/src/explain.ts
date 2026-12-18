import { studyOrder } from "./ops.ts";
import type { Block, Concept, ConceptKind, Evidence, Graph, Problem, Result, Source, Span } from "./types.ts";

/** A concept named in a lesson page: enough to show a link and its one line. */
export interface ConceptRef {
  id: string;
  title: string;
  one_line: string;
}

export interface ExplainedPrerequisite extends ConceptRef {
  mastered: boolean;
}

export interface Unlock extends ConceptRef {
  /** True when mastering the explained concept would leave this one with every prerequisite mastered. */
  readyAfter: boolean;
}

export interface SourceSpans {
  /** The source, or undefined when the graph does not hold it. */
  source: Source | undefined;
  sourceId: string;
  spans: Span[];
}

/** One original concept that a same-as join folded into the explained concept. */
export interface OtherBook {
  id: string;
  title: string;
  one_line: string;
  sources: SourceSpans[];
}

/** Everything a lesson page needs for one concept, as plain data. */
export interface Explanation {
  concept: {
    id: string;
    title: string;
    aliases: string[];
    kind: ConceptKind;
    evidence: Evidence;
    /** The three depths: one line, a short paragraph, and the deep blocks. */
    depths: { one_line: string; short: string; deep: Block[] };
  };
  /** Every prerequisite, in study order. */
  prerequisites: ExplainedPrerequisite[];
  /** True when every prerequisite is mastered. */
  ready: boolean;
  /** Concepts that name this one as a direct prerequisite, in graph order. */
  unlocks: Unlock[];
  /** The problems that exercise it, grouped by difficulty from easy to hard, each group in graph order. */
  problems: { difficulty: number; problems: Problem[] }[];
  /** Its spans grouped by source, sources in order of first appearance. */
  sources: SourceSpans[];
  /** The same concept in other books, when a join folded them into this one. */
  otherBooks: OtherBook[];
}

/** Explains one concept. Refused when the concept is missing or its prerequisites form a cycle. */
export function explain(graph: Graph, conceptId: string, mastered: Iterable<string> = []): Result<Explanation> {
  const byId = new Map(graph.concepts.map((c) => [c.id, c]));
  const concept = byId.get(conceptId);
  if (!concept) return { ok: false, faults: [{ code: "dangling-id", id: conceptId, message: `${conceptId}: no concept has this id` }] };
  const order = studyOrder(graph, { targets: [conceptId] });
  if (!order.ok) return order;
  const done = new Set(mastered);
  const ref = (c: Concept): ConceptRef => ({ id: c.id, title: c.title, one_line: c.one_line });

  const prerequisites = order.value.filter((id) => id !== conceptId).map((id) => ({ ...ref(byId.get(id)!), mastered: done.has(id) }));
  const directPrereqs = (id: string): string[] => graph.edges.filter((e) => e.kind === "prereq" && e.to === id).map((e) => e.from);
  const unlocks = graph.concepts
    .filter((c) => directPrereqs(c.id).includes(conceptId))
    .map((c) => ({ ...ref(c), readyAfter: directPrereqs(c.id).every((p) => p === conceptId || done.has(p)) }));

  const levels = new Map<number, Problem[]>();
  for (const p of graph.problems) {
    if (!p.concepts.includes(conceptId)) continue;
    levels.set(p.difficulty, [...(levels.get(p.difficulty) ?? []), p]);
  }
  const problems = [...levels.entries()].sort(([a], [b]) => a - b).map(([difficulty, ps]) => ({ difficulty, problems: ps }));

  return {
    ok: true,
    value: {
      concept: {
        id: concept.id, title: concept.title, aliases: concept.aliases ?? [], kind: concept.kind, evidence: concept.evidence,
        depths: { one_line: concept.one_line, short: concept.short, deep: concept.deep },
      },
      prerequisites,
      ready: prerequisites.every((p) => p.mastered),
      unlocks,
      problems,
      sources: groupSpans(graph, concept.spans),
      otherBooks: joinedOriginals(graph, conceptId).map((m) => ({ ...ref(m), sources: groupSpans(graph, m.spans) })),
    },
  };
}

function groupSpans(graph: Graph, spans: readonly Span[]): SourceSpans[] {
  const groups = new Map<string, Span[]>();
  for (const s of spans) groups.set(s.source, [...(groups.get(s.source) ?? []), s]);
  return [...groups.entries()].map(([sourceId, ss]) => ({ source: graph.sources.find((s) => s.id === sourceId), sourceId, spans: ss }));
}

/**
 * The originals that joins folded into `id`, as they were at their join. A join nests (a
 * canonical joined again, or joined into another), so records are followed down to their
 * leaves. The concept's own id is not listed.
 */
function joinedOriginals(graph: Graph, id: string): Concept[] {
  const out = new Map<string, Concept>();
  const used = new Set<number>();
  const visit = (canonical: string): void => {
    graph.merges.forEach((m, i) => {
      if (m.canonical !== canonical || used.has(i)) return;
      used.add(i);
      for (const member of m.members) {
        if (member.id !== canonical && !out.has(member.id)) out.set(member.id, member);
        if (member.id !== canonical) visit(member.id);
      }
      visit(canonical);
    });
  };
  visit(id);
  // A member that is itself a joined concept is shown through its own originals.
  for (const i of used) out.delete(graph.merges[i]!.canonical);
  return [...out.values()];
}
