import { describe, expect, test } from "bun:test";
import { convertBook } from "./cnxml.ts";
import { fixtureBook } from "./openstax.test-support.ts";

const labels = (b: ReturnType<typeof fixtureBook>) => b.items.map((i) => (i.section ?? "c" + i.chapter) + " " + i.part + " " + i.label);

describe("convertBook, precalculus style: numbers again in each section", () => {
  const b = fixtureBook("algebra", "precalculus");
  test("chapters, modules and the licence from the collection", () => {
    expect(b.title).toBe("Fixture Algebra");
    expect(b.licence.url).toContain("by-nc-sa/4.0");
    expect(b.stats.chapters).toBe(2);
    expect(b.stats.modules).toBe(6);
    expect(b.stats.missing).toEqual([]);
  });
  test("every item with its number as printed; the corequisite section is left out", () => {
    expect(labels(b)).toEqual([
      "1.1 body Example 1", "1.1 body Try It #1", "1.1 body Example 2",
      "1.1 section-exercises 1", "1.1 section-exercises 2", "1.1 section-exercises 3", "1.1 section-exercises 4",
      "1.2 body Example 1", "1.2 body Try It #1", "1.2 section-exercises 1", "1.2 section-exercises 2",
      "1.2 review-exercises 1", "1.2 review-exercises 2", "1.2 practice-test 1",
      "2.1 body Example 1", "2.1 body Try It #1", "2.1 section-exercises 1", "2.1 section-exercises 2", "2.1 section-exercises 3",
    ]);
    expect(b.stats.otherEdition).toBe(1);
    expect(b.markdown).not.toContain("corequisite");
  });
  test("an exercise keeps the instruction before its group; a statement holds its LaTeX", () => {
    const x2 = b.items.find((i) => i.section === "1.1" && i.label === "2")!;
    expect(x2.instruction).toBe("For the following exercises, find the slope of the line through the points.");
    expect(x2.statement).toBe("$(1,1)$ and $(2,5)$");
    expect(b.items.find((i) => i.section === "1.1" && i.label === "1")!.instruction).toBeUndefined();
  });
  test("links name figures and tables by the book's numbers, an exercise's own table included", () => {
    expect(b.items.find((i) => i.label === "Try It #1" && i.section === "1.1")!.statement).toContain("the line in Figure 1 through");
    expect(b.items.find((i) => i.section === "1.1" && i.label === "4")!.statement).toContain("Use Table 1 to find the slope.");
    expect(b.items.find((i) => i.part === "review-exercises" && i.label === "2")!.statement).toContain("the line in Figure 1.");
  });
  test("titles, answers and the dollar sign of the text", () => {
    const e1 = b.items.find((i) => i.label === "Example 1" && i.section === "1.1")!;
    expect(e1.title).toBe("Finding the Slope of a Line");
    expect(e1.answer).toBe("The slope is $\\frac{4}{2}=2$.");
    expect(b.markdown).toContain("it costs \\$5 to learn");
  });
  test("Markdown: chapters, sections, exercise parts and the answer key", () => {
    for (const line of ["# Chapter 1. Lines", "## Introduction to Lines", "## 1.1 Slope", "### 1.1 Section Exercises", "#### Verbal", "### Chapter 1 Chapter Review Exercises", "### Chapter 1 Practice Test", "## Chapter 1 Answer Key", "# Chapter 2. Powers", "**Example 1** Finding the Slope of a Line", "**Try It #1** Find the slope", "2. $(1,1)$ and $(2,5)$", "- slope: the ratio of rise to run"])
      expect(b.markdown).toContain(line);
    expect(b.markdown.startsWith("Fixture")).toBe(true);
  });
  test("counts every formula, with nothing left unconverted", () => {
    expect(b.stats.maths).toBeGreaterThan(10);
    expect(b.stats.tally.elements.size + b.stats.tally.symbols.size + b.stats.unhandled.size).toBe(0);
  });
});

describe("convertBook, calculus style: chapter.n, exercises through the chapter", () => {
  const b = fixtureBook("calculus", "calculus");
  test("examples and checkpoints are chapter.n; exercises run on into the review", () => {
    expect(labels(b)).toEqual([
      "1.1 body Example 1.1", "1.1 body Checkpoint 1.1", "1.1 body Example 1.2", "1.1 section-exercises 1", "1.1 section-exercises 2",
      "1.2 body Example 1.3", "1.2 body Checkpoint 1.2", "1.2 section-exercises 3", "1.2 review-exercises 4",
    ]);
  });
  test("a checkpoint keeps its hint; a link to a numbered equation names it", () => {
    expect(b.items.find((i) => i.label === "Checkpoint 1.1")!.hint).toBe("Substitute.");
    expect(b.items.find((i) => i.label === "Example 1.2")!.statement).toBe("Use Equation 1.1 on a constant.");
    expect(b.items.find((i) => i.label === "1")!.statement).toBe("$\\lim_{x\\to 0}5$");
  });
});

describe("convertBook: a module the collection lists but the folder lacks", () => {
  test("is named in missing, and the rest converts", () => {
    const b = convertBook({ collection: '<collection><content><subcollection><title>A</title><content><module document="m1"/></content></subcollection></content></collection>', module: () => null, style: "calculus" });
    expect(b.stats.missing).toEqual(["m1"]);
    expect(b.markdown).toContain("# Chapter 1. A");
  });
});

describe("convertBook: footnotes, tables and where a group ends", () => {
  // An invented module: an instruction, two formula exercises, one with a sentence of its own, a footnote and a table.
  const module = `<document xmlns="http://cnx.rice.edu/cnxml"><title>Rates</title><content>
<section class="section-exercises"><title>Exercises</title>
<para>For the following exercises, graph each curve.</para>
<exercise id="e1"><problem><para><m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:mi>y</m:mi><m:mo>=</m:mo><m:mi>x</m:mi></m:math></para></problem></exercise>
<exercise id="e2"><problem><para><m:math xmlns:m="http://www.w3.org/1998/Math/MathML"><m:mi>y</m:mi><m:mo>=</m:mo><m:mn>2</m:mn></m:math></para></problem></exercise>
<exercise id="e3"><problem><para>[T] An invented kettle cools for ten minutes on a table.<footnote>Invented data, http://example.org/kettle</footnote> Read the rate from the table.</para>
<table><tgroup cols="2"><thead><row><entry>Minute</entry><entry>Heat</entry></row></thead><tbody><row><entry>1</entry><entry>90</entry></row></tbody></tgroup></table></problem></exercise>
</section></content></document>`;
  const b = convertBook({
    collection: '<collection><content><subcollection><title>Heat</title><content><module document="m9"/></content></subcollection></content></collection>',
    module: (id) => (id === "m9" ? module : null), style: "calculus",
  });
  const byId = new Map(b.items.map((i) => [i.id, i]));
  test("a footnote is no part of the statement", () => {
    expect(byId.get("e3")!.statement).not.toContain("example.org");
    expect(byId.get("e3")!.statement).toContain("on a table. Read the rate");
  });
  test("a table's rows follow its header and a rule row", () => {
    expect(byId.get("e3")!.statement.split("\n").slice(-3)).toEqual(["| Minute | Heat |", "| --- | --- |", "| 1 | 90 |"]);
  });
  test("the group's instruction stops at the exercise that brings its own setup", () => {
    expect(["e1", "e2", "e3"].map((id) => byId.get(id)!.instruction ?? null)).toEqual(["For the following exercises, graph each curve.", "For the following exercises, graph each curve.", null]);
  });
});
