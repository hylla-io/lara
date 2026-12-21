import { describe, expect, test } from "bun:test";
import { type Block, emptyGraph, type FigureBlock } from "karta";
import { alg, concept, fileOf, item, stub } from "./book-problems.test-support.ts";
import { bookProblems, figureOnly, formatBookProblems, itemBlocks, itemWork, lacksFigure, needsFigure, textBlocks, workedSteps } from "./book-problems.ts";

// Invented items in the converter's form: a figure is a line "![alt](../media/<file>)" and the item names it.
const LINE: FigureBlock = { kind: "figure", file: "Line_1.png", alt: "A rising line [through] $0$.", caption: "The line $y=2x$.", number: "1" };
const DOTS: FigureBlock = { kind: "figure", file: "Dots_2.png", alt: "Three dots.", number: "2" };
const ref = (f: FigureBlock): string => "![" + f.alt.replace(/[[\]\\$]/gu, " ").replace(/\s+/gu, " ").trim() + "](../media/" + f.file + ")";

const group = "For the following exercises, use the graph in Figure 1.\n" + ref(LINE);
const items = [
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "1", instruction: group, statement: "Read the slope of the line.", answer: "The slope is drawn.\n" + ref(DOTS), figures: [LINE, DOTS] }),
  item({ module: "m1", kind: "example", number: "1", label: "Example 1", title: "Reading a Picture", statement: "Count the dots. " + ref(DOTS) + " How many?", figures: [DOTS],
    answer: "Look at each dot in turn and count them one at a time from the left.\n" + ref(LINE) + "\nThere are three dots, one for each step of the count we made." }),
  item({ module: "m1", kind: "exercise", part: "section-exercises", number: "2", statement: "Use the graph shown below to read the slope." }),
];
const file = fileOf("Fixture Algebra", "precalculus", items);
const kinds = (bs: readonly Block[]): string[] => bs.map((b) => (b.kind === "figure" ? "figure:" + b.file : b.kind));

describe("an item's figures as blocks", () => {
  test("a figure line is a figure block where it stands, with the book's alt text, caption and number from the item", () => {
    expect(textBlocks("Count the dots. " + ref(DOTS) + " How many?", [DOTS])).toEqual([{ kind: "text", text: "Count the dots." }, DOTS, { kind: "text", text: "How many?" }]);
    expect(itemBlocks(items[0]!)).toEqual([{ kind: "text", text: "For the following exercises, use the graph in Figure 1." }, LINE, { kind: "text", text: "Exercise 1: Read the slope of the line." }]);
    // A line whose item does not name it keeps its own alt text.
    expect(textBlocks(ref(DOTS))).toEqual([{ kind: "figure", file: "Dots_2.png", alt: "Three dots." }]);
  });
  test("hints and the solution carry their figures; a step that is only a figure joins the step before it", () => {
    const w = itemWork(items[1]!)!;
    expect(w.hints.map(kinds)).toEqual([["text", "figure:Line_1.png"], ["text"]]);
    expect(kinds(w.solution)).toEqual(["text", "figure:Line_1.png", "text"]);
    expect(figureOnly(ref(LINE))).toBe(true);
    expect(workedSteps("A first step long enough to stand on its own as one hint here.\n" + ref(LINE))).toEqual(["A first step long enough to stand on its own as one hint here. " + ref(LINE)]);
    expect(kinds(itemWork(items[0]!)!.hints[0]!)).toEqual(["text", "figure:Dots_2.png"]);
  });
  test("needing the book's figure: a figure shown is needed; it is lacking only when its file is not here", () => {
    expect(items.map(needsFigure)).toEqual([true, true, true]);
    expect(lacksFigure(items[0]!, () => true)).toBe(false);
    expect(lacksFigure(items[0]!, (f) => f !== "Line_1.png")).toBe(true);
    // Named, with no picture to show: lacking whatever is here.
    expect(lacksFigure(items[2]!, () => true)).toBe(true);
    // A picture left as words (in a table's cell) is lacking even when every file is here.
    expect(lacksFigure({ ...items[0]!, statement: "| [image: a dot] | 1 |" }, () => true)).toBe(true);
  });
});

describe("the pass marks a figure as needed only when its file is not in the media folder", () => {
  const graph = (): ReturnType<typeof emptyGraph> => {
    const g = emptyGraph();
    g.sources = [alg];
    g.concepts = [concept("alg/slope", "Slope", "alg", "Chapter 1. Lines", "1.1 Slopes")];
    g.problems = [stub("alg/p1", "alg", "Exercise 1: Read a slope.", "Chapter 1. Lines", "1.1 Section Exercises", ["alg/slope"])];
    return g;
  };
  test("every file here: the figure blocks are posed and the mark goes", () => {
    const r = bookProblems(graph(), [{ source: alg, file }], { add: false, media: (s, f) => s === "alg" && ["Line_1.png", "Dots_2.png"].includes(f) });
    const p = r.graph.problems.find((x) => x.id === "alg/p1")!;
    expect(kinds(p.statement)).toEqual(["text", "figure:Line_1.png", "text"]);
    expect(p.item?.figure).toBeUndefined();
    expect(r.reports[0]!.pictured).toBe(1);
    expect(formatBookProblems(r.reports).some((l) => l.includes("Showing the book's figures: 1 (2 pictures, 0 not in the media folder). Needing the book's figure: 0."))).toBe(true);
  });
  test("a file not here: the blocks stay and the mark stays", () => {
    const r = bookProblems(graph(), [{ source: alg, file }], { add: false, media: () => false });
    const p = r.graph.problems.find((x) => x.id === "alg/p1")!;
    expect(kinds(p.statement)).toEqual(["text", "figure:Line_1.png", "text"]);
    expect(p.item?.figure).toBe(true);
    expect([r.reports[0]!.figures, r.reports[0]!.picturesMissing]).toEqual([1, 2]);
  });
});
