/**
 * Plain words and search, pressed in the browser at iPad and phone sizes:
 * - Settings and the convert sheet say what things mean for the learner, never a setting's name
 *   (an environment variable, a flag, "server"); the exact names wait in Settings' one closed row,
 *   "For setting up", and nowhere else;
 * - the panel's search lists hits under one heading with their count; a hit on the same page glides
 *   there and leaves Back, which returns; a hit on another page opens it with Back to here;
 * - Words | Meaning shows only when the server says it can search by meaning (here a route says
 *   so, since no embedder runs in the suite), and each choice asks the server in its own mode.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, openCard, openMenu, PANEL } from "./notebook.ts";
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
        const work = (await page.textContent("#work")) ?? "";
        assert(work.includes("Reading your handwriting") && work.includes("Not set up on your Mac yet"), "the reader row says: " + work);
        assert(!FOR_DEVELOPERS.test(work), "Settings shows words for developers: " + work);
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
        await page.locator("#overlay .handle").first().click();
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
        await page.waitForLoadState("networkidle");
        await search(page, "Pythagoras");
        const head = (await page.textContent(PANEL + " .menu-hits .sect-h")) ?? "";
        const total = Number((await page.textContent(PANEL + " .menu-hits .count")) ?? "0");
        const rows = await page.locator(PANEL + " .menu-hits a").count();
        assert(head.startsWith("In your notebook") && rows >= 2 && total >= rows, "heading " + head + " for " + rows + " rows");
        // The count is in the heading; the note says only what the heading does not.
        const note = (await page.textContent(PANEL + " .menu-note")) ?? "";
        assert(total === rows ? note === "" : note === "The best " + rows + " of " + total + " are shown.", "the note says: " + note);
        assert(await page.locator(PANEL + " .menu-find").isHidden(), "Meaning is offered with no embedder");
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
        await search(page, "Pythagoras");
        await Promise.all([page.waitForURL(new RegExp("page=" + there + ".*back=" + here)), page.locator(PANEL + " .menu-hits a", { hasText: "over on " + there }).click()]);
        await page.locator("#back-chip").waitFor({ state: "visible" });
        // Back shows before the page has loaded; pressed while its reads are out, the browser cancels them.
        await page.waitForLoadState("networkidle");
        await Promise.all([page.waitForURL(new RegExp("page=" + here)), page.click("#back-chip")]);
        await page.locator("#ink").waitFor();
        await page.waitForLoadState("networkidle");
        noErrors(watch, "search " + tag);
      });

      await suite.step("search (" + tag + "): Words | Meaning shows when the server can search by meaning, and each asks in its own mode", async () => {
        const modes: string[] = [];
        // No embedder runs here: the answer is the server's own, marked as if meaning were on.
        await page.route("**/api/search?**", async (route) => {
          modes.push(new URL(route.request().url()).searchParams.get("mode") ?? "");
          const res = await route.fetch();
          const body = (await res.json()) as Record<string, unknown>;
          await route.fulfill({ response: res, json: { ...body, meaning: "on" } });
        });
        await page.evaluate(() => sessionStorage.removeItem("lara-search-meaning"));
        await page.reload();
        await page.locator("#ink").waitFor();
        await openMenu(page);
        await page.locator(PANEL + " .menu-find").waitFor({ state: "visible" });
        assert((await page.getAttribute(PANEL + ' [data-find="words"]', "aria-pressed")) === "true", "Words is not the start");
        await page.fill(PANEL + " input[type=search]", "Pythagoras");
        await Promise.all([page.waitForResponse((r) => r.url().includes("q=Pythagoras&mode=words")), page.press(PANEL + " input[type=search]", "Enter")]);
        assert(modes.at(-1) === "words", "the first search asked in mode " + modes.at(-1));
        await Promise.all([page.waitForResponse((r) => r.url().includes("mode=both")), page.click(PANEL + ' [data-find="meaning"]')]);
        assert(modes.at(-1) === "both", "Meaning asked in mode " + modes.at(-1));
        assert((await page.getAttribute(PANEL + ' [data-find="meaning"]', "aria-pressed")) === "true", "Meaning is not marked");
        assert(((await page.textContent(PANEL + " .menu-find")) ?? "").includes("sent out"), "Meaning does not say what leaves the Mac");
        await page.locator(PANEL + " .menu-hits:not([hidden]) a").first().waitFor();
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-search-meaning.png") });
        await noSideways(page, "meaning");
        await Promise.all([page.waitForResponse((r) => r.url().includes("q=Pythagoras&mode=words")), page.click(PANEL + ' [data-find="words"]')]);
        assert(modes.at(-1) === "words", "Words asked in mode " + modes.at(-1));        await closeMenu(page);
        await page.unroute("**/api/search?**");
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
        for (const m of ["ink", "result", "hand", "both"]) {
          await card.locator('[data-act="show-' + m + '"]').click();
          await eventually("show " + m, async () => (await card.getAttribute("data-show")) === m);
          if (m === "hand") await page.screenshot({ path: join(shots, name + "-" + scheme + "-card-hand.png") });
        }
        await card.locator(".result-foot .primary").click();
        await card.locator(".fix textarea").waitFor();
        await card.locator(".fix").getByRole("button", { name: "Cancel" }).click();
        await card.locator(".fix").waitFor({ state: "detached" });
        // With no reader, a typed card's More holds only what the dot opened before converting: convert again, remove.
        await card.locator("details.more > summary").click();
        const more = (await card.locator("details.more .body").textContent()) ?? "";
        assert(more.includes("Convert again") && more.includes("Remove the section") && !more.includes("Read by"), "More holds: " + more);
        await card.locator("details.more > summary").click();
        // The In my hand view, with no hand stored, leads to My hand.
        await card.locator('[data-act="show-hand"]').click();
        await card.locator(".hand-box a, .hand-box .hand-picture").first().waitFor();
        assert((await card.locator('.hand-box a[href="/hand.html"]').count()) === 1, "In my hand does not lead to My hand");
        await page.unroute("**/api/hand");
        await card.locator('[data-act="show-both"]').click();
        const segFits = await card.locator(".result-head .seg").evaluate((s) => s.scrollWidth <= s.clientWidth + 1);
        assert(segFits, "the card's view choice is cut off");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-card.png") });
        await noSideways(page, "card");
        // The two closed rows of the panel.
        await openMenu(page);
        for (const row of ["page-more", "settings"]) {
          if (!(await page.locator("#" + row).evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#" + row + " > summary");
        }
        const rows = (await page.textContent("#page-more")) + " " + (await page.textContent("#settings"));
        assert(!FOR_DEVELOPERS.test(rows ?? ""), "the rows show words for developers: " + rows);
        for (const k of ["grid", "dots", "lines", "plain"]) {
          await page.click('[data-paper="' + k + '"]');
          assert((await page.getAttribute('[data-paper="' + k + '"]', "aria-pressed")) === "true", "paper " + k + " is not marked");
        }
        for (const sw of ["finger-draws", "one-finger-pan", "snap-shapes", "measures-switch"]) {
          const was = await page.getAttribute("#" + sw, "aria-checked");
          await page.click("#" + sw);
          assert((await page.getAttribute("#" + sw, "aria-checked")) !== was, sw + " did not switch");
          await page.click("#" + sw);
        }
        assert(await page.locator("#clear-page").isHidden(), "Clear shows on a page with no ink");
        await closeMenu(page);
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
