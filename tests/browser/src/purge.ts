/**
 * Delete for good, on a server of its own (it deletes for good, so it touches no other step):
 * - Recently deleted: each row keeps Restore as its one action; its ⋯ ("Options for …") holds Delete for good, which
 *   asks once in plain words what goes, with Keep it focused; Escape and Keep it keep everything and give the focus back
 *   to the ⋯; Delete for good takes the row away, here and on the Mac, and the focus goes to the next row.
 * - After it, a restore and a second purge are refused, and a live note cannot be deleted for good.
 * - A deleted project: the same, and its notes stay.
 * - Inside ro (a fake appletHost): when the Mac's purge arrives in the host's log, the row leaves the list and the
 *   board keeps no stroke of the note.
 * - Settings › Storage says in one line that erased ink goes by the same choices.
 * - Every target is at least 44 px. Screenshots: the row's options and the question, 1180x820 and 390x844, light and dark.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { HostState, hostPage } from "./applet-log.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { draw } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const LIBRARY_READY = "html[data-library-ready]";
const IPAD = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };

interface Listed {
  pages: { id: string; title: string }[];
  removed: { id: string; title: string }[];
}
const listed = async (page: Page, base: string): Promise<Listed> => (await (await page.request.get(base + "/api/pages")).json()) as Listed;
const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

async function makeNote(page: Page, base: string, title: string, strokes: number): Promise<string> {
  const res = await page.request.post(base + "/api/pages", { data: { title }, headers: { Origin: base } });
  assert(res.ok(), "POST /api/pages answered " + res.status());
  const id = ((await res.json()) as { page: { id: string } }).page.id;
  if (strokes > 0) {
    await page.goto(base + "/?page=" + id);
    await page.locator("#ink").waitFor();
    for (let i = 0; i < strokes; i++) await draw(page, penLine([120, 200 + i * 60], [520, 220 + i * 60]));
    await eventually(strokes + " strokes on the Mac", async () => ((await (await page.request.get(base + "/api/strokes?page=" + id)).json()) as { strokes: unknown[] }).strokes.length === strokes);
    // The page's preview is kept once its edits settle; it is left only then, so no preview of it is sent after it is deleted.
    await eventually("the preview kept", async () => id in (((await (await page.request.get(base + "/api/library")).json()) as { thumbs: Record<string, unknown> }).thumbs ?? {}), 10_000);
    await page.goto("about:blank");
  }
  return id;
}

async function remove(page: Page, base: string, id: string): Promise<void> {
  const res = await page.request.post(base + "/api/pages/" + id + "/remove", { data: {}, headers: { Origin: base } });
  assert(res.ok(), "remove answered " + res.status());
}

async function openBin(page: Page, base: string): Promise<void> {
  await page.goto(base + "/?deleted=1");
  await page.locator(LIBRARY_READY).waitFor({ state: "attached" });
  await page.locator("#lib-deleted-list").waitFor();
}

const focused = (page: Page): Promise<string> => page.evaluate(() => (document.activeElement?.getAttribute("data-act") ?? "") + "|" + (document.activeElement?.getAttribute("aria-label") ?? ""));

async function tall(page: Page, selector: string, what: string, wide = false): Promise<void> {
  const box = await page.locator(selector).first().boundingBox();
  assert(box !== null && box.height >= 44 && (!wide || box.width >= 44), what + " is smaller than 44 px: " + JSON.stringify(box));
}

export async function purgeSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    const ctx = await browser.newContext({ viewport: IPAD, deviceScaleFactor: 2, hasTouch: true });
    const p = await ctx.newPage();
    const w = watchPage(p);
    let vectors = "";
    let keep = "";

    await suite.step("Recently deleted: Restore is the row's one action; its ⋯ holds Delete for good, which asks once with Keep it focused", async () => {
      vectors = await makeNote(p, base, "Vectors", 2);
      keep = await makeNote(p, base, "Kept note", 0);
      await remove(p, base, vectors);
      await remove(p, base, keep);
      await openBin(p, base);
      const row = p.locator("#lib-deleted-list .lib-bin-row", { has: p.locator('[aria-label="Restore Vectors"]') });
      await row.waitFor();
      assert((await row.locator("button").count()) === 2, "a row has " + (await row.locator("button").count()) + " buttons");
      const more = row.locator('[data-act="bin-options"]');
      assert((await more.getAttribute("aria-label")) === "Options for Vectors", "the ⋯ is named " + (await more.getAttribute("aria-label")));
      assert((await more.getAttribute("aria-haspopup")) === "menu", "the ⋯ does not say it opens a menu");
      await tall(p, '#lib-deleted-list [data-act="note-restore"]', "Restore");
      await tall(p, '#lib-deleted-list [data-act="bin-options"]', "the row's ⋯", true);
      await more.click();
      await p.locator('#lib-menu [data-act="purge"]').waitFor();
      assert((await p.getAttribute("#lib-menu", "role")) === "menu", "the options are not a menu");
      assert((await focused(p)).startsWith("purge|"), "the focus is on " + (await focused(p)));
      await still(p);
      await p.screenshot({ path: join(shots, "purge-options-ipad-light.png") });
      await p.click('#lib-menu [data-act="purge"]');
      await p.locator('#lib-menu [data-act="purge-yes"]').waitFor();
      assert((await p.getAttribute("#lib-menu", "role")) === "alertdialog", "the question is a " + (await p.getAttribute("#lib-menu", "role")));
      const words = (await p.textContent("#lib-purge-words")) ?? "";
      assert(words === "This note and its 2 strokes are removed from this Mac and every device. This cannot be undone.", "the question says: " + words);
      assert((await p.textContent("#lib-purge-h")) === "Delete Vectors for good?", "the question's head: " + (await p.textContent("#lib-purge-h")));
      assert((await focused(p)).startsWith("purge-keep|"), "the focus is on " + (await focused(p)) + ", not Keep it");
      await tall(p, '#lib-menu [data-act="purge-keep"]', "Keep it");
      await tall(p, '#lib-menu [data-act="purge-yes"]', "Delete for good");
      await still(p);
      await p.screenshot({ path: join(shots, "purge-ask-ipad-light.png") });
      // Escape keeps everything, and the focus is back on the row's ⋯.
      await p.keyboard.press("Escape");
      await p.locator("#lib-menu").waitFor({ state: "hidden" });
      assert((await focused(p)) === "bin-options|Options for Vectors", "after Escape the focus is on " + (await focused(p)));
      assert((await listed(p, base)).removed.some((x) => x.id === vectors), "Escape deleted the note");
      noErrors(w, "the question");
    });

    await suite.step("by keyboard alone: Enter opens the options, Enter asks, Enter on the focused Keep it keeps it; then Delete for good takes the row away", async () => {
      await p.keyboard.press("Enter");
      await p.locator('#lib-menu [data-act="purge"]').waitFor();
      await p.keyboard.press("Enter");
      await p.locator('#lib-menu [data-act="purge-keep"]').waitFor();
      await p.keyboard.press("Enter");
      await p.locator("#lib-menu").waitFor({ state: "hidden" });
      assert((await focused(p)) === "bin-options|Options for Vectors", "after Keep it the focus is on " + (await focused(p)));
      assert((await listed(p, base)).removed.some((x) => x.id === vectors), "Keep it deleted the note");
      await p.keyboard.press("Enter");
      await p.locator('#lib-menu [data-act="purge"]').waitFor();
      await p.keyboard.press("Enter");
      await p.locator('#lib-menu [data-act="purge-yes"]').waitFor();
      await p.click('#lib-menu [data-act="purge-yes"]');
      await p.locator('#lib-deleted-list [aria-label="Restore Vectors"]').waitFor({ state: "detached" });
      await eventually("gone from the Mac's lists", async () => {
        const l = await listed(p, base);
        return !l.pages.some((x) => x.id === vectors) && !l.removed.some((x) => x.id === vectors);
      });
      await eventually("said", async () => ((await p.textContent("#announce")) ?? "").includes("Vectors was deleted for good."));
      // The focus is on the row that is next now.
      assert((await focused(p)) === "note-restore|Restore Kept note", "after the delete the focus is on " + (await focused(p)));
      noErrors(w, "delete for good");
    });

    await suite.step("after it: no restore and no second purge; a live note is never deleted for good", async () => {
      const restore = await p.request.post(base + "/api/pages/" + vectors + "/restore", { data: {}, headers: { Origin: base } });
      assert(restore.status() === 409 && ((await restore.json()) as { error: string }).error === "page-purged", "a restore answered " + restore.status());
      const again = await p.request.post(base + "/api/pages/" + vectors + "/purge", { data: {}, headers: { Origin: base } });
      assert(again.status() === 409, "a second purge answered " + again.status());
      const live = await makeNote(p, base, "Live", 0);
      const refused = await p.request.post(base + "/api/pages/" + live + "/purge", { data: {}, headers: { Origin: base } });
      assert(refused.status() === 409 && ((await refused.json()) as { error: string }).error === "page-live", "a live note's purge answered " + refused.status());
      assert((await listed(p, base)).pages.some((x) => x.id === live), "the live note went");
    });

    await suite.step("a deleted project: Delete for good says its notes stay, and it leaves the list", async () => {
      const read = async () => (await (await p.request.get(base + "/api/projects")).json()) as { projects: { id: string }[]; removed: { id: string }[] };
      const made = await p.request.post(base + "/api/projects/entry", { data: { v: 1, kind: "parm.project.set", payload: { v: 1, project: "geo", name: "Geometry", order: "V", base: [] } }, headers: { Origin: base } });
      assert(made.ok(), "the project was not made: " + made.status());
      const id = ((await made.json()) as { id: string }).id;
      const gone = await p.request.post(base + "/api/projects/entry", { data: { v: 1, kind: "parm.project.remove", payload: { v: 1, project: "geo", base: [id] } }, headers: { Origin: base } });
      assert(gone.ok(), "the project was not deleted: " + gone.status());
      await openBin(p, base);
      await p.click('#lib-deleted-list [aria-label="Options for Geometry"]');
      await p.click('#lib-menu [data-act="purge"]');
      const words = (await p.textContent("#lib-purge-words")) ?? "";
      assert(words === "This project is removed from this Mac and every device. Its notes stay, in Notes. This cannot be undone.", "the question says: " + words);
      await p.click('#lib-menu [data-act="purge-yes"]');
      await p.locator('#lib-deleted-list [aria-label="Restore Geometry"]').waitFor({ state: "detached" });
      await eventually("gone from the Mac", async () => !(await read()).removed.some((x) => x.id === "geo"));
      noErrors(w, "a project");
    });

    await suite.step("Settings › Storage says in one line that erased ink goes by the same choices", async () => {
      await p.goto(base + "/settings.html");
      await p.locator("#storage-kept").waitFor({ state: "visible" });
      const line = (await p.textContent("#storage-erased-rule")) ?? "";
      assert(line === "Ink you undo or rub out is kept the same way, from when it went, and at least a day.", "Storage says: " + line);
      await p.locator("#storage-sect").evaluate((e) => e.scrollIntoView({ block: "start" }));
      await still(p);
      await p.screenshot({ path: join(shots, "purge-storage-ipad-light.png") });
      noErrors(w, "Storage");
    });
    await ctx.close();

    await suite.step("the question on the phone and in dark: a sheet, Keep it focused, every target 44 px", async () => {
      for (const [name, viewport, scheme] of [["phone-light", PHONE, "light"], ["phone-dark", PHONE, "dark"], ["ipad-dark", IPAD, "dark"]] as const) {
        const c = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, colorScheme: scheme });
        const q = await c.newPage();
        const qw = watchPage(q);
        const id = await makeNote(q, base, "Dark " + name, 0);
        await remove(q, base, id);
        await openBin(q, base);
        await q.click('#lib-deleted-list [aria-label="Options for Dark ' + name + '"]');
        await q.locator('#lib-menu [data-act="purge"]').waitFor();
        await still(q);
        await q.screenshot({ path: join(shots, "purge-options-" + name + ".png") });
        await q.click('#lib-menu [data-act="purge"]');
        await q.locator('#lib-menu [data-act="purge-yes"]').waitFor();
        if (viewport === PHONE) assert(await q.locator("#lib-menu.sheet").isVisible(), "on the phone the question is not a sheet");
        assert((await focused(q)).startsWith("purge-keep|"), "the focus is on " + (await focused(q)));
        await tall(q, '#lib-menu [data-act="purge-keep"]', "Keep it");
        await tall(q, '#lib-menu [data-act="purge-yes"]', "Delete for good");
        await tall(q, '#lib-deleted-list [data-act="bin-options"]', "the row's ⋯", true);
        await still(q);
        await q.screenshot({ path: join(shots, "purge-ask-" + name + ".png") });
        await q.keyboard.press("Escape");
        await q.locator("#lib-menu").waitFor({ state: "hidden" });
        noErrors(qw, name);
        await c.close();
      }
    });

    await suite.step("inside ro: when the Mac's purge arrives in the host's log, the row leaves Recently deleted and no stroke of the note stays", async () => {
      const state = new HostState();
      const { page: q, close } = await hostPage(browser, base, state, { viewport: IPAD });
      const qw = watchPage(q);
      await q.goto(base + "/?page=ro-gone");
      await q.locator("#ink").waitFor();
      await draw(q, penLine([100, 300], [420, 320]));
      await eventually("a stroke in the host's log", async () => state.entries.some((e) => e.kind === "stroke.add"));
      // Deleted on this device (as the notebook writes it), then deleted for good on the Mac, which the next pull brings.
      const add = (kind: string, payload: Record<string, unknown>) =>
        state.entries.push({ order: state.entries.length + 1, id: crypto.randomUUID(), device: "mac-page", seq: state.entries.length + 1, time: Date.now(), kind, payload, mine: false, sent: true } as never);
      add("page.remove", { v: 1, page: "ro-gone" });
      await q.waitForLoadState("networkidle");
      await q.goto(base + "/?deleted=1");
      await q.locator(LIBRARY_READY).waitFor({ state: "attached" });
      await q.locator('#lib-deleted-list [aria-label="Restore ro-gone"]').waitFor();
      add("page.purge", { v: 1, page: "ro-gone" });
      await q.reload();
      await q.locator(LIBRARY_READY).waitFor({ state: "attached" });
      await q.locator('#lib-deleted-list [aria-label="Restore ro-gone"]').waitFor({ state: "detached" });
      const cached = await q.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open("lara-applet-board", 1);
            open.onsuccess = () => {
              const get = open.result.transaction("board", "readonly").objectStore("board").get("entries");
              get.onsuccess = () => resolve(JSON.stringify(get.result ?? null));
              get.onerror = () => resolve("error");
            };
            open.onerror = () => resolve("error");
          }),
      );
      assert(cached !== "error" && cached !== "null", "the board's cache could not be read: " + cached);
      assert(!cached.includes('"stroke"'), "the board's cache still holds a stroke of the note");
      assert(cached.includes('"purged"'), "the board's cache holds no stub of the note");
      noErrors(qw, "inside ro");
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
  const shots = process.argv.includes("--shots") ? process.argv[process.argv.indexOf("--shots") + 1]! : await mkdtemp(join(tmpdir(), "lara-purge-shots-"));
  const browser = await webkit.launch({ headless: true });
  const suite = new Runner();
  try {
    await purgeSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
