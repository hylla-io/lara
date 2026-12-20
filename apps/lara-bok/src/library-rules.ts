/**
 * Rules that settle a held join without a person and without a call. A "same" verdict is held
 * when the definitions agree too little beyond common words; the rule here accepts one only on
 * evidence a reader would take: the two concepts have the same name once normalised, the same
 * kind, and either their definitions share a term that carries mathematics (a symbol such as
 * "f⁻¹" or "|x|", or a word that is not a common one, such as "ratio" or "polynomial") or both
 * books sit in one family of subjects. "Order" of a group and "order" of a differential equation
 * share the name and the kind but neither a term nor a family, so they stay held.
 */
import { type Concept, normaliseTitle } from "karta";

/** Words that carry no mathematics of their own in a one-line definition. */
const COMMON = new Set(`a an the of to in on at by for with from and or but not no nor is are be been being was were it its this that these those as into onto than then there their
them they which who whom whose what when where while each every any all some most more less least such same other another only also just very so both either neither
one two three first second third used use uses using given gives give makes make made way ways written write writes called call named name names means mean
book books chapter section theorem definition example exercise property properties rule rules formula idea basic set sets value values number numbers function
functions point points thing things object objects case cases form forms equal equals equality hold holds exactly always never kind type types whole part parts
like about over under up down out after before between through much many few new old without within whether here have has had must may can will would should
could does did done often usually still even ever again`.split(/\s+/u));

/** A token with a mathematical sign in it: "f(x)=ab^x", "|x|", "f⁻¹", "a≡b", "Σ". */
const SIGN = /[=^²³ⁿ′∘∩∪⊆⊂×≤≥≡Σ∑√π∞→⁻¹|<>±∫∂]/u;

/** The terms of a concept's definition that carry mathematics: its signed tokens and its uncommon words, without the words of its own name. */
export function mathTerms(c: Pick<Concept, "title" | "one_line" | "short">): Set<string> {
  const text = (c.one_line + " " + c.short).toLowerCase();
  const own = new Set(c.title.toLowerCase().match(/\p{L}{3,}/gu) ?? []);
  const out = new Set<string>();
  for (const raw of text.split(/[\s,;:]+/u)) {
    const t = raw.replace(/^[("'“‘]+|[)."'”’]+$/gu, "");
    if (t.length >= 2 && SIGN.test(t)) out.add(t);
  }
  for (const w of text.match(/\p{L}[\p{L}-]{3,}/gu) ?? []) {
    // A word in -ing or -ly is how a definition reads, not what it is about ("giving", "eventually").
    if (COMMON.has(w) || own.has(w) || /(?:ing|ly)$/u.test(w)) continue;
    out.add(w);
  }
  return out;
}

/** The mathematics-bearing terms both definitions use. */
export function sharedMathTerms(a: Pick<Concept, "title" | "one_line" | "short">, b: Pick<Concept, "title" | "one_line" | "short">): string[] {
  const other = mathTerms(b);
  return [...mathTerms(a)].filter((t) => other.has(t));
}

/**
 * Why a held "same" verdict between a (of book aBook) and b (of bBook) is accepted by rule, or
 * undefined when it stays held: the same name once normalised, the same kind, and a shared
 * mathematics-bearing term or one family of subjects (sameFamily; none given: terms only).
 */
export function sameByRule(
  a: Pick<Concept, "title" | "kind" | "one_line" | "short">, aBook: string, b: Pick<Concept, "title" | "kind" | "one_line" | "short">, bBook: string,
  sameFamily?: (aBook: string, bBook: string) => boolean,
): string | undefined {
  if (normaliseTitle(a.title) !== normaliseTitle(b.title) || a.kind !== b.kind) return undefined;
  const shared = sharedMathTerms(a, b);
  if (shared.length > 0) return "accepted by rule: the same name and kind, and both definitions use " + shared.slice(0, 3).map((t) => '"' + t + '"').join(", ");
  if (sameFamily?.(aBook, bBook) === true) return "accepted by rule: the same name and kind, in books of one family of subjects";
  return undefined;
}
