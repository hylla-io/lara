import { describe, expect, test } from "bun:test";
import { emptyGraph, type Graph } from "karta";
import type { WindowAnswer } from "./answer.ts";
import { ANSWER_NOT_IN_BOOK } from "./answer-check.ts";
import { assemble } from "./assemble.ts";
import { calcSource } from "./sample.test-support.ts";
import { runningSummary } from "./summary.ts";
import type { Window } from "./types.ts";

const source = calcSource();
const start = (): Graph => ({ ...emptyGraph(), sources: [source] });
const win = (index: number, section: string): Window => ({ index, text: "Text.", span: { chapter: "C", section, start: 0, end: 5 } });
const ctx = (w: Window) => ({ source, window: w, maxQuotedWords: 8 });
const answer: WindowAnswer = {
  concepts: [
    { title: "Limit", kind: "definition", one_line: "What f nears.", short: "" },
    { title: "limit", kind: "definition", one_line: "Again.", short: "" },
  ],
  links: [],
  problems: [{ statement: "Find a limit.", concepts: ["Limit", "LIMIT"], difficulty: 1, answer: null, answer_where: null }],
};

describe("assemble", () => {
  test("the same title twice in one window is one concept; a problem names it once", () => {
    const r = assemble(start(), answer, ctx(win(0, "A")));
    if (!r.ok) throw new Error(r.faults.join());
    expect(r.graph.concepts.map((c) => c.id)).toEqual(["calc/limit"]);
    expect(r.graph.problems[0]!.concepts).toEqual(["calc/limit"]);
    expect(r.graph.problems[0]!.solution).toEqual([{ kind: "text", text: ANSWER_NOT_IN_BOOK }]);
  });

  test("a concept seen again gets the new span once, and a problem seen in an overlap is kept once", () => {
    const a = assemble(start(), answer, ctx(win(0, "A")));
    if (!a.ok) throw new Error(a.faults.join());
    const b = assemble(a.graph, answer, ctx(win(1, "B")));
    if (!b.ok) throw new Error(b.faults.join());
    const c = assemble(b.graph, answer, ctx(win(2, "B")));
    if (!c.ok) throw new Error(c.faults.join());
    expect(c.graph.concepts[0]!.spans.map((s) => s.section)).toEqual(["A", "B"]);
    expect(c.graph.problems).toHaveLength(1);
  });

  test("a problem naming an unknown concept is refused with a message", () => {
    const r = assemble(start(), { ...answer, problems: [{ ...answer.problems[0]!, concepts: ["Epsilon"] }] }, ctx(win(0, "A")));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.faults[0]).toContain('names "Epsilon"');
  });
});

describe("assemble copy checks", () => {
  const priv = calcSource({ licence: "owned-private", redistributable: false });
  const book = "The limit does not care about the value f(a) itself. Only near values matter.";
  const at = (text: string): Window => ({ index: 0, text, span: { start: 0, end: text.length } });
  const one = (c: Partial<WindowAnswer["concepts"][number]>): WindowAnswer => ({
    concepts: [{ title: "Limit", kind: "definition", one_line: "What f nears.", short: "", ...c }], links: [], problems: [],
  });
  const faults = (a: WindowAnswer, text = book): string[] => {
    const r = assemble({ ...emptyGraph(), sources: [priv] }, a, { source: priv, window: at(text), maxQuotedWords: 8 });
    return r.ok ? [] : r.faults;
  };

  test("a title longer than the limit is refused", () => {
    expect(faults(one({ title: "x".repeat(81) }))).toContain(`concept "${"x".repeat(40)}..." title has 81 characters, at most 80`);
    expect(faults(one({ title: "x".repeat(80) }))).toEqual([]);
  });

  test("a run cut across a concept's title and fields is refused once, as the fields together", () => {
    expect(faults(one({ title: "The limit does not care", one_line: "about the value f(a) itself." }))).toEqual([
      'concept "The limit does not care" title, one_line and short together copies 10 words in a row from the book; this source may not be shared, so write at most 8 words in a row from it and paraphrase the rest',
    ]);
    expect(faults(one({ short: "The limit does not care about the value f(a) itself." }))).toEqual([
      'concept "Limit" short copies 10 words in a row from the book; this source may not be shared, so write at most 8 words in a row from it and paraphrase the rest',
    ]);
  });

  test("a problem's answer_where is checked too", () => {
    const a: WindowAnswer = { concepts: [], links: [], problems: [
      { statement: "Find it.", concepts: [], difficulty: 1, answer: null, answer_where: "the limit does not care about the value f(a) itself" },
    ] };
    expect(faults(a)[0]).toContain("problem 1 answer_where copies 10 words");
  });

  test("text shown in an earlier window is refused through the seen store", () => {
    const seen = { copies: (t: string): boolean => t.includes("earlier") };
    const r = assemble({ ...emptyGraph(), sources: [priv] }, one({ short: "From the earlier part." }), { source: priv, window: at(book), maxQuotedWords: 8, seen });
    expect(r.ok ? [] : r.faults).toEqual([
      'concept "Limit" short copies more than 8 words in a row from an earlier part of the book; this source may not be shared, so write at most 8 words in a row from it and paraphrase the rest',
    ]);
  });
});

describe("runningSummary", () => {
  test("full lines when they fit, then newest titles within the bound", () => {
    const r = assemble(start(), {
      concepts: ["Alpha", "Beta", "Gamma"].map((t) => ({ title: t, kind: "definition" as const, one_line: `${t} one line.`, short: "" })),
      links: [], problems: [],
    }, ctx(win(0, "A")));
    if (!r.ok) throw new Error(r.faults.join());
    expect(runningSummary(r.graph)).toBe("- Alpha (definition): Alpha one line.\n- Beta (definition): Beta one line.\n- Gamma (definition): Gamma one line.");
    expect(runningSummary(r.graph, 12)).toBe("Beta; Gamma");
    expect(runningSummary(r.graph, 3)).toBe("");
  });
});
