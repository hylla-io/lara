/**
 * The credit of a book's text, on every page that shows it (NOTICE, "Third-party content"): lara-server's course
 * fixture is a made-up book under CC BY-SA, so every concept and every problem from it must carry exactly one quiet
 * credit line, which opens on request (by keyboard too) to the full attribution with real links that open in a new
 * tab; a problem with no book carries none. Also: a problem in the book's own words says where it is and loses its
 * attribution paragraph; a figure the course does not hold is a quiet note; the tutor's reply and an explainer credit
 * the books they point at, once a screen. iPad and phone, light and dark.
 */
import type { Browser, Page } from "playwright";
import { builtCourse, courseGraph } from "../../../apps/lara-server/src/course-fixture.ts";
import { creditView } from "../../../apps/lara-server/src/credit.ts";
import { join } from "node:path";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { courseServer, fillCourse } from "./course.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";

const LICENCE = "CC BY-SA 4.0";
const BOOK = "A Calculus Book";

/** The one credit line on the page: its summary's words; fails when there is none, or more than one. */
async function oneCredit(page: Page, where: string): Promise<string> {
  const credits = page.locator("details.credit:visible");
  await eventually(where + ": a credit line", async () => (await credits.count()) >= 1);
  const n = await credits.count();
  assert(n === 1, where + ": " + n + " credit lines, not one");
  const summary = credits.first().locator("summary");
  // Its hidden lead ("Credit: ") names it for a screen reader; the words seen follow it.
  const line = (await summary.innerText()).trim().replace(/^Credit:\s*/u, "");
  assert(line.includes(BOOK) && line.includes(LICENCE), where + ": the credit line is \"" + line + "\"");
  const box = await summary.boundingBox();
  assert(box !== null && box.height >= 44, where + ": the credit line is not a 44 px target");
  return line;
}

/** Opens the credit by keyboard and checks its links: real addresses, a new tab, a name that says so. */
async function openCredit(page: Page, where: string, changes: string): Promise<void> {
  const credit = page.locator("details.credit:visible").first();
  await credit.locator("summary").focus();
  await page.keyboard.press("Enter");
  await eventually(where + ": the credit opens", async () => (await credit.getAttribute("open")) !== null);
  const body = (await credit.innerText()).trim();
  assert(body.includes(changes), where + ": the credit does not say \"" + changes + "\": " + body);
  const links = await credit.locator("a").evaluateAll((as) => as.map((a) => [a.getAttribute("href"), a.getAttribute("target"), a.getAttribute("rel"), a.getAttribute("aria-label")]));
  const hrefs = links.map((l) => l[0]);
  assert(hrefs.includes("https://creativecommons.org/licenses/by-sa/4.0/") && hrefs.includes("https://example.org/a-calculus-book"), where + ": the credit's links are " + hrefs.join(", "));
  assert(links.every((l) => l[1] === "_blank" && (l[2] ?? "").includes("noopener") && (l[3] ?? "").includes("new tab")), where + ": a credit link does not open in a new tab, or does not say so");
}

export async function creditSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await courseServer();
  const { base } = server;
  await fillCourse(server.data);
  const graph = courseGraph();
  const credit = creditView(graph.sources[0]!)!;
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const shot = async (n: string): Promise<void> => {
          if (shots !== "") await page.screenshot({ path: join(shots, name + "-" + scheme + "-credit-" + n + ".png"), fullPage: true, animations: "disabled" });
        };
        const tag = name + " " + scheme;

        await suite.step("credit " + tag + ": every concept and every book problem carries one credit line; a problem with no book none", async () => {
          for (const c of graph.concepts) {
            for (const view of ["learn", "atlas", "walk", "wild"] as const) {
              await page.goto(base + "/course.html#/concept/" + encodeURIComponent(c.id) + "?view=" + view);
              await page.locator("h1", { hasText: c.title }).first().waitFor();
              const line = await oneCredit(page, c.id + " in " + view);
              assert(line.startsWith("From " + BOOK), c.id + ": the line is " + line);
              if (c.id === "c/limit" && view !== "learn") await shot("concept-" + view);
            }
          }
          for (const p of graph.problems) {
            await page.goto(base + "/course.html#/problem/" + encodeURIComponent(p.id));
            // Its own words: only the hash changed, so the problem before it stands until this one is read.
            const words = p.statement[0]!;
            assert(words.kind === "text", p.id + ": the fixture's statement does not start with words");
            await page.locator(".problem-card", { hasText: words.text }).waitFor();
            if (p.span === undefined) {
              assert((await page.locator("details.credit").count()) === 0, p.id + ": a problem with no book is credited");
            } else await oneCredit(page, p.id);
          }
          for (const view of ["walk", "wild"] as const) {
            await page.goto(base + "/course.html#/track/calculus-1?view=" + view);
            await page.locator("h1", { hasText: "Calculus 1" }).first().waitFor();
            await oneCredit(page, "the track in " + view);
            await shot("track-" + view);
          }
          noErrors(watch, "the credit lines");
        });

        await suite.step("credit " + tag + ": the concept's line opens to the summary's credit, by keyboard", async () => {
          await page.goto(base + "/course.html#/concept/c%2Flimit?view=learn");
          await page.locator("main .lede", { hasText: "The value a function approaches near a point." }).waitFor();
          const line = await oneCredit(page, "the concept");
          assert(line === "From " + BOOK + " · A. Author · " + LICENCE, "the concept's line is " + line);
          await openCredit(page, "the concept", "Changes: reworded.");
          assert((await page.locator("details.credit").innerText()).includes("Summary written by Lära from " + BOOK), "the concept's credit does not say Lära wrote the summary");
          await shot("concept");
          noErrors(watch, "the concept's credit");
        });

        await suite.step("credit " + tag + ": a problem in the book's words says where it is, once, and a figure is a quiet note", async () => {
          await page.goto(base + "/course.html#/problem/p%2Flimit-1");
          await page.locator(".problem-card", { hasText: "Find the limit of 2x" }).waitFor();
          const line = await oneCredit(page, "the quoted problem");
          assert(line.endsWith("From " + BOOK + ", section 1.2, exercise 1 · A. Author · " + LICENCE), "the quoted problem's line is " + line);
          const card = (await page.locator(".problem-card .q").innerText());
          assert(!card.includes("licensed under") && !card.includes("[image:"), "the statement still holds its attribution or its placeholder: " + card);
          const note = page.locator(".problem-card .figure-note");
          assert((await note.innerText()).trim() === "Figure not shown here. See the book.", "the figure's note is " + (await note.innerText()));
          assert((await note.locator("a").getAttribute("href")) === "https://example.org/a-calculus-book", "the figure's note does not link the book");
          await openCredit(page, "the quoted problem", "Changes: " + credit.changes);
          await shot("problem");
          noErrors(watch, "the problem's credit");
        });

        await suite.step("credit " + tag + ": the tutor's reply credits the book it points at, once on the page", async () => {
          const reply = { on: true, hintLevel: 1, gaveAnswer: false, blocks: [{ kind: "hint", level: 1, text: "Put the number in." }, { kind: "section", source: "calc", chapter: "1 Limits", section: "1.2 Limits" }], credits: [credit] };
          await page.route("**/api/tutor/ask", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(reply) }));
          const state = /\/api\/tutor(\?.*)?$/;
          await page.route(state, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ v: 1, on: true, reason: null, turns: [] }) }));
          await page.goto(base + "/tutor.html#problem=p%2Flimit-1");
          for (const q of ["Help me start.", "And then?"]) {
            await page.fill("#q", q);
            await page.click("#ask");
          }
          await eventually("two replies", async () => (await page.locator(".msg.tutor .hint").count()) === 2);
          await oneCredit(page, "the tutor");
          await page.unroute("**/api/tutor/ask");
          await page.unroute(state);
          noErrors(watch, "the tutor's credit");
        });

        await suite.step("credit " + tag + ": an explainer made from the book credits it, read and under the player", async () => {
          const kept = { v: 1, explainer: { id: "credit-x", madeAt: Date.now(), model: "fake-model", for: { place: { concept: "c/limit" }, question: null }, doc: FAKE_EXPLAINER, concepts: [{ id: "c/limit", title: "Limit" }], sources: [credit] } };
          await page.route("**/api/explainers/credit-x", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(kept) }));
          await page.goto(base + "/paj.html#x/credit-x?view=read");
          await page.locator("#read-h", { hasText: FAKE_EXPLAINER.title }).waitFor();
          await oneCredit(page, "the explainer read");
          await openCredit(page, "the explainer read", "Changes: reworded.");
          await shot("explainer-read");
          await page.goto(base + "/paj.html#x/credit-x");
          await page.locator("#stage-view:visible").waitFor();
          await oneCredit(page, "the explainer's player");
          await page.unroute("**/api/explainers/credit-x");
          noErrors(watch, "the explainer's credit");
        });
        await ctx.close();
      }
    }
  } finally {
    await server.stop();
  }
}
