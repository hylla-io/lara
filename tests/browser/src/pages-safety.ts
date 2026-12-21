/**
 * Deleting pages safely, on a server of its own (so deleting every page touches no other step):
 * - Delete p1 from ≡ › More › This page, then the page that opened, inside the Undo time: you land on a live page,
 *   never on one deleted.
 * - Delete every page: one fresh page is open, and it can be deleted too.
 * - A deleted page opened by its link says so, with Restore and a way back to the Library, and the pen writes nothing;
 *   Restore lets it write again.
 * - A new page, drawn on, then My hand, then Library: Continue is that page; inside ro (a fake appletHost) a page
 *   deleted, then My hand, then Library: Continue is a live page, the deleted one is not listed, and nothing is
 *   written on it.
 * - Erased ink: ink undone can be brought back after the page was left.
 * - A page deleted 45 days ago (by the page's clock) is still under Recently deleted, says "Deleted 6 weeks ago", sits
 *   behind Show more in a long list, and Restore brings it back; no line claims a time it is kept.
 * Screenshots: the banner and the menu's Recently deleted and Erased ink, 1180x820 and 390x844, light and dark.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { HostState, hostPage } from "./applet-log.ts";
import { assert, eventually, gotoWhileBusy, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, openMenu, openRow, PANEL } from "./notebook.ts";

const LIBRARY_READY = "html[data-library-ready]";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const IPAD = { width: 1180, height: 820 };
const DAY_MS = 86_400_000;
/** Rows Recently deleted shows before Show more (lara-sida library-data.ts BIN_PAGE). */
const BIN_ROWS = 50;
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

/** Deletes the open page from ≡ › More › This page; resolves once another page has opened in its place. */
async function deleteHere(page: Page): Promise<void> {
  const was = pageOf(page);
  await openRow(page, "page-more");
  await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== null && u.searchParams.get("page") !== was), page.click("#page-delete-here")]);
  await page.locator("#ink").waitFor();
}

/** From My hand, the menu's Library: the Library opens, ready. */
async function libraryFromHand(page: Page, base: string): Promise<void> {
  await page.goto(base + "/hand.html");
  await page.click(".menu-btn");
  await Promise.all([page.waitForURL((u) => u.pathname === "/" && u.searchParams.get("page") === null), page.locator(PANEL + " a", { hasText: "Library" }).first().click()]);
  await page.locator(LIBRARY_READY).waitFor({ state: "attached" });
}

export async function pagesSafetySteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    let first = "";

    await suite.step("pages: delete p1, then the page that opened, inside the Undo time: you land on a live page", async () => {
      await open(page, base + "/?page=p1");
      await draw(page, penLine([100, 300], [420, 320]));
      await eventually("p1 holds a stroke", async () => (await stored(page, base, "p1")) === 1);
      const titles = new Map([[await makePage(page, base, "Older"), "Older"], [await makePage(page, base, "Newer"), "Newer"]]);
      await open(page, base + "/?page=p1");
      await deleteHere(page);
      // The open page deleted: another page opens, with Undo for the delete.
      assert(titles.has(pageOf(page) ?? ""), "landed on " + pageOf(page));
      await page.locator('#applet-note [data-act="undo-delete"]').waitFor();
      const landed = pageOf(page)!;
      // Inside the Undo time, the page now open is deleted too: the next is neither of the two.
      await deleteHere(page);
      assert(titles.has(pageOf(page) ?? "") && pageOf(page) !== landed, "landed on " + pageOf(page));
      const left = pageOf(page)!;
      assert(await page.locator("#page-gone").isHidden(), "landed on a page that says it was deleted");
      const l = await listed(page, base);
      assert(l.pages.map((p) => p.id).join() === left, "live pages: " + l.pages.map((p) => p.id).join());
      assert(l.removed.map((p) => p.id).sort().join() === ["p1", landed].sort().join(), "removed: " + l.removed.map((p) => p.id).join());
      noErrors(watch, "delete two inside the Undo time");
    });

    await suite.step("pages: delete every page: one fresh page is open, and it can be deleted too", async () => {
      await deleteHere(page);
      first = pageOf(page)!;
      assert(first !== "p1", "landed on the deleted p1");
      let l = await listed(page, base);
      assert(l.pages.length === 1 && l.pages[0]!.id === first && l.pages[0]!.strokes === 0, "not one fresh page: " + JSON.stringify(l.pages));
      assert((await drawnCount(page)) === 0, "the fresh page shows ink");
      await openRow(page, "page-more");
      await page.locator("#page-delete-here").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "pages-last-page-deletable.png") });
      await closeMenu(page);
      await deleteHere(page);
      l = await listed(page, base);
      assert(l.pages.length === 1 && l.pages[0]!.id === pageOf(page), "after deleting the fresh page: " + JSON.stringify(l.pages));
      noErrors(watch, "delete every page");
    });

    await suite.step("pages: a deleted page opened by its link says so with Restore, and the pen writes nothing", async () => {
      await open(page, base + "/?page=p1");
      await page.locator("#page-gone").waitFor({ state: "visible" });
      assert(((await page.textContent("#page-gone")) ?? "").includes("This page was deleted."), "the banner's words");
      // A way back to the Library, at this page's project.
      assert((await page.getAttribute('#page-gone [data-act="page-gone-library"]', "href")) === "/?from=p1", "the banner's Library link: " + (await page.getAttribute('#page-gone [data-act="page-gone-library"]', "href")));
      // Its ink is shown, kept; the pen adds nothing.
      await eventually("p1's ink is shown", async () => (await drawnCount(page)) === 1);
      await draw(page, penLine([120, 420], [460, 440]));
      await draw(page, penLine([120, 480], [460, 500]), "touch");
      await page.waitForLoadState("networkidle");
      assert((await drawnCount(page)) === 1, "the pen drew on a deleted page");
      assert((await stored(page, base, "p1")) === 1, "a stroke reached the server on a deleted page");
      // Recently deleted is the Library's alone: the menu keeps no second list.
      await openMenu(page);
      assert((await page.locator("#deleted-pages").count()) === 0, "Recently deleted is in the menu as well as in the Library");
      await closeMenu(page);
      for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
        for (const scheme of ["light", "dark"] as const) {
          await page.setViewportSize(viewport);
          await page.emulateMedia({ colorScheme: scheme });
          await still(page);
          await page.screenshot({ path: join(shots, "pages-deleted-banner-" + name + "-" + scheme + ".png") });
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

    await suite.step("pages: a new page, drawn on, then My hand, then Library: Continue is that page, and opens it", async () => {
      await openMenu(page);
      await Promise.all([page.waitForURL((u) => u.searchParams.get("page") !== "p1"), page.click("#page-new")]);
      await page.locator("#ink").waitFor();
      const made = pageOf(page)!;
      await draw(page, penLine([100, 300], [420, 320]));
      await eventually("the new page holds a stroke", async () => (await stored(page, base, made)) === 1);
      await libraryFromHand(page, base);
      assert((await page.locator(".lib-tile.next").getAttribute("data-note")) === made, "Continue is not the new page: " + (await page.locator(".lib-tile.next").getAttribute("data-note")));
      await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
      await Promise.all([page.waitForURL((u) => u.searchParams.get("page") === made), page.click(".lib-tile.next .lib-open")]);
      await page.locator("#ink").waitFor();
      await eventually("its stroke is shown", async () => (await drawnCount(page)) === 1);
      noErrors(watch, "back to the page by Continue");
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
      // The page is served through a gate that holds the delete's answer until the page has gone, so the delete is
      // surely in flight when the page is left; the gate passes it on to the server only then.
      let leave = (): void => {};
      const left = new Promise<void>((r) => (leave = r));
      let held = 0;
      const gate = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
          const u = new URL(req.url);
          const body = req.method === "GET" || req.method === "HEAD" ? null : await req.arrayBuffer();
          if (/\/api\/pages\/[^/]+\/remove$/.test(u.pathname)) {
            held += 1;
            await left;
          }
          const headers = new Headers(req.headers);
          headers.delete("host");
          // The gate stands in for the server: a write from its page is a write from the server's own page.
          if (headers.has("origin")) headers.set("origin", base);
          return fetch(base + u.pathname + u.search, { method: req.method, headers, body, redirect: "manual" });
        },
      });
      const gated = "http://127.0.0.1:" + gate.port;
      try {
        await open(page, gated + "/?page=" + away);
        await openRow(page, "page-more");
        await page.click("#page-delete-here");
        await eventually("the delete sent", async () => held === 1);
        // Left at once, without waiting for the answer (page.goto would wait for the page to be quiet: the delete answered).
        await gotoWhileBusy(page, gated + "/hand.html");
        leave();
        assert(here !== away, "the same page twice");
        await eventually("the server holds the delete", async () => (await listed(page, base)).removed.some((p) => p.id === away));
        // The request sent with keepalive outlives the page; the browser reports it as cancelled for the page that went.
        const seen = watch.take().filter((l) => !/^request failed: POST \S+\/api\/pages\/[a-z0-9-]+\/remove cancelled$/.test(l));
        assert(seen.length === 0, "leaving during a delete:\n" + seen.join("\n"));
      } finally {
        leave();
        await gate.stop(true);
      }
    });
    await suite.step("pages: a page deleted long ago is still under Recently deleted, says when, a long list shows more, and Restore brings it back", async () => {
      const old = await makePage(page, base, "Long ago");
      const gone = await page.request.post(base + "/api/pages/" + old + "/remove", { data: {}, headers: { Origin: base } });
      assert(gone.ok(), "remove answered " + gone.status());
      // Deleted after it: more than one page of rows, so "Long ago" is behind Show more.
      for (let i = 0; i < BIN_ROWS; i++) {
        const id = await makePage(page, base, "Later " + i);
        const r = await page.request.post(base + "/api/pages/" + id + "/remove", { data: {}, headers: { Origin: base } });
        assert(r.ok(), "remove answered " + r.status());
      }
      const later = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
      const p = await later.newPage();
      const w = watchPage(p);
      // 45 days on by the page's clock: past the 30 days the list once kept, while the Mac still holds the page.
      await p.clock.setFixedTime(Date.now() + 45 * DAY_MS);
      await p.goto(base + "/?deleted=1");
      await p.locator(LIBRARY_READY).waitFor({ state: "attached" });
      const restore = p.locator('#lib-deleted-list [data-act="note-restore"][aria-label="Restore Long ago"]');
      const more = p.locator('#lib-deleted-list [data-act="bin-more"]');
      await more.waitFor();
      assert((await restore.count()) === 0, "the oldest row is shown before Show more");
      assert((await p.locator("#lib-deleted-list .lib-bin-row").count()) === BIN_ROWS, "the first page of rows: " + (await p.locator("#lib-deleted-list .lib-bin-row").count()));
      await more.click();
      await restore.waitFor();
      await more.waitFor({ state: "detached" });
      // Each row says when it was deleted; the line over the list claims no days; nothing says when a row goes.
      const row = (await p.locator("#lib-deleted-list .lib-bin-row", { has: p.locator('[aria-label="Restore Long ago"]') }).innerText()).replace(/\s+/g, " ");
      assert(row.includes("Deleted 6 weeks ago"), "the row says: " + row);
      const intro = (await p.textContent("#lib-bin-intro")) ?? "";
      assert(intro === "Deleted notes and projects stay here until you restore them or delete them for good.", "the line over the list says: " + intro);
      const said = await p.locator("#lib-main").innerText();
      assert(!/30 days|stay here for|Goes (in|today|tomorrow)|more days?\b/.test(said), "Recently deleted claims a time it keeps: " + said);
      await still(p);
      await p.screenshot({ path: join(shots, "pages-recently-deleted-long-ago.png") });
      await restore.click();
      await eventually("restored on the server", async () => (await listed(p, base)).pages.some((x) => x.id === old));
      await restore.waitFor({ state: "detached" });
      noErrors(w, "a page deleted long ago");
      await later.close();
    });

    await ctx.close();

    await suite.step("pages inside ro: a page deleted, My hand, Library: Continue is a live page, and nothing is written on the deleted one", async () => {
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
      await deleteHere(p);
      assert(pageOf(p) === second, "after the delete, opened " + pageOf(p));
      // As if the deleted page were the last opened here (its pagehide came last): Continue is still a live page.
      state.kv.set("lara-last-page", JSON.stringify("ro-one"));
      await libraryFromHand(p, base);
      assert((await p.locator(".lib-tile.next").getAttribute("data-note")) === second, "Continue is " + (await p.locator(".lib-tile.next").getAttribute("data-note")));
      assert((await p.locator('.lib-tile[data-note="ro-one"]').count()) === 0, "the deleted page is a tile");
      await p.locator("html[data-library-drawing]").waitFor({ state: "detached" });
      await Promise.all([p.waitForURL((u) => u.searchParams.get("page") === second), p.click(".lib-tile.next .lib-open")]);
      await p.locator("#ink").waitFor();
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
  const { testTmpBase } = await import("./test-tmp.ts");
  const { Suite: Runner } = await import("./harness.ts");
  const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1]! : await mkdtemp(join(testTmpBase(), "lara-pages-shots-"));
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
