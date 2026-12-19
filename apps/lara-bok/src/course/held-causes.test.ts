// Each cause that held pieces of the seven-book run (December 2026), as a hand-written fake: red before the fix, green after.
// The notes are made up; they are shaped as Savant writes them (LaTeX, a table of worked examples, ranges of exercises).
import { describe, expect, test } from "bun:test";
import { type Model, type Request } from "uttag";
import { readCalls } from "../calls.ts";
import { memoryStore } from "../state.ts";
import { courseFiles, type LoadedCourse } from "./course.ts";
import { answering, fixtureFiles, json, proofSource } from "./course.test-support.ts";
import { buildBookGraph } from "./pieces.ts";
import { coursePlan } from "./plan.ts";
import { bookProgress } from "./progress.ts";

const book = { source: proofSource, text: fixtureFiles["first-proofs.md"]! };
const files = courseFiles("c");
const paths = { savantCalls: files.savantCalls("proofs"), sonnetCalls: files.sonnetCalls("proofs") };

const texts = (r: Request): string => r.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n");
const lastText = (r: Request): string => {
  const p = r.messages.at(-1)!.parts.at(-1)!;
  return p.type === "text" ? p.text : "";
};
const chapterOf = (r: Request): string => /the chapter "([^"]+)"/u.exec(texts(r))?.[1] ?? "";
const isRepair = (r: Request): boolean => lastText(r).startsWith("Some pieces of your reply were refused");
const isPart = (r: Request): boolean => lastText(r).includes("This call covers only part of the chapter");
/** The sections a part call covers: the list after its instruction. */
const partOf = (r: Request): string => /set each piece's section to one of them:\n((?:- .*\n?)+)/u.exec(lastText(r))?.[1] ?? "";

/** Notes on chapter 1 as Savant writes them: LaTeX, a table of worked examples by number, exercises as a range. */
const NOTES_1 = [
  "## 1.1 Implication",
  "Implication (1.1): if P then Q, false only when P holds and Q fails.",
  "## 1.2 Direct proof",
  "Direct proof (1.2): assume P and reason to Q. Odd square: if \\(x\\) is odd, then \\(x^2\\) is odd.",
  "Density: \\(\\mathbb Q\\) is dense in \\(\\mathbb R\\).",
  "### Worked examples",
  "| Example | In one line | Needs |",
  "|---|---|---|",
  "| 1.4 | A direct proof that an odd number squared is odd. | Direct proof |",
  "### Exercises",
  "- **#3–#9** prove small implications directly. No answers printed.",
  "## 1.3 Functions",
  "Function (1.3): a rule giving each element one output.",
].join("\n");
const NOTES_2 = "Mathematical induction (2.1, page 3): base case then step; needs Direct proof. Exercises 2: exercise 2.1 and exercise 2.2, no answers printed.";

function savant(): Model & { requests: Request[] } {
  return answering("savant", (r) => {
    const q = lastText(r);
    if (q.startsWith("Give the outline")) return JSON.stringify({ chapters: [{ number: 1, title: "Statements" }, { number: 2, title: "Induction" }] });
    if (q.startsWith("A question about")) return "The notes say all there is.";
    return chapterOf(r) === "Chapter 1. Statements" ? NOTES_1 : NOTES_2;
  });
}

/** A Savant that fails the test if it is called at all. */
function noSavant(): Model & { requests: Request[] } {
  return answering("no-savant", () => {
    throw new Error("Savant was called, though its notes are in the call log");
  });
}

const concept = (title: string, short: string, section: string | null, kind = "definition") => ({ title, kind, one_line: "In our words.", short, section });
const pieces = (over: Record<string, unknown>) => ({ kind: "pieces", questions: [], concepts: [], links: [], problems: [], ...over });
const problem = (number: string, concepts: string[]) => ({ number, statement: "Show it in a few lines.", concepts, difficulty: 2, answer: null, answer_where: null, section: "1.2 Direct proof" });
const BASE = [concept("Implication", "If P then Q.", "1.1 Implication"), concept("Direct proof", "Assume, then argue.", "1.2 Direct proof"), concept("Function", "One output each.", "1.3 Functions")];
const INDUCTION = pieces({ concepts: [concept("Mathematical induction", "Base case, then the step.", "2.1 Mathematical induction")] });
const NOTHING = { concepts: [], links: [], problems: [] };

/** A Sonnet whose reply on chapter 1 is the base concepts and more; each repair gives what fix() returns (nothing: it gave up). */
function sonnetWith(more: Record<string, unknown[]>, fix: (asked: string, k: number) => unknown = () => NOTHING): Model & { requests: Request[] } {
  let k = 0;
  return answering("sonnet", (r) => {
    if (chapterOf(r) === "Chapter 2. Induction") return json(INDUCTION);
    if (isRepair(r)) return json(fix(lastText(r), k++));
    return json(pieces({ concepts: [...BASE, ...(more.concepts ?? [])], links: more.links ?? [], problems: more.problems ?? [] }));
  });
}

const run = (sonnet: Model, store = memoryStore(), s: Model = savant()) => buildBookGraph({ book, savant: s, sonnet, store, ...paths, maxRounds: 0 });
const titles = (r: Awaited<ReturnType<typeof run>>): string[] => r.graph.concepts.map((c) => c.title);

describe("held pieces whose answer is already good: repaired with no call", () => {
  test("a numbered example the notes list only by number in their table of examples goes in, with its link", async () => {
    const sonnet = sonnetWith({
      concepts: [concept("Example 1.4", "An odd number squared stays odd.", "1.2 Direct proof", "example")],
      links: [{ from: "Example 1.4", kind: "example-of", to: "Direct proof", sentence: "A direct proof that an odd number squared is odd." }],
    });
    const store = memoryStore();
    const r = await run(sonnet, store);
    expect(r.held).toEqual([]);
    expect(titles(r)).toContain("Example 1.4");
    expect(r.graph.edges).toHaveLength(1);
    // The first check stays word for word, so the replies a log holds replay to the same graph: the repairs were asked.
    expect(sonnet.requests.filter(isRepair)).toHaveLength(2);
    const none = answering("none", () => {
      throw new Error("asked again");
    });
    const again = await run(none, store, none);
    expect(none.requests).toHaveLength(0);
    expect(again.graph).toEqual(r.graph);
  });

  test("a title that writes the notes' LaTeX in Unicode goes in", async () => {
    const r = await run(sonnetWith({ concepts: [concept("x² is odd", "The square of an odd number is odd.", "1.2 Direct proof", "theorem")] }));
    expect(r.held).toEqual([]);
    expect(titles(r)).toContain("x² is odd");
  });

  test("an exercise inside a range the notes give goes in", async () => {
    const r = await run(sonnetWith({ problems: [problem("5", ["Direct proof"])] }));
    expect(r.held).toEqual([]);
    expect(r.graph.problems).toHaveLength(1);
  });

  test("a link and a problem that point at a concept a repair renamed follow the new title", async () => {
    const sonnet = sonnetWith(
      {
        concepts: [concept("Square of an odd number", "The square of an odd number is odd.", "1.2 Direct proof", "theorem")],
        links: [{ from: "Direct proof", kind: "prereq", to: "Square of an odd number", sentence: "Proved directly." }],
        problems: [problem("7", ["Square of an odd number"])],
      },
      // The repair fixes the title only; the link and the problem it does not give again.
      (_asked, k) => (k === 0 ? { concepts: [{ ...concept("Odd square", "The square of an odd number is odd.", "1.2 Direct proof", "theorem"), was: 'concept "Square of an odd number"' }], links: [], problems: [] } : NOTHING),
    );
    const r = await run(sonnet);
    expect(r.held).toEqual([]);
    expect(titles(r)).toContain("Odd square");
    expect(r.graph.edges).toHaveLength(1);
    expect(r.graph.problems).toHaveLength(1);
  });

  test("a title in LaTeX too long by its markup is written plain and goes in", async () => {
    const latex = "\\(\\mathbb Q\\) is dense in \\(\\mathbb R\\)";
    const r = await run(sonnetWith(
      { concepts: [concept("Density of the rationals", "Between two reals lies a rational.", "1.2 Direct proof", "theorem")] },
      () => ({ concepts: [{ ...concept(latex, "Between two reals lies a rational.", "1.2 Direct proof", "theorem"), was: 'concept "Density of the rationals"' }], links: [], problems: [] }),
    ));
    expect(r.held).toEqual([]);
    expect(titles(r)).toContain("ℚ is dense in ℝ");
  });

  test("a link from a concept to itself is left out, and no person is asked about it", async () => {
    const r = await run(sonnetWith({ links: [{ from: "Function", kind: "prereq", to: ".function()", sentence: "A function." }] }));
    expect(r.held).toEqual([]);
    expect(r.graph.edges).toEqual([]);
  });

  test("questions given with kind pieces are left unasked and the pieces are taken", async () => {
    const sonnet = answering("sonnet", (r) => json(chapterOf(r) === "Chapter 2. Induction" ? INDUCTION : { ...pieces({ concepts: BASE }), questions: ["Is there more?"] }));
    const r = await run(sonnet);
    expect(r.held).toEqual([]);
    expect(sonnet.requests).toHaveLength(2);
    expect(titles(r)).toEqual(["Implication", "Direct proof", "Function", "Mathematical induction"]);
  });

  test("what no rule can fix still waits for a person: a title the notes do not use", async () => {
    const r = await run(sonnetWith({ concepts: [concept("Stability in the plane", "Made up.", "1.2 Direct proof")] }));
    expect(r.held.map((h) => [h.item, h.reason, h.title])).toEqual([["concept", "not-in-notes", "Stability in the plane"]]);
  });
});

describe("a chapter refused whole twice", () => {
  const invented = pieces({ concepts: [concept("Converse", "x", "1.1 Implication"), concept("Contrapositive", "y", "1.1 Implication"), concept("Implication", "z", "1.1 Implication")] });
  /** Chapter 1 whole: two replies with most pieces invented; each part: the pieces of its sections. */
  const splitting = (): Model & { requests: Request[] } => answering("sonnet", (r) => {
    if (chapterOf(r) === "Chapter 2. Induction") return json(INDUCTION);
    if (!isPart(r)) return json(invented);
    return json(pieces({ concepts: BASE.filter((c) => partOf(r).includes("- " + c.section)) }));
  });

  test("is asked again in parts, one call a section here; the parts go in and nothing is held", async () => {
    const sonnet = splitting();
    const r = await run(sonnet);
    expect(r.held).toEqual([]);
    expect(sonnet.requests.filter((q) => chapterOf(q) === "Chapter 1. Statements" && !isPart(q))).toHaveLength(2);
    const parts = sonnet.requests.filter(isPart);
    expect(parts).toHaveLength(3);
    expect(lastText(parts[0]!)).toContain("Give only the pieces of these sections, and set each piece's section to one of them:\n- 1.1 Implication");
    expect(texts(parts[0]!)).toContain("No more questions may be asked");
    expect(titles(r)).toEqual(["Implication", "Direct proof", "Function", "Mathematical induction"]);
  });

  test("the plan counts the parts not yet asked, a rerun asks only those, with no Savant call, and an answered part is never asked again", async () => {
    const store = memoryStore();
    const first = await run(splitting(), store);
    // The log as a run before the split left it: the chapter's two refusals, no part.
    const lines = readCalls(store.files.get(paths.sonnetCalls)!);
    const windowOf = new Map<string, [number, number]>();
    for (const l of lines) if (l.type === "intent") windowOf.set(l.id, [l.window, l.attempt]);
    const kept = lines.filter((l) => {
      const [w, a] = windowOf.get(l.id)!;
      return !(w === 0 && a >= 10);
    });
    const partial = lines.filter((l) => {
      const [w, a] = windowOf.get(l.id)!;
      return !(w === 0 && a >= 14);
    });
    store.files.set(paths.sonnetCalls, kept.map((l) => JSON.stringify(l)).join("\n") + "\n");
    const progress = await bookProgress(store, "c", book, { maxRounds: 0 });
    expect(progress.split).toEqual({ chapters: ["Chapter 1. Statements"], left: { calls: 3, worst: 12 } });
    expect(progress.done).toBe(false);
    const course: LoadedCourse = { books: [book], sets: [] };
    const line = coursePlan(course, { maxRounds: 0, progress: new Map([["proofs", progress]]) }).find((c) => c.what.includes("asked again in parts"))!;
    expect(line).toMatchObject({ stage: "B", model: "sonnet", calls: 3, worstCalls: 12 });

    // Part 1 answered already: a rerun asks parts 2 and 3 only.
    store.files.set(paths.sonnetCalls, partial.map((l) => JSON.stringify(l)).join("\n") + "\n");
    expect((await bookProgress(store, "c", book, { maxRounds: 0 })).split.left).toEqual({ calls: 2, worst: 8 });
    const s = noSavant();
    const sonnet = splitting();
    const again = await run(sonnet, store, s);
    expect(s.requests).toHaveLength(0);
    expect(sonnet.requests).toHaveLength(2);
    expect(sonnet.requests.every(isPart)).toBe(true);
    expect(again.graph).toEqual(first.graph);
    expect((await bookProgress(store, "c", book, { maxRounds: 0 })).done).toBe(true);
  });

  test("a part refused twice is held alone; the other parts go in", async () => {
    const sonnet = answering("sonnet", (r) => {
      if (chapterOf(r) === "Chapter 2. Induction") return json(INDUCTION);
      if (!isPart(r) || partOf(r).includes("- 1.3 Functions")) return json(invented);
      return json(pieces({ concepts: BASE.filter((c) => partOf(r).includes("- " + c.section)) }));
    });
    const r = await run(sonnet);
    expect(r.held.map((h) => [h.grain, h.reason, h.what, h.sections])).toEqual([
      ["chapter", "more-than-half", "proofs: Chapter 1. Statements (part 3 of 3: 1.3 Functions)", ["1.3 Functions"]],
    ]);
    expect(titles(r)).toEqual(["Implication", "Direct proof", "Mathematical induction"]);
  });
});
