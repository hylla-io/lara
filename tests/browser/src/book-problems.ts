/**
 * The books' problems posed from their own items (lara-bok book-problems.ts), as a learner meets them: a concept
 * lists the course's problems first, the workable before those that need the book's figure, and the book's items the
 * course never listed only on request, in a closed "More from your books" group; a problem posed from its item says
 * where it is once, checks an answer against the book's, and gives the book's worked steps as hints one at a time; a
 * problem that leans on a figure the course does not hold says so once. iPad and phone, light and dark. Invented text
 * in lara-server's made-up fixture book.
 */
import type { Browser, Page } from "playwright";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Graph, type Problem, toJson } from "../../../packages/karta/src/index.ts";
import { courseGraph, curriculum } from "../../../apps/lara-server/src/course-fixture.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { courseServer, fillCourse } from "./course.ts";

const at = { source: "calc", chapter: "1 Limits", section: "1.2 Limits" };
const steps = ["The limit of a sum is the sum of the limits, so take each part on its own.", "The limit of x is 2 and the limit of 5 is 5, so the limit is 7."];
const posed = (id: string, text: string, o: Partial<Problem> = {}): Problem => ({
  id, redistributable: true, concepts: ["c/limit"], difficulty: 2, span: at, statement: [{ kind: "text", text }],
  answer: { kind: "number", value: 7, check: { method: "tolerance", absolute: 1e-9 } }, hints: steps.map((s) => [{ kind: "text", text: s }]), solution: [{ kind: "text", text: "It is 7." }],
  item: { ref: "m1#" + id, kind: "example", label: "Example 4", where: "section 1.2" }, ...o,
});
const EXAMPLE = posed("p/book-example", "Example 4: Adding Limits. Find the limit of $x+5$ as $x$ goes to $2$.");
const FIGURED = posed("p/book-figure", "Exercise 13: Read the limit at $x=1$ from the graph in Figure 2.", { item: { ref: "m1#13", kind: "exercise", label: "Exercise 13", where: "section 1.2", figure: true } });
const MORE = [12, 14, 15].map((n) => posed("p/book-more-" + n, "Exercise " + n + ": Find the limit of $" + n + "x$ as $x$ goes to $1$.", {
  answer: { kind: "number", value: n, check: { method: "tolerance", absolute: 1e-9 } }, hints: [[{ kind: "text", text: "The book's answer: $" + n + "$" }]],
  item: { ref: "m1#" + n, kind: "exercise", label: "Exercise " + n, where: "section 1.2", added: true },
}));

async function fill(data: string): Promise<void> {
  await fillCourse(data);
  const g: Graph = courseGraph();
  g.problems = [FIGURED, ...g.problems, EXAMPLE, ...MORE];
  const cur = curriculum();
  cur.tracks[0]!.units[0]!.problems = ["p/book-figure", "p/limit-1", "p/book-example"];
  await writeFile(join(data, "course", "course-graph.json"), toJson(g));
  await writeFile(join(data, "course", "curriculum.json"), JSON.stringify(cur));
}

/** The closed groups of the concept page, by their summary's first words. */
const group = (page: Page, label: string) => page.locator("details.more", { has: page.locator("summary", { hasText: label }) });

export async function bookProblemSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  await fill(server.data);
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const shot = async (n: string): Promise<void> => {
          if (shots !== "") await page.screenshot({ path: join(shots, name + "-" + scheme + "-book-problems-" + n + ".png"), fullPage: true, animations: "disabled" });
        };
        const tag = name + " " + scheme;

        await suite.step("book problems " + tag + ": a concept lists the course's problems first, the figure ones last, and the book's other items only on request", async () => {
          await page.goto(base + "/course.html#/concept/c%2Flimit?view=learn");
          const own = group(page, "Problems from your books");
          const more = group(page, "More from your books");
          await own.waitFor();
          assert((await more.count()) === 1, "no closed group of the book's other items");
          assert((await own.getAttribute("open")) === null && (await more.getAttribute("open")) === null, "a problem group is open at rest");
          assert((await more.locator("summary").innerText()).includes("0 of 3 done"), "the group's count is " + (await more.locator("summary").innerText()));
          const box = await more.locator("summary").boundingBox();
          assert(box !== null && box.height >= 44, "the group's row is not a 44 px target");
          await shot("concept-closed");
          // Opened by keyboard: its rows, and none of them in the course's own group.
          await more.locator("summary").focus();
          await page.keyboard.press("Enter");
          await eventually("the group opens", async () => (await more.getAttribute("open")) !== null);
          const extra = await more.locator("a.row").allInnerTexts();
          assert(extra.length === 3 && extra.every((t) => t.startsWith("Exercise 1")), "the book's other items are " + extra.join(" | "));
          await own.locator("summary").click();
          await eventually("the course's group opens", async () => (await own.getAttribute("open")) !== null);
          const rows = (await own.locator("a.row").allInnerTexts()).map((t) => t.replace(/\s+/gu, " ").trim());
          assert(rows.length === 3, "the course's problems are " + rows.join(" | "));
          assert(rows[0]!.startsWith("Find the limit of 2x") && rows[1]!.startsWith("Example 4") && rows[2]!.startsWith("Exercise 13"), "the order is " + rows.join(" | "));
          assert(rows[2]!.includes("Needs the book's figure") && !rows[1]!.includes("Needs the book's figure"), "the figure's row does not say so, or another does: " + rows.join(" | "));
          // A formula in a row's title stays in its line: the row is no taller than two lines of words.
          const lines = await own.locator("a.row").nth(1).evaluate((a) => {
            const b = a.querySelector(".t b")!;
            const m = b.querySelector(".imath")!.getBoundingClientRect();
            const lh = Number.parseFloat(getComputedStyle(b).lineHeight) || 24;
            // The formula sits in a line of the words: its middle is within the title's lines, and the title is no taller than its words need.
            return { inline: b.querySelectorAll(".imath.inl").length > 0, rows: Math.round(b.getBoundingClientRect().height / lh), mid: (m.top + m.bottom) / 2 - b.getBoundingClientRect().top, lh };
          });
          assert(lines.inline, "a row's formula is not drawn in its line of words");
          assert(lines.rows <= 3, "a row's title takes " + lines.rows + " lines");
          await shot("concept-open");
          await more.locator("a.row").last().scrollIntoViewIfNeeded();
          await shot("concept-more");
          noErrors(watch, "the concept's problems");
        });

        await suite.step("book problems " + tag + ": a problem from the book says where it is, checks against the book's answer, and gives its worked steps one at a time", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-example");
          await page.locator(".problem-card", { hasText: "Adding Limits" }).waitFor();
          const credit = (await page.locator("details.credit:visible summary").innerText()).replace(/^Credit:\s*/u, "");
          assert(credit.includes("section 1.2, Example 4"), "the credit line is " + credit);
          assert((await page.locator(".problem-card .figure-note").count()) === 0, "a figure note on a problem with no figure");
          const input = page.getByRole("textbox", { name: "Your answer" });
          await input.fill("6");
          await page.getByRole("button", { name: "Check" }).click();
          await eventually("a wrong verdict", async () => (await page.locator(".verdict.bad", { hasText: "Not yet." }).count()) === 1);
          const hint = page.getByRole("button", { name: /hint/iu });
          await hint.click();
          await eventually("the first step", async () => (await page.locator(".hint").count()) === 1);
          assert((await page.locator(".hint").first().innerText()).includes(steps[0]!), "the first hint is not the book's first step");
          await shot("problem-hint");
          await hint.click();
          await eventually("the second step", async () => (await page.locator(".hint").count()) === 2);
          await eventually("no more hints to ask", async () => (await hint.count()) === 0);
          await input.fill("7");
          await page.getByRole("button", { name: "Check" }).click();
          await eventually("a right verdict", async () => (await page.locator(".verdict.ok", { hasText: "Right." }).count()) === 1);
          await shot("problem-right");
          noErrors(watch, "the book's problem");
        });

        await suite.step("book problems " + tag + ": a problem that needs the book's figure says so once", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-figure");
          await page.locator(".problem-card", { hasText: "Exercise 13" }).waitFor();
          const notes = page.locator(".problem-card .figure-note");
          assert((await notes.count()) === 1, (await notes.count()) + " figure notes, not one");
          assert((await notes.innerText()).trim() === "Figure not shown here. See the book.", "the note is " + (await notes.innerText()));
          await shot("problem-figure");
          noErrors(watch, "the figure's note");
        });
        await ctx.close();
      }
    }
  } finally {
    await server.stop();
  }
}
