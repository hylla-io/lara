/**
 * Deleting pages safely, on a server of its own (so deleting every page touches no other step):
 * - Delete p1, then the page that opened, inside the Undo time: you land on a live page, never on one deleted.
 * - Delete every page: one fresh page is open, and it can be deleted too.
 * - A deleted page opened by its link says so, with Restore, and the pen writes nothing; Restore lets it write again.
 * - A new page, drawn on, then My hand, then Notebook: you land on that page; inside ro (a fake appletHost) a page
 *   deleted, then My hand, then Notebook: its ink is not shown, and nothing is written on it.
 * - Erased ink: ink undone can be brought back after the page was left.
 * Screenshots: the banner and the menu's Recently deleted and Erased ink, 1180x820 and 390x844, light and dark.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { HostState, hostPage } from "./applet-log.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, openMenu, openRow, PANEL } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const IPAD = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };

const pageOf = (page: Page): string | null => new URL(page.url()).searchParams.get("page");
/** A picture once nothing moves (a theme change, a row opening). */
const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

async function drawnCount(page: Page): Promise<number> {
  const label = (await page.getAttribute("#ink", "aria-label")) ?? "";
  const m = /Canvas, (\d+) stroke/.exec(label);
  return m ? Number(m[1]) : -1;
}

async function open(page: Page, url: string): Promise<void> {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

interface Listed {
  pages: { id: string; title: string; strokes: number }[];
  removed: { id: string; title: string; strokes: number }[];
}

async function listed(page: Page, base: string): Promise<Listed> {
  const res = await page.request.get(base + "/api/pages");
  assert(res.ok(), "GET /api/pages answered " + res.status());
  return (await res.json()) as Listed;
}

async function stored(page: Page, base: string, id: string): Promise<number> {
  const res = await page.request.get(base + "/api/strokes?page=" + id);
  return ((await res.json()) as { strokes: unknown[] }).strokes.length;
}

async function makePage(page: Page, base: string, title: string): Promise<string> {
  const res = await page.request.post(base + "/api/pages", { data: { title }, headers: { Origin: base } });
  assert(res.ok(), "POST /api/pages answered " + res.status());
  return ((await res.json()) as { page: { id: string } }).page.id;
}

/** Deletes the page named so from ≡ › Pages; resolves once the delete is written (the page leaves the list or the page changes). */
async function deleteFromMenu(page: Page, title: string): Promise<void> {
  await openRow(page, "pages");
  const row = page.locator("#page-list .page-row", { hasText: title });
  await row.locator('[data-act="page-options"]').click();
  const before = page.url();
  await row.locator('[data-act="page-delete"]').click();
  await eventually("the delete of " + title + " is done", async () => page.url() !== before || (await page.locator("#page-list .page-row", { hasText: title }).count()) === 0);
}

export async function pagesSafetySteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    let first = "";
    /** The title of the one page left after the first step. */
    let older = "";

    await suite.step("pages: delete p1, then the page that opened, inside the Undo time: you land on a live page", async () => {
      await open(page, base + "/?page=p1");
      await draw(page, penLine([100, 300], [420, 320]));
      await eventually("p1 holds a stroke", async () => (await stored(page, base, "p1")) === 1);
      const titles = new Map([[await makePage(page, base, "Older"), "Older"], [await makePage(page, base, "Newer"), "Newer"]]);
      await open(page, base + "/?page=p1");
      await deleteFromMenu(page, "Page 1");
      // The open page deleted: another page opens, with Undo for the delete.
      await page.waitForURL((u) => titles.has(u.searchParams.get("page") ?? ""));
      await page.locator('#applet-note [data-act="undo-delete"]').waitFor();
      const landed = pageOf(page)!;
      // Inside the Undo time, the page now open is deleted too: the next is neither of the two.
      await deleteFromMenu(page, titles.get(landed)!);
      await page.waitForURL((u) => titles.has(u.searchParams.get("page") ?? "") && u.searchParams.get("page") !== landed);
      await page.locator("#ink").waitFor();
      const left = pageOf(page)!;
      assert(await page.locator("#page-gone").isHidden(), "landed on a page that says it was deleted");
      const l = await listed(page, base);
      assert(l.pages.map((p) => p.id).join() === left, "live pages: " + l.pages.map((p) => p.id).join());
      assert(l.removed.map((p) => p.id).sort().join() === ["p1", landed].sort().join(), "removed: " + l.removed.map((p) => p.id).join());
      older = titles.get(left)!;
      noErrors(watch, "delete two inside the Undo time");
    });

    await suite.step("pages: delete every page: one fresh page is open, and it can be deleted too", async () => {
      await deleteFromMenu(page, older);
      await page.waitForURL((u) => u.searchParams.get("page") !== null && !["p1"].includes(u.searchParams.get("page")!));
      await page.locator("#ink").waitFor();
      first = pageOf(page)!;
      let l = await listed(page, base);
      assert(l.pages.length === 1 && l.pages[0]!.id === first && l.pages[0]!.strokes === 0, "not one fresh page: " + JSON.stringify(l.pages));
      assert((await drawnCount(page)) === 0, "the fresh page shows ink");
      await openRow(page, "pages");
      const row = page.locator("#page-list .page-row").first();
      await row.locator('[data-act="page-options"]').click();
      await row.locator('[data-act="page-delete"]').waitFor();
      await page.screenshot({ path: join(shots, "pages-last-page-deletable.png") });
      await row.locator('[data-act="page-delete"]').click();
      await page.waitForURL((u) => u.searchParams.get("page") !== first);
      await page.locator("#ink").waitFor();
      l = await listed(page, base);
      assert(l.pages.length === 1 && l.pages[0]!.id === pageOf(page), "after deleting the fresh page: " + JSON.stringify(l.pages));
      noErrors(watch, "delete every page");
    });

    await suite.step("pages: a deleted page opened by its link says so with Restore, and the pen writes nothing", async () => {
      await open(page, base + "/?page=p1");
      await page.locator("#page-gone").waitFor({ state: "visible" });
      assert(((await page.textContent("#page-gone")) ?? "").includes("This page was deleted."), "the banner's words");
      // Its ink is shown, kept; the pen adds nothing.
      await eventually("p1's ink is shown", async () => (await drawnCount(page)) === 1);
      await draw(page, penLine([120, 420], [460, 440]));
      await draw(page, penLine([120, 480], [460, 500]), "touch");
      await page.waitForLoadState("networkidle");
      assert((await drawnCount(page)) === 1, "the pen drew on a deleted page");
      assert((await stored(page, base, "p1")) === 1, "a stroke reached the server on a deleted page");
      // Its row is not listed as a live page; it is under Recently deleted.
      await openRow(page, "pages");
      assert((await page.locator("#page-list .page-row", { hasText: "Page 1" }).count()) === 0, "the deleted page is listed as live");
      await page.click("#deleted-pages > summary");
      await page.locator('#deleted-pages-list [data-act="page-restore"]').first().waitFor();
      await closeMenu(page);
      for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
        for (const scheme of ["light", "dark"] as const) {
          await page.setViewportSize(viewport);
          await page.emulateMedia({ colorScheme: scheme });
          await still(page);
          await page.screenshot({ path: join(shots, "pages-deleted-banner-" + name + "-" + scheme + ".png") });
          await openRow(page, "pages");
          if (!(await page.locator("#deleted-pages").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#deleted-pages > summary");
          await page.locator("#deleted-pages-list").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "pages-recently-deleted-" + name + "-" + scheme + ".png") });
          await closeMenu(page);
        }
      }
      await page.setViewportSize(IPAD);
      await page.emulateMedia({ colorScheme: "light" });
      await page.click('#page-gone [data-act="page-restore-here"]');
      // Restored, the page opens again: the banner is gone once it has.
      await page.locator("#page-gone").waitFor({ state: "hidden" });
      await page.waitForLoadState("networkidle");
      await page.locator("#ink").waitFor();
      assert(pageOf(page) === "p1", "Restore opened " + pageOf(page));
      await draw(page, penLine([120, 420], [460, 440]));
      await eventually("restored, the pen writes again", async () => (await stored(page, base, "p1")) === 2);
      noErrors(watch, "a deleted page by its link");
    });

    await suite.step("pages: a new page, drawn on, then My hand, then Notebook: you land on that page", async () => {
      await openMenu(page);
      await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== "p1"), page.click("#page-new")]);
      await page.locator("#ink").waitFor();
      const made = pageOf(page)!;
      await draw(page, penLine([100, 300], [420, 320]));
      await eventually("the new page holds a stroke", async () => (await stored(page, base, made)) === 1);
      await page.goto(base + "/hand.html");
      await page.click(".menu-btn");
      await Promise.all([page.waitForURL((u) => u.pathname === "/"), page.locator(PANEL + " a", { hasText: "Notebook" }).first().click()]);
      await page.locator("#ink").waitFor();
      await eventually("the notebook opens at the new page", async () => pageOf(page) === made);
      await eventually("its stroke is shown", async () => (await drawnCount(page)) === 1);
      noErrors(watch, "back to the notebook");
    });

    await suite.step("pages: Erased ink brings back ink undone, after the page was left", async () => {
      const here = pageOf(page)!;
      // One stroke from before; two drawn now and both undone.
      await draw(page, penLine([100, 400], [420, 420]));
      await draw(page, penLine([100, 460], [420, 480]));
      await eventually("three strokes", async () => (await stored(page, base, here)) === 3);
      await page.focus("#ink");
      await page.keyboard.press("Control+z");
      await page.keyboard.press("Control+z");
      await eventually("both undone", async () => (await stored(page, base, here)) === 1);
      await open(page, base + "/?page=" + here);
      await openRow(page, "erased-ink");
      // Two undos, sent in one batch or two: one or two hides, two strokes in all.
      await eventually("the hides listed", async () => (await page.locator('#erased-list [data-act="erased-back"]').count()) > 0);
      const words = await page.locator("#erased-list .row b").allTextContents();
      const counts = words.map((w) => /^(\d+) strokes?, just now$/.exec(w)?.[1]).map(Number);
      assert(counts.every((n) => n > 0) && counts.reduce((a, b) => a + b, 0) === 2, "the words: " + words.join(" | "));
      for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
        for (const scheme of ["light", "dark"] as const) {
          await page.setViewportSize(viewport);
          await page.emulateMedia({ colorScheme: scheme });
          await page.locator("#erased-ink").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "pages-erased-ink-" + name + "-" + scheme + ".png") });
        }
      }
      await page.setViewportSize(IPAD);
      await page.emulateMedia({ colorScheme: "light" });
      await page.locator('#erased-list [data-act="erased-back"]').first().click();
      const back = counts[0]!;
      await eventually(back + " back on the server", async () => (await stored(page, base, here)) === 1 + back);
      await eventually("and on the page", async () => (await drawnCount(page)) === 1 + back);
      await eventually("the rest listed", async () => (await page.locator('#erased-list [data-act="erased-back"]').count()) === counts.length - 1);
      await closeMenu(page);
      noErrors(watch, "erased ink");
    });
    await suite.step("pages: a delete still in flight when the page is left is written all the same", async () => {
      const here = pageOf(page)!;
      const away = await makePage(page, base, "Leave at once");
      await open(page, base + "/?page=" + here);
      await openRow(page, "pages");
      const row = page.locator("#page-list .page-row", { hasText: "Leave at once" });
      await row.locator('[data-act="page-options"]').click();
      await row.locator('[data-act="page-delete"]').click();
      // Left at once, without waiting for the answer.
      await page.goto(base + "/hand.html");
      await eventually("the server holds the delete", async () => (await listed(page, base)).removed.some((p) => p.id === away));
      // The request sent with keepalive outlives the page; the browser reports it as cancelled for the page that went.
      const seen = watch.take().filter((l) => !/^request failed: POST \S+\/api\/pages\/[a-z0-9-]+\/remove cancelled$/.test(l));
      assert(seen.length === 0, "leaving during a delete:\n" + seen.join("\n"));
    });
    await ctx.close();

    await suite.step("pages inside ro: a page deleted, My hand, Notebook: its ink is not shown and nothing is written on it", async () => {
      const state = new HostState();
      const { page: p, close } = await hostPage(browser, base, state, { viewport: IPAD });
      const w = watchPage(p);
      await open(p, base + "/?page=ro-one");
      await draw(p, penLine([100, 300], [420, 320]));
      await draw(p, penLine([100, 360], [420, 380]));
      await eventually("two strokes in the host's log", async () => state.entries.filter((e) => e.kind === "stroke.add").length === 2);
      // A second page, then back to the first, which is deleted from the menu.
      await openMenu(p);
      await Promise.all([p.waitForURL((u) => u.searchParams.get("page") !== "ro-one"), p.click("#page-new")]);
      await p.locator("#ink").waitFor();
      const second = pageOf(p)!;
      await open(p, base + "/?page=ro-one");
      await eventually("its two strokes", async () => (await drawnCount(p)) === 2);
      await deleteFromMenu(p, "ro-one");
      await p.waitForURL((u) => u.searchParams.get("page") === second);
      // As if the deleted page were the last opened here (its pagehide came last): it is still not opened.
      state.kv.set("lara-last-page", JSON.stringify("ro-one"));
      await p.goto(base + "/hand.html");
      await p.click(".menu-btn");
      await Promise.all([p.waitForURL((u) => u.pathname === "/"), p.locator(PANEL + " a", { hasText: "Notebook" }).first().click()]);
      await p.locator("#ink").waitFor();
      await eventually("the notebook opens at a live page", async () => pageOf(p) === second);
      assert((await drawnCount(p)) === 0, "the deleted page's ink is shown");
      // By its link, the deleted page takes no ink inside ro either.
      await open(p, base + "/?page=ro-one");
      await p.locator("#page-gone").waitFor({ state: "visible" });
      const before = state.entries.length;
      await draw(p, penLine([120, 420], [460, 440]));
      await p.waitForLoadState("networkidle");
      assert(state.entries.filter((e) => e.kind === "stroke.add").length === 2, "a stroke was written on a deleted page");
      assert(!state.entries.slice(before).some((e) => e.kind !== "canvas.view.set"), "a write on a deleted page: " + state.entries.slice(before).map((e) => e.kind).join());
      await p.screenshot({ path: join(shots, "pages-ro-deleted-banner.png") });
      noErrors(w, "inside ro");
      await close();
    });
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { mkdtemp } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { Suite: Runner } = await import("./harness.ts");
  const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1]! : await mkdtemp(join(tmpdir(), "lara-pages-shots-"));
  const browser = await webkit.launch({ headless: true });
  const suite = new Runner();
  try {
    await pagesSafetySteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
