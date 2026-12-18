// Scripted answers for the two library fixtures. Not part of the public surface.
import type { Source } from "karta";
import type { Request, Response } from "uttag";
import type { Book } from "./types.ts";

const dir = new URL("../fixtures/library/", import.meta.url);
export const algebraText = await Bun.file(new URL("algebra-notes.md", dir)).text();
export const topologyText = await Bun.file(new URL("topology-notes.md", dir)).text();

export const algebraSource: Source = { id: "alg", title: "Algebra Notes", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
export const topologySource: Source = { id: "top", title: "Topology Notes", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
export const algebraBook: Book = { source: algebraSource, text: algebraText };
export const topologyBook: Book = { source: topologySource, text: topologyText };

type C = { title: string; kind: "definition" | "theorem" | "technique" | "example" | "notation"; one_line: string; short: string; section: string | null };
const d = (title: string, section: string | null, one_line: string, short: string): C => ({ title, kind: "definition", one_line, short, section });

const json = (value: unknown): Response => ({ text: JSON.stringify(value), json: value, usage: { inputTokens: 100, outputTokens: 10 }, model: "fake" });

/** The answers of the whole-book passes for the algebra notes: two chapters, the dependencies, the problems. */
export const algebraAnswers: Response[] = [
  json({ concepts: [
    d("Equivalence relation", "1.1 Equivalence relations", "A reflexive, symmetric and transitive relation a ~ b on a set.", "The class of a is written [a]."),
    d("Equivalence class", "1.1 Equivalence relations", "The set [a] of all elements related to a.", "Classes are equal or disjoint."),
    d("Map", "1.2 Maps", "Sends each element of X to one element of Y.", "Composition is written g ∘ f."),
  ] }),
  json({ concepts: [
    d("Group", "2.1 Groups and homomorphisms", "A set with an associative operation, identity and inverses.", ""),
    d("Homomorphism", "2.1 Groups and homomorphisms", "A map between groups with f(ab) = f(a)f(b).", "It keeps the product."),
    d("Normal", "2.2 Normal subgroups", "A subgroup N with gNg⁻¹ = N for every g in G.", "Written N ◁ G; every kernel is one."),
    d("Quotient group", "2.3 Quotient groups", "The cosets gN of a normal N as a group G/N.", ""),
  ] }),
  json({ links: [
    { from: "Equivalence relation", kind: "prereq", to: "Equivalence class", sentence: "The class of a is defined by the relation." },
    { from: "Group", kind: "prereq", to: "Homomorphism", sentence: "A homomorphism goes between groups." },
    { from: "Group", kind: "prereq", to: "Normal", sentence: "A normal subgroup is a subgroup of a group." },
    { from: "Normal", kind: "prereq", to: "Quotient group", sentence: "G/N needs N normal." },
  ] }),
  json({ problems: [
    { statement: "Show every subgroup of an abelian group is normal.", concepts: ["Normal"], difficulty: 2, answer: null, answer_where: null, chapter: "Chapter 2. Groups", section: "Exercises 2" },
    { statement: "Find the integers modulo the even integers.", concepts: ["Quotient group"], difficulty: 1, answer: "A group of two elements.", answer_where: "after the exercise", chapter: "Chapter 2. Groups", section: "Exercises 2" },
  ] }),
];

export const topologyAnswers: Response[] = [
  json({ concepts: [
    d("Topology", "1.1 Open sets", "A family of open subsets closed under unions and finite intersections.", ""),
    d("Continuous map", "1.2 Continuous maps", "A map whose preimage of every open set is open.", ""),
    d("Normal", "1.3 Normal spaces", "A space where disjoint closed sets lie in disjoint open sets.", "Every metric space is one."),
  ] }),
  json({ concepts: [
    d("Gluing rule", "2.1 Identifying points", "A rule x ≡ y that is reflexive, symmetric and transitive, for gluing points.", "The class of x is written x̄."),
    d("Morphism", "2.2 Structure-preserving maps", "Any map that keeps the structure in question.", "Each field has its own morphisms."),
    d("Quotient space", "2.3 Quotient spaces", "The set of classes S/≡ with the glued topology.", ""),
  ] }),
  json({ links: [
    { from: "Topology", kind: "prereq", to: "Continuous map", sentence: "Continuity is defined by open sets." },
    { from: "Topology", kind: "prereq", to: "Normal", sentence: "Normality speaks of open and closed sets." },
    { from: "Gluing rule", kind: "prereq", to: "Quotient space", sentence: "The quotient is the set of classes of the rule." },
  ] }),
  json({ problems: [
    { statement: "Glue the ends of an interval and describe the result.", concepts: ["Quotient space"], difficulty: 2, answer: null, answer_where: null, chapter: "Chapter 2. Gluing", section: "Exercises 2" },
  ] }),
];

/** A definition scorer for the tests: the two equivalence definitions and the two structure maps are alike; nothing else. */
export function fixtureScorer(a: string, b: string): number {
  const both = (x: string): boolean => a.includes(x) && b.includes(x);
  if (both("reflexive")) return 0.8;
  if ((a.includes("keeps the product") && b.includes("keeps the structure")) || (b.includes("keeps the product") && a.includes("keeps the structure"))) return 0.5;
  return 0;
}

/** The pairs of a join request: label and the two titles. */
export function pairsOf(r: Request): { pair: string; a: string; b: string }[] {
  const part = r.messages[0]!.parts[0]!;
  const text = part.type === "text" ? part.text : "";
  return [...text.matchAll(/^Pair (p\d+)\nA: "([^"]+)".*\nB: "([^"]+)"/gmu)].map((m) => ({ pair: m[1]!, a: m[2]!, b: m[3]! }));
}

/** A careful judge: reads the definitions as a person would for these fixtures. */
export function judge(r: Request): Response {
  const verdicts = pairsOf(r).map(({ pair, a, b }) => {
    const has = (x: string, y: string): boolean => (a === x && b === y) || (a === y && b === x);
    if (has("Equivalence relation", "Gluing rule"))
      return { pair, verdict: "same", general: null, reason: "Both are reflexive, symmetric and transitive relations.", notation: "~ and [a] in the algebra notes; ≡ and x̄ in the topology notes." };
    if (has("Homomorphism", "Morphism"))
      return { pair, verdict: "one-generalises-the-other", general: a === "Morphism" ? "A" : "B", reason: "A homomorphism is the morphism of groups.", notation: null };
    if (has("Map", "Continuous map"))
      return { pair, verdict: "one-generalises-the-other", general: a === "Map" ? "A" : "B", reason: "A continuous map is a map with a condition.", notation: null };
    return { pair, verdict: "different", general: null, reason: "A normal subgroup and a normal space are unrelated ideas.", notation: null };
  });
  return json({ verdicts });
}

/** A careless judge that calls every pair the same. */
export function yesJudge(r: Request): Response {
  return json({ verdicts: pairsOf(r).map(({ pair }) => ({ pair, verdict: "same", general: null, reason: "Looks alike.", notation: null })) });
}
