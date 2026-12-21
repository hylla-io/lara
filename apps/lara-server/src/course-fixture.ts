/**
 * A small built course, as lara-bok's course pipeline writes it, for the course and tutor tests.
 * Written for this repository.
 */
import { type Graph, toJson } from "karta";
import { courseFiles } from "lara-bok";
import type { CourseFiles } from "./course.ts";

export function courseGraph(): Graph {
  const span = (chapter: string, section: string) => [{ source: "calc", chapter, section }];
  const concept = (id: string, title: string, one_line: string, section: string) => ({
    id, title, kind: "definition" as const, one_line, short: one_line + " It is the first idea of its section.",
    deep: [{ kind: "text" as const, text: "The deep part of " + title + "." }, { kind: "math" as const, latex: "x^2" }],
    spans: span("1 Limits", section), evidence: "source" as const,
  });
  const by = [{ by: "source" as const, id: "calc" }];
  return {
    format: "karta", version: 1,
    // A made-up book under a licence that asks for credit, with the credit lara-bok course credit writes: every page
    // that shows its text must credit it (the browser's credit step checks each).
    sources: [{
      id: "calc", title: "A Calculus Book", authors: ["A. Author"], licence: "cc-by-sa", redistributable: true, publisher: "Made-up Press",
      licenceName: "Creative Commons Attribution-ShareAlike 4.0 International", licenceUrl: "https://creativecommons.org/licenses/by-sa/4.0/",
      url: "https://example.org/a-calculus-book", changes: "Made up for Lära's tests; nothing in it is taken from a real book.",
    }],
    concepts: [
      concept("c/function", "Function", "A rule giving one output for each input.", "1.1 Functions"),
      concept("c/limit", "Limit", "The value a function approaches near a point.", "1.2 Limits"),
      concept("c/derivative", "Derivative", "The rate of change of a function at a point.", "1.3 Derivatives"),
    ],
    edges: [
      { from: "c/function", to: "c/limit", kind: "prereq", assertedBy: by },
      { from: "c/limit", to: "c/derivative", kind: "prereq", assertedBy: by },
      { from: "c/derivative", to: "c/limit", kind: "uses", assertedBy: by },
    ],
    problems: [
      {
        // Posed in the book's own words, as lara-bok's statements-from-source writes it: its attribution last, and a
        // figure the course does not hold.
        id: "p/limit-1", redistributable: true, statement: [
          { kind: "text", text: "Find the limit of 2x as x goes to 3." },
          { kind: "text", text: "[image: The line y = 2x, rising through the origin.]" },
          { kind: "text", text: "From A Calculus Book, section 1.2, exercise 1: \u201cA Calculus Book\u201d by A. Author (Made-up Press), https://example.org/a-calculus-book, licensed under Creative Commons Attribution-ShareAlike 4.0 International (https://creativecommons.org/licenses/by-sa/4.0/)." },
        ],
        concepts: ["c/limit"], difficulty: 2,
        answer: { kind: "number", value: 6, check: { method: "tolerance", absolute: 0.001 } },
        hints: [[{ kind: "text", text: "Put x = 3 in." }], [{ kind: "text", text: "Two times three." }]],
        solution: [{ kind: "text", text: "It is six." }], span: { source: "calc", chapter: "1 Limits", section: "1.2 Limits" },
      },
      {
        id: "p/deriv-1", statement: [{ kind: "text", text: "Which is the derivative of x squared?" }], concepts: ["c/derivative"], difficulty: 3,
        answer: { kind: "choice", value: ["b"], options: [{ id: "a", blocks: [{ kind: "math", latex: "x" }] }, { id: "b", blocks: [{ kind: "math", latex: "2x" }] }], check: { method: "exact-set" } },
        hints: [], solution: [{ kind: "text", text: "Bring the power down." }],
      },
      {
        id: "p/puzzle-1", statement: [{ kind: "text", text: "A frog climbs a well." }], concepts: ["c/function"], difficulty: 1,
        answer: { kind: "free", value: "eight days", check: { method: "person" } }, hints: [], solution: [],
      },
    ],
    lessons: [], tours: [], scenes: [], merges: [],
  } as Graph;
}

export function curriculum() {
  return {
    format: "lara-bok-curriculum", version: 1, reviews: { scheduler: "simple-placeholder", daysPerUnit: 2 },
    tracks: [
      {
        id: "calculus-1", group: "relearn", name: "Calculus 1", placement: [], empty: false,
        units: [
          { id: "unit/calculus-1/1", title: "Limits", concepts: ["c/function", "c/limit"], readings: [{ source: "calc", chapter: "1 Limits", section: "1.2 Limits" }], problems: ["p/limit-1"], reviews: [] },
          { id: "unit/calculus-1/2", title: "Derivatives", concepts: ["c/derivative", "c/unknown"], readings: [], problems: ["p/deriv-1"], reviews: ["c/function"] },
        ],
      },
      { id: "puzzles", group: "fun", name: "Puzzles", placement: [], empty: false, units: [{ id: "unit/puzzles/1", title: "Wells", concepts: [], readings: [], problems: ["p/puzzle-1"], reviews: [] }] },
      { id: "linear-algebra", group: "new", name: "Linear algebra", placement: [], empty: true, units: [] },
    ],
  };
}

export function games() {
  return {
    format: "lara-bok-games", version: 1,
    games: [
      { form: "what-does-this-need", id: "game/need/c/limit", concept: "c/limit", options: ["c/derivative", "c/function"], answer: ["c/function"], check: "rule" },
      {
        form: "match-statement-to-name", id: "game/match/1", check: "rule",
        pairs: [
          { concept: "c/function", statement: "A rule giving one output for each input.", name: "Function" },
          { concept: "c/limit", statement: "The value a function approaches near a point.", name: "Limit" },
          { concept: "c/derivative", statement: "The rate of change of a function at a point.", name: "Derivative" },
        ],
      },
      { form: "spot-the-wrong-step", id: "game/wrong/c/limit", concept: "c/limit", claim: "The limit of 2x at 3 is 6.", steps: ["Put x = 3.", "2 times 3 is 5.", "So 6."], wrongStep: 1, why: "2 times 3 is 6.", check: "person" },
      { form: "daily-puzzle", id: "game/daily/1", day: 1, problem: "p/puzzle-1", check: "rule" },
      { form: "olympiad-of-the-week", id: "game/olympiad/1", week: 1, problem: "p/deriv-1", hints: ["Think of powers.", "Bring the power down.", "Multiply."], check: "person" },
      { form: "daily-puzzle", id: "game/daily/2", day: 2, problem: "p/no-such", check: "rule" },
    ],
  };
}

export const courseJson = (ids: string[] = ["calc"]) => JSON.stringify({
  format: "lara-bok-course", version: 1, problemSets: [],
  books: ids.map((id) => ({ file: id + ".md", source: { id, title: "Book " + id, authors: ["A. Author"], licence: "public-domain", redistributable: true } })),
});

/** The course folder in memory; each write changes the file's stamp. */
export function memoryCourseFiles(files: Record<string, string> = {}): CourseFiles & { files: Map<string, string>; set(name: string, text: string | null): void; reads: number } {
  const map = new Map(Object.entries(files));
  const stamps = new Map<string, number>();
  let n = 0;
  for (const k of map.keys()) stamps.set(k, ++n);
  const fake = {
    files: map,
    reads: 0,
    set(name: string, text: string | null) {
      if (text === null) map.delete(name);
      else map.set(name, text);
      stamps.set(name, ++n);
    },
    async read(name: string) {
      fake.reads += 1;
      return map.get(name) ?? null;
    },
    async stamp(name: string) {
      return map.has(name) ? String(stamps.get(name)) : null;
    },
  };
  return fake;
}

/** A whole built course folder. */
export function builtCourse(): ReturnType<typeof memoryCourseFiles> {
  return memoryCourseFiles({
    "course.json": courseJson(),
    "books/calc.json": "{}",
    "course-graph.json": toJson(courseGraph()),
    "curriculum.json": JSON.stringify(curriculum()),
    [courseFiles("").games]: JSON.stringify(games()),
  });
}
