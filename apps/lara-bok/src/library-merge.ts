import { type Asserter, canonicalIds, checkGraph, type Concept, type Edge, type Graph, joinSameAs, type SameAsPair, type Span, union } from "karta";
import { basisOf } from "./library-candidates.ts";
import { inForce, type JoinDecision, type Library } from "./library.ts";

/** One concept of the merged graph as each book has it: its name there, its definition there and where it is. */
export interface BookView {
  book: string;
  bookTitle: string;
  /** The concept's id in that book's own graph. */
  concept: string;
  name: string;
  aliases: string[];
  one_line: string;
  short: string;
  where: Span[];
}

export interface MappedConcept {
  /** The id in the merged graph. */
  id: string;
  title: string;
  books: BookView[];
  /** How the books write it differently, from the decisions that joined it. */
  notation: { decision: string; books: [string, string]; note: string }[];
  /** The decisions about any of its book concepts, so a person can find and overrule each. */
  decisions: string[];
}

export interface MergedLibrary {
  graph: Graph;
  concepts: MappedConcept[];
  /** Decisions in force that changed the graph: a join, or an encompasses link from the general concept. */
  applied: { decision: string; effect: "joined" | "generalises" }[];
  /** Decisions in force that the graph could not take, with karta's faults: they are left out. */
  refused: { decision: string; faults: string[] }[];
  /** Decisions left out because a definition they judged has changed; the next join asks again. */
  stale: string[];
}

/**
 * The one graph of the whole library, rebuilt from the books and the decisions in force (a
 * person's newest overrule, else the model's verdict). Nothing is merged without a decision:
 * same joins the pair through karta (which keeps a merge record, so karta's unmerge undoes
 * it too), one-generalises-the-other adds an encompasses link from the general concept,
 * different and undecided do nothing, and a held "same" waits for a person. Pure.
 */
export function mergeLibrary(library: Library): MergedLibrary {
  if (library.books.length === 0) throw new Error("the library holds no book");
  let graph = library.books[0]!.graph;
  for (const b of library.books.slice(1)) {
    const u = union(graph, b.graph);
    if (!u.ok) throw new Error(`the books do not fit together: ${u.faults[0]?.message ?? ""}`);
    graph = u.value;
  }
  const original = new Map<string, { book: string; concept: Concept }>();
  for (const b of library.books) for (const c of b.graph.concepts) original.set(c.id, { book: b.source.id, concept: c });

  const stale: string[] = [];
  const joins: { d: JoinDecision; by: Asserter }[] = [];
  const general: { d: JoinDecision; from: string; to: string; by: Asserter }[] = [];
  for (const d of library.decisions) {
    const a = original.get(d.a.concept);
    const b = original.get(d.b.concept);
    if (a === undefined || b === undefined || a.book !== d.a.book || b.book !== d.b.book || basisOf(a.concept, b.concept) !== d.basis) {
      stale.push(d.id);
      continue;
    }
    const f = inForce(library, d);
    if (f.verdict === "same" && !f.held) joins.push({ d, by: f.by });
    if (f.verdict === "one-generalises-the-other" && f.general !== undefined)
      general.push({ d, from: f.general === "a" ? d.a.concept : d.b.concept, to: f.general === "a" ? d.b.concept : d.a.concept, by: f.by });
  }

  const applied: MergedLibrary["applied"] = [];
  const refused: MergedLibrary["refused"] = [];
  const pairs = (js: readonly { d: JoinDecision; by: Asserter }[]): SameAsPair[] => js.map((j) => ({ a: j.d.a.concept, b: j.d.b.concept, assertedBy: { ...j.by } }));
  const all = joinSameAs(graph, pairs(joins));
  if (all.ok) {
    graph = all.value;
    for (const j of joins) applied.push({ decision: j.d.id, effect: "joined" });
  } else {
    // Some join is refused (a prereq cycle, say): keep each that karta takes, one at a time.
    let kept: typeof joins = [];
    for (const j of joins) {
      const tried = joinSameAs(graph, pairs([...kept, j]));
      if (tried.ok) kept = [...kept, j];
      else refused.push({ decision: j.d.id, faults: tried.faults.map((x) => x.message) });
    }
    const final = joinSameAs(graph, pairs(kept));
    if (!final.ok) throw new Error("karta refused joins it took one by one");
    graph = final.value;
    for (const j of kept) applied.push({ decision: j.d.id, effect: "joined" });
  }

  const folded = canonicalIds(graph);
  const now = (id: string): string => folded.get(id) ?? id;
  for (const g of general) {
    const edge: Edge = { from: now(g.from), to: now(g.to), kind: "encompasses", label: "generalises", assertedBy: [{ ...g.by }] };
    if (edge.from === edge.to) {
      refused.push({ decision: g.d.id, faults: ["both concepts are joined into one already"] });
      continue;
    }
    const next = { ...graph, edges: [...graph.edges, edge] };
    const faults = checkGraph(next);
    if (faults.length > 0) refused.push({ decision: g.d.id, faults: faults.map((x) => x.message) });
    else {
      graph = next;
      applied.push({ decision: g.d.id, effect: "generalises" });
    }
  }

  const titleOf = new Map(library.books.map((b) => [b.source.id, b.source.title]));
  const concepts = graph.concepts.map((c): MappedConcept => {
    const members = [...original.entries()].filter(([id]) => now(id) === c.id).map(([, m]) => m);
    const ids = new Set(members.map((m) => m.concept.id));
    const touching = library.decisions.filter((d) => ids.has(d.a.concept) || ids.has(d.b.concept));
    const appliedHere = new Set(applied.map((x) => x.decision));
    return {
      id: c.id,
      title: c.title,
      books: members.map((m) => ({
        book: m.book, bookTitle: titleOf.get(m.book) ?? m.book, concept: m.concept.id, name: m.concept.title, aliases: m.concept.aliases ?? [],
        one_line: m.concept.one_line, short: m.concept.short, where: m.concept.spans,
      })),
      notation: touching.filter((d) => appliedHere.has(d.id) && d.notation !== null).map((d) => ({ decision: d.id, books: [d.a.book, d.b.book], note: d.notation! })),
      decisions: touching.map((d) => d.id),
    };
  });
  return { graph, concepts, applied, refused, stale };
}
