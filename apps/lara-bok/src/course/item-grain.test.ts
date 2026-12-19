// Stage B holds at the smallest honest grain: one piece at fault is repaired or held alone, never the chapter.
import { describe, expect, test } from "bun:test";
import type { Source } from "karta";
import { type Model, type Request } from "uttag";
import { readCalls } from "../calls.ts";
import { findChapters } from "../chapters.ts";
import { memoryStore } from "../state.ts";
import { courseFiles, type LoadedCourse } from "./course.ts";
import { answering, fakeSavant, fakeSonnet, fixtureFiles, json, proofSource } from "./course.test-support.ts";
import { buildBookGraph, heldSummary, renameChapters } from "./pieces.ts";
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

const concept = (title: string, short: string, section: string) => ({ title, kind: "definition", one_line: "In our words.", short, section });
const pieces = (over: Record<string, unknown>) => ({ kind: "pieces", questions: [], concepts: [], links: [], problems: [], ...over });
/** Twelve words in a row from the proof book, which may not be shared. */
const COPIED = "assume P and reach Q by steps, each one justified by a definition";
const LINK = { from: "Implication", kind: "prereq", to: "Direct proof", sentence: "A direct proof proves an implication." };
const INDUCTION = pieces({ concepts: [concept("Mathematical induction", "Base case, then the step.", "2.1 Mathematical induction")] });

/** A Sonnet whose first reply on chapter 1 copies one concept's short; its repairs give what fix() says. */
function copyingSonnet(fix: (asked: string) => unknown): Model & { requests: Request[] } {
  return answering("sonnet", (r) => {
    const chapter = chapterOf(r);
    if (chapter === "Chapter 2. Induction") return json(INDUCTION);
    if (isRepair(r)) return json(fix(lastText(r)));
    return json(pieces({
      concepts: [concept("Implication", "If P then Q.", "1.1 Implication"), concept("Direct proof", COPIED, "1.2 Direct proof"), concept("Function", "One output each.", "1.3 Functions")],
      links: [LINK],
    }));
  });
}

/** A Savant that fails the test if it is called at all. */
function noSavant(): Model & { requests: Request[] } {
  const requests: Request[] = [];
  return {
    id: "no-savant", requests,
    async complete(r) {
      requests.push(r);
      throw new Error("Savant was called, though every note it gave is in the call log: " + lastText(r).slice(0, 60));
    },
  };
}

describe("stage B holds a piece, not the chapter", () => {
  test("a copied field is repaired by a call that sends only that piece and its exact fault; the rest of the chapter goes in", async () => {
    const sonnet = copyingSonnet(() => ({
      concepts: [{ ...concept("Direct proof", "Assume the hypothesis, then argue to the end.", "1.2 Direct proof"), was: 'concept "Direct proof"' }],
      links: [{ ...LINK, was: 'link "Implication" prereq "Direct proof"' }], problems: [],
    }));
    const r = await buildBookGraph({ book, savant: fakeSavant(), sonnet, store: memoryStore(), ...paths, maxRounds: 0 });
    expect(r.held).toEqual([]);
    expect(r.graph.concepts.map((c) => c.title)).toEqual(["Implication", "Function", "Direct proof", "Mathematical induction"]);
    expect(r.graph.edges).toHaveLength(1);
    const repairs = sonnet.requests.filter(isRepair);
    expect(repairs).toHaveLength(1);
    const asked = lastText(repairs[0]!);
    expect(asked).toContain('- concept "Direct proof"\n  Faults: concept "Direct proof" short copies more than 8 words in a row from an earlier part of the book');
    expect(asked).toContain('- link "Implication" prereq "Direct proof"\n  Faults: link "Implication" prereq "Direct proof" points at "Direct proof", which was refused');
    expect(asked).toContain("say it in your own words, shorter");
    expect(asked).not.toContain('concept "Implication"\n');
    // Three Sonnet calls, each counted: chapter 1, its repair, chapter 2.
    expect(sonnet.requests).toHaveLength(3);
    expect(r.usage.sonnet.calls).toBe(3);
  });

  test("a piece that still fails after two repairs waits in held with its grain, reason and title; what points at it goes with it", async () => {
    const sonnet = copyingSonnet(() => ({
      concepts: [{ ...concept("Direct proof", COPIED, "1.2 Direct proof"), was: 'concept "Direct proof"' }],
      links: [{ ...LINK, was: 'link "Implication" prereq "Direct proof"' }], problems: [],
    }));
    const store = memoryStore();
    const r = await buildBookGraph({ book, savant: fakeSavant(), sonnet, store, ...paths, maxRounds: 0 });
    expect(sonnet.requests.filter(isRepair)).toHaveLength(2);
    expect(sonnet.requests).toHaveLength(4);
    expect(r.graph.concepts.map((c) => c.title)).toEqual(["Implication", "Function", "Mathematical induction"]);
    expect(r.graph.edges).toEqual([]);
    expect(r.held.map(({ faults: _f, ...h }) => h)).toEqual([
      { stage: "B", what: 'proofs: Chapter 1. Statements: concept "Direct proof"', grain: "item", reason: "copied", book: "proofs", chapter: "Chapter 1. Statements", item: "concept", title: "Direct proof" },
      {
        stage: "B", what: 'proofs: Chapter 1. Statements: link "Implication" prereq "Direct proof"', grain: "item", reason: "points-at-dropped", book: "proofs",
        chapter: "Chapter 1. Statements", item: "link", title: "Implication prereq Direct proof",
      },
    ]);
    expect(heldSummary(r.held)).toEqual(["proofs: 1 idea, 1 link of Chapter 1. Statements wait for a look"]);
    // The repairs are in the call log, so a second run asks nothing and holds the same pieces.
    const none = answering("none", () => {
      throw new Error("asked again");
    });
    const again = await buildBookGraph({ book, savant: none, sonnet: none, store, ...paths, maxRounds: 0 });
    expect(none.requests).toHaveLength(0);
    expect(again.held).toEqual(r.held);
    expect(again.graph).toEqual(r.graph);
  });

  test("a reply with more than half of its pieces at fault is asked once more, then in parts by section; each part refused twice is held alone", async () => {
    const invented = pieces({ concepts: [concept("Converse", "x", "1.1 Implication"), concept("Contrapositive", "y", "1.1 Implication"), concept("Implication", "z", "1.1 Implication")] });
    const sonnet = answering("sonnet", (r) => json(chapterOf(r) === "Chapter 2. Induction" ? INDUCTION : invented));
    const r = await buildBookGraph({ book, savant: fakeSavant(), sonnet, store: memoryStore(), ...paths, maxRounds: 0 });
    // The chapter twice, then each of its three sections twice.
    expect(sonnet.requests.filter((q) => chapterOf(q) === "Chapter 1. Statements")).toHaveLength(8);
    expect(r.held).toHaveLength(3);
    expect(r.held.map((h) => h.what)).toEqual(["1.1 Implication", "1.2 Direct proof", "1.3 Functions"].map((s, i) => "proofs: Chapter 1. Statements (part " + (i + 1) + " of 3: " + s + ")"));
    expect(r.held[0]).toMatchObject({ stage: "B", grain: "chapter", reason: "more-than-half", book: "proofs", chapter: "Chapter 1. Statements", sections: ["1.1 Implication"] });
    expect(r.held[0]!.faults.at(-1)).toBe("2 of 3 pieces fail: more than half of the pieces fail, so the whole reply is refused");
    expect(r.graph.concepts.map((c) => c.title)).toEqual(["Mathematical induction"]);
  });
});

describe("a course the whole-chapter rule held", () => {
  /** Rewrites the stage B log as the whole-chapter rule left it: chapter 1 held (attempts 0 and 1 refused), chapter 2 accepted at attempt 1. */
  function asOldRule(text: string): string {
    const lines = readCalls(text);
    const ids = new Map<string, number>();
    for (const l of lines) if (l.type === "intent") ids.set(l.id, l.window);
    const out: string[] = [];
    let n = 0;
    for (const l of lines) {
      const w = l.type === "intent" ? l.window : ids.get(l.id)!;
      if (w === 0) continue;
      out.push(JSON.stringify(l.type === "intent" ? { ...l, attempt: l.attempt - 2 } : l));
    }
    const key = (lines.find((l) => l.type === "intent") as { key: string }).key;
    const old = [0, 1].flatMap((attempt) => {
      const id = "old-" + n++;
      return [
        JSON.stringify({ v: 1, type: "intent", id, key, window: 0, attempt, requests: 1, estimateUsd: 0.01 }),
        JSON.stringify({ v: 1, type: "result", id, outcome: "refused", hash: "00000000", faults: ['concept "Direct proof" short copies more than 8 words in a row from an earlier part of the book'], usage: { requests: 1, inputTokens: 1, outputTokens: 1 } }),
      ];
    });
    return [...old, ...out].join("\n") + "\n";
  }

  test("held chapters are worked again with no Savant call; chapters the old rule accepted are not asked again; the plan shows the work", async () => {
    const store = memoryStore();
    const first = await buildBookGraph({ book, savant: fakeSavant(), sonnet: fakeSonnet(), store, ...paths });
    expect(first.held).toEqual([]);
    store.files.set(paths.sonnetCalls, asOldRule(store.files.get(paths.sonnetCalls)!));

    const progress = await bookProgress(store, "c", book);
    expect(progress.rework).toEqual({ chapters: ["Chapter 1. Statements"], left: { calls: 1, worst: 4 } });
    expect(progress.pieces).toEqual({ calls: 0, worst: 0 });
    expect(progress.done).toBe(false);
    const course: LoadedCourse = { books: [book], sets: [] };
    const line = coursePlan(course, { progress: new Map([["proofs", progress]]) }).find((c) => c.what.includes("worked again"))!;
    expect(line).toMatchObject({ stage: "B", model: "sonnet", calls: 1, worstCalls: 4 });
    expect(line.what).toBe("proofs: 1 held chapter worked again under the item rule (Chapter 1. Statements); no Savant call, their notes are in the call log");

    const savant = noSavant();
    const sonnet = fakeSonnet();
    const again = await buildBookGraph({ book, savant, sonnet, store, ...paths });
    expect(savant.requests).toHaveLength(0);
    // One call: the held chapter, asked with no question allowed. The chapter the old rule accepted is replayed.
    expect(sonnet.requests).toHaveLength(1);
    expect(chapterOf(sonnet.requests[0]!)).toBe("Chapter 1. Statements");
    expect(texts(sonnet.requests[0]!)).toContain("No more questions may be asked");
    expect(again.held).toEqual([]);
    expect(again.graph).toEqual(first.graph);
    expect((await bookProgress(store, "c", book)).done).toBe(true);
  });
});

describe("a chapter heading of the answer key", () => {
  // Shaped as pdftotext gives OpenStax Precalculus 2e: the body's chapters carry no "Chapter n" line;
  // the answer key at the back does, over "Try It".
  const filler = (n: number): string[] => Array.from({ length: n }, (_, i) => `${i + 1}.    yes`);
  const text = [
    "Precalculus 2e", "", "1 • Functions", "FUNCTIONS", "1.1 Functions and Function Notation", "A function gives each input exactly one output.", "",
    "2 • Linear Functions", "LINEAR FUNCTIONS", "2.1 Linear Functions", "A linear function changes at a constant rate.", "",
    "Answer Key", "Chapter 1", "Try It", "1.1 Functions and Function Notation", ...filler(20),
    "Chapter 2", "Try It", "2.1 Linear Functions", ...filler(20),
  ].join("\n");
  const source: Source = { id: "precalc", title: "Precalculus 2e", authors: ["OpenStax"], licence: "cc-by", redistributable: true };

  test("the finder is left as it is, so places and keys of answered chapters do not move; a person reads the outline's chapter name", async () => {
    // The finder takes the answer key's headings; changing that would move the places of chapters already answered.
    expect(findChapters(text).chapters.map((c) => [c.heading, c.title])).toEqual([["Chapter 1", "Try It"], ["Chapter 2", "Try It"]]);
    const savant = answering("savant", (r) => {
      const q = lastText(r);
      if (q.startsWith("Give the outline")) return JSON.stringify({ chapters: [{ number: 1, title: "Functions" }, { number: 2, title: "Linear Functions" }] });
      return chapterOf(r) === "Chapter 1. Functions" ? "Function (1.1): each input has one output." : "Linear function (2.1): a constant rate of change.";
    });
    const sonnet = answering("sonnet", (r) => json(chapterOf(r) === "Chapter 1. Functions"
      ? pieces({ concepts: [concept("Function", "One output each.", "1.1 Functions and Function Notation")] })
      : pieces({ concepts: [concept("Linear function", "A constant rate.", "2.1 Linear Functions")] })));
    const r = await buildBookGraph({ book: { source, text }, savant, sonnet, store: memoryStore(), savantCalls: "s.jsonl", sonnetCalls: "n.jsonl", maxRounds: 0 });
    expect(r.held).toEqual([]);
    expect(r.graph.concepts.map((c) => c.spans.map((s) => [s.chapter, s.section]))).toEqual([
      [["Chapter 1. Functions", "1.1 Functions and Function Notation"]],
      [["Chapter 2. Linear Functions", "2.1 Linear Functions"]],
    ]);
  });

  test("renaming touches only the chapter names it is given", () => {
    const g = { concepts: [{ spans: [{ source: "s", chapter: "Chapter 2. Try It", section: "2.1" }, { source: "s", chapter: "Other" }] }], problems: [{ span: { source: "s", chapter: "Chapter 2. Try It" } }] };
    const out = renameChapters(g as never, new Map([["Chapter 2. Try It", "Chapter 2. Linear Functions"]])) as unknown as typeof g;
    expect(out.concepts[0]!.spans.map((s) => s.chapter)).toEqual(["Chapter 2. Linear Functions", "Other"]);
    expect(out.problems[0]!.span.chapter).toBe("Chapter 2. Linear Functions");
  });
});
