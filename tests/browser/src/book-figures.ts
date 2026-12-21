/**
 * The books' figures on a problem, as a learner meets them: a figure whose picture is on the Mac shows inline in the
 * statement and in a hint, with its alt text and its number and caption under it, never wider than the text, on a
 * light plate (so the book's black line art on a clear ground reads in dark mode too); pressed, or by keyboard, it
 * opens large in a dialog that Escape closes, focus going back to it; the opened credit says "Figures from the book."
 * A figure whose picture is not on the Mac is the quiet note, once. iPad and phone, light and dark. The pictures are
 * tiny PNGs drawn in code; the text is invented, in lara-server's made-up fixture book.
 */
import type { Browser } from "playwright";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Graph, type Problem, toJson } from "../../../packages/karta/src/index.ts";
import { courseGraph, curriculum } from "../../../apps/lara-server/src/course-fixture.ts";
import { tinyPng } from "../../../apps/lara-bok/src/openstax/tiny-png.test-support.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { courseServer, fillCourse } from "./course.ts";

const at = { source: "calc", chapter: "1 Limits", section: "1.2 Limits" };
const GRAPH = "Graph_2.png";
const HINT = "Hint_3.png";
const ALT = "A line falling from the upper left to the lower right.";
const posed = (id: string, statement: Problem["statement"], o: Partial<Problem> = {}): Problem => ({
  id, redistributable: true, concepts: ["c/limit"], difficulty: 2, span: at, statement,
  answer: { kind: "number", value: 1, check: { method: "tolerance", absolute: 1e-9 } }, hints: [], solution: [],
  item: { ref: "m1#" + id, kind: "exercise", label: "Exercise 30", where: "section 1.2" }, ...o,
});
const PICTURED = posed("p/book-pictured", [
  { kind: "text", text: "Exercise 30: Read the value of $f$ at $x=1$ from the graph in Figure 2." },
  { kind: "figure", file: GRAPH, alt: ALT, caption: "The graph of $f$ near $x=1$.", number: "2" },
], { hints: [[{ kind: "text", text: "Find $x=1$ on the axis below." }, { kind: "figure", file: HINT, alt: "The axis with one mark at one." }]] });
const MISSING = posed("p/book-unpictured", [
  { kind: "text", text: "Exercise 31: Read the slope from the graph in Figure 4." },
  { kind: "figure", file: "Absent_4.png", alt: "A graph that is not on this Mac.", number: "4" },
], { item: { ref: "m1#31", kind: "exercise", label: "Exercise 31", where: "section 1.2", figure: true } });

/** The course with the two problems; the book's media folder with two pictures and its manifest, as "openstax media" writes them. */
async function fill(data: string): Promise<void> {
  await fillCourse(data);
  const g: Graph = courseGraph();
  g.problems = [PICTURED, MISSING, ...g.problems];
  const cur = curriculum();
  cur.tracks[0]!.units[0]!.problems = ["p/book-pictured", "p/book-unpictured", ...cur.tracks[0]!.units[0]!.problems];
  await writeFile(join(data, "course", "course-graph.json"), toJson(g));
  await writeFile(join(data, "course", "curriculum.json"), JSON.stringify(cur));
  const coursePath = join(data, "course", "course.json");
  const course = JSON.parse(await readFile(coursePath, "utf8")) as { books: { source: { id: string }; statementsFrom?: string }[] };
  for (const b of course.books) if (b.source.id === "calc") b.statementsFrom = "../books/openstax-made-up/web/made-up.items.json";
  await writeFile(coursePath, JSON.stringify(course));
  const media = join(data, "books", "openstax-made-up", "media");
  await mkdir(media, { recursive: true });
  const files: Record<string, unknown> = {};
  for (const [name, bytes] of [[GRAPH, tinyPng(320, 200, true)], [HINT, tinyPng(200, 60, true)]] as const) {
    await writeFile(join(media, name), bytes);
    files[name] = { sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, type: "image/png" };
  }
  await writeFile(join(media, "manifest.json"), JSON.stringify({ format: "lara-bok-openstax-media", version: 1, slug: "made-up", repository: "r", commit: "c", files }));
}

export async function bookFigureSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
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
          if (shots !== "") await page.screenshot({ path: join(shots, name + "-" + scheme + "-book-figures-" + n + ".png"), fullPage: true, animations: "disabled" });
        };
        const tag = name + " " + scheme;
        const fig = page.locator(".problem-card figure.bfigure");

        await suite.step("book figures " + tag + ": the figure shows inline with its alt text and its caption, within the text's width, on a light plate", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-pictured");
          await page.locator('.problem-card figure.bfigure[data-state="shown"]').waitFor();
          const img = fig.locator("img");
          assert((await img.getAttribute("alt")) === ALT, "the picture's alt text is " + (await img.getAttribute("alt")));
          assert(await img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth === 320), "the picture did not load");
          const cap = (await fig.locator("figcaption").innerText()).replace(/\s+/gu, " ").trim();
          assert(cap.startsWith("Figure 2.") && cap.includes("The graph of"), "the caption is " + cap);
          const fits = await fig.evaluate((f) => {
            const card = f.closest(".problem-card")!.getBoundingClientRect();
            const r = f.querySelector("img")!.getBoundingClientRect();
            return r.left >= card.left - 0.5 && r.right <= card.right + 0.5;
          });
          assert(fits, "the picture is wider than the text");
          assert((await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, "the page scrolls sideways");
          const plate = await fig.locator(".fig-open").evaluate((b) => getComputedStyle(b).backgroundColor);
          assert(plate === "rgb(255, 255, 255)", "the picture's plate is " + plate);
          const box = await fig.locator(".fig-open").boundingBox();
          assert(box !== null && box.height >= 44 && box.width >= 44, "the picture's button is under 44 px");
          assert((await fig.locator(".fig-open").getAttribute("aria-label")) === "Enlarge figure 2: " + ALT, "the button's name is " + (await fig.locator(".fig-open").getAttribute("aria-label")));
          // No second note: the statement holds its figure.
          assert((await page.locator(".problem-card .figure-note").count()) === 0, "a figure note beside a figure that shows");
          await page.locator("details.credit summary").click();
          await eventually("the credit opens and says the figures are the book's", async () => (await page.locator("details.credit .credit-figures").innerText().catch(() => "")) === "Figures from the book.");
          await page.locator("details.credit summary").click();
          await shot("problem");
          noErrors(watch, "the figure");
        });

        await suite.step("book figures " + tag + ": pressed, it opens large in a dialog; Escape closes it and focus goes back", async () => {
          await fig.locator(".fig-open").click();
          const dialog = page.locator("dialog.fig-dialog[open]");
          await dialog.waitFor();
          assert(await dialog.locator("img").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth === 320 && i.getBoundingClientRect().width > 0), "the large picture does not show");
          assert(await page.evaluate(() => document.activeElement?.classList.contains("fig-close") === true), "focus is not on Close in the dialog");
          const close = await dialog.locator(".fig-close").boundingBox();
          assert(close !== null && close.height >= 44 && close.width >= 44, "Close is under 44 px");
          await shot("open");
          await page.keyboard.press("Escape");
          await eventually("the dialog closes", async () => (await page.locator("dialog.fig-dialog").count()) === 0);
          assert(await page.evaluate(() => document.activeElement?.classList.contains("fig-open") === true), "focus did not go back to the picture");
          // By keyboard: Enter on the picture opens it; Close closes it.
          await page.keyboard.press("Enter");
          await page.locator("dialog.fig-dialog[open]").waitFor();
          await page.locator("dialog.fig-dialog .fig-close").press("Enter");
          await eventually("Close closes it", async () => (await page.locator("dialog.fig-dialog").count()) === 0);
          noErrors(watch, "the large figure");
        });

        await suite.step("book figures " + tag + ": a hint's figure shows in the hint", async () => {
          await page.locator(".problem-card ~ * button, button").filter({ hasText: "A hint" }).first().click();
          const hint = page.locator(".hint figure.bfigure");
          await page.locator('.hint figure.bfigure[data-state="shown"]').waitFor();
          assert((await hint.locator("img").getAttribute("alt")) === "The axis with one mark at one.", "the hint's picture has no alt text");
          noErrors(watch, "the hint's figure");
        });

        await suite.step("book figures " + tag + ": a figure not on the Mac is the quiet note, once", async () => {
          await page.goto(base + "/course.html#/problem/p%2Fbook-unpictured");
          await page.locator(".problem-card", { hasText: "Exercise 31" }).waitFor();
          const notes = page.locator(".problem-card .figure-note");
          await eventually("the note", async () => (await notes.count()) === 1);
          assert((await notes.innerText()).trim() === "Figure not shown here. See the book.", "the note is " + (await notes.innerText()));
          assert((await page.locator(".problem-card img").count()) === 0, "a picture where none is here");
          await shot("missing");
          noErrors(watch, "the missing figure");
        });
        await ctx.close();
      }
    }
  } finally {
    await server.stop();
  }
}
