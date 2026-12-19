// course held: what a rerun would do about each held piece, read from the call logs; sends nothing, writes nothing.
import { describe, expect, test } from "bun:test";
import { type Model, type Request } from "uttag";
import { memoryStore } from "../state.ts";
import { courseFiles, type LoadedCourse } from "./course.ts";
import { answering, fixtureFiles, json, proofSource } from "./course.test-support.ts";
import { formatHeld, heldCause, heldReport } from "./held.ts";
import { buildBookGraph, type Held } from "./pieces.ts";

const book = { source: proofSource, text: fixtureFiles["first-proofs.md"]! };
const course: LoadedCourse = { books: [book], sets: [] };
const files = courseFiles("c");
const paths = { savantCalls: files.savantCalls("proofs"), sonnetCalls: files.sonnetCalls("proofs") };
const lastText = (r: Request): string => {
  const p = r.messages.at(-1)!.parts.at(-1)!;
  return p.type === "text" ? p.text : "";
};
const chapterOf = (r: Request): string => /the chapter "([^"]+)"/u.exec(r.messages.flatMap((m) => m.parts.map((p) => (p.type === "text" ? p.text : ""))).join("\n"))?.[1] ?? "";
const NOTES = "Implication (1.1): if P then Q. Direct proof (1.2): assume P. Function (1.3): one output each.\n| Example | In one line |\n|---|---|\n| 1.4 | An odd square. |";
const savant = (): Model => answering("savant", (r) => (lastText(r).startsWith("Give the outline")
  ? JSON.stringify({ chapters: [{ number: 1, title: "Statements" }, { number: 2, title: "Induction" }] })
  : chapterOf(r) === "Chapter 1. Statements" ? NOTES : "Mathematical induction (2.1): base case then step."));
const concept = (title: string, short: string, section: string) => ({ title, kind: "definition", one_line: "In our words.", short, section });
const pieces = (over: Record<string, unknown>) => ({ kind: "pieces", questions: [], concepts: [], links: [], problems: [], ...over });
/** Twelve words in a row from the proof book, which may not be shared. */
const COPIED = "assume P and reach Q by steps, each one justified by a definition";

describe("course held", () => {
  test("each held piece gets its cause and what a rerun does: from the log with no call, or a person; nothing is sent or written", async () => {
    const store = memoryStore();
    const sonnet = answering("sonnet", (r) => {
      if (chapterOf(r) === "Chapter 2. Induction") return json(pieces({ concepts: [concept("Mathematical induction", "Base, then step.", "2.1 Mathematical induction")] }));
      if (lastText(r).startsWith("Some pieces of your reply were refused")) return json({ concepts: [], links: [], problems: [] });
      return json(pieces({ concepts: [concept("Implication", "If P then Q.", "1.1 Implication"), concept("Direct proof", COPIED, "1.2 Direct proof"), concept("Function", "One output.", "1.3 Functions"), concept("Example 1.4", "An odd square.", "1.2 Direct proof")] }));
    });
    const r = await buildBookGraph({ book, savant: savant(), sonnet, store, ...paths, maxRounds: 0 });
    // As the first run wrote held.json, before numbered titles were read from the table: the example waited too.
    const example: Held = {
      stage: "B", what: 'proofs: Chapter 1. Statements: concept "Example 1.4"', faults: ['concept "Example 1.4" is not named in the reader\'s notes; give only what the notes say'],
      grain: "item", reason: "not-in-notes", book: "proofs", chapter: "Chapter 1. Statements", item: "concept", title: "Example 1.4",
    };
    const held = [...r.held, example, { stage: "C", what: "join decision 1", faults: ["a person must accept this join"] } as Held];
    const before = new Map(store.files);
    const report = await heldReport(store, "c", course, held, { maxRounds: 0 });
    expect(store.files).toEqual(before);
    expect(report.map((b) => b.error)).toEqual([undefined]);
    expect(report.map((b) => b.pieces.map((p) => [p.held.title, p.cause, p.fate]))).toEqual([[["Direct proof", "copied", "person"], ["Example 1.4", "numbered-title", "from-log"]]]);
    const lines = formatHeld(report, held, "c/held.json");
    expect(lines[0]).toBe("c/held.json: 2 held in stage B (the pieces of 1 book), 1 in later stages.");
    expect(lines).toContain("    1 idea: it copies too many words in a row from the book. Needs a person.");
    expect(lines.at(-2)).toBe("In all: 1 pieces taken from the log with no call; 0 chapters asked again: 0 Sonnet calls (at most 0), 0 Savant calls; 1 pieces need a person.");
  });

  test("a chapter refused whole is told as asked again in parts, with its Sonnet calls and no Savant call", async () => {
    const store = memoryStore();
    const invented = pieces({ concepts: [concept("Converse", "x", "1.1 Implication"), concept("Contrapositive", "y", "1.1 Implication"), concept("Implication", "z", "1.1 Implication")] });
    // The first run: the chapter refused twice, and the run stopped before its parts (they throw, so none is in the log).
    const sonnet = answering("sonnet", (r) => {
      if (chapterOf(r) === "Chapter 2. Induction") return json(pieces({ concepts: [concept("Mathematical induction", "Base, then step.", "2.1 Mathematical induction")] }));
      if (lastText(r).includes("This call covers only part")) throw new Error("stopped");
      return json(invented);
    });
    await expect(buildBookGraph({ book, savant: savant(), sonnet, store, ...paths, maxRounds: 0 })).rejects.toThrow("stopped");
    const lines = (store.files.get(paths.sonnetCalls) ?? "").split("\n").filter((l) => l !== "" && !l.includes('"attempt":10') && !l.includes('"outcome":"error"'));
    store.files.set(paths.sonnetCalls, lines.join("\n") + "\n");
    const held: Held[] = [{ stage: "B", what: "proofs: Chapter 1. Statements", faults: ["2 of 3 pieces fail"], grain: "chapter", reason: "more-than-half", book: "proofs", chapter: "Chapter 1. Statements" }];
    const report = await heldReport(store, "c", course, held, { maxRounds: 0 });
    expect(report[0]!.pieces.map((p) => [p.cause, p.fate])).toEqual([["chapter-refused", "asked-again"]]);
    expect(report[0]!.calls.get("Chapter 1. Statements")).toEqual({ sonnet: 3, sonnetWorst: 12, savant: 0 });
    expect(formatHeld(report, held, "h").join("\n")).toContain("Asked again in parts of a few sections: 3 Sonnet calls (at most 12), 0 Savant calls.");
  });

  test("the cause of a held piece is read from its reason, faults and title", () => {
    const item = (over: Partial<Held>): Held => ({ stage: "B", what: "w", faults: [], grain: "item", ...over });
    expect(heldCause(item({ reason: "not-in-notes", title: "Example 9.2.3" }), "from-log")).toBe("numbered-title");
    expect(heldCause(item({ reason: "not-in-notes", title: "x² − 6x + 5" }), "from-log")).toBe("math-spelling");
    expect(heldCause(item({ reason: "not-in-notes", title: "Stability in the plane" }), "person")).toBe("title-not-in-notes");
    expect(heldCause(item({ reason: "number-not-in-notes" }), "from-log")).toBe("exercise-range");
    expect(heldCause(item({ reason: "number-not-in-notes" }), "person")).toBe("number-not-in-notes");
    expect(heldCause(item({ reason: "other", faults: ["edge b/divides -prereq-> b/divides: an edge from a concept to itself"] }), "from-log")).toBe("self-link");
    expect(heldCause(item({ reason: "other", title: "\\(\\mathbb Q\\) is dense", faults: ["b/q: the title has 7 words, at most 6"] }), "from-log")).toBe("latex-title");
    expect(heldCause(item({ grain: "chapter", reason: "malformed" }), "asked-again")).toBe("chapter-refused");
  });
});
