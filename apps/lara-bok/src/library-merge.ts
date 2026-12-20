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
  /** Held "same" verdicts applied by a rule (MergeOptions.acceptHeld), each with why: they no longer wait for a person. */
  ruled: { decision: string; why: string }[];
}

export interface MergeOptions {
  /**
   * A rule that accepts a held "same" verdict without a person, with why, or undefined to keep it
   * held. A person's overrule always wins over it. Without it every held verdict waits.
   */
  acceptHeld?: (d: JoinDecision, a: { book: string; concept: Concept }, b: { book: string; concept: Concept }) => string | undefined;
}

/**
 * The joins by rule that keep every decision in force: none may join, with the joins before it,
 * two concepts that a "different" or "one-generalises-the-other" verdict keeps apart. Each is
 * tried in order over the classes the earlier joins make.
 */
function withoutConflicts(library: Library, joins: readonly { d: JoinDecision }[], byRule: readonly { d: JoinDecision }[]): { d: JoinDecision; by: Asserter }[] {
  const apart = new Map<string, string[]>();
  for (const d of library.decisions) {
    const f = inForce(library, d);
    if (f.verdict !== "different" && f.verdict !== "one-generalises-the-other") continue;
    apart.set(d.a.concept, [...(apart.get(d.a.concept) ?? []), d.b.concept]);
    apart.set(d.b.concept, [...(apart.get(d.b.concept) ?? []), d.a.concept]);
  }
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r)) r = parent.get(r)!;
    return r;
  };
  const members = new Map<string, Set<string>>();
  const membersOf = (r: string): Set<string> => members.get(r) ?? new Set([r]);
  const unite = (a: string, b: string): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    parent.set(rb, ra);
    members.set(ra, new Set([...membersOf(ra), ...membersOf(rb)]));
    members.delete(rb);
  };
  for (const j of joins) unite(j.d.a.concept, j.d.b.concept);
  const out: { d: JoinDecision; by: Asserter }[] = [];
  for (const r of byRule as { d: JoinDecision; by: Asserter }[]) {
    const ra = find(r.d.a.concept);
    const rb = find(r.d.b.concept);
    const clash = ra !== rb && [...membersOf(ra)].some((x) => (apart.get(x) ?? []).some((y) => find(y) === rb));
    if (clash) continue;
    unite(r.d.a.concept, r.d.b.concept);
    out.push(r);
  }
  return out;
}

/**
 * The one graph of the whole library, rebuilt from the books and the decisions in force (a
 * person's newest overrule, else the model's verdict). Nothing is merged without a decision:
 * same joins the pair through karta (which keeps a merge record, so karta's unmerge undoes
 * it too), one-generalises-the-other adds an encompasses link from the general concept,
 * different and undecided do nothing, and a held "same" waits for a person unless the rule of
 * o.acceptHeld takes it; those are joined after every other, so they never change which of the
 * others karta takes. A generalisation whose link the graph already holds (two decisions giving
 * the same link once their concepts are joined) is applied, as the link is there. Pure.
 */
export function mergeLibrary(library: Library, o: MergeOptions = {}): MergedLibrary {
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
  const byRule: { d: JoinDecision; by: Asserter }[] = [];
  const ruled: MergedLibrary["ruled"] = [];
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
    if (f.verdict === "same" && f.held && o.acceptHeld !== undefined) {
      const why = o.acceptHeld(d, a, b);
      if (why !== undefined) {
        byRule.push({ d, by: f.by });
        ruled.push({ decision: d.id, why });
      }
    }
    if (f.verdict === "one-generalises-the-other" && f.general !== undefined)
      general.push({ d, from: f.general === "a" ? d.a.concept : d.b.concept, to: f.general === "a" ? d.b.concept : d.a.concept, by: f.by });
  }

  const applied: MergedLibrary["applied"] = [];
  const refused: MergedLibrary["refused"] = [];
  const pairs = (js: readonly { d: JoinDecision; by: Asserter }[]): SameAsPair[] => js.map((j) => ({ a: j.d.a.concept, b: j.d.b.concept, assertedBy: { ...j.by } }));
  // A join by rule never puts into one concept two concepts that a decision in force calls different or one more general.
  const ruleJoins = withoutConflicts(library, joins, byRule);
  for (const r of byRule) if (!ruleJoins.includes(r)) ruled.splice(ruled.findIndex((x) => x.decision === r.d.id), 1);
  const fromRule = new Set(ruleJoins);
  // A join by rule karta refuses (a prereq cycle) is not made and stays held as it was.
  const notByRule = new Set<string>();
  joins.push(...ruleJoins);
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
      else if (fromRule.has(j)) notByRule.add(j.d.id);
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
    if (graph.edges.some((e) => e.from === edge.from && e.to === edge.to && e.kind === edge.kind)) {
      // Another decision, or the book, gives this link already: it is in the graph, and nothing is added twice.
      applied.push({ decision: g.d.id, effect: "generalises" });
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
  return { graph, concepts, applied, refused, stale, ruled: ruled.filter((r) => !notByRule.has(r.decision)) };
}
