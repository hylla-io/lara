import { describe, expect, test } from "bun:test";
import { emptyGraph, type Problem, type Source } from "karta";
import { creditsOf, creditView, explainerCredits, quotedStatement, quotesRun, readCredits, replyCredits } from "./credit.ts";

const ox: Source = {
  id: "ox", title: "Made-up Precalculus", authors: ["Test Press"], licence: "cc-by-nc-sa", redistributable: true, publisher: "Test Press, a made-up house",
  licenceName: "Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International", licenceUrl: "https://creativecommons.org/licenses/by-nc-sa/4.0/",
  url: "https://example.org/books/precalc", changes: "Converted to text with LaTeX.",
};
const problem = (statement: Problem["statement"], redistributable = true): Problem => ({
  id: "ox/p1", statement, concepts: [], difficulty: 1, answer: { kind: "none" } as never, hints: [], span: { source: "ox" }, redistributable,
} as unknown as Problem);

describe("a book's credit for the page", () => {
  test("carries every recorded field, and null for what is not recorded", () => {
    expect(creditView(ox)).toEqual({
      book: "ox", title: "Made-up Precalculus", authors: ["Test Press"], publisher: "Test Press, a made-up house", licence: "cc-by-nc-sa",
      licenceName: ox.licenceName!, licenceUrl: ox.licenceUrl!, url: ox.url!, changes: "Converted to text with LaTeX.",
    });
    const unknown = creditView({ id: "u", title: "Some Notes", authors: ["A. Writer"], licence: "unknown", redistributable: false });
    expect(unknown).toMatchObject({ licence: "unknown", licenceName: null, licenceUrl: null, url: null, publisher: null, changes: null });
  });

  test("his own private book and Lära's own text ask for no credit", () => {
    for (const licence of ["owned-private", "apache-2.0"] as const) expect(creditView({ ...ox, licence, redistributable: false })).toBeNull();
    const g = emptyGraph();
    g.sources = [ox, { ...ox, id: "mine", licence: "owned-private", redistributable: false }];
    expect([...creditsOf(g).keys()]).toEqual(["ox"]);
  });
});

describe("a statement in the book's own words", () => {
  const words = { kind: "text" as const, text: "Find the domain of $f(x)=\\sqrt{x}$." };
  const attribution = { kind: "text" as const, text: "From Made-up Precalculus, section 1.1, Example 7: \u201cMade-up Precalculus\u201d by Test Press, https://example.org/books/precalc, licensed under CC BY-NC-SA 4.0." };

  test("loses its attribution block, and says where it is in the book", () => {
    expect(quotedStatement(problem([words, attribution]), ox)).toEqual({ statement: [words], where: "section 1.1, Example 7" });
  });

  test("posed from the book's item: its item says where, and the statement is whole", () => {
    const p = { ...problem([words]), item: { ref: "m1#e7", kind: "example" as const, label: "Example 7", where: "section 1.1" } };
    expect(quotedStatement(p, ox)).toEqual({ statement: [words], where: "section 1.1, Example 7" });
    expect(quotedStatement({ ...p, redistributable: false }, ox)).toBeNull();
  });

  test.each([
    ["a statement Lära wrote", problem([words, attribution], false)],
    ["one block alone", problem([attribution])],
    ["a last block that names no licence", problem([words, { kind: "text", text: "From Made-up Precalculus, section 1.1: see the figure." }])],
    ["another book's title", problem([words, { ...attribution, text: attribution.text.replace("From Made-up", "From Another") }])],
  ])("is left as it is for %s", (_, p) => {
    expect(quotedStatement(p, ox)).toBeNull();
  });
});

describe("a tutor's reply and an explainer carry their books' credit", () => {
  const g = emptyGraph();
  g.sources = [ox, { ...ox, id: "mine", title: "My Notes", licence: "owned-private", redistributable: false }];
  g.concepts = [{ id: "ox/limit", title: "Limit", kind: "definition", one_line: "Near a point.", short: "Near a point.", deep: [], spans: [{ source: "ox" }, { source: "mine" }], evidence: "source" }] as never;
  const statement = "A ball is thrown up at twelve metres a second from a roof; when does it land on the street?";
  g.problems = [problem([{ kind: "text", text: statement }], false)];
  const credit = creditView(ox)!;

  test("eight words in a row of a statement are a quotation; fewer, or other words, are not", () => {
    expect(quotesRun(statement, "You read: a ball is thrown up at twelve metres a second. Think of the height.")).toBe(true);
    expect(quotesRun(statement, "A ball is thrown up at twelve.")).toBe(false);
    expect(quotesRun(statement, "Think of the height as a function of time.")).toBe(false);
  });

  test.each([
    ["a pointer to the book", [{ kind: "section", source: "ox", chapter: "1" }], null, [credit]],
    ["a pointer to his own book", [{ kind: "section", source: "mine" }], null, []],
    ["a reply that quotes the problem", [{ kind: "text", text: "It says: a ball is thrown up at twelve metres a second from a roof." }], "ox/p1", [credit]],
    ["a reply in its own words", [{ kind: "hint", level: 1, text: "Write the height as a function of time." }], "ox/p1", []],
    ["two pointers to one book", [{ kind: "section", source: "ox" }, { kind: "section", source: "ox", section: "2" }], null, [credit]],
  ] as const)("%s", (_, blocks, problemId, want) => {
    expect(replyCredits(g, blocks as never, problemId)).toEqual(want as never);
  });

  test("an explainer: the books of its concepts and of its problem, each once, and read back from its file", () => {
    expect(explainerCredits(g, ["ox/limit", "nowhere"], "ox/p1")).toEqual([credit]);
    expect(explainerCredits(g, [], null)).toEqual([]);
    expect(readCredits(JSON.parse(JSON.stringify([credit, { book: 1 }, "x"])))).toEqual([credit]);
  });
});
