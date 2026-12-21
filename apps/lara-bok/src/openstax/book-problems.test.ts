import { describe, expect, test } from "bun:test";
import { checkGraph, type Graph, type Problem } from "karta";
import { algebra, algebraItems, books, calculus, calculusItems, closed, course, SHIFTS, SLOPES, stub } from "./book-problems.test-support.ts";
import type { Held } from "../course/pieces.ts";
import {
  BookIndex, bookProblems, checkableAnswer, conceptPlaces, formatBookProblems, HOLD_ADDED, itemBlocks, itemLabel, itemRef, itemStatement, itemWhere, itemWork, linkItem, linkWords, needsFigure,
  readAnswer, releaseHeld, resolveLabel, sectionNameConcepts, textBlocks, withoutFootnotes, workedSteps,
} from "./book-problems.ts";
import { calc, concept, item } from "./book-problems.test-support.ts";
import { emptyGraph } from "karta";

const textOf = (p: Problem | undefined): string => (p?.statement ?? []).map((b) => (b.kind === "text" ? b.text : "")).join(" | ");
const byId = (g: Graph) => new Map(g.problems.map((p) => [p.id, p]));

describe("an item's words and work", () => {
  const [ex1, try1, ex2, e1, , e3, , e5] = algebraItems;
  test("its label, place and statement: the group's instruction, an example's title, formulas mended", () => {
    expect([ex1!, try1!, e1!, calculusItems[1]!].map(itemLabel)).toEqual(["Example 1", "Try It #1", "Exercise 1", "Checkpoint 2.1"]);
    expect(itemWhere(e1!)).toBe("section 1.1");
    expect(itemWhere(algebraItems.at(-1)!)).toBe("chapter 1 review exercises");
    expect(itemStatement(ex1!)).toBe("Example 1: Finding a Slope. Find the slope of the line through $(1,2)$ and $(3,6)$.");
    // The problem's own words: the group's instruction is a block of its own above them, as the book prints it once above the group.
    expect(itemStatement(e1!)).toBe("Exercise 1: $(1,1)$ and $(2,4)$");
    expect(itemBlocks(e1!)).toEqual([{ kind: "text", text: SLOPES }, { kind: "text", text: "Exercise 1: $(1,1)$ and $(2,4)$" }]);
    expect(itemStatement({ ...e1!, statement: "at ($t=-2)$" })).toBe("Exercise 1: at $(t=-2)$");
  });
  test("a footnote is no part of a statement: a source's address goes, a bracket inside it too", () => {
    expect(withoutFootnotes("Sales rose [footnote: http://example.org/data [table 2]] in May.")).toBe("Sales rose in May.");
    expect(itemStatement({ ...e1!, statement: "The town grew [footnote: invented census, http://example.org].  Find its rate." })).toBe("Exercise 1: The town grew. Find its rate.");
  });
  test("a table's rows are a table block: the header from the rule row, else the first row; the words around stay words", () => {
    const old = "Use the table.\n| $x$ | $f(x)$ |\n| 1 | 2 |\n| 3 | 4 |\nFind $f(3)$.";
    expect(textBlocks(old)).toEqual([
      { kind: "text", text: "Use the table." }, { kind: "table", header: ["$x$", "$f(x)$"], rows: [["1", "2"], ["3", "4"]] }, { kind: "text", text: "Find $f(3)$." },
    ]);
    expect(textBlocks("| a | b |\n| --- | --- |\n| 1 | 2 |")).toEqual([{ kind: "table", header: ["a", "b"], rows: [["1", "2"]] }]);
    // A table the book printed with no header row: the rule comes first, and there is no header.
    expect(textBlocks("| --- | --- |\n| 1 | 2 |\n| 3 |")).toEqual([{ kind: "table", header: [], rows: [["1", "2"], ["3", ""]] }]);
    expect(itemBlocks({ ...e1!, statement: "Read the table.\n| a | b |\n| 1 | 2 |" }).map((b) => b.kind)).toEqual(["text", "text", "table"]);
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
  test("a step that is only a figure joins the step before it, or the first step after it", () => {
    const a = "The first step is a long enough sentence to stand alone as one hint.";
    const b = "The second step is also a long enough sentence to stand alone as a hint.";
    const fig = "[Figure 2.3: a long description of a picture that the course does not hold at all here]";
    expect(workedSteps([a, fig, b].join("\n"))).toEqual([a + " " + fig, b]);
    expect(workedSteps([fig, a, b].join("\n"))).toEqual([fig + " " + a, b]);
    expect(workedSteps([a, "[image]", "[image: a dot]"].join("\n"))).toEqual([a + " [image] [image: a dot]"]);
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
    ["e is Euler's number", "$e^{x}+1$", { kind: "expr", value: "E**x + 1", check: { method: "symbolic-equal" } }],
    ["a Greek letter is a plain name", "$2\\theta$", { kind: "expr", value: "2*theta", check: { method: "symbolic-equal" } }],
    ["a subscript is a plain name", "$c_{1}x$", { kind: "expr", value: "c_1*x", check: { method: "symbolic-equal" } }],
    ["a function with its backslash", "$\\sin x$", { kind: "expr", value: "sin(x)", check: { method: "symbolic-equal" } }],
    ["a function without its backslash is not read as s·i·n", "$2 sin x$", null],
    ["a name the service gives another meaning (lambda is a Python word)", "$2\\lambda$", null],
    ["a name the service reads as a function (gamma)", "$\\gamma x$", null],
  ];
  for (const [name, answer, want] of cases)
    test("a checkable answer: " + name, () => {
      const a = checkableAnswer(answer);
      expect(typeof want === "string" ? a?.kind : a).toEqual(want as never);
    });
  test("why an answer is not checkable: not one value, or one the math service would not read", () => {
    expect(readAnswer("$x=1, x=2$")).toEqual({ ok: false, why: "not-one" });
    expect(readAnswer("$2 sin x$")).toEqual({ ok: false, why: "not-read" });
    expect(itemWork({ ...algebraItems[3]!, answer: "$2\\lambda$" })!.unread).toBe(true);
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
    expect(t.solution).toEqual([{ kind: "text", text: "$4$" }]);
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
    expect(p4.statement.length).toBe(2);
    expect(textOf(p4)).toBe(SHIFTS + " | Exercise 5: Explain why a vertical line has no slope.");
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
      "alg:Exercise 4@section 1.1=alg/slope",
      "alg:Example 1@section 1.2=alg/intercept",
      // Exercise 1 of 1.2 is free: the stub that named it was not posed (its words fit Exercise 3).
      "alg:Exercise 1@section 1.2=alg/intercept",
      "alg:Exercise 2@section 1.2=alg/intercept",
      "alg:Exercise 3@section 1.2=alg/intercept",
      // The calculus book's concepts name no section: its section's title names the concept ("Limit Laws").
      "calc:Exercise 1@section 2.1=calc/limit-laws",
      "calc:Exercise 2@section 2.1=calc/limit-laws",
    ]);
    expect(r.reports[0]!.linkedBy).toEqual({ label: 0, group: 1, "after-example": 1, "one-concept": 4, words: 0, "section-name": 0 });
    expect(r.reports[1]!.linkedBy["section-name"]).toBe(2);
    // Left out: Example 2 (its name shares one word, "vertical", with a concept: two are needed) and the review
    // exercise (a chapter's review covers the chapter: no section to choose in).
    expect(r.reports[0]!.notAdded).toBe(2);
    // Added ones keep the course's names of the chapter and section.
    expect(added[0]!.span).toEqual({ source: "alg", chapter: "Chapter 1. Lines", section: "1.1 Slopes" });
    expect(added[0]!.difficulty).toBe(2);
  });
  test("the graph checks, and the counts say it", () => {
    expect(checkGraph(r.graph)).toEqual([]);
    const a = r.reports[0]!;
    expect([a.problems, a.quoted, a.stubs, a.stubsResolved, a.ranges, a.split, a.unresolved.length, a.figures]).toEqual([7, 1, 6, 3, 1, 3, 3, 0]);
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
    expect([...linkWords("Finding the Slopes of Lines using $x^2$ and a Function")]).toEqual(["finding", "slope"]);
    // Words every section of a calculus book has choose nothing.
    expect([...linkWords("The area of the region between two curves over an interval")]).toEqual([]);
  });
});

describe("ties of the items the course never listed, by sure rules only", () => {
  // An invented calculus book: its concepts name a chapter, never a section, as the real ones do.
  const sec = (section: string, sectionTitle: string) => ({ module: "k" + section, chapter: 3, chapterTitle: "Sums", section, sectionTitle });
  const its = [
    item({ ...sec("3.1", "Telescoping Sums"), kind: "example", number: "3.1", label: "Example 3.1", statement: "Add up the first ten terms of a telescoping sum." }),
    item({ ...sec("3.1", "Telescoping Sums"), kind: "exercise", part: "section-exercises", number: "1", statement: "Write the partial sums of the invented series and cancel." }),
    item({ ...sec("3.2", "Rearranged Products and Quotients"), kind: "exercise", part: "section-exercises", number: "2", statement: "Show that a rearranged product keeps its value." }),
    item({ ...sec("3.2", "Rearranged Products and Quotients"), kind: "exercise", part: "section-exercises", number: "3", statement: "Divide the two invented quotients." }),
    item({ ...sec("3.3", "Odd Lattices"), kind: "exercise", part: "section-exercises", number: "4", statement: "Count the corner points of an odd lattice of points." }),
    item({ ...sec("3.3", "Odd Lattices"), kind: "exercise", part: "review-exercises", number: "5", statement: "Write the telescoping sum again." }),
  ];
  const book = { ...calculus, items: its };
  const g = emptyGraph();
  g.sources = [calc];
  const at = "Chapter 3. Sums";
  const c = (id: string, title: string, label?: string) => ({ ...concept("calc/" + id, title, "calc", at), ...(label !== undefined ? { label, numbered: true } : {}) });
  g.concepts = [c("telescoping-sum", "Telescoping sum"), c("rearranged-product", "Rearranged product"), c("quotient-rule", "Rearranged quotient"), c("ex31", "Example 3.1", "Example 3.1"), c("corner", "Corner point count")];
  const places = conceptPlaces(g, "calc");
  const index = new BookIndex(book);
  const listed = new Map<typeof its[number], string[]>();
  test("label: a concept the reading named by an item's label is that item", () => {
    expect(linkItem(its[0]!, index, listed, places)).toEqual({ concepts: ["calc/ex31"], rule: "label" });
  });
  test("section-name: the concept whose whole name the section's title holds", () => {
    expect(sectionNameConcepts(its[1]!, places)).toEqual(["calc/telescoping-sum"]);
    expect(linkItem(its[1]!, index, listed, places)).toEqual({ concepts: ["calc/telescoping-sum"], rule: "section-name" });
  });
  test("section-name: a title that names two concepts ties to those the item's own words name, else to both", () => {
    expect(sectionNameConcepts(its[2]!, places)).toEqual(["calc/rearranged-product"]);
    expect(sectionNameConcepts(its[3]!, places)).toEqual(["calc/rearranged-product", "calc/quotient-rule"]);
  });
  test("an item no sure rule ties is left out; a review exercise is never tied by its module's section", () => {
    // "Odd Lattices" names no concept, and no listed problem of 3.3 gives a pool.
    expect(linkItem(its[4]!, index, listed, places)).toBeNull();
    expect(linkItem(its[5]!, index, listed, places)).toBeNull();
  });
  test("words: two name words at least, one of them not the section title's, strictly more than any other", () => {
    const own = new Map([["3.3", ["calc/corner", "calc/telescoping-sum"]]]);
    expect(linkItem(its[4]!, index, listed, places, own)).toEqual({ concepts: ["calc/corner"], rule: "words" });
    expect(linkItem({ ...its[4]!, statement: "Count the lattice once more." }, index, listed, places, own)).toBeNull();
  });
});

describe("the pass from an earlier pass's graph is the pass from the course before it", () => {
  test("added problems are tied again by today's rules: a loose tie goes, the stub's no-answer line goes, the graph is the same", () => {
    const fresh = bookProblems(course(), books);
    const stale = structuredClone(fresh.graph);
    // An earlier run tied added problems more loosely, kept the stub's solution line and the instruction in the statement.
    const extra = stale.problems.find((p) => p.item?.added === true)!;
    extra.concepts = ["alg/vertical-line"];
    extra.statement = [{ kind: "text", text: extra.item!.label + ": " + SLOPES + " old words" }];
    stale.problems.push({ ...extra, id: "alg/problem-loose", item: { ...extra.item!, ref: "m1#it-gone" } });
    const posed = stale.problems.find((p) => p.id === "alg/p1")!;
    posed.solution = [{ kind: "text", text: "answer not in the book" }];
    posed.statement = [{ kind: "text", text: "Example 1: old words" }];
    const again = bookProblems(stale, books);
    expect(again.graph).toEqual(fresh.graph);
    expect(again.reports[0]!.readded).toBe(fresh.graph.problems.filter((p) => p.item?.added === true && p.span?.source === "alg").length + 1);
  });
  test("a stub with no book answer keeps no 'answer not in the book' solution", () => {
    const r = bookProblems(course(), books);
    for (const p of r.graph.problems.filter((x) => x.item !== undefined)) expect(p.solution.some((b) => b.kind === "text" && /answer not in the book/u.test(b.text))).toBe(false);
  });
});

describe("a concept that would take too many added problems from too many sections is held back", () => {
  test("more than HOLD_ADDED from more than two sections: none added to it, and the report names it", () => {
    const g = emptyGraph();
    g.sources = [calc];
    g.concepts = [concept("calc/series", "Series", "calc", "Chapter 4. Series")];
    const many = ["4.1", "4.2", "4.3"].flatMap((s) => Array.from({ length: 11 }, (_, i) =>
      item({ module: "s" + s, chapter: 4, chapterTitle: "Series", section: s, sectionTitle: "Series", kind: "exercise", part: "section-exercises", number: s + "-" + i, statement: "Sum the invented terms." })));
    const r = bookProblems(g, [{ source: calc, file: { ...calculus, items: many } }]);
    expect(many.length).toBeGreaterThan(HOLD_ADDED);
    expect(r.reports[0]!.heldBack).toEqual([{ concept: "calc/series", problems: 33, sections: ["4.1", "4.2", "4.3"] }]);
    expect(r.graph.problems).toEqual([]);
    expect(formatBookProblems(r.reports).some((l) => l.includes("Held back: calc/series would take 33 added problems from 3 sections"))).toBe(true);
  });
});

describe("an exercise that continues the one before it carries that one as its context", () => {
  test("the label and words of the exercise before, closed on the page; its own statement without the group's words", () => {
    const setup = item({ module: "c9", chapter: 2, chapterTitle: "Limits", section: "2.1", kind: "exercise", part: "section-exercises", number: "8", statement: "The speed of an invented cart is given by $v(t)=2t$ metres a second." });
    const next = item({ module: "c9", chapter: 2, chapterTitle: "Limits", section: "2.1", kind: "exercise", part: "section-exercises", number: "9", statement: "What is the average speed of the cart over the first second?" });
    const g = emptyGraph();
    g.sources = [calc];
    g.concepts = [concept("calc/limit-laws", "Limit laws", "calc", "Chapter 2. Limits")];
    g.problems = [stub("calc/q", "calc", "Exercise 8–9: The cart.", "Chapter 2. Limits", undefined, ["calc/limit-laws"])];
    const r = bookProblems(g, [{ source: calc, file: { ...calculus, items: [setup, next] } }]);
    const p = r.graph.problems.find((x) => x.item?.label === "Exercise 9")!;
    expect(p.item?.context).toEqual({ label: "Exercise 8", text: "The speed of an invented cart is given by $v(t)=2t$ metres a second." });
    expect(r.graph.problems.find((x) => x.item?.label === "Exercise 8")!.item?.context).toBeUndefined();
    expect(checkGraph(r.graph)).toEqual([]);
  });
});
