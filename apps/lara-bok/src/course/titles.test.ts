import { describe, expect, test } from "bun:test";
import { emptyGraph, type Graph } from "karta";
import { memoryStore } from "../state.ts";
import { tidyFromLogs } from "./course.ts";
import { answersOfCallLog, mathText, notesNames, numberedLabel, tidyConcepts } from "./titles.ts";

const concept = (id: string, title: string, one_line = "A gist.", extra: Record<string, unknown> = {}) => ({
  id, title, kind: "theorem" as const, one_line, short: "", deep: [], spans: [{ source: id.split("/")[0]!, chapter: "Chapter 1. One" }], evidence: "source" as const, ...extra,
});

describe("numbered titles", () => {
  test("a title that is only a label and a number is read; any other title is not", () => {
    const cases: Array<[string, ReturnType<typeof numberedLabel>]> = [
      ["Theorem 6.4", { label: "theorem", number: "6.4" }],
      ["Proposition 3.2.13", { label: "proposition", number: "3.2.13" }],
      ["Example 3.2.1", { label: "example", number: "3.2.1" }],
      ["fact 1.1", { label: "fact", number: "1.1" }],
      ["Mean value theorem", null],
      ["Theorem 6.4 (Rolle)", null],
      ["Example of a group", null],
    ];
    for (const [title, want] of cases) expect([title, numberedLabel(title)]).toEqual([title, want]);
  });

  test("the notes name a result in three forms; a page, a quote or another label is never a name", () => {
    const notes = [
      "| Cartesian product (Def. 1.2) | “A × B = …” | ordered pair | §1.2, p. 8 |",
      "- **Theorem 6.4** (Mean value theorem): if f is continuous …",
      "- **Domain, codomain, range** — Definition 12.2: “For a function …”",
      "| Theorem 8.2 | “If A = …” | Needs: Theorem 8.1 | p. 160 |",
      "See (Thm. 9.9) and §1.1 (Def. 1.1) and “quoted” (Prop. 2.1)",
      "Rolle's theorem (Thm. 6.3) is a case; Rolle's theorem (Theorem 6.3) again; Rolle (Thm 6.3)",
      // Cut from the middle of a sentence, or mathematics, or too long: never a name.
      "- ℤ[x] is a UFD (Example 18.2.2) and the closure of ℤ under +, −, · (Fact 4.1)",
      "| A name that has far too many words in it (Theorem 2.9) |",
    ].join("\n");
    const names = notesNames(notes);
    expect(Object.fromEntries(names)).toEqual({
      "definition 1.2": "Cartesian product",
      "theorem 6.4": "Mean value theorem",
      "definition 12.2": "Domain, codomain, range",
      // Named twice the same way, once another: the most given name wins.
      "theorem 6.3": "Rolle's theorem",
    });
    expect(names.has("theorem 8.2")).toBe(false);
    expect([names.has("example 18.2.2"), names.has("fact 4.1"), names.has("theorem 2.9")]).toEqual([false, false, false]);
    expect(names.has("theorem 9.9")).toBe(false);
  });

  test("a numbered concept takes its name from its book's notes and keeps the label; without a name it is marked numbered; a taken name is an alias", () => {
    const g: Graph = {
      ...emptyGraph(),
      sources: [{ id: "b", title: "A Book", authors: ["T"], licence: "public-domain", redistributable: true }],
      concepts: [concept("b/thm-6-4", "Theorem 6.4"), concept("b/thm-8-2", "Theorem 8.2"), concept("b/def-1-2", "Definition 1.2"), concept("b/cartesian", "Cartesian product"), concept("b/ok", "Group")],
    };
    const notes = new Map([["b", "- **Theorem 6.4** (Mean value theorem)\n| Cartesian product (Def. 1.2) | x |"]]);
    const t = tidyConcepts(g, notes);
    const by = new Map(t.graph.concepts.map((c) => [c.id, c]));
    expect(by.get("b/thm-6-4")).toMatchObject({ title: "Mean value theorem", label: "Theorem 6.4", aliases: ["Theorem 6.4"] });
    expect(by.get("b/thm-6-4")?.numbered).toBeUndefined();
    expect(by.get("b/thm-8-2")).toMatchObject({ title: "Theorem 8.2", label: "Theorem 8.2", numbered: true });
    expect(by.get("b/def-1-2")).toMatchObject({ title: "Definition 1.2", numbered: true, aliases: ["Cartesian product"] });
    expect(by.get("b/ok")).toEqual(g.concepts[4]!);
    expect(t.titles.map((x) => [x.id, x.how])).toEqual([["b/thm-6-4", "named"], ["b/thm-8-2", "numbered"], ["b/def-1-2", "numbered-name-taken"]]);
    // Run again on its own output: nothing changes, so a stopped run that starts again does the same.
    const again = tidyConcepts(t.graph, notes);
    expect(again.graph).toEqual(t.graph);
    expect([again.titles, again.math]).toEqual([[], []]);
  });

  test("a gist that wrapping would push past karta's 90 characters is left as it was", () => {
    const long = "x_tr " + "w".repeat(84);
    const g: Graph = { ...emptyGraph(), sources: [{ id: "b", title: "A Book", authors: ["T"], licence: "public-domain", redistributable: true }], concepts: [concept("b/a", "Group", long)] };
    expect(tidyConcepts(g, new Map()).graph.concepts[0]!.one_line).toBe(long);
  });

  test("the run reads each book's notes from its Savant call log in the course folder", async () => {
    const store = memoryStore();
    await store.write("course/jobs/b/savant-calls.jsonl", '{"type":"intent","id":"a"}\n{"type":"outcome","id":"a","text":"- **Theorem 6.4** (Mean value theorem)"}\n');
    const g: Graph = { ...emptyGraph(), sources: [{ id: "b", title: "A Book", authors: ["T"], licence: "public-domain", redistributable: true }], concepts: [concept("b/t", "Theorem 6.4")] };
    expect((await tidyFromLogs(store, "course", g)).graph.concepts[0]!.title).toBe("Mean value theorem");
  });

  test("the notes are the answers of a call log; a torn last line is skipped", () => {
    const log = ['{"type":"intent","id":"a"}', '{"type":"outcome","id":"a","text":"first"}', '{"type":"outcome","id":"b","text":"second"}', '{"type":"outc'].join("\n");
    expect(answersOfCallLog(log)).toBe("first\nsecond");
    expect(answersOfCallLog(null)).toBe("");
  });
});

describe("mathematics as LaTeX between $ signs", () => {
  test("bare markup is wrapped, \\( \\) becomes $ $, and words and Unicode stay", () => {
    const cases: Array<[string, string]> = [
      ["x_tr=x_c that dies out when c>0", "$x_{tr}=x_c$ that dies out when $c>0$"],
      ["The roots of \\(x^2+1\\) are complex.", "The roots of $x^2+1$ are complex."],
      ["Already $a_n \\to 0$ here.", "Already $a_n \\to 0$ here."],
      ["∅ ⊆ B for every set B.", "∅ ⊆ B for every set B."],
      ["|A × B| = |A|·|B| for finite A and B.", "|A × B| = |A|·|B| for finite A and B."],
      ["A collection of things, taken as a basic idea.", "A collection of things, taken as a basic idea."],
      ["Uses \\alpha + \\beta.", "Uses $\\alpha + \\beta$."],
      ["e^x grows.", "$e^x$ grows."],
    ];
    for (const [given, want] of cases) expect(mathText(given)).toBe(want);
    for (const [, want] of cases) expect(mathText(want)).toBe(want);
  });

  // The audit's class "cut mid-parenthesis": a run takes in the words that close or open its brackets.
  test.each([
    ["Count with C(n, k)=n!/(k!(n−k)!) ways.", "Count with $C(n, k)=n!/(k!(n−k)!)$ ways."],
    ["So e^(ln x) is x again.", "So $e^(ln x)$ is x again."],
    ["Here f(a, b)=a+b adds.", "Here $f(a, b)=a+b$ adds."],
    // Too far to balance: the run stays as found, never swallowing the sentence.
    ["It (as we saw in the first part of the long chapter before this one) gives y)=2.", "It (as we saw in the first part of the long chapter before this one) gives $y)=2$."],
    // Brackets already whole stay whole, and a bracket of the words around is not taken in.
    ["(See x_1=2.)", "(See $x_1=2$.)"],
  ])("%s", (given, want) => {
    expect(mathText(given)).toBe(want);
    expect(mathText(want)).toBe(want);
  });
});
