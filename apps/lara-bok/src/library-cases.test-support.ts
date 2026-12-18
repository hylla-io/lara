// Two small books for the join's evidence rule: four words that name different ideas in the
// two books, and one word that names the same idea in both. Not part of the public surface.
import { type Concept, emptyGraph, type Graph, type Source } from "karta";

type Def = [title: string, one_line: string, short: string];

function book(source: Source, defs: readonly Def[]): Graph {
  const concepts: Concept[] = defs.map(([title, one_line, short], i) => ({
    id: `${source.id}/${title.toLowerCase().replace(/[^a-z]+/gu, "-")}`,
    title, kind: "definition", one_line, short, deep: [], evidence: "source",
    spans: [{ source: source.id, chapter: "Chapter 1", section: `1.${i + 1} ${title}`, pages: { from: i + 1, to: i + 1 } }],
  }));
  return { ...emptyGraph(), sources: [source], concepts };
}

export const algebraCourse: Source = { id: "alg", title: "An Algebra Course", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
export const analysisCourse: Source = { id: "ana", title: "Analysis and Physics", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };

/** The words of the cases: each names a concept in both books. */
export const CASE_WORDS = ["Normal", "Kernel", "Field", "Regular", "Compact"] as const;

/** Fresh graphs for each test: the algebra course, then the analysis and physics course. */
export function caseBooks(): [Graph, Graph] {
  return [
    book(algebraCourse, [
      ["Normal", "A subgroup N of a group G such that gNg⁻¹ = N for every element g of G.", "The cosets of a normal subgroup form a group again."],
      ["Kernel", "The set of elements of G that a homomorphism from G to H maps to the identity of H.", "Every kernel is a normal subgroup of G."],
      ["Field", "A set with addition and multiplication where every nonzero element has an inverse.", "Its multiplication is commutative; the rational numbers form a field."],
      ["Regular", "An element r of a ring is regular when it is no zero divisor: ra = 0 gives a = 0.", "In the integers every nonzero number is regular."],
      ["Compact", "A topological space is compact when every open cover of the space has a finite subcover.", "A closed subset of a compact space is compact."],
      ["Group", "A set with an associative operation, an identity element and an inverse for every element.", ""],
      ["Homomorphism", "A map between groups that keeps the operation: f(ab) = f(a)f(b).", ""],
      ["Ring", "A set with addition and multiplication, an abelian group under addition.", "Multiplication is associative."],
    ]),
    book(analysisCourse, [
      ["Normal", "A topological space where two disjoint closed sets lie in two disjoint open sets.", "Every metric space is normal."],
      ["Kernel", "The function K(x, y) of an integral operator: Tf(x) = ∫ K(x, y) f(y) dy.", "The operator T maps a function f to Tf; its kernel is the set of values K(x, y)."],
      ["Field", "A quantity given at every point of space and time, such as the electric field E(x, t).", "A field is a set of values, one for each point."],
      ["Regular", "A topological space where a point and a closed set without it lie in disjoint open sets.", "Every metric space is regular."],
      ["Compact set", "A set K is compact when each cover of K by open sets has a finite subcover.", "In the real line, compact means closed and bounded."],
      ["Continuous function", "A function f is continuous when the preimage of every open set is open.", ""],
      ["Metric space", "A set with a distance d(x, y): zero only for x = y, symmetric, and a triangle inequality.", ""],
      ["Integral operator", "An operator T on functions given by integrating against a kernel K(x, y).", ""],
    ]),
  ];
}
