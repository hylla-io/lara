/**
 * A big course on its own lara-server: one track of 400 concepts in 40 units, a second track, and
 * 3,000 games, all made up here. The home stays small (kinds of game, never every game), a track
 * opens as a short list of closed units whose rows are drawn only when one opens, and the map of
 * 40 units fits. At iPad and phone sizes, with a clean console and nothing scrolling sideways.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { courseServer } from "./course.ts";

const UNITS = 40;
const PER_UNIT = 10;

/** The files of the big course folder, by name. Every word is made up for this test. */
export function bigCourseFiles(): Map<string, string> {
  const source = { id: "big", title: "A Long Made-Up Book", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
  // A second book that holds one idea again: the idea joined across books shows both.
  const second = { id: "again", title: "A Second Made-Up Book", authors: ["Test Fixture"], licence: "public-domain", redistributable: true };
  const by = [{ by: "source", id: "big" }];
  const concepts: { id: string; title: string; kind: string; one_line: string; short: string; deep: never[]; spans: { source: string; chapter: string; section: string }[]; evidence: string }[] = [];
  const edges: { from: string; to: string; kind: string; assertedBy: typeof by }[] = [];
  const problems: { id: string; statement: { kind: string; text: string }[]; concepts: string[]; difficulty: number; answer: unknown; hints: never[]; solution: never[] }[] = [];
  for (let i = 0; i < UNITS * PER_UNIT; i++) {
    const unit = Math.floor(i / PER_UNIT) + 1;
    concepts.push({
      id: "big/idea-" + i, title: "Idea " + (i + 1), kind: "definition", one_line: "Made-up idea number " + (i + 1) + " of the long book.", short: "", deep: [],
      spans: [{ source: "big", chapter: "Chapter " + unit + ". Part " + unit, section: unit + ".1 A section" }, ...(i === 37 ? [{ source: "again", chapter: "Chapter 2. Again", section: "2.3 The same idea" }] : [])], evidence: "source",
    });
    if (i > 0) edges.push({ from: "big/idea-" + (i - 1), to: "big/idea-" + i, kind: "prereq", assertedBy: by });
    if (i % 5 === 4) problems.push({ id: "big/p" + i, statement: [{ kind: "text", text: "Use idea " + (i + 1) + "." }], concepts: ["big/idea-" + i], difficulty: 2, answer: { kind: "free", value: "", check: { method: "person" } }, hints: [], solution: [] });
  }
  for (let i = 0; i < 12; i++)
    concepts.push({ id: "big/extra-" + i, title: "Extra " + (i + 1), kind: "definition", one_line: "A made-up idea of the short track.", short: "", deep: [], spans: [{ source: "big", chapter: "Chapter 41. Extras", section: "41.1 Extras" }], evidence: "source" });
  const graph = { format: "karta", version: 1, sources: [source, second], concepts, edges, problems, lessons: [], tours: [], scenes: [], merges: [] };
  const units = Array.from({ length: UNITS }, (_, u) => ({
    id: "unit/big-track/" + (u + 1), title: "Unit about part " + (u + 1), concepts: Array.from({ length: PER_UNIT }, (_, k) => "big/idea-" + (u * PER_UNIT + k)),
    readings: [{ source: "big", chapter: "Chapter " + (u + 1) + ". Part " + (u + 1), section: u + 1 + ".1 A section" }],
    problems: problems.filter((p) => Math.floor(Number(p.id.slice(5)) / PER_UNIT) === u).map((p) => p.id), reviews: [], needsFrom: [],
  }));
  const curriculum = {
    format: "lara-bok-curriculum", version: 1, reviews: { scheduler: "simple-placeholder", daysPerUnit: 2 }, held: [],
    tracks: [
      { id: "big-track", group: "new", name: "Abstract algebra", placement: [], empty: false, units },
      { id: "short-track", group: "new", name: "Real analysis", placement: [], empty: false, units: [{ id: "unit/short-track/1", title: "Extras", concepts: concepts.slice(-12).map((c) => c.id), readings: [], problems: [], reviews: [], needsFrom: [] }] },
    ],
  };
  const games = {
    format: "lara-bok-games", version: 1,
    games: [
      ...Array.from({ length: 2000 }, (_, i) => ({ form: "what-does-this-need", id: "game/need/" + (i + 1), concept: "big/idea-" + (i % 399 + 1), options: ["big/idea-" + (i % 399), "big/idea-0"].filter((x, k, a) => a.indexOf(x) === k).concat(i % 399 === 0 ? ["big/idea-2"] : []), answer: [], check: "rule" })),
      ...Array.from({ length: 1000 }, (_, i) => ({ form: "daily-puzzle", id: "game/daily/" + (i + 1), day: i + 1, problem: problems[i % problems.length]!.id, check: "rule" })),
    ],
  };
  return new Map([
    ["course.json", JSON.stringify({ format: "lara-bok-course", version: 1, problemSets: [], books: [{ file: "big.md", source }] })],
    ["books/big.json", "{}"],
    ["course-graph.json", JSON.stringify(graph)],
    ["curriculum.json", JSON.stringify(curriculum)],
    ["games.json", JSON.stringify(games)],
  ]);
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const pastEdge = (page: Page): Promise<number> =>
  page.evaluate(() => [...document.querySelectorAll(".cnode")].filter((b) => { const r = b.getBoundingClientRect(); return r.left < 0 || r.right > innerWidth; }).length);

export async function bigCourseSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  try {
    for (const [name, text] of bigCourseFiles()) {
      const path = join(server.data, "course", name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = async (n: string, fullPage = true): Promise<void> => {
        await page.screenshot({ path: join(shots, name + "-big-course-" + n + ".png"), fullPage, animations: "disabled" });
        assert((await sideways(page)) === 0, n + ": the page scrolls sideways at " + name + " size");
        assert((await pastEdge(page)) === 0, n + ": a map node runs past the edge at " + name + " size");
      };

      await suite.step("big course " + name + ": the home is small with 3,000 games: one row a kind of game", async () => {
        const home = await page.request.get(base + "/api/course");
        const text = await home.text();
        assert(text.length < 8_000, "the course home is " + text.length + " bytes");
        await page.goto(base + "/course.html");
        await page.locator("h1", { hasText: "Today" }).waitFor();
        await page.locator("summary", { hasText: "Games" }).click();
        const kinds = await page.locator("main aside details[open] .row").allInnerTexts();
        assert(kinds.length === 2 && kinds[0]!.includes("2000 to play") && kinds[1]!.includes("1000 to play"), "the game kinds are " + kinds.join(" | "));
        await shot("today");
        noErrors(watch, "the big course's home");
      });

      await suite.step("big course " + name + ": a track of 400 concepts opens as 40 closed units, rows drawn only when one opens", async () => {
        await page.goto(base + "/course.html#/track/big-track");
        await page.locator("h1", { hasText: "Abstract algebra" }).waitFor();
        const units = page.locator(".units > details");
        assert((await units.count()) === UNITS, "the track shows " + (await units.count()) + " units");
        assert((await page.locator(".units > details[open]").count()) === 0, "a unit is open before it is asked for");
        assert((await page.locator(".units .rows .row").count()) === 0, "unit rows are drawn before a unit opens");
        assert((await page.locator(".btns a.btn.primary", { hasText: "Continue: Idea 1" }).count()) === 1, "no Continue to the first idea");
        await shot("track");
        // The track came closed: the unit's rows are read from the server when it opens.
        const [read] = await Promise.all([page.waitForResponse((r) => r.url().includes("/api/course/unit/")), units.nth(2).locator(":scope > summary").click()]);
        assert(read.ok(), "the unit's rows answered " + read.status());
        await eventually("the third unit's ten ideas", async () => (await page.locator(".units > details[open] > .body > ol.rows .row").count()) === PER_UNIT);
        assert((await page.locator(".units > details[open]").count()) === 1, "opening one unit opened others");
        await shot("track-unit-open", false);
        // Closed again, it keeps its rows; the page stays one closed list.
        await units.nth(2).locator(":scope > summary").click();
        assert((await page.locator(".units > details[open]").count()) === 0, "the unit did not close");
        noErrors(watch, "the big track");
      });

      await suite.step("big course " + name + ": a unit asked for by its address opens alone; the map of 40 units fits", async () => {
        await page.goto(base + "/course.html#/track/big-track/12");
        await page.locator(".units > details[open] > summary", { hasText: "13. Unit about part 13" }).waitFor();
        assert((await page.locator(".units > details[open]").count()) === 1, "more than the asked unit is open");
        await page.goto(base + "/course.html#/track/big-track");
        await page.locator("h1", { hasText: "Abstract algebra" }).waitFor();
        await page.locator(".bar .menu-btn").click();
        await page.locator('#shell-menu [data-view="atlas"]').click();
        await page.keyboard.press("Escape");
        await eventually("40 unit nodes", async () => (await page.locator(".cnode").count()) === UNITS);
        await shot("track-map", false);
        await page.locator(".bar .menu-btn").click();
        await page.locator('#shell-menu [data-view="learn"]').click();
        await page.keyboard.press("Escape");
        noErrors(watch, "the big track's map");
      });

      await suite.step("big course " + name + ": an idea in two books shows both on its map; Walk and Surprise go along 400 ideas", async () => {
        await page.goto(base + "/course.html#/concept/big%2Fidea-37?view=atlas");
        await page.locator(".cmap-books").waitFor();
        const books = await page.locator(".cmap-books .books b").allInnerTexts();
        assert(books.join(",") === "A Long Made-Up Book,A Second Made-Up Book", "the idea's books are " + books.join(","));
        // One name for it on every level: In your books.
        await page.locator(".cmap-books p", { hasText: "In your books" }).waitFor();
        await shot("concept-two-books", false);
        // Walk stands on idea 38: Back and Next are its neighbours on the path, and the link keeps the view.
        await page.goto(base + "/course.html#/concept/big%2Fidea-37?view=walk");
        await page.locator(".walk-card .walk-count", { hasText: "Idea 8 of 10" }).waitFor();
        await page.locator(".walk-nav a", { hasText: "Next" }).click();
        await page.waitForURL(/#\/concept\/big%2Fidea-38\?view=walk$/);
        await page.locator("h1", { hasText: "Idea 39" }).waitFor();
        await page.locator(".walk-nav a", { hasText: "Back" }).click();
        await page.locator("h1", { hasText: "Idea 38" }).waitFor();
        // Surprise: the shelf is one control however long the track; sliding it changes the card in the hand.
        await page.goto(base + "/course.html#/track/big-track?view=wild");
        await page.locator(".wild-card h2", { hasText: "Idea 1" }).waitFor();
        assert((await page.locator(".shelf").count()) === 1, "the shelf is not one control");
        await page.locator(".shelf").focus();
        for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
        await page.locator(".wild-card h2", { hasText: "Idea 4" }).waitFor();
        await page.locator(".shelf-label", { hasText: "(4 of 400)" }).waitFor();
        await shot("track-wild", false);
        await page.locator(".wild-card a", { hasText: "Open" }).click();
        await page.waitForURL(/#\/concept\/big%2Fidea-3\?view=wild$/);
        await page.locator(".shelf-label", { hasText: "(4 of 400)" }).waitFor();
        await page.goto(base + "/course.html#/track/big-track?view=learn");
        noErrors(watch, "the big course's views");
      });

      await suite.step("big course " + name + ": a game leads on to the next of its kind, named by the server", async () => {
        const g = (await (await page.request.get(base + "/api/course/game/" + encodeURIComponent("game/need/1"))).json()) as { next: string | null };
        assert(g.next === "game/need/2", "the next game is " + g.next);
        await page.goto(base + "/course.html#/game/" + encodeURIComponent("game/need/1"));
        await page.locator(".opt").first().click();
        await page.click("button:text-is('Check')");
        await page.locator(".verdict").waitFor();
        await page.locator("a.btn", { hasText: "Another one" }).click();
        await page.waitForURL(/#\/game\/game%2Fneed%2F2$/);
        noErrors(watch, "the big course's games");
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
