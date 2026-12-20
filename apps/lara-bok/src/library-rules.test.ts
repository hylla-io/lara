// The rules that settle held joins with no call: the same name, kind and mathematics (or one family of subjects), never against another decision; and a link given twice is applied once.
import { describe, expect, test } from "bun:test";
import { type Concept, emptyGraph, type Graph, type Source } from "karta";
import { basisOf, decisionId } from "./library-candidates.ts";
import { mergeLibrary } from "./library-merge.ts";
import { sameByRule, sharedMathTerms } from "./library-rules.ts";
import { type JoinDecision, type Library } from "./library.ts";
import { heldJoinRule } from "./course/held-joins.ts";
import { LEARNER_TRACKS } from "./course/curriculum.ts";

const source = (id: string, title: string): Source => ({ id, title, authors: ["Test Fixture"], licence: "public-domain", redistributable: true });
const concept = (book: string, slug: string, title: string, one_line: string, kind: Concept["kind"] = "definition"): Concept => ({
  id: book + "/" + slug, title, kind, one_line, short: one_line, deep: [], spans: [{ source: book, chapter: "Chapter 1" }], evidence: "source",
});
const book = (s: Source, concepts: Concept[]): { source: Source; graph: Graph } => ({ source: s, graph: { ...emptyGraph(), sources: [s], concepts } });
const decide = (a: Concept, b: Concept, verdict: JoinDecision["verdict"], o: { held?: boolean; general?: "a" | "b" } = {}): JoinDecision => {
  const ra = { book: a.id.split("/")[0]!, concept: a.id };
  const rb = { book: b.id.split("/")[0]!, concept: b.id };
  return {
    id: decisionId(ra, rb), a: ra, b: rb, basis: basisOf(a, b), scores: { name: 1, definition: 0, agreement: 0 }, by: { by: "agent", id: "lara-bok" }, verdict, reason: "test", notation: null,
    ...(o.general !== undefined ? { general: o.general } : {}),
    ...(o.held === true ? { held: "the names match and the definitions agree too little once common words are left out (score 0, needs 0.25); a person must accept this join" } : {}),
  };
};
const library = (books: { source: Source; graph: Graph }[], decisions: JoinDecision[]): Library => ({ format: "lara-bok-library", version: 1, books, decisions, overrules: [] });

const precalc = source("pre", "Precalculus 2e");
const calc = source("cal", "Calculus Volume 1");
const groups = source("grp", "Abstract Algebra: Theory and Applications");
const odes = source("ode", "Notes on Diffy Qs");
const rule = (lib: Library) => heldJoinRule(LEARNER_TRACKS, new Map(lib.books.map((b) => [b.source.id, b.source.title])));

describe("sameByRule", () => {
  // Each row: the two concepts, their books, the families' answer, and whether the rule accepts.
  const rows: [string, Concept, Concept, boolean, boolean][] = [
    ["one name, one kind, a shared sign", concept("pre", "inv", "Inverse function", "f⁻¹ undoes a one-to-one f."), concept("cal", "inv", "Inverse function", "f⁻¹ undoes f, swapping domain and range."), false, true],
    ["one name, one kind, a shared uncommon word", concept("pre", "geo", "Geometric sequence", "A sequence with a constant ratio between terms."), concept("cal", "geo", "Geometric sequence", "Consecutive terms have the same ratio."), false, true],
    ["one name, no shared term, one family", concept("pre", "e", "The number e", "Irrational limit of (1+1/n)^n, about 2.718."), concept("cal", "e", "The number e", "The number whose natural logarithm is 1."), true, true],
    ["order of a group and order of an equation: one name and kind, no term, no family", concept("grp", "order", "Order", "The number of elements of a group G."), concept("ode", "order", "Order", "The highest derivative in the equation."), false, false],
    ["another kind", concept("pre", "lim", "Limit", "What f(x) approaches as x nears a."), concept("cal", "lim", "Limit", "What f(x) approaches as x nears a.", "theorem"), true, false],
    ["another name", concept("pre", "slope", "Slope", "Rate of change m of a line."), concept("cal", "grad", "Gradient", "Rate of change m of a line."), true, false],
  ];
  for (const [name, a, b, family, accepted] of rows)
    test(name, () => expect(sameByRule(a, a.id.split("/")[0]!, b, b.id.split("/")[0]!, () => family) !== undefined).toBe(accepted));

  test("words of the concept's own name and words in -ing or -ly are not shared mathematics", () => {
    const a = concept("pre", "f", "Function", "A relation giving each input exactly one output.");
    const b = concept("cal", "f", "Function", "A rule giving every input exactly one output.");
    expect(sharedMathTerms(a, b).sort()).toEqual(["input", "output"]);
    expect(sharedMathTerms(concept("pre", "x", "Series", "Eventually giving a series."), concept("cal", "x", "Series", "Eventually giving a series."))).toEqual([]);
  });
});

describe("mergeLibrary with the course's rule", () => {
  test("a held same verdict that passes the rule is joined; without the rule, or failing it, it waits", () => {
    const a = concept("pre", "inv", "Inverse function", "f⁻¹ undoes a one-to-one f.");
    const b = concept("cal", "inv", "Inverse function", "f⁻¹ undoes f, swapping domain and range.");
    const g = concept("grp", "order", "Order", "The number of elements of a group G.");
    const o = concept("ode", "order", "Order", "The highest derivative in the equation.");
    const lib = library([book(precalc, [a]), book(calc, [b]), book(groups, [g]), book(odes, [o])], [decide(a, b, "same", { held: true }), decide(g, o, "same", { held: true })]);
    expect(mergeLibrary(lib).ruled).toEqual([]);
    expect(mergeLibrary(lib).graph.concepts).toHaveLength(4);
    const m = mergeLibrary(lib, rule(lib));
    expect(m.ruled.map((r) => r.decision)).toEqual([decide(a, b, "same").id]);
    expect(m.ruled[0]!.why).toContain('"f⁻¹"');
    expect(m.graph.concepts).toHaveLength(3);
    // A person's overrule wins over the rule.
    const apart = { ...lib, overrules: [{ decision: decide(a, b, "same").id, verdict: "different" as const, reason: "not the same", by: "A Reader" }] };
    expect(mergeLibrary(apart, rule(apart)).ruled).toEqual([]);
  });

  test("a join by rule that would put into one concept two concepts another decision keeps apart is not made", () => {
    // pre ~ cal by rule, cal ~ ana joined by the model; pre is more general than ana by another decision.
    const p = concept("pre", "lim", "Limit of a function", "What f(x) approaches as x nears a.");
    const c = concept("cal", "lim", "Limit of a function", "f(x) approaches L as x nears a.");
    const ana = source("ana", "Basic Analysis");
    const r = concept("ana", "lim", "Limit of a function", "f(x) nears L as x in S nears a cluster point.");
    const lib = library([book(precalc, [p]), book(calc, [c]), book(ana, [r])], [
      decide(c, r, "same"), decide(p, c, "same", { held: true }), decide(p, r, "one-generalises-the-other", { general: "b" }),
    ]);
    const m = mergeLibrary(lib, rule(lib));
    expect(m.ruled).toEqual([]);
    expect(m.graph.concepts).toHaveLength(2);
  });
});

describe("a join by rule that karta refuses", () => {
  test("stays held as it was: not refused, not ruled", () => {
    const p1 = concept("pre", "alpha", "Alpha", "The base step α of the course.");
    const p2 = concept("pre", "beta", "Beta", "β = α² for the chosen α.");
    const q1 = concept("cal", "alpha", "Alpha", "The base step α of the course.");
    const q2 = concept("cal", "beta", "Beta", "β = α² for the chosen α.");
    const edge = (from: Concept, to: Concept, s: string) => ({ from: from.id, to: to.id, kind: "prereq" as const, assertedBy: [{ by: "source" as const, id: s }] });
    const pre = book(precalc, [p1, p2]);
    const cal = book(calc, [q1, q2]);
    // p1 before p2 in one book, q2 before q1 in the other: joining both pairs makes a prereq cycle.
    pre.graph = { ...pre.graph, edges: [edge(p1, p2, "pre")] };
    cal.graph = { ...cal.graph, edges: [edge(q2, q1, "cal")] };
    const lib = library([pre, cal], [decide(p1, q1, "same"), decide(p2, q2, "same", { held: true })]);
    const m = mergeLibrary(lib, rule(lib));
    expect(m.ruled).toEqual([]);
    expect(m.refused).toEqual([]);
    // Without the two links the same rule join is made.
    const free = library([book(precalc, [p1, p2]), book(calc, [q1, q2])], lib.decisions);
    expect(mergeLibrary(free, rule(free)).ruled.map((r) => r.decision)).toEqual([decide(p2, q2, "same").id]);
    expect(m.applied.map((a) => a.decision)).toEqual([decide(p1, q1, "same").id]);
  });
});

describe("a generalisation whose link is in the graph already", () => {
  test("is applied once, not refused as the same edge given twice", () => {
    const m1 = concept("pre", "matrix", "Matrix", "A rectangular array of numbers.");
    const m2 = concept("cal", "matrix", "Matrix", "A rectangular array of numbers.");
    const id = concept("grp", "identity", "Identity matrix", "The square matrix with ones on its diagonal.");
    const lib = library([book(precalc, [m1]), book(calc, [m2]), book(groups, [id])], [
      decide(m1, m2, "same"), decide(m1, id, "one-generalises-the-other", { general: "a" }), decide(m2, id, "one-generalises-the-other", { general: "a" }),
    ]);
    const m = mergeLibrary(lib);
    expect(m.refused).toEqual([]);
    expect(m.applied.filter((x) => x.effect === "generalises")).toHaveLength(2);
    expect(m.graph.edges.filter((e) => e.kind === "encompasses")).toHaveLength(1);
  });
});
