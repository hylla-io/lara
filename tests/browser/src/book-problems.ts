/**
 * The books' problems posed from their own items (lara-bok book-problems.ts), as a learner meets them: a concept
 * lists the course's problems first, the workable before those that need the book's figure, and the book's items the
 * course never listed only on request, in a closed "More from your books" group; a problem posed from its item says
 * where it is once, checks an answer against the book's, and gives the book's worked steps as hints one at a time; a
 * problem that leans on a figure the course does not hold says so once. A formula answer has its box and is checked by
 * the math service (a small fake here, on its own loopback port, that compares the two texts as written): a wrong one is
 * "Not yet", the book's one is "Right", e typed as Euler's number. A problem that continues the exercise before keeps
 * that one closed above it, and the book's table is a table with headers that scrolls sideways on the phone. A row
 * is named by its label and its own words, never by its group's instruction. iPad and phone, light and dark. Invented
 * text in lara-server's made-up fixture book.
 */
import type { Browser, Page } from "playwright";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Graph, type Problem, toJson } from "../../../packages/karta/src/index.ts";
import { courseGraph, curriculum } from "../../../apps/lara-server/src/course-fixture.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { fillCourse } from "./course.ts";
import { freePort, launchServer, quietEnv } from "./server.ts";
import { tempDir } from "./test-tmp.ts";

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

const GROUP = "For the following exercises, differentiate each invented function and give the result in full.";
/** A formula answer, the exercise it continues closed above it, and the book's table in its statement. */
const FORMULA = posed("p/book-formula", "", {
  concepts: ["c/derivative"], span: { source: "calc", chapter: "1 Limits", section: "1.3 Derivatives" },
  statement: [
    { kind: "text", text: GROUP },
    { kind: "text", text: "Exercise 21: Differentiate $f$ from the exercise before, using the values below." },
    { kind: "table", header: ["$x$", "$f(x)$", "Slope seen near $x$", "Note on the invented curve", "Width"], rows: [["$0$", "$1$", "$1$", "flat on the left side", "wide"], ["$1$", "$e+1$", "$e+2$", "steep on the right side", "wider"]] },
  ],
  answer: { kind: "expr", value: "E**x + 2*x", check: { method: "symbolic-equal" } }, hints: [[{ kind: "text", text: "Differentiate each term on its own." }]], solution: [{ kind: "text", text: "$e^{x}+2x$" }],
  item: { ref: "m1#21", kind: "exercise", label: "Exercise 21", where: "section 1.3", context: { label: "Exercise 20", text: "An invented curve is given by $f(x)=e^{x}+x^{2}$." } },
});
/** Two rows the group's instruction would have named alike: each is named by its own words. */
const SIBLING = posed("p/book-sibling", "", {
  concepts: ["c/derivative"], span: { source: "calc", chapter: "1 Limits", section: "1.3 Derivatives" },
  statement: [{ kind: "text", text: GROUP }, { kind: "text", text: "Exercise 22: $g(x)=x^{3}$" }],
  item: { ref: "m1#22", kind: "exercise", label: "Exercise 22", where: "section 1.3" },
});

/**
 * A stand-in for the math service on its own loopback port: it asks the same secret, and /equal says two texts are
 * equal when they read the same with spaces gone, ^ as ** and a number before a name multiplied ("2x" is "2*x").
 */
function fakeMath(secret: string): { url: string; stop(): void } {
  const canon = (s: string): string => s.replace(/\s+/gu, "").replace(/\^/gu, "**").replace(/(\d)([A-Za-z(])/gu, "$1*$2");
  const server = Bun.serve({
    hostname: "127.0.0.1", port: freePort(),
    async fetch(req) {
      if (req.headers.get("x-fundera-secret") !== secret) return new Response("{}", { status: 401 });
      const path = new URL(req.url).pathname;
      if (path === "/health") return Response.json({ ok: true });
      if (path === "/equal" && req.method === "POST") {
        const { a, b } = (await req.json()) as { a: string; b: string };
        return Response.json({ verdict: canon(a) === canon(b) ? "equal" : "not-equal" });
      }
      return new Response("{}", { status: 404 });
    },
  });
  return { url: "http://127.0.0.1:" + server.port, stop: () => void server.stop(true) };
}

/** The course's lara-server with the fake math service as its math service. */
async function serverWithMath(): Promise<{ base: string; data: string; stop(): Promise<void> }> {
  // A secret made for this run only, never a real one.
  const secret = Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join("").padEnd(40, "x");
  const math = fakeMath(secret);
  const data = await tempDir("lara-course-data-");
  const env = quietEnv(process.env);
  for (const k of Object.keys(env)) if (k.startsWith("LARA_TUTOR")) delete env[k];
  const server = await launchServer(freePort(), data, { ...env, FUNDERA_URL: math.url, FUNDERA_SECRET: secret });
  return { base: server.base, data, stop: async () => (await server.stop(), math.stop()) };
}

async function fill(data: string): Promise<void> {
  await fillCourse(data);
  const g: Graph = courseGraph();
  g.problems = [FIGURED, ...g.problems, EXAMPLE, ...MORE, FORMULA, SIBLING];
  const cur = curriculum();
  cur.tracks[0]!.units[0]!.problems = ["p/book-figure", "p/limit-1", "p/book-example"];
  await writeFile(join(data, "course", "course-graph.json"), toJson(g));
  await writeFile(join(data, "course", "curriculum.json"), JSON.stringify(cur));
}

/** The closed groups of the concept page, by their summary's first words. */
const group = (page: Page, label: string) => page.locator("details.more", { has: page.locator("summary", { hasText: label }) });

export async function bookProblemSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await serverWithMath();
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

        await suite.step("book problems " + tag + ": a formula answer has its box; a wrong one is not yet, the book's one is right", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-formula");
          await page.locator(".problem-card", { hasText: "Exercise 21" }).waitFor();
          const input = page.getByRole("textbox", { name: "Your answer" });
          assert((await input.getAttribute("placeholder")) === "An expression", "the box is not an expression's");
          await input.fill("x^2");
          await page.getByRole("button", { name: "Check" }).click();
          await eventually("a wrong verdict", async () => (await page.locator(".verdict.bad", { hasText: "Not yet." }).count()) === 1);
          // e is Euler's number, as in the book's answer.
          await input.fill("e^x + 2x");
          await page.getByRole("button", { name: "Check" }).click();
          await eventually("a right verdict", async () => (await page.locator(".verdict.ok", { hasText: "Right." }).count()) === 1);
          noErrors(watch, "the formula answer");
        });

        await suite.step("book problems " + tag + ": the exercise it continues waits closed above it; the book's table is a table", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-formula");
          const context = page.locator(".problem-card details.context");
          await context.waitFor();
          assert((await context.getAttribute("open")) === null, "the exercise before is open at rest");
          assert((await context.locator("summary").innerText()).trim() === "Continues Exercise 20", "its row says " + (await context.locator("summary").innerText()));
          const row = await context.locator("summary").boundingBox();
          assert(row !== null && row.height >= 44, "its row is not a 44 px target");
          // The group's instruction is said once, above the problem's own words.
          const said = await page.locator(".problem-card .q").innerText();
          assert(said.split(GROUP).length === 2 && said.indexOf(GROUP) < said.indexOf("Exercise 21:"), "the group's instruction is not once, above: " + said.slice(0, 120));
          const table = page.locator(".problem-card .table-wrap");
          assert((await table.getAttribute("role")) === "region" && (await table.getAttribute("tabindex")) === "0", "the table's scrolling region cannot be reached");
          assert((await table.locator("th[scope=col]").count()) === 5, "the table has no column headers");
          assert((await table.locator("th .imath").count()) >= 2, "a header's formula is not drawn");
          assert((await page.locator(".problem-card").innerText()).includes("|") === false, "a table is drawn as pipes");
          if (name === "phone") {
            const wide = await table.evaluate((t) => t.scrollWidth > t.clientWidth);
            assert(wide, "the phone's table does not scroll in its own region");
            assert((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "the page scrolls sideways");
          }
          await shot("formula-closed");
          await context.locator("summary").focus();
          await page.keyboard.press("Enter");
          await eventually("the exercise before opens", async () => (await context.getAttribute("open")) !== null);
          assert((await context.locator(".body").innerText()).includes("An invented curve is given by"), "the exercise before is not shown");
          await shot("formula-open");
          noErrors(watch, "the continued exercise");
        });

        await suite.step("book problems " + tag + ": a row is named by its label and its own words, never its group's instruction", async () => {
          await page.goto(base + "/course.html#/concept/c%2Fderivative?view=learn");
          const own = group(page, "Problems from your books");
          await own.waitFor();
          await own.locator("summary").click();
          await eventually("the group opens", async () => (await own.getAttribute("open")) !== null);
          const rows = (await own.locator("a.row").allInnerTexts()).map((t) => t.replace(/\s+/gu, " ").trim());
          const book = rows.filter((t) => t.startsWith("Exercise 2"));
          assert(book.length === 2 && book.some((t) => t.startsWith("Exercise 21: Differentiate")) && book.some((t) => t.startsWith("Exercise 22:")), "the rows are " + rows.join(" | "));
          assert(rows.every((t) => !t.includes("For the following exercises")), "a row is named by the group's instruction: " + rows.join(" | "));
          noErrors(watch, "the rows' names");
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
