/**
 * The fun tracks by topic, on their own lara-server with a made-up course: a made-up olympiad of
 * 2,100 problems (protected, read from the set file on this Mac) tied to topic nodes of
 * lara-topics, and a made-up puzzle book. The Olympiad track offers "By contest" and "By topic";
 * By topic shows one closed row a topic, most problems first, then "Not yet tied to a topic"; a
 * row opens to its problems (read from the server then, since the track is too big to send them
 * all), with a quiet link to the topic's page. The choice is kept for fun tracks only. A topic's
 * page shows its gist, what it needs and its olympiad problems, with no empty group. At 1180x820
 * and 390x844, console clean, nothing sideways. Run alone: bun src/fun-topics.ts [--shots <folder>].
 */
import { shotsDir } from "./test-tmp.ts";
import { mkdir, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { courseFiles, parseProblemSet, type ProblemSet, setProblem, setUnits, topicGroups, topicId, topicLayout, withTopics } from "../../../apps/lara-bok/src/index.ts";
import { courseGraph, curriculum } from "../../../apps/lara-server/src/course-fixture.ts";
import { courseServer } from "./course.ts";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";

const YEARS = 70;
const PER_YEAR = 30;
/** Every word of these sets is made up for this test. */
const OLYMP = ["# Big Olympiad", ""].concat(...Array.from({ length: YEARS }, (_, y) => [
  "## " + (1950 + y), "",
  ...Array.from({ length: PER_YEAR }, (_, k) => ["Problem " + (k + 1), "", "Show that the made-up quantity number " + (k + 1) + " of " + (1950 + y) + " is even.", ""]).flat(),
])).join("\n");
const PUZZLES = [
  "# Pocket Puzzles", "", "1.--THE MAGIC GRID.", "", "Fill a three by three grid with one to nine so every line adds to fifteen.", "",
  "2.--A QUEER COIN.", "", "A coin is tossed until it shows heads twice in a row. How many tosses should you expect?", "",
].join("\n");
const OLYMP_FILE = "../sets/big-olympiad.md";
const PUZZLE_FILE = "../sets/pocket-puzzles.md";
const PIGEONHOLE = topicId("pigeonhole-principle");

type Graph = ReturnType<typeof courseGraph>;

/** The course folder's files and the set files, by path under the data folder, with the fun tracks' topics as lara-bok's curriculum writes them. */
export function funTopicFiles(): Map<string, string> {
  const base = courseGraph();
  const layout = topicLayout(base);
  const g0 = withTopics(base, layout);
  const olymp: ProblemSet = {
    source: { id: "big-olympiad", title: "Big Olympiad problems", authors: ["Test Fixture"], licence: "unknown", redistributable: false },
    collection: "Big Olympiad", kind: "olympiad", link: "https://example.org/big-olympiad", file: OLYMP_FILE, items: parseProblemSet(OLYMP),
  };
  const puzzles: ProblemSet = {
    source: { id: "pocket-puzzles", title: "Pocket Puzzles", authors: ["Test Fixture"], licence: "public-domain", redistributable: true },
    collection: "Pocket Puzzles", kind: "puzzle", link: "https://example.org/pocket-puzzles", file: PUZZLE_FILE, items: parseProblemSet(PUZZLES),
  };
  const others = ["parity-argument", "modular-arithmetic", "invariant", "casework"].map(topicId);
  const o = olymp.items.map((item, i) => {
    const cs = i % 10 === 9 ? [] : [i % 2 === 0 ? PIGEONHOLE : others[i % 4]!, ...(i % 7 === 0 ? ["c/function"] : [])];
    return setProblem(olymp, item, cs, 3);
  });
  const z = [setProblem(puzzles, puzzles.items[0]!, [topicId("magic-square")], 2), setProblem(puzzles, puzzles.items[1]!, [], 3)];
  const graph: Graph = { ...g0, sources: [...g0.sources, olymp.source, puzzles.source], problems: [...g0.problems, ...o, ...z] };
  const topicIds = new Set(layout.resolved.values());
  const fun = (id: string, name: string, kind: "olympiad" | "puzzle", ps: Graph["problems"]) => ({
    id, group: "fun", name, placement: [], empty: false,
    units: setUnits(graph, ps, kind).map((u, n) => ({ id: "unit/" + id + "/" + (n + 1), title: u.title, concepts: [], readings: [], problems: u.problems, reviews: [], needsFrom: [], group: u.group, ties: u.ties })),
    ...topicGroups(ps, topicIds),
  });
  const plan = curriculum();
  plan.tracks = [...plan.tracks.filter((t: { group: string }) => t.group !== "fun"), fun("puzzles", "Puzzles", "puzzle", z), fun("olympiad", "Olympiad problems", "olympiad", o)] as never;
  const entry = (s: ProblemSet) => ({ file: s.file, format: "markdown", source: s.source, collection: s.collection, kind: s.kind, link: s.link });
  return new Map([
    ["course/course.json", JSON.stringify({ format: "lara-bok-course", version: 1, books: [{ file: "calc.md", source: base.sources[0] }], problemSets: [entry(olymp), entry(puzzles)] })],
    ["course/books/calc.json", "{}"],
    ["course/course-graph.json", JSON.stringify(graph, null, 2) + "\n"],
    ["course/curriculum.json", JSON.stringify(plan)],
    ["course/" + courseFiles("").games, JSON.stringify({ format: "lara-bok-games", version: 1, games: [] })],
    ["sets/big-olympiad.md", OLYMP],
    ["sets/pocket-puzzles.md", PUZZLES],
  ]);
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const offered = async (page: Page): Promise<string> =>
  (await page.locator("#shell-menu [data-view]").evaluateAll((bs) => bs.map((b) => (b as HTMLElement).dataset.view + "=" + (b.textContent ?? "").trim()))).join(",");

async function pickView(page: Page, id: string): Promise<void> {
  await page.locator(".bar .menu-btn").click();
  await page.locator('#shell-menu [data-view="' + id + '"]').click();
  assert((await page.getAttribute('#shell-menu [data-view="' + id + '"]', "aria-pressed")) === "true", "the view " + id + " is not marked chosen");
  await page.keyboard.press("Escape");
}

export async function funTopicSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  try {
    for (const [name, text] of funTopicFiles()) {
      const path = join(server.data, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, text);
    }
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const topicReads: string[] = [];
      page.on("request", (r) => {
        if (r.url().includes("/api/course/topic/")) topicReads.push(r.url());
      });
      const shot = async (n: string, fullPage = true): Promise<void> => {
        await page.screenshot({ path: join(shots, name + "-topics-" + n + ".png"), fullPage, animations: "disabled" });
        assert((await sideways(page)) === 0, n + ": the page scrolls sideways at " + name + " size");
      };
      const groups = page.locator(".topics > details.more");
      const group = (label: string) => page.locator(".topics > details.more", { has: page.locator(":scope > summary", { hasText: label }) });

      await suite.step("fun topics " + name + ": the Olympiad track offers By contest and By topic; By topic starts high, most problems first, the untied last", async () => {
        await page.goto(base + "/course.html#/track/olympiad");
        await page.locator("h1", { hasText: "Olympiad problems" }).waitFor();
        await page.locator(".units > details.unit-group").first().waitFor();
        assert((await offered(page)) === "learn=By contest,topics=By topic", "the Olympiad track offers " + (await offered(page)));
        await pickView(page, "topics");
        await page.waitForURL(/#\/track\/olympiad\?view=topics$/);
        await groups.first().waitFor();
        const summaries = (await page.locator(".topics > details.more > summary").allInnerTexts()).map((s) => s.replace(/\s+/g, " ").trim());
        assert(summaries[0]!.startsWith("Pigeonhole principle"), "the first topic row is " + summaries[0]);
        assert(/\b1050 problems$/.test(summaries[0]!), "the first row's count reads " + summaries[0]);
        const counts = summaries.slice(0, -1).map((s) => Number(/(\d+) problems?$/.exec(s)?.[1]));
        assert(counts.every((c, i) => i === 0 || c <= counts[i - 1]!), "the topics are not most problems first: " + counts.join(", "));
        assert(summaries.at(-1)! === "Not yet tied to a topic 210 problems", "the last row reads " + summaries.at(-1));
        assert((await page.locator(".topics details[open]").count()) === 0, "a row is open before it is asked for");
        assert((await page.locator("main .btn.primary").count()) === 1, "the page has more than one primary action");
        await page.locator("main .btn.primary", { hasText: /^Continue: Big Olympiad 1950 · Problem 1$/ }).waitFor();
        assert((await page.locator(".topics summary a").count()) === 0, "a topic row holds a link");
        assert(topicReads.length === 0, "a group was read before it opened: " + topicReads.join(" "));
        await shot("olympiad");
        noErrors(watch, "the Olympiad by topic");
      });

      await suite.step("fun topics " + name + ": a topic opens to its problems, read then; its quiet link leads to the topic's page", async () => {
        const pig = group("Pigeonhole principle");
        await pig.locator(":scope > summary").click();
        const rows = pig.locator(".rows .row b");
        // 1,050 problems are paged: the first 50, under their contest's name said once; Show more and a filter for the rest.
        await eventually("the topic's first problems", async () => (await rows.count()) === 50);
        assert((await rows.first().innerText()) === "Problem 1", "the first row reads " + (await rows.first().innerText()));
        assert((await pig.locator(".group-label").first().innerText()).trim().toLowerCase() === "big olympiad 1950", "the contest is not named over its rows");
        const repeated = (await rows.allInnerTexts()).filter((t) => t.includes("Big Olympiad"));
        assert(repeated.length === 0, "rows repeat the contest's name: " + repeated.slice(0, 3).join(" | "));
        const more = pig.locator("button.more-rows");
        assert(/^Show 50 more \(1000 left\)$/.test((await more.innerText()).trim()), "the more button reads " + (await more.innerText()));
        await more.click();
        await eventually("50 more", async () => (await rows.count()) === 100);
        await pig.locator("input[type=search]").fill("1961");
        await eventually("the filter narrows", async () => (await rows.count()) > 0 && (await rows.count()) < 50);
        assert((await pig.locator(".group-label").allInnerTexts()).every((l) => /1961/.test(l)), "the filter shows other years");
        await pig.locator("input[type=search]").fill("");
        await eventually("the filter cleared", async () => (await rows.count()) === 50);
        assert(topicReads.length === 1 && topicReads[0]!.endsWith("/api/course/topic/olympiad/" + encodeURIComponent(PIGEONHOLE)), "the group was read as " + topicReads.join(" "));
        const about = pig.locator(".topic-about a");
        assert((await about.innerText()) === "About pigeonhole principle", "the quiet link reads " + (await about.innerText()));
        await pig.locator(":scope > summary").scrollIntoViewIfNeeded();
        await shot("olympiad-open", false);
        // Closed and opened again: drawn once, not read again.
        await pig.locator(":scope > summary").click();
        await pig.locator(":scope > summary").click();
        assert(topicReads.length === 1, "the group was read again");
        const rest = group("Not yet tied to a topic");
        await rest.locator(":scope > summary").click();
        await eventually("the untied problems, paged", async () => (await rest.locator(".rows .row").count()) === 50);
        assert((await rest.locator(".topic-about").count()) === 0, "the untied group links to a topic");
        await about.click();
        await page.locator("h1", { hasText: "Pigeonhole principle" }).waitFor();
        noErrors(watch, "a topic opened");
      });

      await suite.step("fun topics " + name + ": a topic's page shows its gist, what it needs and only its olympiad problems", async () => {
        await page.locator("main .lede", { hasText: "Put more than n objects into n boxes" }).waitFor();
        await page.locator("main > details.more > summary", { hasText: "Olympiad problems" }).waitFor();
        const kinds = await page.locator("main > details.more > summary").allInnerTexts();
        assert(!kinds.some((k) => k.startsWith("Problems from your books") || k.startsWith("Puzzles")), "an empty group shows: " + kinds.join(" | "));
        assert(kinds.some((k) => k.startsWith("Olympiad problems") && k.endsWith("0 of 1050 done")), "the olympiad group reads " + kinds.join(" | "));
        assert(!(await page.locator("main").innerText()).includes("Olympiad and puzzle topics"), "the topics' own list shows as one of his books");
        await page.locator("main .btn.primary", { hasText: "Practise" }).waitFor();
        await shot("concept");
        // A topic that builds on another says what it needs, as links.
        await page.goto(base + "/course.html#/concept/" + encodeURIComponent(topicId("modular-arithmetic")));
        await page.locator("h1", { hasText: "Modular arithmetic" }).waitFor();
        // Modular arithmetic needs divisibility and opens the theorems built on it.
        const needs = page.locator("main > details.more", { has: page.locator(":scope > summary", { hasText: "Needs and opens" }) });
        await needs.locator(":scope > summary .muted", { hasText: /^1 before, \d+ after$/ }).waitFor();
        await needs.locator(":scope > summary").click();
        await needs.locator("a.chip", { hasText: "Divisibility" }).waitFor();
        await page.locator("main > details.more > summary", { hasText: "Olympiad problems" }).waitFor();
        await shot("concept-needs", false);
        noErrors(watch, "a topic's page");
      });

      await suite.step("fun topics " + name + ": By topic is kept for fun tracks only; the puzzles say By book and open at once", async () => {
        await page.goto(base + "/course.html#/track/olympiad");
        await groups.first().waitFor();
        assert((await page.getAttribute('#shell-menu [data-view="topics"]', "aria-pressed")) === "true", "By topic was not kept for the Olympiad track");
        await page.goto(base + "/course.html#/track/calculus-1");
        await page.locator("h1", { hasText: "Calculus 1" }).waitFor();
        assert(!(await offered(page)).includes("topics"), "a teaching track offers By topic");
        assert((await page.getAttribute('#shell-menu [data-view="learn"]', "aria-pressed")) === "true", "a teaching track did not keep Learn");
        await page.goto(base + "/course.html#/track/puzzles");
        await page.locator("h1", { hasText: "Puzzles" }).waitFor();
        await groups.first().waitFor();
        assert((await offered(page)) === "learn=By book,topics=By topic", "the Puzzles track offers " + (await offered(page)));
        const before = topicReads.length;
        const magic = group("Magic square");
        await magic.locator(":scope > summary .muted", { hasText: "1 problem" }).waitFor();
        await magic.locator(":scope > summary").click();
        await magic.locator(".rows .row b", { hasText: "Pocket Puzzles · Problem 1: The magic grid" }).waitFor();
        assert(topicReads.length === before, "a small track's group was read from the server");
        await shot("puzzles", false);
        await pickView(page, "learn");
        await page.locator(".units > details.unit-group > summary", { hasText: "Pocket Puzzles" }).waitFor();
        // A fun track has no Map: the course map's way in opens its grouping, and an old Map address falls back to it.
        await page.goto(base + "/course.html#/?view=atlas");
        await page.locator(".cmap").waitFor();
        await page.locator(".cmap button", { hasText: "Olympiad problems" }).first().click();
        const goIn = (await page.locator(".cmap-card a.btn.primary").getAttribute("href")) ?? "";
        assert(!goIn.includes("view=atlas"), "the course map sends a fun track to Map: " + goIn);
        await page.goto(base + "/course.html#/track/olympiad?view=atlas");
        await page.locator(".units > details.unit-group").first().waitFor();
        assert(!page.url().includes("view=atlas") && !(await offered(page)).includes("atlas"), "a fun track shows Map: " + page.url());
        noErrors(watch, "the kept view");
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 ? process.argv[i + 1]! : await shotsDir("lara-topics-shots-");
  await mkdir(shots, { recursive: true });
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await funTopicSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
