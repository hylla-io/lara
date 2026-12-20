/**
 * Plain words and search, pressed in the browser at iPad and phone sizes:
 * - Settings and the convert sheet say what things mean for the learner, never a setting's name
 *   (an environment variable, a flag, "server"); the exact names wait in Settings' one closed row,
 *   "For setting up", and nowhere else;
 * - the panel's search lists hits under one heading with their count; a hit on the same page glides
 *   there and leaves Back, which returns; a hit on another page opens it with Back to here;
 * - one search box: with search by meaning switched on but not set up, the word hits answer and the
 *   panel says so in one plain line (search by meaning itself is pressed in meaning.ts, on its own
 *   server with a fake embedder).
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, settle, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, openCard, openMenu, openMore, PANEL, pressDot } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

/** Words a learner must never meet: settings' names and the machinery's. */
export const FOR_DEVELOPERS = /OPENROUTER_API_KEY|FUNDERA_SECRET|FUNDERA_URL|--read-model|--embed|environment|\bserver\b|HTTP|\b[45]0\d\b/i;

const viewOf = async (page: Page): Promise<string> => (await page.getAttribute("#ink", "data-view")) ?? "";
const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** A section with a typed result, put on the server as the page would, far down the page. */
async function typedSection(page: Page, base: string, pageId: string, id: string, text: string, y: number): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pageId, region: { id, rect: { x: 60, y, w: 320, h: 120 }, strokeIds: [] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pageId, result: { kind: "text", text } } });
  assert(res.ok(), "POST result answered " + res.status());
}

async function search(page: Page, q: string): Promise<void> {
  await openMenu(page);
  await page.fill(PANEL + " input[type=search]", q);
  await page.press(PANEL + " input[type=search]", "Enter");
  await page.locator(PANEL + " .menu-hits:not([hidden]) a").first().waitFor();
}

export async function plainAndSearchSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    for (const scheme of ["light", "dark"] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: scheme });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const tag = name + " " + scheme;

      await suite.step("plain words (" + tag + "): Settings says what it means; the exact names wait in For setting up", async () => {
        await page.goto(base + "/settings.html");
        await page.locator("#facts:not([hidden])").waitFor();
        // Reading is said once, in its Models row; What does the work keeps only the rest.
        const work = (await page.textContent("#work")) ?? "";
        assert(!work.includes("Reading your handwriting"), "the reader is said twice, in What does the work too: " + work);
        assert(!FOR_DEVELOPERS.test(work), "Settings shows words for developers: " + work);
        await page.locator("#m-read").waitFor();
        assert((await page.getByText("Reading your handwriting", { exact: true }).count()) === 1, "Reading your handwriting is said more than once");
        // Advanced, closed at rest: Show measures and the pen's time, each pressed and kept on this device.
        const adv = page.locator("#advanced");
        assert(!(await adv.evaluate((d: HTMLDetailsElement) => d.open)), "Advanced is open at the start");
        // One divider above Advanced: the last row above it ends in a line, so Advanced draws none of its own.
        const lines = await adv.evaluate((a) => ({ top: getComputedStyle(a).borderTopWidth, above: getComputedStyle(a.previousElementSibling!.lastElementChild!).borderBottomWidth }));
        assert(lines.top === "0px" || lines.above === "0px", "two lines above Advanced: " + JSON.stringify(lines));
        await page.click("#advanced > summary");
        await page.click("#measures-switch");
        await eventually("measures on", async () => (await page.getAttribute("#measures-switch", "aria-checked")) === "true" && (await page.evaluate(() => localStorage.getItem("lara-measures"))) === "on");
        await page.selectOption("#pen-in-use", "15");
        await eventually("the pen's time kept", async () => (await page.evaluate(() => localStorage.getItem("lara-pen-in-use-s"))) === "15");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-settings-advanced.png") });
        const setup = page.locator("#setup");
        assert(await setup.isVisible(), "no For setting up row");
        assert(!(await setup.evaluate((d: HTMLDetailsElement) => d.open)), "For setting up is open at the start");
        const outside = await page.evaluate(() => {
          const clone = document.querySelector("main")!.cloneNode(true) as HTMLElement;
          clone.querySelector("#setup .body")?.remove();
          return clone.textContent ?? "";
        });
        assert(!FOR_DEVELOPERS.test(outside), "words for developers outside For setting up: " + outside.replace(/\s+/g, " ").slice(0, 300));
        await page.click("#setup > summary");
        await page.locator("#setup-list dd").first().waitFor();
        assert(((await page.textContent("#setup-list")) ?? "").includes("OPENROUTER_API_KEY"), "the exact reason is not under For setting up");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-settings-setup.png"), fullPage: true });
        await noSideways(page, "settings");
        await page.click("#setup > summary");
        noErrors(watch, "settings " + tag);
      });

      await suite.step("plain words (" + tag + "): the convert sheet says reading is not set up, in plain words", async () => {
        const pg = "plain-" + name + "-" + scheme;
        await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id: "s-" + pg, rect: { x: 60, y: 120, w: 300, h: 120 }, strokeIds: ["ink-" + pg] } } });
        await page.goto(base + "/?page=" + pg);
        await page.locator("#overlay .handle").first().waitFor();
        await pressDot(page, "#overlay .handle");
        await page.locator("#region-menu").waitFor();
        await page.click('#region-menu [data-want="text"]');
        const goes = (await page.textContent("#region-menu-goes")) ?? "";
        assert(goes.includes("Reading handwriting is not set up on your Mac yet"), "the sheet says: " + goes);
        const sheet = (await page.textContent("#region-menu")) ?? "";
        assert(!FOR_DEVELOPERS.test(sheet), "the sheet shows words for developers: " + sheet);
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-sheet-plain.png") });
        await page.click('#region-menu [data-act="close"]');
        noErrors(watch, "sheet " + tag);
      });

      await suite.step("search (" + tag + "): hits under one heading; a hit here glides there and Back returns; a hit on another page opens it with Back", async () => {
        const here = "find-" + name + "-" + scheme;
        const there = "find2-" + name + "-" + scheme;
        await typedSection(page, base, here, "far-" + here, "Pythagoras far down " + here, 2600);
        await typedSection(page, base, there, "other-" + there, "Pythagoras over on " + there, 140);
        await page.goto(base + "/?page=" + here);
        await page.locator("#ink").waitFor();
        // The page's first reads (its agent state among them) answered: a hit on another page must not cancel one.
        assert(await settle(page), "the page's first reads were not answered");
        await search(page, "Pythagoras");
        const head = (await page.textContent(PANEL + " .menu-hits .sect-h")) ?? "";
        const total = Number((await page.textContent(PANEL + " .menu-hits .count")) ?? "0");
        const rows = await page.locator(PANEL + " .menu-hits a").count();
        assert(head.startsWith("In your notebook") && rows >= 2 && total >= rows, "heading " + head + " for " + rows + " rows");
        // The count is in the heading; the note says only what the heading does not.
        const note = (await page.textContent(PANEL + " .menu-note")) ?? "";
        assert(total === rows ? note === "" : note === "The best " + rows + " of " + total + " are shown.", "the note says: " + note);
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-search.png") });
        await noSideways(page, "search");
        // The hit on this page: a glide, no load, and Back.
        const v0 = await viewOf(page);
        const url0 = page.url();
        await page.locator(PANEL + " .menu-hits a", { hasText: "far down " + here }).click();
        await page.locator(PANEL).waitFor({ state: "hidden" });
        await page.locator("#back-chip").waitFor({ state: "visible" });
        await eventually("the view went to the hit", async () => (await viewOf(page)) !== v0);
        assert(page.url() === url0, "a hit on this page loaded the page again");
        await page.click("#back-chip");
        await eventually("Back returned", async () => (await viewOf(page)) === v0);
        await page.locator("#back-chip").waitFor({ state: "hidden" });
        // The hit on another page: it opens, and Back comes here again.
        assert(await settle(page), "the page was still reading before the hit on another page");
        await search(page, "Pythagoras");
        await Promise.all([page.waitForURL(new RegExp("page=" + there + ".*back=" + here)), page.locator(PANEL + " .menu-hits a", { hasText: "over on " + there }).click()]);
        await page.locator("#back-chip").waitFor({ state: "visible" });
        // Back shows before the page has loaded; pressed while its reads are out, the browser cancels them.
        await page.locator("#ink").waitFor();
        assert(await settle(page), "the other page's first reads were not answered");
        await Promise.all([page.waitForURL(new RegExp("page=" + here)), page.click("#back-chip")]);
        await page.locator("#ink").waitFor();
        assert(await settle(page), "the page's first reads were not answered");
        noErrors(watch, "search " + tag);
      });

      await suite.step("search (" + tag + "): switched on with nothing set up, words answer and the panel says so in one plain line", async () => {
        // This server names no embedder: the switch alone sends nothing, and the answer says meaning is not ready.
        const on = await page.request.put(base + "/api/search/meaning", { data: { on: true } });
        assert(on.ok(), "PUT /api/search/meaning answered " + on.status());
        try {
          await page.reload();
          await page.locator("#ink").waitFor();
          await search(page, "Pythagoras");
          const note = (await page.textContent(PANEL + " .menu-note")) ?? "";
          assert(note.startsWith("Search by meaning is not set up on your Mac yet, so these are word matches."), "the note says: " + note);
          assert(!FOR_DEVELOPERS.test(note), "the note shows words for developers: " + note);
          assert((await page.locator(PANEL + " .menu-find").count()) === 0, "a Words | Meaning choice is still in the panel");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-search-not-ready.png") });
          await noSideways(page, "not ready");
          await closeMenu(page);
        } finally {
          await page.request.put(base + "/api/search/meaning", { data: { on: false } });
        }
        noErrors(watch, "meaning " + tag);
      });
      await suite.step("card and rows (" + tag + "): a typed card's every view, its primary and More; every control in This page and Pen and paper", async () => {
        const pg = "card-" + name + "-" + scheme;
        const id = "c-" + pg;
        await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 40, y: 120, w: 300, h: 120 }, strokeIds: ["ink-" + id] } } });
        await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: "The sum of two odd numbers is even" } } });
        // The person here has no hand stored (the hand steps before stored one on this server).
        await page.route("**/api/hand", (route) => (route.request().method() === "GET" ? route.fulfill({ json: { hand: null, progress: null } }) : route.fallback()));
        await page.goto(base + "/?page=" + pg);
        await page.locator("#ink").waitFor();
        const card = page.locator('#overlay .result[data-region="' + id + '"]');
        await page.locator('#overlay [data-plate="' + id + '"]').waitFor();
        await openCard(page, id);
        // "Show my ink" and back; In my hand and side by side are in More.
        await card.locator('[data-act="show-ink"]').click();
        await eventually("show ink", async () => (await card.getAttribute("data-show")) === "ink");
        await card.locator('[data-act="show-ink"]').click();
        await eventually("the result again", async () => (await card.getAttribute("data-show")) === "result");
        await card.locator("details.more > summary").click();
        await card.locator('[data-act="show-hand"]').click();
        await eventually("show hand", async () => (await card.getAttribute("data-show")) === "hand");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-card-hand.png") });
        await card.locator('[data-act="show-hand"]').click();
        await eventually("the result again, from hand", async () => (await card.getAttribute("data-show")) === "result");
        await card.locator(".result-foot .primary").click();
        await card.locator(".fix textarea").waitFor();
        await card.locator(".fix").getByRole("button", { name: "Cancel" }).click();
        await card.locator(".fix").waitFor({ state: "detached" });
        // With no reader, a typed card's More holds the tutor's asks and what the dot opened before converting: convert again, remove.
        await card.locator("details.more > summary").click();
        const more = (await card.locator("details.more .body").textContent()) ?? "";
        assert(more.includes("Convert again") && more.includes("Remove the section") && !more.includes("Read by"), "More holds: " + more);
        await card.locator("details.more > summary").click();
        // The In my hand view, with no hand stored, leads to My hand. More stays as it was left: open.
        if (!(await card.locator("details.more").evaluate((d: HTMLDetailsElement) => d.open))) await card.locator("details.more > summary").click();
        await card.locator('[data-act="show-hand"]').click();
        await card.locator(".hand-box a, .hand-box .hand-picture").first().waitFor();
        assert((await card.locator('.hand-box a[href="/hand.html"]').count()) === 1, "In my hand does not lead to My hand");
        await page.unroute("**/api/hand");
        if (!(await card.locator("details.more").evaluate((d: HTMLDetailsElement) => d.open))) await card.locator("details.more > summary").click();
        await card.locator('[data-act="show-both"]').click();
        await eventually("side by side", async () => (await card.getAttribute("data-show")) === "both");
        const headFits = await card.locator(".result-head").evaluate((s) => s.scrollWidth <= s.clientWidth + 1);
        assert(headFits, "the card's head is cut off");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-card.png") });
        await noSideways(page, "card");
        // The two closed rows of the panel.
        await openMore(page);
        for (const row of ["page-more", "settings", "paper"]) {
          if (!(await page.locator("#" + row).evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#" + row + " > summary");
        }
        const rows = (await page.textContent("#page-more")) + " " + (await page.textContent("#settings"));
        assert(!FOR_DEVELOPERS.test(rows ?? ""), "the rows show words for developers: " + rows);
        for (const k of ["grid", "dots", "lines", "plain"]) {
          await page.click('[data-paper="' + k + '"]');
          assert((await page.getAttribute('[data-paper="' + k + '"]', "aria-pressed")) === "true", "paper " + k + " is not marked");
        }
        // Show measures, switched on in Settings › Advanced: the measures show under Pen and fingers.
        await page.locator("#measures dd").first().waitFor();
        for (const sw of ["finger-draws", "one-finger-pan", "snap-shapes"]) {
          const was = await page.getAttribute("#" + sw, "aria-checked");
          await page.click("#" + sw);
          assert((await page.getAttribute("#" + sw, "aria-checked")) !== was, sw + " did not switch");
          await page.click("#" + sw);
        }
        assert(await page.locator("#clear-page").isHidden(), "Clear shows on a page with no ink");
        await closeMenu(page);
        // The card is still open: the first press on the paper only puts it away, and leaves no mark.
        await draw(page, [{ x: 60, y: 420, pressure: 0.4 }, { x: 60, y: 420, pressure: 0.4 }]);
        await card.waitFor({ state: "hidden" });
        await draw(page, penLine([60, 420], [260, 430]));
        await eventually("one stroke", async () => /Canvas, 1 stroke/.test((await page.getAttribute("#ink", "aria-label")) ?? ""));
        await openMenu(page);
        await page.click("#clear-page");
        await page.click("#clear-keep");
        assert(await page.locator("#clear-page").isVisible(), "Keep took Clear away");
        await page.click("#convert-view");
        await eventually("convert all says why it cannot, plainly", async () => ((await page.textContent("#message")) ?? "").includes("not set up on your Mac"));
        await openMenu(page);
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-rows.png") });
        await noSideways(page, "rows");
        await closeMenu(page);
        noErrors(watch, "card and rows " + tag);
      });
      await ctx.close();
    }
  }
}
