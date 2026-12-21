import { describe, expect, test } from "bun:test";
import { convertBook, figureFiles, figureRef, FIGURE_REF, withoutFigureRefs } from "./cnxml.ts";

// Invented modules: no book's words or pictures. Media names follow the books' own form ("../../media/<file>").
const M = 'xmlns="http://cnx.rice.edu/cnxml" xmlns:m="http://www.w3.org/1998/Math/MathML"';
const media = (id: string, file: string, alt: string): string => '<media id="' + id + '" alt="' + alt + '"><image mime-type="image/png" src="../../media/' + file + '"/></media>';
const section = `<document ${M}><title>Slope</title><content>
<para id="p1">A line rises. <link target-id="fig-line"/> shows one.</para>
<figure id="fig-line">${media("md1", "Line_1.png", "A rising line through the origin.")}<caption>The line <m:math><m:mi>y</m:mi><m:mo>=</m:mo><m:mn>2</m:mn><m:mi>x</m:mi></m:math>.</caption></figure>
<example id="ex1"><title>Reading a Slope</title><exercise id="ex1-x"><problem><para>Read the slope of the line below.</para>
<figure id="fig-ex">${media("md2", "Line_2.png", "A line [steep] costs $5.")}</figure></problem>
<solution><para>The slope is 2.</para></solution></exercise></example>
<section class="section-exercises"><title>Section Exercises</title>
<para id="ins">For the following exercises, use the graph in <link target-id="fig-line"/>.</para>
<figure id="fig-group">${media("md3", "Group_3.png", "Two lines that cross.")}</figure>
<exercise id="e1"><problem><para>Read the slope.</para></problem></exercise>
<exercise id="e2"><problem><para>Use Figure 1 to read where the line meets the axis, and say why it meets it there.</para></problem></exercise>
<exercise id="e3"><problem><para>Match each picture to its slope.</para>
<table><tgroup cols="2"><tbody><row><entry>${media("md4", "Cell_4.png", "A flat line.")}</entry><entry>0</entry></row></tbody></tgroup></table></problem></exercise>
<exercise id="e4"><problem><para>Look at this. ${media("md5", "not a name.svg", "A drawing.")}</para></problem>
<solution><para>See the answer. <figure id="fig-ans">${media("md6", "Answer_6.jpg", "The answer drawn.")}</figure></para></solution></exercise>
</section></content></document>`;
const collection = (modules: string[]): string => '<collection><content><subcollection><title>Lines</title><content>' + modules.map((m) => '<module document="' + m + '"/>').join("") + "</content></subcollection></content></collection>";

describe("convertBook keeps the book's figures as pictures", () => {
  const b = convertBook({ collection: collection(["m1"]), module: (id) => (id === "m1" ? section : null), style: "precalculus" });
  const byId = new Map(b.items.map((i) => [i.id, i]));
  test("a figure inside an example is a line of its own where it stands, and the item names it with the book's alt text", () => {
    const ex = byId.get("ex1")!;
    expect(ex.statement.split("\n")).toEqual(["Read the slope of the line below.", "![A line steep costs 5.](../media/Line_2.png)"]);
    expect(ex.figures).toEqual([{ kind: "figure", file: "Line_2.png", alt: "A line [steep] costs $5.", number: "2" }]);
  });
  test("a group's instruction brings the figure its words name (a link) and the figure printed under it, each once", () => {
    const e1 = byId.get("e1")!;
    expect(e1.instruction).toBe("For the following exercises, use the graph in Figure 1.\n![A rising line through the origin.](../media/Line_1.png)\n![Two lines that cross.](../media/Group_3.png)");
    expect(e1.figures!.map((f) => [f.file, f.number ?? null, f.caption ?? null])).toEqual([["Line_1.png", "1", "The line $y=2x$."], ["Group_3.png", "3", null]]);
  });
  test('"Figure 1" named in an exercise\'s words resolves to the figure in the section\'s text', () => {
    const e2 = byId.get("e2")!;
    expect(e2.statement.split("\n").at(-1)).toBe("![A rising line through the origin.](../media/Line_1.png)");
    expect(e2.figures!.map((f) => f.file)).toEqual(["Line_1.png", "Group_3.png"].filter((f) => figureFiles(e2.statement + e2.instruction).includes(f)));
  });
  test("a picture in a table's cell, or with no file that reads, stays words", () => {
    expect(byId.get("e3")!.statement).toContain("| [image: A flat line.] | 0 |");
    expect(byId.get("e4")!.statement).toBe("Look at this.\n[image: A drawing.]");
    // ex1, e1, e2 and e4; e3 brings its own setup, so its group's instruction (and figures) end before it.
    expect(b.stats.figures).toEqual({ files: 4, items: 4, words: 2 });
    expect(byId.get("e3")!.figures).toBeUndefined();
  });
  test("a solution's figure is in its answer", () => {
    expect(figureFiles(byId.get("e4")!.answer!)).toEqual(["Answer_6.jpg"]);
    expect(byId.get("e4")!.figures!.map((f) => f.file)).toEqual(["Answer_6.jpg"]);
  });
  test("the Markdown holds each figure as an image with its number and caption under it", () => {
    expect(b.markdown).toContain("![A rising line through the origin.](../media/Line_1.png)\n*Figure 1.* The line $y=2x$.");
    expect(b.markdown).toContain("![Two lines that cross.](../media/Group_3.png)\n*Figure 3.*");
  });
});

describe("convertBook, calculus style: a figure named by its chapter number from another section", () => {
  const m1 = `<document ${M}><title>One</title><content><para>Text.</para><figure id="f1">${media("a", "Calc_1_1.jpg", "A curve.")}</figure></content></document>`;
  const m2 = `<document ${M}><title>Two</title><content><section class="section-exercises"><title>Exercises</title>
<exercise id="x1"><problem><para>Estimate the area under the curve in Figure 1.1.</para></problem></exercise></section></content></document>`;
  const b = convertBook({ collection: collection(["m1", "m2"]), module: (id) => (id === "m1" ? m1 : id === "m2" ? m2 : null), style: "calculus" });
  test("resolves through the chapter", () => {
    const x1 = b.items.find((i) => i.id === "x1")!;
    expect(x1.statement).toBe("Estimate the area under the curve in Figure 1.1.\n![A curve.](../media/Calc_1_1.jpg)");
    expect(x1.figures).toEqual([{ kind: "figure", file: "Calc_1_1.jpg", alt: "A curve.", number: "1.1" }]);
  });
});

describe("figure lines", () => {
  test("the alt text loses what would break the line or be read as a formula; the file is found again", () => {
    const line = figureRef({ file: "A_1.png", alt: "f(x) = $x$ \\ [a] b" });
    expect(line).toBe("![f(x) = x a b](../media/A_1.png)");
    expect(figureFiles("Words " + line + " more")).toEqual(["A_1.png"]);
    expect(withoutFigureRefs("a " + line + " b")).toBe("a   b");
    // A line naming a folder, or not the media folder, is no figure.
    expect([..."x ![a](../media/../etc.png) ![b](media/B.png)".matchAll(FIGURE_REF)]).toEqual([]);
  });
});
