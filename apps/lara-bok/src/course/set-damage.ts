/**
 * Statements a set's copy likely damaged, and problems a year is missing. Some olympiad copies were
 * extracted from typeset papers by a tool that lost superscripts, subscripts and fractions: "1^2, 2^2,
 * 3^2, ..., 1990^2" reads "12 , 22 , 32 , . . . , 19902", and "a^2 + b^2" reads "a2 + b2". Nothing here
 * repairs the text (mathematics cannot be repaired by guessing); it only says which statements to
 * read with care, and which problems of a year are not in the copy at all.
 */
import type { SetItem } from "./problem-sets.ts";

/**
 * Why a statement looks damaged:
 *  - squares: a run like "12 , 22 , 32" (the same last digit after 1, 2, 3: lost exponents);
 *  - spaced-dots: ". . ." as a typeset paper's dots come out of a text extraction. It says how the copy was
 *    made, not that this statement lost anything ("1, 2, . . . , n" reads right), so alone it does not make a
 *    statement likely damaged;
 *  - flat-script: a letter with a digit stuck to it, or set apart by one space, before an operator
 *    ("a2 + b2", "q 2 + r"), a bracket or bar with a digit stuck to it ("(a + b)7 −", "|S|2 ≤"), or such a
 *    letter right before another factor ("a2 b(a − b)"), in a statement with no TeX: a lost superscript or subscript;
 *  - lone-symbol: a line of one or two characters inside a paragraph (a numerator, a denominator or an
 *    exponent that fell onto its own line), or a root or sum sign standing alone.
 */
export type DamageSign = "squares" | "spaced-dots" | "flat-script" | "lone-symbol";

const SQUARES = /(?:^|[^\d])1(\d)\s*,\s*2\1\s*,\s*3\1(?!\d)/u;
const SPACED_DOTS = /\.\s\.\s\./u;
const FLAT_SCRIPT = /(?:^|[\s(,])[A-Za-z] ?\d\s*[+\-−=<>≤≥·](?![A-Za-z])|(?:\)|(?<=\p{L}\s?)\|)\d{1,2}\s*[+\-−=<>≤≥·](?![+\-=|])|(?:^|[\s(,])[a-z]\d\s[a-z](?:\(|\s*[+\-−=<>≤≥]\s)/u;
const LONE_SIGN = /(?:^|\s)[√∑∏∫](?:\s|$)/u;

/** The signs of damage in one statement, in a fixed order; none for a clean one. */
export function damageSigns(statement: string): DamageSign[] {
  const out: DamageSign[] = [];
  const tex = statement.includes("$") || /\\[a-z]+/u.test(statement);
  if (SQUARES.test(statement)) out.push("squares");
  if (SPACED_DOTS.test(statement)) out.push("spaced-dots");
  if (!tex && FLAT_SCRIPT.test(statement)) out.push("flat-script");
  const lines = statement.split("\n");
  const lone = lines.some((l, i) => {
    const t = l.trim();
    if (t === "" || !/^[\p{L}\p{N}]{1,2}$/u.test(t)) return false;
    // Inside a sentence: words on each side of it (a column of digits, as a sum set out, is not).
    const worded = (s: string | undefined): boolean => /\p{L}{3,}/u.test(s ?? "");
    return worded(lines[i - 1]) && worded(lines[i + 1]);
  });
  if (lone || (!tex && LONE_SIGN.test(statement))) out.push("lone-symbol");
  return out;
}

/** True when the statement shows a sign that its copy lost exponents or fractions; spaced dots alone are not one. */
export const likelyDamaged = (statement: string): boolean => damageSigns(statement).some((s) => s !== "spaced-dots");

/** "B4" as its letter and its number; null for a number that is not one. */
function numbered(n: string): { prefix: string; n: number } | null {
  const m = /^([A-Za-z]?)(\d{1,3})$/u.exec(n);
  return m === null ? null : { prefix: m[1]!.toUpperCase(), n: Number(m[2]) };
}

/** One year of a yearly set: how many problems its copy holds, how many of those look damaged, and which numbers are missing. */
export interface YearDamage {
  year: number;
  /** How many problems the year usually has: 6 for the IMO, 12 for the Putnam. */
  expected: number;
  present: number;
  damaged: number;
  /** As printed: ["1", "3", "4", "5"], ["B6"]. */
  missing: string[];
}

/**
 * A yearly set's years, each with its missing problems: a year is expected to hold every number
 * from 1 to the larger of its own highest and the set's usual highest (the commonest highest number
 * across its years), for each letter at least half its years carry (the Putnam's A and B). A set without years,
 * as a puzzle book, has none.
 */
export function yearDamage(items: readonly SetItem[]): YearDamage[] {
  const byYear = new Map<number, SetItem[]>();
  for (const it of items) if (it.year !== undefined) byYear.set(it.year, [...(byYear.get(it.year) ?? []), it]);
  if (byYear.size === 0) return [];
  // The usual highest number for each letter: the commonest of the years' highest, the larger on a tie.
  const highs = new Map<string, Map<number, number>>();
  const yearHigh = (list: readonly SetItem[]): Map<string, number> => {
    const out = new Map<string, number>();
    for (const it of list) {
      const n = numbered(it.number);
      if (n !== null) out.set(n.prefix, Math.max(out.get(n.prefix) ?? 0, n.n));
    }
    return out;
  };
  for (const list of byYear.values())
    for (const [prefix, high] of yearHigh(list)) {
      const counts = highs.get(prefix) ?? new Map<number, number>();
      counts.set(high, (counts.get(high) ?? 0) + 1);
      highs.set(prefix, counts);
    }
  // A letter only some years carry (a one-off "C1") is not expected of every year: at least half of them.
  const usual = new Map(
    [...highs]
      .filter(([, counts]) => [...counts.values()].reduce((a, b) => a + b, 0) * 2 >= byYear.size)
      .map(([prefix, counts]) => [prefix, [...counts].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]![0]]),
  );
  return [...byYear]
    .sort((a, b) => a[0] - b[0])
    .map(([year, list]) => {
      const own = yearHigh(list);
      const have = new Set(list.map((it) => it.number.toUpperCase()));
      const missing: string[] = [];
      let expected = 0;
      for (const [prefix, high] of usual) {
        const top = Math.max(high, own.get(prefix) ?? 0);
        expected += top;
        for (let n = 1; n <= top; n += 1) if (!have.has(prefix + n)) missing.push(prefix + n);
      }
      const present = new Set(list.map((it) => it.number)).size;
      return { year, expected: Math.max(expected, present), present, damaged: list.filter((it) => likelyDamaged(it.statement)).length, missing };
    });
}

/** "2 of 6 problems are in your copy."; null when none is missing, so a whole year says nothing. */
export function yearCopyNote(d: Pick<YearDamage, "expected" | "present" | "missing">): string | null {
  if (d.missing.length === 0) return null;
  return d.present + " of " + d.expected + (d.expected === 1 ? " problem is" : " problems are") + " in your copy.";
}
