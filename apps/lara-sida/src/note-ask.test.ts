import { expect, test } from "bun:test";
import type { RegionResult } from "./canvas-api.ts";
import { NOTE_TEXT_MAX } from "./explainer-data.ts";
import { NOTE_PICTURE, NOTE_UNCONVERTED_PAGE, NOTE_UNCONVERTED_SECTION, noteAskBody, noteExplainers, noteKey, noteStatePath, noteWhyNot, pageNote, placeWords, readWho, resultText, sectionNote, sendsLine } from "./note-ask.ts";

const part = (y: number, x: number, result?: RegionResult, state: "converted" | "pending" = "converted") => ({ state, rect: { x, y, w: 10, h: 10 }, ...(result ? { result } : {}) }) as never;

test("a result as text: words, LaTeX, a Lean statement, a graph's labels; nothing of a picture", () => {
  expect(resultText({ kind: "text", text: " Hello " })).toBe("Hello");
  expect(resultText({ kind: "latex", latex: "x^2" })).toBe("x^2");
  expect(resultText({ kind: "lean", lean: { statement: "theorem t : 1 = 1", checked: "yes" } })).toBe("theorem t : 1 = 1");
  expect(resultText({ kind: "graph", graph: { nodes: [{ id: "a", label: "A" }, { id: "b", label: "B" }], edges: [{ from: "a", to: "b", label: "maps" }] } })).toBe("Graph: A, B\nA -> B (maps)");
  expect(resultText({ kind: "image" })).toBe("");
  expect(resultText(undefined)).toBe("");
});

test("a section sends its converted text only; unconverted ink and a picture send nothing, and say why in one calm line", () => {
  expect(sectionNote(part(0, 0, { kind: "text", text: "f is even" }))).toEqual({ kind: "text", text: "f is even" });
  expect(sectionNote(part(0, 0, undefined, "pending"))).toEqual({ kind: "unconverted" });
  expect(sectionNote(part(0, 0, { kind: "image" }))).toEqual({ kind: "picture" });
  expect(noteWhyNot({ kind: "unconverted" }, true)).toBe(NOTE_UNCONVERTED_SECTION);
  expect(NOTE_UNCONVERTED_SECTION).toBe("Convert this section first, so the tutor can read it.");
  expect(noteWhyNot({ kind: "unconverted" }, false)).toBe(NOTE_UNCONVERTED_PAGE);
  expect(noteWhyNot({ kind: "picture" }, true)).toBe(NOTE_PICTURE);
  expect(noteWhyNot({ kind: "text", text: "x" }, true)).toBeNull();
});

test("a page sends its converted sections top to bottom, then left to right, cut between sections at the limit", () => {
  const page = [part(50, 0, { kind: "text", text: "second" }), part(0, 40, { kind: "latex", latex: "b" }), part(0, 0, { kind: "text", text: "first" }), part(10, 0, { kind: "image" }), part(20, 0, undefined, "pending")];
  expect(pageNote(page)).toEqual({ kind: "text", text: "first\n\nb\n\nsecond" });
  expect(pageNote([part(0, 0, undefined, "pending")])).toEqual({ kind: "unconverted" });
  expect(pageNote([])).toEqual({ kind: "unconverted" });
  const big = pageNote([part(0, 0, { kind: "text", text: "a".repeat(3000) }), part(1, 0, { kind: "text", text: "b".repeat(3000) })]);
  expect(big).toEqual({ kind: "text", text: "a".repeat(3000) });
  const one = pageNote([part(0, 0, { kind: "text", text: "c".repeat(9000) })]);
  expect(one.kind === "text" && one.text.length).toBe(NOTE_TEXT_MAX);
});

test("the place chip and the sends line say which place and whose model", () => {
  expect(placeWords(true)).toBe("This section");
  expect(placeWords(false)).toBe("This page");
  expect(sendsLine(true, "Claude Opus, through Claude Code")).toBe("Sends the text of this section to Claude Opus, through Claude Code.");
  expect(sendsLine(false, null)).toBe("Sends the text of this page to the tutor's model.");
  expect(readWho({ who: " Claude Opus " })).toBe("Claude Opus");
  expect(readWho({ who: 3 })).toBeNull();
  expect(readWho(null)).toBeNull();
});

test("GET names the note by page and section only; the question carries the text", () => {
  expect(noteStatePath("p 1")).toBe("/api/tutor?note=p%201");
  expect(noteStatePath("p1", "r/2")).toBe("/api/tutor?note=p1&section=r%2F2");
  expect(noteAskBody("  ", { page: "p1", text: "x" })).toEqual({ problem: "Write a question first." });
  expect(noteAskBody("q".repeat(2001), { page: "p1", text: "x" })).toEqual({ problem: "A question is at most 2000 characters." });
  const made = noteAskBody(" Why? ", { page: "p1", section: "r1", text: "f(x)" });
  expect("body" in made && JSON.parse(made.body)).toEqual({ question: "Why?", note: { page: "p1", section: "r1", text: "f(x)" } });
  const page = noteAskBody("Why?", { page: "p1", text: "t" });
  expect("body" in page && JSON.parse(page.body).note).toEqual({ page: "p1", text: "t" });
});

test("the explainers made from a note are read from the graph's explains edges that end at it", () => {
  const graph = {
    v: 1,
    nodes: [{ id: "explainer:x1", kind: "explainer", title: "Why f is even" }, { id: "explainer:x2", kind: "explainer", title: "The page" }, { id: "explainer:x3", kind: "explainer", title: "A concept's" }],
    edges: [
      { from: "explainer:x1", to: "note:p1/r1", kind: "explains" },
      { from: "explainer:x2", to: "note:p1", kind: "explains" },
      { from: "explainer:x3", to: "c/limit", kind: "explains" },
      { from: "explainer:x1", to: "note:p1/r1", kind: "explains" },
    ],
  };
  expect(noteKey("p1", "r1")).toBe("note:p1/r1");
  expect(noteExplainers(graph, "p1", "r1")).toEqual([{ id: "x1", title: "Why f is even" }]);
  expect(noteExplainers(graph, "p1")).toEqual([{ id: "x2", title: "The page" }]);
  expect(noteExplainers(graph, "p2")).toEqual([]);
  expect(noteExplainers({ nodes: "x" }, "p1")).toEqual([]);
  expect(noteExplainers(null, "p1")).toEqual([]);
});
