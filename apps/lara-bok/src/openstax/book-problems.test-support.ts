/** Two invented books in the items file's shape, and a course graph that lists some of their items: none of this text is any book's. */
import { emptyGraph, type Graph, type Problem, type Source } from "karta";
import type { SourceItem } from "./cnxml.ts";
import { ITEMS_FORMAT, openstaxAttribution, type SourceItemsFile } from "./source-items.ts";

export const record = (title: string) => ({
  title, slug: "fixture", publisher: "Test Press", repository: "https://example.org/repo", commit: "abc", collection: "collections/x.collection.xml",
  licenceName: "Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International", licenceUrl: "http://creativecommons.org/licenses/by-nc-sa/4.0/", licence: "cc-by-nc-sa" as const,
  attribution: openstaxAttribution(title, "fixture", "CC BY-NC-SA 4.0", "http://creativecommons.org/licenses/by-nc-sa/4.0/"), changes: "converted", retrieved: "2026-12-20",
});
let k = 0;
export const item = (o: Partial<SourceItem> & Pick<SourceItem, "kind" | "number" | "statement" | "module">): SourceItem => ({
  chapter: 1, chapterTitle: "Lines", section: "1.1", sectionTitle: "Slopes", part: "body", label: o.number, id: "it-" + ++k, ...o,
});
export const SLOPES = "For the following exercises, find the slope of the line through the two points.";
export const SHIFTS = "For the following exercises, answer in words.";
export const algebraItems: SourceItem[] = [
  item({ module: "m1", kind: "example", number: "1", label: "Example 1", title: "Finding a Slope", statement: "Find the slope of the line through $(1,2)$ and $(3,6)$.",
    answer: "The slope is the rise over the run between the two points.\nThe rise is $6-2=4$ and the run is $3-1=2$, so we divide.\nSo the slope is $m=\\frac{4}{2}=2$, a line that climbs two for each step right." }),
  item({ module: "m1", kind: "try-it", number: "1", label: "Try It #1", statement: "Find the slope of the line through $(0,0)$ and $(2,8)$.", answer: "$4$" }),
  item({ module: "m1", kind: "example", number: "2", label: "Example 2", title: "A Vertical Line", statement: "The vertical line in Figure 3 crosses the axis. [image: a vertical line] What is its slope?", answer: "It has none." }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "1", instruction: SLOPES, statement: "$(1,1)$ and $(2,4)$", answer: "$3$" }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "2", instruction: SLOPES, statement: "$(0,1)$ and $(1,0)$" }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "3", instruction: SLOPES, statement: "$(0,0)$ and $(2,-1)$", answer: "$-\\frac{1}{2}$" }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "4", instruction: SLOPES, statement: "$(3,3)$ and $(5,9)$" }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "5", instruction: SHIFTS, statement: "Explain why a vertical line has no slope.", answer: "Its run is zero." }),
  item({ module: "m2", kind: "example", section: "1.2", sectionTitle: "Intercepts", number: "1", label: "Example 1", title: "Finding an Intercept", statement: "Where does $y=2x+6$ meet the y-axis?", answer: "At $(0,6)$." }),
  item({ module: "m2", kind: "try-it", section: "1.2", sectionTitle: "Intercepts", number: "1", label: "Try It #1", statement: "Where does $y=x-4$ meet the y-axis?", answer: "At $(0,-4)$." }),
  item({ module: "m2", kind: "exercise", section: "1.2", sectionTitle: "Intercepts", part: "section-exercises", number: "1", statement: "Find the y-intercept of $y=2x+5$." }),
  item({ module: "m2", kind: "exercise", section: "1.2", sectionTitle: "Intercepts", part: "section-exercises", number: "2", statement: "Find the x-intercept of $y=x-4$." }),
  item({ module: "m2", kind: "exercise", section: "1.2", sectionTitle: "Intercepts", part: "section-exercises", number: "3", statement: "Describe how a horizontal shift moves the graph sideways." }),
  item({ module: "m2", kind: "exercise", section: "1.2", sectionTitle: "Intercepts", part: "review-exercises", number: "1", statement: "Find both intercepts of $y=3x-3$." }),
];
export const calculusItems: SourceItem[] = [
  item({ module: "c1", chapter: 2, chapterTitle: "Limits", section: "2.1", sectionTitle: "Limit Laws", kind: "example", number: "2.1", label: "Example 2.1", title: "Using a Law", statement: "Evaluate $\\lim_{x\\to 1}(x+1)$.", answer: "Add the limits.\nThe limit is $2$." }),
  item({ module: "c1", chapter: 2, chapterTitle: "Limits", section: "2.1", sectionTitle: "Limit Laws", kind: "checkpoint", number: "2.1", label: "Checkpoint 2.1", statement: "Evaluate $\\lim_{x\\to 2}(x+3)$.", answer: "$5$", hint: "Add the limits." }),
  item({ module: "c1", chapter: 2, chapterTitle: "Limits", section: "2.1", sectionTitle: "Limit Laws", kind: "exercise", part: "section-exercises", number: "1", statement: "Use the squeeze theorem on $x^{2}\\sin x$ near $0$.", answer: "$0$" }),
  item({ module: "c1", chapter: 2, chapterTitle: "Limits", section: "2.1", sectionTitle: "Limit Laws", kind: "exercise", part: "section-exercises", number: "2", statement: "Evaluate the limit of $x$ as $x$ goes to $3$." }),
];
export const fileOf = (title: string, style: SourceItemsFile["style"], items: SourceItem[]): SourceItemsFile => ({ format: ITEMS_FORMAT, version: 1, style, source: record(title), items });
export const algebra = fileOf("Fixture Algebra", "precalculus", algebraItems);
export const calculus = fileOf("Fixture Calculus", "calculus", calculusItems);
export const alg: Source = { id: "alg", title: "Fixture Algebra", authors: ["OpenStax"], licence: "cc-by-nc-sa", redistributable: true };
export const calc: Source = { id: "calc", title: "Fixture Calculus", authors: ["OpenStax"], licence: "cc-by-nc-sa", redistributable: true };
export const closed: Source = { ...alg, id: "closed", redistributable: false };

export const free = { kind: "free" as const, value: "", check: { method: "person" as const } };
export const stub = (id: string, source: string, text: string, chapter: string, section: string | undefined, concepts: string[], o: Partial<Problem> = {}): Problem => ({
  id, statement: [{ kind: "text", text }], concepts, difficulty: 2, answer: free, hints: [], solution: [{ kind: "text", text: "answer not in the book" }],
  span: { source, chapter, ...(section !== undefined ? { section } : {}) }, ...o,
});
export const concept = (id: string, title: string, source: string, chapter: string, section?: string) => ({
  id, title, kind: "definition" as const, one_line: title + ".", short: title + ".", deep: [], spans: [{ source, chapter, ...(section !== undefined ? { section } : {}) }], evidence: "source" as const,
});

export function course(): Graph {
  const g = emptyGraph();
  g.sources = [alg, calc];
  g.concepts = [
    concept("alg/slope", "Slope", "alg", "Chapter 1. Lines", "1.1 Slopes"), concept("alg/vertical-line", "Vertical line", "alg", "Chapter 1. Lines", "1.1 Slopes"),
    concept("alg/intercept", "Intercept", "alg", "Chapter 1. Lines", "1.2 Intercepts"),
    concept("calc/limit-laws", "Limit laws", "calc", "Chapter 2. Limits"), concept("calc/squeeze", "Squeeze theorem", "calc", "Chapter 2. Limits"),
  ];
  g.problems = [
    stub("alg/p1", "alg", "Exercise Example 1: Compute a slope between two points.", "Chapter 1. Lines", "1.1 Slopes", ["alg/slope"]),
    stub("alg/p2", "alg", "Exercise 1–3: Slopes from pairs of points.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/slope"], { difficulty: 3 }),
    stub("alg/p3", "alg", "Exercise Try It #1: Find where a line meets the axis.", "Chapter 1. Lines", "1.2 Intercepts", ["alg/intercept"]),
    stub("alg/p4", "alg", "Exercise 5: Explain why a vertical line has no slope.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/vertical-line"], { redistributable: true }),
    stub("alg/p5", "alg", "Exercise 9: A slope the book never printed.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/slope"]),
    stub("alg/p6", "alg", "Exercise 2: Slopes again.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/slope"]),
    stub("alg/p7", "alg", "Exercise 1: Describe a horizontal shift that moves the graph.", "Chapter 1. Lines", "1.2 Section Exercises", ["alg/intercept"]),
    stub("calc/p1", "calc", "Exercise Example 2.1: Evaluate a limit with a law.", "Chapter 2. Limits", undefined, ["calc/limit-laws"]),
    stub("calc/p2", "calc", "Exercise 2.1: Evaluate.", "Chapter 2. Limits", undefined, ["calc/limit-laws"]),
  ];
  // The quoted one carries the old attribution block, as the first pass wrote it.
  g.problems[3]!.statement.push({ kind: "text", text: "From Fixture Algebra, section 1.1, exercise 5: \u201cFixture Algebra\u201d by OpenStax, licensed under CC BY-NC-SA 4.0." });
  return g;
}
export const books = [{ source: alg, file: algebra }, { source: calc, file: calculus }];
