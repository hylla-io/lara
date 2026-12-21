import { describe, expect, test } from "bun:test";
import { checkGraph, type Graph, type Problem } from "karta";
import { algebra, algebraItems, books, calculus, calculusItems, closed, course, SHIFTS, SLOPES, stub } from "./book-problems.test-support.ts";
import type { Held } from "../course/pieces.ts";
import {
  BookIndex, bookProblems, checkableAnswer, formatBookProblems, itemLabel, itemRef, itemStatement, itemWhere, itemWork, linkWords, needsFigure, releaseHeld, resolveLabel, workedSteps,
} from "./book-problems.ts";

const textOf = (p: Problem | undefined): string => (p?.statement ?? []).map((b) => (b.kind === "text" ? b.text : "")).join(" | ");
const byId = (g: Graph) => new Map(g.problems.map((p) => [p.id, p]));

describe("an item's words and work", () => {
  const [ex1, try1, ex2, e1, , e3, , e5] = algebraItems;
  test("its label, place and statement: the group's instruction, an example's title, formulas mended", () => {
    expect([ex1!, try1!, e1!, calculusItems[1]!].map(itemLabel)).toEqual(["Example 1", "Try It #1", "Exercise 1", "Checkpoint 2.1"]);
    expect(itemWhere(e1!)).toBe("section 1.1");
    expect(itemWhere(algebraItems.at(-1)!)).toBe("chapter 1 review exercises");
    expect(itemStatement(ex1!)).toBe("Example 1: Finding a Slope. Find the slope of the line through $(1,2)$ and $(3,6)$.");
    expect(itemStatement(e1!)).toBe("Exercise 1: " + SLOPES + " $(1,1)$ and $(2,4)$");
    expect(itemStatement({ ...e1!, statement: "at ($t=-2)$" })).toBe("Exercise 1: " + SLOPES + " at $(t=-2)$");
  });
  test("a figure: a placeholder or a figure named", () => {
    expect([ex1!, ex2!].map(needsFigure)).toEqual([false, true]);
    expect(needsFigure({ ...ex1!, statement: "Use the graph shown below." })).toBe(true);
  });
  test("a worked solution is steps, short ones joined, at most six", () => {
    expect(workedSteps("Short.\nAlso short.\n" + "A long enough step that stands on its own as a hint to read.")).toEqual(["Short. Also short. A long enough step that stands on its own as a hint to read."]);
    const many = Array.from({ length: 9 }, (_, i) => "Step " + i + " is a long enough sentence to stand alone as one hint.").join("\n");
    expect(workedSteps(many).length).toBe(6);
  });
  const cases: [string, string, unknown][] = [
    ["a number", "$4$", { kind: "number", value: 4, check: { method: "tolerance", absolute: 1e-9 } }],
    ["a number to the places given", "2.35", { kind: "number", value: 2.35, check: { method: "tolerance", absolute: 0.005 } }],
    ["an expression", "$-\\frac{1}{2}$", "expr"],
    ["a function's value named", "$f(x)=x^{2}+1$", "expr"],
    ["two values", "$x=1, x=2$", null],
    ["a choice of signs", "$\\pm 3$", null],
    ["words", "It has none.", null],
    ["an interval", "$[0,1)$", null],
  ];
  for (const [name, answer, want] of cases)
    test("a checkable answer: " + name, () => {
      const a = checkableAnswer(answer);
      expect(typeof want === "string" ? a?.kind : a).toEqual(want as never);
    });
  test("its work: an example's steps as hints, a short answer checked and said last, the book's hint first", () => {
    const w = itemWork(ex1!)!;
    expect(w.worked).toBe(true);
    // Its first line is short, so it joins the second: two steps.
    expect(w.hints.map((h) => (h[0] as { text: string }).text)).toEqual(workedSteps(ex1!.answer!));
    expect(w.hints.length).toBe(2);
    expect(w.solution).toEqual([{ kind: "text", text: ex1!.answer! }]);
    const t = itemWork(try1!)!;
    expect(t.answer).toEqual({ kind: "number", value: 4, check: { method: "tolerance", absolute: 1e-9 } });
    expect(t.hints).toEqual([[{ kind: "text", text: "The book's answer: $4$" }]]);
    expect(itemWork(calculusItems[1]!)!.hints.map((h) => (h[0] as { text: string }).text)).toEqual(["Add the limits.", "The book's answer: $5$"]);
    expect(itemWork(e3!)!.answer.kind).toBe("expr");
    expect(itemWork(e5!)!.answer).toEqual({ kind: "free", value: "Its run is zero.", check: { method: "person" } });
    expect(itemWork(algebraItems[4]!)).toBeNull();
  });
});

describe("resolveLabel: the items a problem names", () => {
  const g = course();
  const p = byId(g);
  const a = new BookIndex(algebra);
  const c = new BookIndex(calculus);
  const labels = (r: ReturnType<typeof resolveLabel>): string[] | string => (r.ok ? r.items.map((i) => itemLabel(i) + "@" + itemWhere(i)) : r.code);
  const table: [string, string, BookIndex, string[] | string][] = [
    ["an example of its own section, not another's of the same number", "alg/p1", a, ["Example 1@section 1.1"]],
    ["a range, one item a number", "alg/p2", a, ["Exercise 1@section 1.1", "Exercise 2@section 1.1", "Exercise 3@section 1.1"]],
    ["a Try It of its section", "alg/p3", a, ["Try It #1@section 1.2"]],
    ["a number the book does not print", "alg/p5", a, "not-printed"],
    ["a calculus example by its chapter", "calc/p1", c, ["Example 2.1@section 2.1"]],
  ];
  for (const [name, id, book, want] of table) test(name, () => expect(labels(resolveLabel(p.get(id)!, book))).toEqual(want));
  test("a bare chapter.n whose words choose nothing: the first after the item before it in the course, else the first in the book", () => {
    const tie = p.get("calc/p2")!;
    expect(labels(resolveLabel(tie, c))).toEqual(["Example 2.1@section 2.1"]);
    expect(labels(resolveLabel(tie, c, c.index(calculusItems[0]!)))).toEqual(["Checkpoint 2.1@section 2.1"]);
  });
  test("a list, a Try It of a named section, checkpoints in a range, and a label no book prints", () => {
    const at = (text: string, section?: string, chapter = "Chapter 1. Lines") => stub("x", "alg", text, chapter, section, []);
    expect(labels(resolveLabel(at("Exercise 1, 3: Two slopes.", "1.1 Section Exercises"), a))).toEqual(["Exercise 1@section 1.1", "Exercise 3@section 1.1"]);
    expect(labels(resolveLabel(at("Exercise Try It 1.2 #1: An intercept."), a))).toEqual(["Try It #1@section 1.2"]);
    expect(labels(resolveLabel(at("Exercise Checkpoints 2.1–2.1: Laws.", undefined, "Chapter 2. Limits"), c))).toEqual(["Checkpoint 2.1@section 2.1"]);
    expect(labels(resolveLabel(at("Exercise Project parts 1–3: Build it."), a))).toBe("not-a-printed-label");
    expect(labels(resolveLabel(at("Exercise 4–1: Backwards.", "1.1 Section Exercises"), a))).toBe("not-a-printed-label");
  });
});

describe("bookProblems: the pass", () => {
  const g = course();
  const r = bookProblems(g, books);
  const out = byId(r.graph);
  const ref = (id: string) => out.get(id)?.item?.ref;
  test("a stub is posed in the book's words with its place, keeps its id, ties and difficulty, and has the book's work", () => {
    const p1 = out.get("alg/p1")!;
    expect(textOf(p1)).toBe("Example 1: Finding a Slope. Find the slope of the line through $(1,2)$ and $(3,6)$.");
    expect(p1.item).toEqual({ ref: itemRef(algebraItems[0]!), kind: "example", label: "Example 1", where: "section 1.1" });
    expect(p1.concepts).toEqual(["alg/slope"]);
    expect(p1.redistributable).toBe(true);
    expect(p1.hints.length).toBe(2);
  });
  test("a range is split into one problem an exercise, in the book's order, in the range's place, with its ties and difficulty; ids stable", () => {
    const ids = r.splits.get("alg/p2")!;
    expect(ids.length).toBe(3);
    expect(ids[0]).toBe("alg/p2");
    const at = r.graph.problems.findIndex((p) => p.id === "alg/p2");
    expect(r.graph.problems.slice(at, at + 3).map((p) => p.item?.label)).toEqual(["Exercise 1", "Exercise 2", "Exercise 3"]);
    for (const id of ids) expect([out.get(id)!.concepts, out.get(id)!.difficulty]).toEqual([["alg/slope"], 3]);
    expect(bookProblems(course(), books).splits.get("alg/p2")).toEqual(ids);
    expect(out.get(ids[0]!)!.answer).toEqual({ kind: "number", value: 3, check: { method: "tolerance", absolute: 1e-9 } });
    expect(out.get(ids[2]!)!.answer.kind).toBe("expr");
  });
  test("a problem already in the book's words loses its attribution block (the credit line says it) and gains its work", () => {
    const p4 = out.get("alg/p4")!;
    expect(p4.statement.length).toBe(1);
    expect(textOf(p4)).toBe("Exercise 5: " + SHIFTS + " Explain why a vertical line has no slope.");
    expect(p4.item?.where).toBe("section 1.1");
    expect(p4.answer).toEqual({ kind: "free", value: "Its run is zero.", check: { method: "person" } });
  });
  test("what cannot be posed is left as it was, with why: no such item, an item another problem holds, words that fit another item", () => {
    const why = new Map(r.reports[0]!.unresolved.map((u) => [u.id, u.code]));
    expect(Object.fromEntries(why)).toEqual({ "alg/p5": "not-printed", "alg/p6": "duplicate", "alg/p7": "may-be-another" });
    for (const id of why.keys()) expect(out.get(id)).toEqual(byId(g).get(id)!);
  });
  test("a tie of an example and a checkpoint goes by the book's order after the problem before it", () => {
    expect(ref("calc/p1")).toBe(itemRef(calculusItems[0]!));
    expect(ref("calc/p2")).toBe(itemRef(calculusItems[1]!));
  });
  test("items never listed are added after the book's problems, in its order, marked, tied by the first sure rule; the rest left out", () => {
    const added = r.graph.problems.filter((p) => p.item?.added === true);
    expect(added.map((p) => p.span?.source + ":" + p.item!.label + "@" + p.item!.where + "=" + p.concepts.join(","))).toEqual([
      "alg:Try It #1@section 1.1=alg/slope",
      "alg:Example 2@section 1.1=alg/vertical-line",
      "alg:Exercise 4@section 1.1=alg/slope",
      "alg:Example 1@section 1.2=alg/intercept",
      // Exercise 1 of 1.2 is free: the stub that named it was not posed (its words fit Exercise 3).
      "alg:Exercise 1@section 1.2=alg/intercept",
      "alg:Exercise 2@section 1.2=alg/intercept",
      "alg:Exercise 3@section 1.2=alg/intercept",
      "alg:Exercise 1@chapter 1 review exercises=alg/intercept",
      "calc:Exercise 1@section 2.1=calc/squeeze",
    ]);
    expect(r.reports[0]!.linkedBy).toEqual({ group: 1, "after-example": 1, "one-concept": 5, words: 1 });
    expect(r.reports[1]!.notAdded).toBe(1);
    // Added ones keep the course's names of the chapter and section.
    expect(added[0]!.span).toEqual({ source: "alg", chapter: "Chapter 1. Lines", section: "1.1 Slopes" });
    expect(added[1]!.item?.figure).toBe(true);
    expect(added[0]!.difficulty).toBe(2);
  });
  test("the graph checks, and the counts say it", () => {
    expect(checkGraph(r.graph)).toEqual([]);
    const a = r.reports[0]!;
    expect([a.problems, a.quoted, a.stubs, a.stubsResolved, a.ranges, a.split, a.unresolved.length, a.figures]).toEqual([7, 1, 6, 3, 1, 3, 3, 1]);
    expect(a.mathFaults).toEqual([]);
    expect(formatBookProblems(r.reports).at(-1)).toContain("5 of 8 stubs posed");
  });
  test("run again on its own output, it changes nothing", () => {
    const again = bookProblems(r.graph, books);
    expect(again.changed).toBe(false);
    expect(again.graph).toBe(r.graph);
  });
  test("adding can be left out, and a book that may not be shared is left as it is", () => {
    expect(bookProblems(g, books, { add: false }).graph.problems.some((p) => p.item?.added === true)).toBe(false);
    const shut = { ...g, sources: [closed], problems: g.problems.map((p) => ({ ...p, span: { ...p.span!, source: "closed" } })) };
    expect(bookProblems(shut, [{ source: closed, file: algebra }]).changed).toBe(false);
  });
  test("the held entries of the stubs now posed are released, others kept", () => {
    const held = (title: string, section: string, book = "alg"): Held => ({ stage: "B", what: "x", faults: [], grain: "item", reason: "thin-statement", book, chapter: "Chapter 1. Lines", item: "problem", title, sections: [section] });
    const all = [held("Exercise 1–3", "1.1 Section Exercises"), held("Exercise 9", "1.1 Section Exercises"), held("Exercise 1–3", "1.1 Section Exercises", "other"), { stage: "C" as const, what: "join", faults: [] }];
    const out = releaseHeld(all, r.posed);
    expect(out.released.map((h) => h.title)).toEqual(["Exercise 1–3"]);
    expect(out.held.length).toBe(3);
  });
  test("link words: plurals singular, common words and formulas left out", () => {
    expect([...linkWords("Finding the Slopes of Lines using $x^2$ and a Function")]).toEqual(["finding", "slope", "line"]);
  });
});
