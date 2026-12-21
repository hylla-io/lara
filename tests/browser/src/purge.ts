/**
 * Delete for good, on a server of its own (it deletes for good, so it touches no other step):
 * - Recently deleted: each row keeps Restore as its one action; its ⋯ ("Options for …") holds Delete for good, which
 *   asks once in plain words what goes, with Keep it focused; Escape and Keep it keep everything and give the focus back
 *   to the ⋯; Delete for good takes the row away, here and on the Mac, and the focus goes to the next row.
 * - A double tap on the row that asks never deletes, on phone and iPad, with the menu opened downward, upward, or at the
 *   top of the screen: the question stands, Keep it (or nothing) lies under the finger, and no tap answers it until every
 *   pointer is let go and the page has been quiet.
 * - After it, a restore and a second purge are refused, and a live note cannot be deleted for good.
 * - A deleted project: the same, and its notes stay.
 * - Inside ro (a fake appletHost): when the Mac's purge arrives in the host's log, the row leaves the list and the
 *   board keeps no stroke of the note; what this device wrote late is said once in the Library, by the note's name.
 * - In a browser with writing the Mac had not seen: it is handed to the Mac, which keeps it out of sight; the note open says it was deleted for good, with no Restore, empty, and
 *   nothing of it stays in the browser's own store or keys; another note's stays.
 * - Behind a write the Mac does not answer: the question makes way, the row says that it waits, and the delete goes, in the
 *   form this Lära knows, as the page is left. Alone and closed with Escape, its row says so too. One that got no answer
 *   and was done all the same is said as done; one that was not says that it may not be.
 * - The question waits for the Mac's list of devices: while it is on its way the option says so, and when it fails the
 *   question says the other devices could not be checked.
 * - Notes in a newer form than this Lära knows: the notebook and the Library say so in one line and send no write.
 * - Settings › Storage says how much erased ink there is, and that it stays.
 * - Every target is at least 44 px. Screenshots: the row's options and the question, 1180x820 and 390x844, light and dark.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { ACCEPT_FORMAT, HEADER_FORMAT, LARA_FORMAT, OLDER_WORDS } from "../../../apps/lara-delat/src/format.ts";
import { HostState, hostPage } from "./applet-log.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { draw } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

/** The question takes an answer by tap now (library-page.ts askPurge, tap-settle.ts). */
const SETTLED = '#lib-menu[data-settled="true"]';
const COPY_LINE = "Your Mac keeps a safety copy for 30 days.";
const TUTOR_LINE = "What you asked the tutor about it goes too. Explainers made from it stay.";
const LATE_LINE = "Ink written on another device and not synced yet goes too.";
/** Said by a client that knows this form of the notes (lara-delat format.ts); one that says nothing is taken for an older one. */
const KNOWS = { Accept: ACCEPT_FORMAT };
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
      const words = await p.locator("#lib-purge-words p").allTextContents();
      const asked = ["This note and its 2 strokes leave Lära on your Mac now, and your other devices when they next sync. This cannot be undone.", TUTOR_LINE, LATE_LINE, COPY_LINE];
      assert(JSON.stringify(words) === JSON.stringify(asked), "the question says: " + words.join(" | "));
      assert((await p.textContent("#lib-purge-h")) === "Delete Vectors for good?", "the question's head: " + (await p.textContent("#lib-purge-h")));
      assert((await focused(p)).startsWith("purge-keep|"), "the focus is on " + (await focused(p)) + ", not Keep it");
      await tall(p, '#lib-menu [data-act="purge-keep"]', "Keep it");
      await tall(p, '#lib-menu [data-act="purge-yes"]', "Delete for good");
      await p.locator(SETTLED).waitFor();
      assert((await p.getAttribute('#lib-menu [data-act="purge-yes"]', "aria-disabled")) === null, "Delete for good stays off after the quiet");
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
      await p.locator(SETTLED).waitFor();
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
      const restore = await p.request.post(base + "/api/pages/" + vectors + "/restore", { data: {}, headers: { Origin: base, ...KNOWS } });
      assert(restore.status() === 409 && ((await restore.json()) as { error: string }).error === "page-purged", "a restore answered " + restore.status());
      const old = await p.request.post(base + "/api/pages/" + vectors + "/restore", { data: {}, headers: { Origin: base } });
      assert(old.status() === 409 && ((await old.json()) as { message: string }).message.endsWith(OLDER_WORDS), "an older Lära's restore answered " + old.status());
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
      const words = await p.locator("#lib-purge-words p").allTextContents();
      assert(JSON.stringify(words) === JSON.stringify(["This project leaves Lära on your Mac now, and your other devices when they next sync. Its notes stay, in Notes. This cannot be undone.", COPY_LINE]), "the question says: " + words.join(" | "));
      await p.locator(SETTLED).waitFor();
      await p.click('#lib-menu [data-act="purge-yes"]');
      await p.locator('#lib-deleted-list [aria-label="Restore Geometry"]').waitFor({ state: "detached" });
      await eventually("gone from the Mac", async () => !(await read()).removed.some((x) => x.id === "geo"));
      noErrors(w, "a project");
    });

    await suite.step("Settings › Storage says how much erased ink there is, that it stays on the Mac, and what the page's list offers", async () => {
      await p.goto(base + "/settings.html");
      await p.locator("#storage-rows").waitFor({ state: "visible" });
      const rows = await p.locator("#storage-rows dt").allTextContents();
      assert(rows.includes("Erased ink"), "the rows are " + rows.join(", "));
      const all = (await p.textContent("#storage-rows")) ?? "";
      assert(all.includes("Ink you undo or rub out stays on your Mac, as part of your notes. A page's Erased ink list offers the last 30 days."), "Storage says: " + all);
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
        await q.locator(SETTLED).waitFor();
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

    await suite.step("the question names a device the Mac has not heard from since the note was deleted, on iPad and phone, and stays on the screen", async () => {
      for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
        const c = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
        const q = await c.newPage();
        const qw = watchPage(q);
        await q.route("**/api/devices", (r) => r.fulfill({ json: [{ id: "a", label: "iPad", pairedAt: 1, revoked: false, lastSeen: Date.now() - 26 * 3_600_000 }, { id: "b", label: "iPhone", pairedAt: 1, revoked: false, lastSeen: Date.now() + 60_000 }] }));
        await openBin(q, base);
        await q.click('#lib-deleted-list [aria-label="Options for Kept note"]');
        await q.click('#lib-menu [data-act="purge"]');
        await q.locator(SETTLED).waitFor();
        const words = await q.locator("#lib-purge-words p").allTextContents();
        assert(/^Ink written on another device and not synced yet goes too\. iPad has not synced since (yesterday|\d+ \w+)\.$/.test(words[2] ?? ""), "the question says: " + words.join(" | "));
        assert(words[3] === COPY_LINE + " ro's own record on a paired device keeps it longer.", "the question says: " + words.join(" | "));
        const box = (await q.locator("#lib-menu").boundingBox())!;
        assert(box.y >= 0 && box.y + box.height <= viewport.height + 1, "the question leaves the screen: " + JSON.stringify(box));
        await still(q);
        await q.screenshot({ path: join(shots, "purge-ask-device-" + name + ".png") });
        await q.keyboard.press("Escape");
        noErrors(qw, "a device not heard from, " + name);
        await c.close();
      }
    });

    await suite.step("the question waits for the list of devices: the option says it is checking; closed meanwhile, no question comes; an answer that fails is said, not passed over", async () => {
      const c = await browser.newContext({ viewport: IPAD, deviceScaleFactor: 2, hasTouch: true });
      const q = await c.newPage();
      const qw = watchPage(q);
      /** Each request for the list waits here until the step answers it. */
      const held: ((how: "ok" | "fail") => Promise<void>)[] = [];
      let asked = 0;
      await q.route("**/api/devices", async (r) => {
        asked += 1;
        held.push((how) => (how === "ok" ? r.fulfill({ json: [{ id: "a", label: "iPad", pairedAt: 1, revoked: false, lastSeen: null }] }) : r.fulfill({ status: 503, json: { error: "busy", message: "busy" } })));
      });
      const answer = async (how: "ok" | "fail"): Promise<void> => {
        for (const h of held.splice(0)) await h(how);
      };
      await openBin(q, base);
      await eventually("the list asked for as Recently deleted opens", async () => asked === 1);
      const more = q.locator('#lib-deleted-list [aria-label="Options for Kept note"]');
      const option = q.locator('#lib-menu [data-act="purge"]');
      await more.click();
      await eventually("asked for again with the options", async () => asked === 2);
      await option.click();
      await q.locator("#lib-menu", { hasText: "Checking your other devices…" }).waitFor();
      assert((await q.locator('#lib-menu [data-act="purge-yes"]').count()) === 0, "the question came before the devices were known");
      await still(q);
      await q.screenshot({ path: join(shots, "purge-checking-ipad-light.png") });
      // Closed while it is checking: the answer opens nothing.
      await q.keyboard.press("Escape");
      await answer("ok");
      await more.click();
      assert((await q.getAttribute("#lib-menu", "role")) === "menu", "a question came by itself");
      await option.click();
      await q.locator("#lib-menu", { hasText: "Checking your other devices…" }).waitFor();
      await answer("ok");
      await q.locator(SETTLED).waitFor();
      assert((await q.locator("#lib-purge-words p").allTextContents())[2] === LATE_LINE + " iPad has not synced yet.", "the question says: " + (await q.locator("#lib-purge-words p").allTextContents()).join(" | "));
      await q.keyboard.press("Escape");
      await more.click();
      await option.click();
      await answer("fail");
      await q.locator(SETTLED).waitFor();
      const words = await q.locator("#lib-purge-words p").allTextContents();
      assert(words[2] === LATE_LINE + " Lära could not check your other devices.", "the question says: " + words.join(" | "));
      await still(q);
      await q.screenshot({ path: join(shots, "purge-ask-unknown-ipad-light.png") });
      await q.keyboard.press("Escape");
      await q.setViewportSize(PHONE);
      await q.emulateMedia({ colorScheme: "dark" });
      await more.click();
      await option.click();
      await q.locator("#lib-menu", { hasText: "Checking your other devices…" }).waitFor();
      await still(q);
      await q.screenshot({ path: join(shots, "purge-checking-phone-dark.png") });
      await answer("fail");
      await q.locator(SETTLED).waitFor();
      await still(q);
      await q.screenshot({ path: join(shots, "purge-ask-unknown-phone-dark.png") });
      await q.keyboard.press("Escape");
      const wrong = qw.take().filter((e) => !/503/.test(e));
      assert(wrong.length === 0, "the list of devices:\n" + wrong.join("\n"));
      await c.close();
    });

    await suite.step("behind a write the Mac does not answer: the question makes way, the row says that it waits for the Mac, and the delete goes as the page is left", async () => {
      for (const [name, viewport, scheme] of [["ipad-light", IPAD, "light"], ["ipad-dark", IPAD, "dark"], ["phone-light", PHONE, "light"], ["phone-dark", PHONE, "dark"]] as const) {
        const c = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, colorScheme: scheme });
        const q = await c.newPage();
        const id = await makeNote(q, base, "Waits " + name, 0);
        await remove(q, base, id);
        // The first pin gets no answer, in the page itself: a last send of a page that goes must meet no route of the test's.
        await q.addInitScript(() => {
          const real = window.fetch;
          let hung = false;
          window.fetch = ((...a: Parameters<typeof fetch>) => {
            if (String(a[0]).endsWith("/purge")) localStorage.setItem("test-purge", JSON.stringify({ accept: new Headers(a[1]?.headers).get("accept"), keepalive: a[1]?.keepalive === true }));
            if (hung || !String(a[0]).endsWith("/api/library/pin")) return real(...a);
            hung = true;
            return new Promise(() => undefined);
          }) as typeof fetch;
        });
        await q.goto(base + "/?project=" + "notes");
        await q.locator(LIBRARY_READY).waitFor({ state: "attached" });
        await q.locator("#lib-notes .lib-more").first().click();
        await q.click('#lib-menu [data-act="pin"]');
        if (viewport === PHONE) await q.click("#lib-back");
        await q.click("#lib-deleted");
        await q.locator('#lib-deleted-list [aria-label="Options for Waits ' + name + '"]').click();
        await q.click('#lib-menu [data-act="purge"]');
        await q.locator(SETTLED).waitFor();
        await q.click('#lib-menu [data-act="purge-yes"]');
        await q.locator("#lib-menu").waitFor({ state: "hidden" });
        assert((await focused(q)) === "bin-options|Options for Waits " + name, "the focus is on " + (await focused(q)));
        const row = q.locator("#lib-deleted-list .lib-bin-row", { has: q.locator('[aria-label="Restore Waits ' + name + '"]') });
        await row.locator(".small", { hasText: "Waiting for your Mac" }).waitFor();
        assert((await row.locator("button").first().getAttribute("aria-description")) === "Waiting for your Mac", "the row does not say so to a screen reader");
        // Drawn again (the page turned, another row changed), it still says so.
        await q.evaluate(() => void dispatchEvent(new PopStateEvent("popstate")));
        await row.locator(".small", { hasText: "Waiting for your Mac" }).waitFor();
        assert((await listed(q, base)).removed.some((x) => x.id === id), "the delete did not wait its turn");
        await still(q);
        await q.screenshot({ path: join(shots, "purge-waiting-" + name + ".png") });
        await q.goto(base + "/settings.html");
        await eventually("deleted for good on the Mac", async () => !(await listed(q, base)).removed.some((x) => x.id === id));
        const sent = await q.evaluate(() => localStorage.getItem("test-purge"));
        assert(sent === JSON.stringify({ accept: ACCEPT_FORMAT, keepalive: true }), "it went as " + sent);
        await c.close();
      }
    });

    await suite.step("no answer to a delete for good: closed with Escape its row says that it waits; done all the same it is said as done, not done it says that it may not be", async () => {
      const c = await browser.newContext({ viewport: IPAD, deviceScaleFactor: 2, hasTouch: true });
      const q = await c.newPage();
      const [done, not] = [await makeNote(q, base, "Done unheard", 0), await makeNote(q, base, "Never heard", 0)];
      for (const id of [done, not]) await remove(q, base, id);
      let go: () => void = () => undefined;
      let held = 0;
      let reaches = true;
      await q.route("**/purge", async (r) => {
        if (reaches) await r.fetch();
        await new Promise<void>((resolve) => {
          go = resolve;
          held += 1;
        });
        await r.abort();
      });
      await openBin(q, base);
      const ask = async (name: string): Promise<void> => {
        await q.locator('#lib-deleted-list [aria-label="Options for ' + name + '"]').click();
        await q.click('#lib-menu [data-act="purge"]');
        await q.locator(SETTLED).waitFor();
        await q.click('#lib-menu [data-act="purge-yes"]');
      };
      await ask("Done unheard");
      await eventually("done on the Mac", async () => !(await listed(q, base)).removed.some((x) => x.id === done));
      await q.keyboard.press("Escape");
      const row = q.locator("#lib-deleted-list .lib-bin-row", { has: q.locator('[aria-label="Restore Done unheard"]') });
      await row.locator(".small", { hasText: "Waiting for your Mac" }).waitFor();
      go();
      await row.waitFor({ state: "detached" });
      await eventually("said", async () => ((await q.textContent("#announce")) ?? "").includes("Done unheard was deleted for good."));
      reaches = false;
      await ask("Never heard");
      await eventually("asked", async () => held === 2);
      go();
      await q.locator("#lib-said", { hasText: "Lära on your Mac did not answer, so this may not be deleted yet. Look again when it is back." }).waitFor();
      assert((await focused(q)) === "bin-options|Options for Never heard", "the focus is on " + (await focused(q)));
      await still(q);
      await q.screenshot({ path: join(shots, "purge-unheard-ipad-light.png") });
      await c.close();
    });

    await suite.step("notes in a newer form than this Lära: the notebook and the Library say so in one line over the page, and no write is sent", async () => {
      for (const [name, viewport, scheme] of [["ipad-light", IPAD, "light"], ["ipad-dark", IPAD, "dark"], ["phone-light", PHONE, "light"], ["phone-dark", PHONE, "dark"]] as const) {
        const c = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true, colorScheme: scheme });
        const q = await c.newPage();
        const writes: string[] = [];
        // The Mac as a later Lära would answer: the same answers, a higher number.
        await q.route("**/api/**", async (r) => {
          if (r.request().method() !== "GET") writes.push(r.request().method() + " " + new URL(r.request().url()).pathname);
          const got = await r.fetch();
          await r.fulfill({ response: got, headers: { ...got.headers(), [HEADER_FORMAT.toLowerCase()]: String(LARA_FORMAT + 1) } });
        });
        for (const [where, path, ready] of [["library", "/", LIBRARY_READY], ["settings", "/settings.html", "#app"], ["notebook", "/?page=" + keep + "-new", "#ink"]] as const) {
          await q.goto(base + path);
          await q.locator(ready).waitFor({ state: "attached" });
          const line = q.locator('[role="alert"]', { hasText: OLDER_WORDS });
          await line.waitFor({ state: "visible" });
          assert((await line.count()) === 1, where + ": said " + (await line.count()) + " times");
          const box = (await line.boundingBox())!;
          assert(box.x >= 0 && box.y >= 0 && box.x + box.width <= viewport.width, where + ": the line leaves the screen: " + JSON.stringify(box));
          if (where !== "notebook") {
            const app = (await q.locator("#app").boundingBox())!;
            assert(box.y + box.height <= app.y, where + ": the line hides the page: " + JSON.stringify([box, app]));
          } else {
            const btn = (await q.locator(".menu-btn").boundingBox())!;
            assert(box.x >= btn.x + btn.width || box.x + box.width <= btn.x || box.y >= btn.y + btn.height, "the line lies over ≡: " + JSON.stringify([box, btn]));
            writes.length = 0;
            await draw(q, penLine([120, 300], [320, 320]));
            await eventually("the stroke waits on this device", async () => ((await q.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 1 stroke"));
            await q.waitForLoadState("networkidle");
            assert(writes.length === 0, "written over newer notes: " + writes.join(", "));
          }
          await still(q);
          await q.screenshot({ path: join(shots, "purge-newer-" + where + "-" + name + ".png") });
        }
        await c.close();
      }
    });

    await suite.step("a double tap on Delete for good… deletes nothing: Keep it, or nothing, lies under the finger, and no tap answers until all is quiet", async () => {
      for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
        const c = await browser.newContext({ viewport, deviceScaleFactor: 2, hasTouch: true });
        const q = await c.newPage();
        const qw = watchPage(q);
        const ids: string[] = [];
        for (let i = 1; i <= 14; i++) {
          const id = await makeNote(q, base, name + " " + String(i).padStart(2, "0"), 0);
          await remove(q, base, id);
          ids.push(id);
        }
        await openBin(q, base);
        const posts: string[] = [];
        q.on("request", (r) => void (r.method() === "POST" && r.url().endsWith("/purge") && posts.push(r.url())));
        /** The options of the first, a middle or the last row on the screen opened, then two taps at the row that asks. */
        const twice = async (where: "top" | "middle" | "bottom", how: "touch" | "mouse"): Promise<void> => {
          const label = await q.evaluate((at) => {
            const seen = [...document.querySelectorAll<HTMLElement>('#lib-deleted-list [data-act="bin-options"]')].filter((e) => e.getBoundingClientRect().top >= 0 && e.getBoundingClientRect().bottom <= innerHeight);
            const mid = (e: HTMLElement): number => Math.abs(e.getBoundingClientRect().top - innerHeight / 2);
            const e = at === "top" ? seen[0]! : at === "bottom" ? seen.at(-1)! : [...seen].sort((a, b) => mid(a) - mid(b))[0]!;
            return e.getAttribute("aria-label")!;
          }, where);
          await q.locator('#lib-deleted-list [aria-label="' + label + '"]').click();
          const ask = q.locator('#lib-menu [data-act="purge"]');
          await ask.waitFor();
          await still(q);
          const b = (await ask.boundingBox())!;
          const at = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
          const what = name + " " + where + " " + how;
          if (how === "touch") {
            await q.touchscreen.tap(at.x, at.y);
            await q.touchscreen.tap(at.x, at.y);
          } else await q.mouse.dblclick(at.x, at.y);
          await q.locator('#lib-menu [data-act="purge-yes"]').waitFor();
          const under = await q.evaluate(({ x, y }) => {
            const e = document.elementFromPoint(x, y);
            return (e?.closest("[data-act]")?.getAttribute("data-act") ?? "") + (e?.closest("#lib-menu") !== null ? " in the question" : "");
          }, at);
          if (viewport === PHONE || where === "middle") assert(under === "purge-keep in the question", what + ": under the finger is " + JSON.stringify(under));
          assert(!under.startsWith("purge-yes"), what + ": Delete for good lies under the finger");
          await q.locator(SETTLED).waitFor();
          assert(await q.locator('#lib-menu [data-act="purge-yes"]').isVisible(), what + ": the second tap closed the question");
          assert(posts.length === 0, what + ": the double tap deleted for good");
          const box = (await q.locator("#lib-menu").boundingBox())!;
          assert(box.y >= 0 && box.y + box.height <= viewport.height + 1, what + ": the question leaves the screen: " + JSON.stringify(box));
          if (where !== "middle") await q.screenshot({ path: join(shots, "purge-ask-" + name + "-" + where + ".png") });
          // After the quiet the same point keeps it, by one tap.
          await q.click('#lib-menu [data-act="purge-keep"]');
          await q.locator("#lib-menu").waitFor({ state: "hidden" });
        };
        for (const where of ["middle", "bottom", "top"] as const) for (const how of ["touch", "mouse"] as const) await twice(where, how);
        // A tap on Delete for good itself, before the quiet, is no answer either.
        await q.locator('#lib-deleted-list [aria-label="Options for ' + name + ' 07"]').click();
        await q.click('#lib-menu [data-act="purge"]');
        const early = await q.evaluate(() => {
          const yes = document.querySelector<HTMLElement>('#lib-menu [data-act="purge-yes"]')!;
          const was = document.querySelector<HTMLElement>("#lib-menu")!.dataset.settled;
          yes.click();
          return was;
        });
        assert(early === "false", "the question took an answer at once: " + early);
        await q.locator(SETTLED).waitFor();
        assert(posts.length === 0, name + ": a tap before the quiet deleted for good");
        await q.keyboard.press("Escape");
        const left = (await listed(q, base)).removed.map((x) => x.id);
        assert(ids.every((id) => left.includes(id)), name + ": a note is gone from Recently deleted");
        noErrors(qw, "double taps on " + name);
        // Then the answer, given on purpose, is taken: the fourteen go, and the next step starts clean.
        for (const id of ids) assert((await q.request.post(base + "/api/pages/" + id + "/purge", { data: {}, headers: { Origin: base } })).ok(), "a purge was refused");
        await c.close();
      }
    });

    await suite.step("in a browser with ink the Mac never had: the open note says it was deleted for good, empty and with no Restore; nothing of it stays here, all of another note does", async () => {
      const c = await browser.newContext({ viewport: IPAD, deviceScaleFactor: 2, hasTouch: true });
      const q = await c.newPage();
      const other = await makeNote(q, base, "Stays", 1);
      const gone = await makeNote(q, base, "Goes", 1);
      const waiting = await makeNote(q, base, "Waits", 1);
      const qw = watchPage(q);
      const store = () =>
        q.evaluate(
          () =>
            new Promise<{ ink: string[]; outbox: string[]; meta: string[] }>((resolve, reject) => {
              const open = indexedDB.open("lara-canvas", 1);
              open.onerror = () => reject(new Error("the store does not open"));
              open.onsuccess = () => {
                const tx = open.result.transaction(["ink", "outbox", "meta"], "readonly");
                const ink = tx.objectStore("ink").getAll();
                const outbox = tx.objectStore("outbox").getAll();
                const meta = tx.objectStore("meta").getAllKeys();
                tx.oncomplete = () => {
                  open.result.close();
                  resolve({ ink: ink.result.map((x: { page: string }) => x.page), outbox: outbox.result.map((x: { page: string }) => x.page), meta: meta.result.map(String) });
                };
              };
            }),
        );
      const mine = (id: string) => q.evaluate((page) => Object.keys(localStorage).filter((k) => k.includes(page) || (k !== "lara.purged" && (localStorage.getItem(k) ?? "").includes(page))), id);
      // Two notes with a stroke each that waits on this device: the Mac does not take changes meanwhile.
      const ops = /\/api\/ops$/;
      await q.route(ops, (r) => r.abort());
      for (const id of [waiting, gone]) {
        await q.goto(base + "/?page=" + id);
        await q.locator("#ink").waitFor();
        await q.evaluate((page) => localStorage.setItem("lara-paper:" + page, '{"colour":"auto","style":"grid"}'), id);
        await draw(q, penLine([200, 500], [600, 520]));
        await eventually("the stroke waits here", async () => (await store()).outbox.includes(id));
      }
      for (const id of [waiting, gone]) {
        await remove(q, base, id);
        assert((await q.request.post(base + "/api/pages/" + id + "/purge", { data: {}, headers: { Origin: base } })).ok(), "the purge was refused");
      }
      await q.unroute(ops);
      await q.evaluate(() => void dispatchEvent(new Event("online")));
      const banner = q.locator("#page-gone");
      await banner.waitFor({ state: "visible" });
      await eventually("the banner's words", async () => ((await banner.textContent()) ?? "").includes("This page was deleted for good.What you wrote here on this device came too late to be shown. Your Mac keeps it for 30 days."));
      assert(await q.locator('[data-act="page-restore-here"]').isHidden(), "a page deleted for good offers Restore");
      await eventually("no ink on the page", async () => ((await q.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 0 strokes"));
      assert(await q.locator("#refused.note").isHidden(), "the lost stroke is listed as refused by the Mac");
      await still(q);
      await q.screenshot({ path: join(shots, "purge-page-ipad-light.png") });
      await q.setViewportSize(PHONE);
      await q.emulateMedia({ colorScheme: "dark" });
      await still(q);
      await q.screenshot({ path: join(shots, "purge-page-phone-dark.png") });
      await q.setViewportSize(IPAD);
      await q.emulateMedia({ colorScheme: "light" });
      await eventually("nothing of either note in this browser's store", async () => {
        const s = await store();
        return ![...s.ink, ...s.outbox, ...s.meta].some((k) => k.includes(gone) || k.includes(waiting));
      });
      for (const id of [gone, waiting]) assert((await mine(id)).length === 0, "kept of a note deleted for good: " + (await mine(id)).join(", "));
      const s = await store();
      assert(s.ink.includes(other) && s.meta.includes("cursor:" + other), "another note's ink left this browser: " + JSON.stringify(s));
      // The other note that lost writing is said in the Library, once, until it is read.
      await openBin(q, base);
      await q.locator("#lib-lost").waitFor({ state: "visible" });
      const lost = await q.locator("#lib-lost p").allTextContents();
      assert(lost.length === 1 && lost[0] === "“Waits” was deleted for good on your Mac. What you wrote on it on this device came too late to be shown. Your Mac keeps it for 30 days.", "the Library says: " + lost.join(" | "));
      // And so it does: the stroke the Mac had and the one that came late, of each note.
      const copies = (await (await q.request.get(base + "/api/pages/recoverable")).json()) as { recoverable: { id: string; strokes: number }[] };
      for (const id of [gone, waiting]) assert(copies.recoverable.find((x) => x.id === id)?.strokes === 2, "the Mac's copies hold: " + JSON.stringify(copies.recoverable));
      await tall(q, '#lib-lost [data-act="lost-read"]', "OK", true);
      await still(q);
      await q.screenshot({ path: join(shots, "purge-lost-ipad-light.png") });
      await q.setViewportSize(PHONE);
      await q.emulateMedia({ colorScheme: "dark" });
      await still(q);
      await q.screenshot({ path: join(shots, "purge-lost-phone-dark.png") });
      await q.setViewportSize(IPAD);
      await q.emulateMedia({ colorScheme: "light" });
      await q.click('#lib-lost [data-act="lost-read"]');
      await q.locator("#lib-lost").waitFor({ state: "hidden" });
      await openBin(q, base);
      await q.waitForLoadState("networkidle");
      assert(await q.locator("#lib-lost").isHidden(), "the loss is said again after it was read");
      // The address opened again is no new, blank page.
      await q.goto(base + "/?page=" + gone);
      await banner.waitFor({ state: "visible" });
      await draw(q, penLine([200, 300], [600, 320]));
      await q.waitForLoadState("networkidle");
      const l = await listed(q, base);
      assert(![...l.pages, ...l.removed].some((x) => x.id === gone || x.id === waiting), "a note deleted for good is listed again");
      // The changes held back above, and the Mac's 409 for a note that is gone, are this step's own; nothing else went wrong.
      const wrong = qw.take().filter((e) => !/^request failed: POST \S+\/api\/ops /.test(e) && !/^error status: 409 POST \S+\/api\/ops$/.test(e) && !/status of 409/.test(e));
      assert(wrong.length === 0, "a browser with writing not sent:\n" + wrong.join("\n"));
      await c.close();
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
      add("page.purge", { v: 1, page: "ro-gone", upto: {} });
      await q.reload();
      await q.locator(LIBRARY_READY).waitFor({ state: "attached" });
      await q.locator('#lib-deleted-list [aria-label="Restore ro-gone"]').waitFor({ state: "detached" });
      // The Mac held none of this device's strokes (upto): the Library says so, and says it once.
      await q.locator("#lib-lost").waitFor({ state: "visible" });
      const said = await q.locator("#lib-lost p").allTextContents();
      assert(said.length === 1 && said[0]!.endsWith("What you wrote on it on this device came too late to be shown. Your Mac keeps it for 30 days."), "the Library says: " + said.join(" | "));
      await q.click('#lib-lost [data-act="lost-read"]');
      await q.locator("#lib-lost").waitFor({ state: "hidden" });
      assert(![...state.kv.keys()].some((k) => k.includes("ro-gone")), "ro's keys still name the note: " + [...state.kv.keys()].join(", "));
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

    await suite.step("inside ro: once a pull brought the mark of a newer form, every open says so, a stroke is still kept, and nothing else is written to the host's log", async () => {
      const state = new HostState();
      const { page: q, close } = await hostPage(browser, base, state, { viewport: IPAD });
      await q.goto(base + "/?page=ro-newer");
      await q.locator("#ink").waitFor();
      await draw(q, penLine([100, 300], [420, 320]));
      await eventually("a stroke in the host's log", async () => state.entries.some((e) => e.kind === "stroke.add"));
      state.entries.push({ order: state.entries.length + 1, id: crypto.randomUUID(), device: "mac-page", seq: 1, time: Date.now(), kind: "log.format", payload: { v: 1, format: LARA_FORMAT + 1 }, mine: false, sent: true });
      const line = q.locator('[role="alert"]', { hasText: OLDER_WORDS });
      const held = state.entries.length;
      // The first open reads the mark from the log, the second from the page's own cache.
      for (const open of ["first", "second"]) {
        await q.waitForLoadState("networkidle");
        await q.reload();
        await q.locator("#ink").waitFor();
        await line.waitFor({ state: "visible" });
        await eventually("the note's ink on the " + open + " open", async () => ((await q.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 1 stroke"));
      }
      await draw(q, penLine([100, 500], [420, 520]));
      await eventually("the stroke in the host's log", async () => state.entries.length > held);
      await q.waitForLoadState("networkidle");
      await q.reload();
      await q.locator("#ink").waitFor();
      await line.waitFor({ state: "visible" });
      await eventually("both strokes after a reopen", async () => ((await q.getAttribute("#ink", "aria-label")) ?? "").startsWith("Canvas, 2 strokes"));
      assert(!/could not keep/i.test(await q.content()), "≡ says a stroke was not kept");
      const wrote = state.entries.slice(held).map((e) => e.kind);
      assert(wrote.length === 1 && wrote[0] === "stroke.add", "written over newer notes: " + JSON.stringify(wrote));
      await still(q);
      await q.screenshot({ path: join(shots, "purge-newer-ro-ipad-light.png") });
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
