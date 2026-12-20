/**
 * Problem sets in the course, on their own lara-server with a made-up course: a book, a made-up
 * olympiad whose text may not be copied (read from the set file on this Mac at view time) and a
 * made-up public-domain puzzle book. The Olympiad track starts high (one closed row a contest), a
 * contest-year unit opens, a problem shows its statement and "From your own copy"; a missing
 * file says where the text is; a concept lists a puzzle and an olympiad problem as short closed
 * groups; the daily puzzle shows its statement. At 1180x820 and 390x844, console clean, nothing
 * sideways. Run alone: bun src/problem-sets.ts [--shots <folder>].
 */
import { shotsDir } from "./test-tmp.ts";
import { mkdir, rename, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { courseFiles, parseProblemSet, type ProblemSet, setProblem, setUnits } from "../../../apps/lara-bok/src/index.ts";
import { courseGraph, curriculum } from "../../../apps/lara-server/src/course-fixture.ts";
import { courseServer } from "./course.ts";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";

/** Every word of these sets is made up for this test. */
const OLYMP = [
  "# Practice Olympiad", "", "## 2001", "", "Problem 1", "", "Show that the square of an odd integer leaves remainder one on division by eight.", "",
  "Problem 2", "", "Find every prime p for which p squared plus two is also prime.", "", "## 2002", "", "Problem 1", "", "A frog jumps along a row of lily pads, one or two at a time. In how many ways can it cross ten pads?", "",
  // A year whose copy is whole: a statement with cases set as old contest sources set them, and one that lost its exponents.
  "## 2003", "", "Problem 1", "", "Find every $g$ with", "", "\\[ g(t) = \\begin{cases} 0 & \\mbox{when $t<-3$} \\\\ t+3 & \\mbox{when $t \\geq -3$.} \\end{cases} \\]", "",
  "Problem 2", "", "Show that the numbers 12 , 22 , 32 , . . . , 502 can be split into two groups with equal sums.", "",
].join("\n");
const PUZZLES = [
  "# Pocket Puzzles", "", "1.--THE TWO CLOCKS.", "", "Two clocks start together at noon. One gains a minute an hour. When do they next agree?", "",
  "2.--A QUEER COIN.", "", "A coin is tossed until it shows heads twice in a row. How many tosses should you expect?", "",
].join("\n");
const OLYMP_FILE = "../sets/practice-olympiad.md";
const PUZZLE_FILE = "../sets/pocket-puzzles.md";

/** The course folder's files and the set files, by path under the data folder. */
export function problemSetFiles(): Map<string, string> {
  const base = courseGraph();
  const olymp: ProblemSet = {
    source: { id: "practice-olympiad", title: "Practice Olympiad problems", authors: ["Test Fixture"], licence: "unknown", redistributable: false },
    collection: "Practice Olympiad", kind: "olympiad", link: "https://example.org/practice-olympiad", file: OLYMP_FILE, items: parseProblemSet(OLYMP),
  };
  const puzzles: ProblemSet = {
    source: { id: "pocket-puzzles", title: "Pocket Puzzles", authors: ["Test Fixture"], licence: "public-domain", redistributable: true },
    collection: "Pocket Puzzles", kind: "puzzle", link: "https://example.org/pocket-puzzles", file: PUZZLE_FILE, items: parseProblemSet(PUZZLES),
  };
  const o = [setProblem(olymp, olymp.items[0]!, [], 3), setProblem(olymp, olymp.items[1]!, ["c/limit"], 3), setProblem(olymp, olymp.items[2]!, ["c/function"], 3), setProblem(olymp, olymp.items[3]!, [], 3), setProblem(olymp, olymp.items[4]!, [], 3)];
  const z = [setProblem(puzzles, puzzles.items[0]!, ["c/limit"], 2), setProblem(puzzles, puzzles.items[1]!, [], 3)];
  const graph: Graph = { ...base, sources: [...base.sources, olymp.source, puzzles.source], problems: [...base.problems, ...o, ...z] };
  const fun = (id: string, name: string, kind: "olympiad" | "puzzle", ps: Graph["problems"]) => ({
    id, group: "fun", name, placement: [], empty: false,
    units: setUnits(graph, ps, kind).map((u, n) => ({ id: "unit/" + id + "/" + (n + 1), title: u.title, concepts: [], readings: [], problems: u.problems, reviews: [], needsFrom: [], group: u.group, ties: u.ties })),
  });
  const plan = curriculum();
  plan.tracks = [...plan.tracks.filter((t: { group: string }) => t.group !== "fun"), fun("puzzles", "Puzzles", "puzzle", z), fun("olympiad", "Olympiad problems", "olympiad", o)];
  const entry = (s: ProblemSet) => ({ file: s.file, format: "markdown", source: s.source, collection: s.collection, kind: s.kind, link: s.link });
  const games = {
    format: "lara-bok-games", version: 1,
    games: [
      { form: "daily-puzzle", id: "game/daily/1", day: 1, problem: z[0]!.id, check: "rule" },
      { form: "olympiad-of-the-week", id: "game/olympiad/1", week: 1, problem: o[1]!.id, hints: ["Think small.", "Try p equal to three.", "Look at remainders on division by three."], check: "person" },
    ],
  };
  return new Map([
    ["course/course.json", JSON.stringify({ format: "lara-bok-course", version: 1, books: [{ file: "calc.md", source: base.sources[0] }], problemSets: [entry(olymp), entry(puzzles)] })],
    ["course/books/calc.json", "{}"],
    ["course/course-graph.json", toJson(graph)],
    ["course/curriculum.json", JSON.stringify(plan)],
    ["course/" + courseFiles("").games, JSON.stringify(games)],
    ["sets/practice-olympiad.md", OLYMP],
    ["sets/pocket-puzzles.md", PUZZLES],
  ]);
}

type Graph = ReturnType<typeof courseGraph>;
const toJson = (g: Graph): string => JSON.stringify(g, null, 2) + "\n";
const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

export async function problemSetSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  try {
    for (const [name, text] of problemSetFiles()) {
      const path = join(server.data, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
    // The graph the server holds never carries the olympiad's text.
    assert(!problemSetFiles().get("course/course-graph.json")!.includes("p squared plus two"), "the fixture graph holds protected text");
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = async (n: string, fullPage = true): Promise<void> => {
        await page.screenshot({ path: join(shots, name + "-sets-" + n + ".png"), fullPage, animations: "disabled" });
        assert((await sideways(page)) === 0, n + ": the page scrolls sideways at " + name + " size");
      };

      await suite.step("problem sets " + name + ": the Olympiad track starts high, a contest-year unit opens, a problem shows its statement from his own copy", async () => {
        await page.goto(base + "/course.html#/track/olympiad");
        await page.locator("h1", { hasText: "Olympiad problems" }).waitFor();
        const groups = page.locator(".units > details.unit-group");
        assert((await groups.count()) === 1, "the track shows " + (await groups.count()) + " contest rows");
        assert((await page.locator(".units details[open]").count()) === 0, "a row is open before it is asked for");
        await page.locator(".units > details.unit-group > summary", { hasText: "Practice Olympiad" }).waitFor();
        await page.locator(".units > details.unit-group > summary .muted", { hasText: "3 units" }).waitFor();
        await shot("olympiad-track");
        await groups.first().locator(":scope > summary").click();
        const year = page.locator(".unit-group details > summary", { hasText: "Practice Olympiad 2001" });
        await year.click();
        const rows = page.locator(".unit-group details[open] .rows .row b");
        await eventually("the year's two problems", async () => (await rows.count()) === 2);
        const titles = await rows.allInnerTexts();
        // A row says only what its unit does not.
        assert(titles.join(" | ") === "Problem 1 | Problem 2", "the rows are " + titles.join(" | "));
        await page.locator(".unit-group details[open] .chips .chip", { hasText: "Limit" }).waitFor();
        await shot("olympiad-unit", false);
        await page.locator(".unit-group details[open] .rows a", { hasText: "Problem 2" }).click();
        await page.locator(".problem-card .q p", { hasText: "Find every prime p for which p squared plus two is also prime." }).waitFor();
        await page.locator(".problem-card .set-from", { hasText: "From your own copy of Practice Olympiad problems" }).waitFor();
        assert((await page.locator(".problem-card .set-from a").getAttribute("href")) === "https://example.org/practice-olympiad", "the source's link is missing");
        assert(!(await page.locator("main").innerText()).includes("not stored"), "the page still speaks of storage");
        await shot("olympiad-problem");
        noErrors(watch, "the olympiad track");
      });

      await suite.step("problem sets " + name + ": a year missing problems says so once; a damaged statement says so under it; the title is said once; the trail is the contest", async () => {
        await page.goto("about:blank");
        await page.goto(base + "/course.html#/track/olympiad");
        await page.locator(".units > details.unit-group > summary", { hasText: "Practice Olympiad" }).click();
        await page.locator(".unit-group details > summary", { hasText: "Practice Olympiad 2002" }).click();
        await page.locator(".unit-group details[open] .copy-note", { hasText: "1 of 2 problems are in your copy." }).waitFor();
        // A contest year's own address names it in the trail by its title, as its row does.
        const yearAt = await page.locator(".unit-group details[open]").last().getAttribute("data-unit");
        await page.goto(base + "/course.html#/track/olympiad/" + yearAt);
        await page.locator(".unit-group details[open] .copy-note").waitFor();
        const yearTrail = (await page.locator(".bar .crumbs").innerText()).replace(/[›/]/g, " ").replace(/\s+/g, " ").trim();
        assert(yearTrail.endsWith("Practice Olympiad 2002") && !yearTrail.includes("Unit"), "the year's trail reads: " + yearTrail);
        await page.locator(".unit-group details > summary", { hasText: "Practice Olympiad 2001" }).click();
        await page.locator(".unit-group details[open] .rows a", { hasText: "Problem 1" }).first().waitFor();
        assert((await page.locator(".copy-note").count()) === 1, "a whole year says how many problems its copy holds");
        await shot("olympiad-copy-note", false);
        // The damaged statement leads with the way to the original; his copy's broken text is not shown as the problem.
        await page.goto(base + "/course.html#/problem/" + encodeURIComponent("practice-olympiad/2003-problem-2"));
        const warn = page.locator(".problem-card .set-damaged");
        await warn.waitFor();
        assert(((await warn.locator("p").innerText()).trim()) === "Your copy of this problem may have lost exponents or fractions.", "the line says: " + (await warn.innerText()));
        assert((await warn.locator("a.btn", { hasText: "See the original" }).getAttribute("href")) === "https://example.org/practice-olympiad", "the way to the original is not the source");
        const first = await page.locator(".problem-card .q > *").first().getAttribute("class");
        assert((first ?? "").includes("set-damaged"), "the card does not lead with See the original: " + first);
        assert(!(await page.locator(".problem-card .q p", { hasText: "12 , 22 , 32" }).isVisible()), "the damaged text shows as the problem");
        await page.locator(".problem-card details.damaged-copy > summary").click();
        await page.locator(".problem-card .q p", { hasText: "12 , 22 , 32" }).waitFor();
        // Said once: the trail and the heading; no tab, no eyebrow; the trail is the contest, not an idea.
        assert((await page.locator("main h1").innerText()).trim() === "Problem 2", "the heading: " + (await page.locator("main h1").innerText()));
        assert((await page.locator("main .tabs, main .eyebrow").count()) === 0, "a tab or an eyebrow says the place again");
        const mainText = await page.locator("main").innerText();
        assert(mainText.split("Practice Olympiad 2003").length - 1 === 0, "the page says the contest again under the trail: " + mainText.slice(0, 200));
        // On the iPad the whole trail; a phone shows its last steps.
        const trail = (await page.locator(".bar .crumbs").innerText()).replace(/[›/]/g, " ").replace(/\s+/g, " ").trim();
        const want = name === "ipad" ? /Olympiad problems Practice Olympiad 2003 Problem 2$/ : /Practice Olympiad 2003 Problem 2$/;
        assert(want.test(trail) && !trail.includes("Limit"), "the trail reads: " + trail);
        await shot("olympiad-damaged", false);
        // A clean statement has no such line; its cases' conditions are drawn, never shown as raw dollars.
        await page.goto(base + "/course.html#/problem/" + encodeURIComponent("practice-olympiad/2003-problem-1"));
        await page.locator(".problem-card .q svg.math").first().waitFor();
        const q = (await page.locator(".problem-card .q").evaluate((e) => [...e.childNodes].map((n) => (n instanceof Element && n.querySelector("svg") ? "" : (n.textContent ?? ""))).join(" "))).trim();
        assert(!q.includes("$") && !q.includes("\\mbox") && !q.includes("\\begin"), "raw LaTeX in the statement: " + q);
        assert((await page.locator(".problem-card .set-damaged").count()) === 0, "a clean statement is flagged");
        const named = (await page.locator(".problem-card .q svg.math").last().getAttribute("aria-label")) ?? "";
        assert(named.includes("when t is less than minus 3") && !named.includes("$"), "the formula is named: " + named);
        // The display formula is a block of its own: it ends inside the card and scrolls sideways when wider.
        const shown = await page.locator(".problem-card .q .bmath").first().evaluate((b) => {
          const card = b.closest(".problem-card")!.getBoundingClientRect();
          const r = b.getBoundingClientRect();
          return { inside: r.right <= card.right + 1 && r.left >= card.left - 1, overflow: getComputedStyle(b).overflowX, block: getComputedStyle(b).display };
        });
        assert(shown.inside && shown.overflow === "auto" && shown.block === "block", "the display formula: " + JSON.stringify(shown));
        await shot("olympiad-cases", false);
        noErrors(watch, "his copy's damage");
      });

      if (name === "ipad") {
        await suite.step("problem sets: with his copy not on this Mac, the problem says where its text is", async () => {
          const at = join(server.data, "sets", "practice-olympiad.md");
          await rename(at, at + ".away");
          try {
            // A fresh page: the course page keeps each answer it read for the visit.
            await page.goto("about:blank");
            await page.goto(base + "/course.html#/problem/" + encodeURIComponent("practice-olympiad/2001-problem-2"));
            await page.locator(".problem-card .q p", { hasText: "The text of this problem is not on your Mac." }).waitFor();
            // The file's name is the reason, behind Details: never in the line itself.
            assert(!(await page.locator("main").innerText()).includes(".md"), "a file name shows in the page");
            await page.locator(".problem-card .q details.why > summary", { hasText: "Details" }).click();
            await page.locator(".problem-card .q details.why p", { hasText: "sets/practice-olympiad.md" }).waitFor();
            await shot("olympiad-missing", false);
          } finally {
            await rename(at + ".away", at);
          }
          noErrors(watch, "the missing copy");
        });
      }

      await suite.step("problem sets " + name + ": a concept lists a puzzle and an olympiad problem as short closed groups", async () => {
        await page.goto(base + "/course.html#/concept/c%2Flimit");
        await page.locator("h1", { hasText: "Limit" }).waitFor();
        const group = (label: string) => page.locator("details.more", { has: page.locator(":scope > summary", { hasText: label }) });
        await group("Problems from your books").first().waitFor();
        for (const [label, n] of [["Problems from your books", 1], ["Puzzles", 1], ["Olympiad problems", 1]] as const) {
          await group(label).locator(":scope > summary .muted", { hasText: "0 of " + n + " done" }).waitFor();
          assert(!(await group(label).evaluate((d) => (d as HTMLDetailsElement).open)), label + " is open before it is asked for");
        }
        await shot("concept");
        await group("Puzzles").locator(":scope > summary").click();
        await group("Puzzles").locator(".row b", { hasText: "Pocket Puzzles · Problem 1: The two clocks" }).waitFor();
        await group("Olympiad problems").locator(":scope > summary").click();
        await group("Olympiad problems").locator(".row b", { hasText: "Practice Olympiad 2001 · Problem 2" }).waitFor();
        await shot("concept-open", false);
        noErrors(watch, "the concept's problems");
      });

      await suite.step("problem sets " + name + ": the daily puzzle and the olympiad of the week show the real statement; the puzzle track groups by book", async () => {
        await page.goto(base + "/course.html#/game/" + encodeURIComponent("game/daily/1"));
        await page.locator(".game-q p", { hasText: "Two clocks start together at noon." }).waitFor();
        await page.locator(".game-q .set-from", { hasText: "From Pocket Puzzles" }).waitFor();
        // The set's name is said once (its source line), the problem's own name heads the card, and Open the problem
        // stands clear of the card.
        await page.locator(".game-q h2", { hasText: "Problem 1: The two clocks" }).waitFor();
        assert((await page.locator("main").innerText()).split("Pocket Puzzles").length - 1 === 1, "the set's name is said more than once");
        assert((await page.locator("main .eyebrow").count()) === 0, "an eyebrow says Game over the heading");
        const gap = await page.evaluate(() => {
          const card = document.querySelector(".game-q")!.getBoundingClientRect();
          const open = [...document.querySelectorAll("main a.btn")].find((a) => /Open/.test(a.textContent ?? ""))!.getBoundingClientRect();
          return open.top - card.bottom;
        });
        assert(gap >= 16, "Open the problem sits " + gap + " px under its card");
        await shot("daily", false);
        await page.goto(base + "/course.html#/game/" + encodeURIComponent("game/olympiad/1"));
        await page.locator(".game-q p", { hasText: "p squared plus two" }).waitFor();
        await page.goto(base + "/course.html#/track/puzzles");
        await page.locator(".units > details.unit-group > summary", { hasText: "Pocket Puzzles" }).waitFor();
        await shot("puzzle-track", false);
        noErrors(watch, "the games and the puzzle track");
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 ? process.argv[i + 1]! : await shotsDir("lara-sets-shots-");
  await mkdir(shots, { recursive: true });
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await problemSetSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
