// Fake Savant and fake Sonnet for the course tests, and the fixture course. Not part of the public surface.
import { join } from "node:path";
import type { Source } from "karta";
import { type Model, ModelError, type Request, type Response } from "uttag";
import type { CourseFile } from "./course.ts";

const dir = new URL("../../fixtures/course/", import.meta.url);
const read = (name: string): Promise<string> => Bun.file(new URL(name, dir)).text();
export const fixtureFiles: Record<string, string> = {
  "angles-and-circles.md": await read("angles-and-circles.md"),
  "first-proofs.md": await read("first-proofs.md"),
  "practice-olympiad.md": await read("practice-olympiad.md"),
  "pocket-puzzles.txt": await read("pocket-puzzles.txt"),
};

export const trigSource: Source = { id: "trig", title: "Angles and Circles", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
/** Marked as a book that may not be shared, so the copy checks run. */
export const proofSource: Source = { id: "proofs", title: "First Proofs", authors: ["Test Fixture"], licence: "owned-private", redistributable: false };
export const olympiadSource: Source = { id: "practice-olympiad", title: "Practice Olympiad", authors: ["Test Fixture"], licence: "unknown", redistributable: false };
export const puzzleSource: Source = { id: "pocket-puzzles", title: "Pocket Puzzles", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };

export const courseJson: CourseFile = {
  format: "lara-bok-course", version: 1,
  books: [{ file: "angles-and-circles.md", source: trigSource }, { file: "first-proofs.md", source: proofSource }],
  problemSets: [
    { file: "practice-olympiad.md", source: olympiadSource, collection: "Practice Olympiad", kind: "olympiad", link: "https://example.org/practice-olympiad" },
    { file: "pocket-puzzles.txt", source: puzzleSource, collection: "Pocket Puzzles", kind: "puzzle" },
  ],
};

/** The files of a course folder in memory, at their paths under dir. */
export function courseFolder(folder: string): Map<string, string> {
  const files = new Map<string, string>([[join(folder, "course.json"), JSON.stringify(courseJson)]]);
  for (const [name, text] of Object.entries(fixtureFiles)) files.set(join(folder, name), text);
  return files;
}

/** A Model that answers by a function of the request and records each request. */
export function answering(id: string, answer: (r: Request) => Response | string): Model & { requests: Request[] } {
  const requests: Request[] = [];
  return {
    id, requests,
    async complete(r) {
      requests.push(r);
      const a = answer(r);
      return typeof a === "string" ? { text: a, usage: { inputTokens: 10, outputTokens: 5 }, model: id } : a;
    },
  };
}

const texts = (r: Request): string => r.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");
const last = (r: Request): string => {
  const m = r.messages.at(-1)!;
  const p = m.parts.at(-1)!;
  return p.type === "text" ? p.text : "";
};
export const json = (value: unknown): Response => ({ text: JSON.stringify(value), json: value, usage: { inputTokens: 100, outputTokens: 20 }, model: "fake-sonnet" });

/** Savant's notes, as loose prose: the titles and numbers stage B may use. Made up for the tests. */
const NOTES: Record<string, string> = {
  "Chapter 1. Angles": "Function (1.1, page 1): a rule giving each input one output. Radian (1.2): arc length over radius. Unit circle (1.3, page 2): radius 1; the point at angle t is (cos t, sin t). It needs Function and Radian.",
  "Chapter 2. Identities": "Pythagorean identity (2.1, page 3), a theorem: cos²t + sin²t = 1; needs Unit circle. A worked example finds cos t from sin t. Exercises 2: exercise 2.1 and exercise 2.2.",
  "Chapter 1. Statements": "Implication (1.1): if P then Q, false only when P holds and Q fails. Direct proof (1.2): assume P and reason to Q; needs Implication. Function (1.3): a rule giving each element one output.",
  "Chapter 2. Induction": "Mathematical induction (2.1, page 3): base case then step; needs Direct proof. Exercises 2: exercise 2.1 and exercise 2.2, no answers printed.",
};

/**
 * A Savant that answers the outline of every book, but whose chapter questions about one book
 * never reach the endpoint: the failure of a long call on a large book.
 */
export function savantCutOn(title: string): Model & { requests: Request[] } {
  const inner = fakeSavant();
  const requests: Request[] = [];
  return {
    id: "fake-savant", requests,
    async complete(r) {
      requests.push(r);
      if (texts(r).includes('The book "' + title + '"') && !last(r).startsWith("Give the outline"))
        throw new ModelError({ kind: "unreachable", message: "could not reach https://savant.test/v1/chat/completions" });
      return inner.complete(r);
    },
  };
}

/** The fake Savant: the outline, each chapter's notes, and an answer to a follow-up. */
export function fakeSavant(): Model & { requests: Request[] } {
  return answering("fake-savant", (r) => {
    const q = last(r);
    if (q.startsWith("Give the outline")) {
      const titles = texts(r).includes('The book "Angles and Circles"') ? ["Angles", "Identities"] : ["Statements", "Induction"];
      return "Two chapters, each with numbered sections and an exercise section.\n" + JSON.stringify({ chapters: titles.map((title, i) => ({ number: i + 1, title, start: null })) });
    }
    if (q.startsWith("A question about")) return "The book prints no answer to exercise 2.1; it is in section Exercises 2.";
    const chapter = /the chapter "([^"]+)"/u.exec(q)?.[1] ?? "";
    return NOTES[chapter] ?? "";
  });
}

const c = (title: string, kind: string, one_line: string, short: string, section: string | null) => ({ title, kind, one_line, short, section });
const pieces = (over: Record<string, unknown>) => ({ kind: "pieces", questions: [], concepts: [], links: [], problems: [], ...over });

/** The pieces for each chapter, as a careful Sonnet would give them. Paraphrased: the proof book may not be shared. */
const PIECES: Record<string, unknown> = {
  "Chapter 1. Angles": pieces({
    concepts: [
      c("Function", "definition", "A rule that gives each input exactly one output.", "Written f(x).", "1.1 Functions"),
      c("Radian", "definition", "Angle measure as arc length over radius.", "A full turn is 2π.", "1.2 Radian measure"),
      c("Unit circle", "definition", "Circle of radius 1 about the origin.", "Angle t reaches (cos t, sin t).", "1.3 The unit circle"),
    ],
    links: [
      { from: "Function", kind: "prereq", to: "Unit circle", sentence: "Cosine and sine are functions of the angle." },
      { from: "Radian", kind: "prereq", to: "Unit circle", sentence: "The angle is measured in radians." },
    ],
  }),
  "Chapter 2. Identities": pieces({
    concepts: [c("Pythagorean identity", "theorem", "cos²t + sin²t = 1 for every t.", "From the unit circle.", "2.1 The Pythagorean identity")],
    links: [{ from: "Unit circle", kind: "prereq", to: "Pythagorean identity", sentence: "The point lies on the unit circle." }],
    problems: [
      { number: "2.1", statement: "Find cos t from sin t in the first quarter.", concepts: ["Pythagorean identity"], difficulty: 2, answer: null, answer_where: null, section: "Exercises 2" },
      { number: "2.2", statement: "Show an identity for tan.", concepts: ["Pythagorean identity"], difficulty: 3, answer: null, answer_where: null, section: "Exercises 2" },
    ],
  }),
  "Chapter 1. Statements": pieces({
    concepts: [
      c("Implication", "definition", "If P then Q; false only for true P, false Q.", "", "1.1 Implication"),
      c("Direct proof", "technique", "Assume the hypothesis, reason to the conclusion.", "", "1.2 Direct proof"),
      c("Function", "definition", "A rule that gives each element of a set exactly one output.", "", "1.3 Functions"),
    ],
    links: [{ from: "Implication", kind: "prereq", to: "Direct proof", sentence: "A direct proof proves an implication." }],
  }),
  "Chapter 2. Induction": pieces({
    concepts: [c("Mathematical induction", "technique", "Prove a base case, then each step to the next.", "", "2.1 Mathematical induction")],
    links: [{ from: "Direct proof", kind: "prereq", to: "Mathematical induction", sentence: "The step is a direct proof." }],
    problems: [
      { number: "2.1", statement: "Prove a formula for a sum of the first n numbers.", concepts: ["Mathematical induction"], difficulty: 2, answer: null, answer_where: null, section: "Exercises 2" },
      { number: "2.2", statement: "Prove a divisibility for every n.", concepts: ["Mathematical induction"], difficulty: 3, answer: null, answer_where: null, section: "Exercises 2" },
    ],
  }),
};

/** An invented concept, refused because the notes never name it; the repair then gives the real pieces. */
const INVENTED = pieces({ concepts: [c("Strong induction", "technique", "Assume every earlier case.", "", "2.1 Mathematical induction")] });

/** Concept ids by title, from a task message's list "- id: title...". */
export function idsByTitle(message: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of message.matchAll(/^- ([^\s:]+): ([^;(\n]+?)(?: \(|;|$)/gmu)) if (!out.has(m[2]!.trim())) out.set(m[2]!.trim(), m[1]!);
  return out;
}

/** The fake Sonnet: answers every task of stages B to E, once each, as a careful model would. */
export function fakeSonnet(): Model & { requests: Request[] } {
  return answering("fake-sonnet", (r) => {
    const all = texts(r);
    const first = r.messages[0]!.parts[0]!;
    const task = first.type === "text" ? first.text : "";
    if (task.startsWith("Task: turn the reader's notes")) {
      const chapter = /the chapter "([^"]+)"/u.exec(task)?.[1] ?? "";
      // Asks the book once about the identities chapter, then gives the pieces.
      if (chapter === "Chapter 2. Identities" && !task.includes("Question 1:") && task.includes("Round 1"))
        return json(pieces({ kind: "questions", questions: ["Does the book print the answer to exercise 2.1?"] }));
      if (chapter === "Chapter 2. Induction" && r.messages.length === 1) return json(INVENTED);
      return json(PIECES[chapter]);
    }
    if (task.startsWith("Pair p1")) {
      const verdicts = [...task.matchAll(/^Pair (p\d+)\nA: "([^"]+)".*\nB: "([^"]+)"/gmu)].map((m) => ({
        pair: m[1], verdict: m[2] === m[3] ? "same" : "different", general: null, reason: "Read from both definitions.", notation: null,
      }));
      return json({ verdicts });
    }
    if (task.startsWith("Task: tag each problem")) {
      const ids = idsByTitle(task);
      const refs = [...task.matchAll(/^Problem (p\d+) \(([^)]+)\)/gmu)].map((m) => ({ ref: m[1]!, name: m[2]! }));
      const tagFor = (name: string): string[] => {
        if (name.endsWith("2001, problem 1")) return [ids.get("Implication")!];
        if (name.endsWith("2001, problem 2")) return [ids.get("Direct proof")!];
        if (name.endsWith("2002, problem 1")) return [ids.get("Mathematical induction")!];
        if (name.endsWith("problem 2") && name.startsWith("Pocket")) return [ids.get("Implication")!];
        return [];
      };
      return json({ problems: refs.map((x) => ({ ref: x.ref, concepts: tagFor(x.name), difficulty: 3 })) });
    }
    if (task.startsWith("Task: plan this learner's course")) {
      const ids = idsByTitle(task.slice(task.indexOf("Concepts (id")));
      const id = (t: string): string => ids.get(t)!;
      const problems = [...task.slice(task.indexOf("Problems (id")).matchAll(/^- ([^\s:]+): ([^;]+); (\d); (\w+)$/gmu)].map((m) => ({ id: m[1]!, concepts: m[2]!.split(", "), kind: m[4]! }));
      const of = (kind: string, concept?: string): string[] => problems.filter((p) => p.kind === kind && (concept === undefined || p.concepts.includes(concept))).map((p) => p.id);
      const place = (source: string, chapter: string, section: string) => ({ source, chapter, section });
      const empty = (tid: string) => ({ id: tid, units: [] });
      return json({ tracks: [
        empty("precalculus"),
        { id: "trigonometry", units: [
          { title: "Angles and the circle", concepts: [id("Function"), id("Radian"), id("Unit circle")], readings: [place("trig", "Chapter 1. Angles", "1.2 Radian measure"), place("trig", "Chapter 1. Angles", "1.3 The unit circle")], problems: [] },
          { title: "The Pythagorean identity", concepts: [id("Pythagorean identity")], readings: [place("trig", "Chapter 2. Identities", "2.1 The Pythagorean identity")], problems: of("book", id("Pythagorean identity")) },
        ] },
        empty("calculus-1"), empty("calculus-2"), empty("calculus-3"), empty("differential-equations"),
        { id: "proof-writing", units: [
          { title: "Statements and direct proof", concepts: [id("Implication"), id("Direct proof")], readings: [place("proofs", "Chapter 1. Statements", "1.2 Direct proof")], problems: of("olympiad", id("Implication")) },
          { title: "Induction", concepts: [id("Mathematical induction")], readings: [place("proofs", "Chapter 2. Induction", "2.1 Mathematical induction")], problems: of("book", id("Mathematical induction")) },
        ] },
        empty("linear-algebra"), empty("abstract-algebra"), empty("applied-mathematics"),
        { id: "puzzles", units: [{ title: "Coins", concepts: [], readings: [], problems: of("puzzle") }] },
        { id: "olympiad", units: [{ title: "Practice years", concepts: [], readings: [], problems: of("olympiad") }] },
      ] });
    }
    if (task.startsWith("Task: for each concept below write")) {
      const concept = /^- ([^\s:]+):/mu.exec(task)![1]!;
      return json({ games: [{ concept, claim: "cos t is never 0.", steps: ["Take t = 0.", "Then cos 0 = 1.", "So cos t is never 0."], wrong_step: 2, why: "One value says nothing about every t." }] });
    }
    if (task.startsWith("Task: write three hints")) return json({ hints: ["Try small cases.", "Look at what each case adds.", "Compare the sum with a square, and set up an induction."] });
    throw new Error("fakeSonnet: no answer for " + all.slice(0, 60));
  });
}
