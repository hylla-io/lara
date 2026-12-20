/**
 * What the developer met the first time he wrote with the Pencil on a real iPad, at iPad
 * (1180x820) and phone (390x844) sizes, on a lara-server of its own in this process whose reader
 * is a fake OpenRouter behind a fake fetch (no network, no model; a test key that is not a key):
 * - The reading service busy (429 with Retry-After): the section says "The reading service is
 *   busy. Trying again…" while it is tried again, then the busy words naming the provider with
 *   "Try again" as the one action; the failed tries cost 0 in the ledger. Try again, now answered:
 *   the result stands in place of the ink, from its top-left, the ink hidden; the card has
 *   "Show my ink" (kept on the server for every device), and More names the model that read it.
 * - A picture keeps everything inside the marked box, ink crossing its edge cut there, at 2 pixels
 *   a unit, with no paper baked in; the page draws the section's own ink again on the paper it has now.
 * - Two-finger tap undoes, three-finger tap redoes, with the Pencil in use, without moving the
 *   view; a two-finger drag still moves the page; the palm with the Pencil down undoes nothing.
 * - Paper on the menu's first level: black paper, ink shown light on it, "Use for new pages".
 * - Pages: the page's name heads the menu with "All saved"; New page; the Library, from the menu's first row,
 *   lists them most recent first; a note's options there delete it, at once, with Undo, and Recently deleted keeps it.
 */
import { tempDir } from "./test-tmp.ts";
import { readFile, rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, openCard, openMenu, openRow, PANEL } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const BUSY = "The reading service is busy. Trying again…";
const BUSY_FINAL = "The reading service is busy right now. Your ink is safe. Try again.";
/** Who turned it away, behind the closed "Where it goes" under the busy words. */
const BUSY_ROUTE = "Wafer is rate-limited.";
const READ_MODEL = "vendor/reader-model";
/** The model as the card says it: its human name. */
const READ_WORDS = "Reader Model";

/** The fake OpenRouter: busy (429, Retry-After 1, naming the provider Wafer) or answering with LaTeX. */
function fakeOpenRouter() {
  let mode: "busy" | "ok" = "busy";
  let calls = 0;
  const empty = { kind: "latex", text: "", latex: "x^2+1=5", lean: "", nodes: [], edges: [], note: "", doubts: [] };
  const fetch = (async (url: unknown) => {
    if (!String(url).endsWith("/chat/completions")) throw new Error("no network in the browser test");
    calls += 1;
    if (mode === "busy") return new Response(JSON.stringify({ error: { message: READ_MODEL + " is temporarily rate-limited upstream", code: 429, metadata: { provider_name: "Wafer" } } }), { status: 429, headers: { "retry-after": "1", "content-type": "application/json" } });
    return new Response(JSON.stringify({ model: READ_MODEL, provider: "wafer", choices: [{ message: { role: "assistant", content: JSON.stringify(empty) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.0001 } }), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, set: (m: "busy" | "ok") => void (mode = m), calls: () => calls };
}

async function firstUseServer() {
  const data = await tempDir("lara-first-use-browser-");
  const reader = fakeOpenRouter();
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    // A test key that is not a key: the reader is "ready" and every call goes to the fake fetch.
    env: (n) => (n === "OPENROUTER_API_KEY" ? "test-key-not-a-key" : undefined),
    readModel: READ_MODEL,
    providers: ["wafer"],
    fetch: reader.fetch,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    data,
    reader,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const count = async (page: Page): Promise<number> => Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);

async function fresh(page: Page, base: string, pg: string): Promise<void> {
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

/** The page's own outbox is answered (the dot says saved): only then may a step leave the page. */
async function allSaved(page: Page): Promise<void> {
  await eventually("All saved", async () => (await page.getAttribute("#app", "data-sync")) === "saved");
}

interface Region {
  readonly id: string;
  readonly state: string;
  readonly rect: { x: number; y: number; w: number; h: number };
  readonly show?: string;
  readonly image?: { blob: string; width: number; height: number };
}
async function regions(page: Page, base: string, pg: string): Promise<Region[]> {
  return ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: Region[] }).regions;
}

/** Marks a section by dragging the section tool from corner to corner; the convert sheet opens. */
async function mark(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  await chooseTool(page, "section");
  await draw(page, penLine(from, to, 16));
  await page.locator("#region-menu").waitFor();
}

/** Runs in the page: touches that land together and lift together (a tap), or move together first (a drag). */
async function touches(args: { points: number[][]; move?: number[]; ids: number }): Promise<void> {
  const target = document.querySelector("#ink")!;
  const o = target.getBoundingClientRect();
  const fire = (type: string, id: number, x: number, y: number, buttons: number): void => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === args.ids, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y }));
  };
  args.points.forEach(([x = 0, y = 0], i) => fire("pointerdown", args.ids + i, x, y, 1));
  if (args.move) {
    for (let k = 1; k <= 8; k++) args.points.forEach(([x = 0, y = 0], i) => fire("pointermove", args.ids + i, x + ((args.move![0] ?? 0) * k) / 8, y + ((args.move![1] ?? 0) * k) / 8, 1));
  }
  args.points.forEach(([x = 0, y = 0], i) => fire("pointerup", args.ids + i, x + (args.move?.[0] ?? 0), y + (args.move?.[1] ?? 0), 0));
}

/** Runs in the page: the colours of a stored picture at the given pixels, each the darkest in a 7-pixel square round it. */
async function pictureAt(args: { key: string; at: number[][] }): Promise<{ w: number; h: number; px: number[][]; raw: number[][] }> {
  const img = new Image();
  img.src = "/api/blob/" + args.key;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const x = c.getContext("2d")!;
  x.drawImage(img, 0, 0);
  const px = args.at.map(([px0 = 0, py0 = 0]) => {
    let best = [255, 255, 255, 255];
    for (let dy = -3; dy <= 3; dy++) {
      for (let dx = -3; dx <= 3; dx++) {
        const d = [...x.getImageData(Math.max(0, px0 + dx), Math.max(0, py0 + dy), 1, 1).data];
        // Only what is drawn counts: a clear pixel is no ink.
        if (d[3]! >= 128 && d[0]! + d[1]! + d[2]! < best[0]! + best[1]! + best[2]!) best = d;
      }
    }
    return best;
  });
  const raw = args.at.map(([px0 = 0, py0 = 0]) => [...x.getImageData(px0, py0, 1, 1).data]);
  return { w: c.width, h: c.height, px, raw };
}

export async function firstUseSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await firstUseServer();
  const base = server.base;
  let pointer = 9000;
  try {
    for (const [name, viewport] of SIZES) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const narrow = name === "phone";
      const x0 = narrow ? 30 : 120;
      const w = narrow ? 300 : 420;

      await suite.step("first use (" + name + "): the reading service busy is said plainly and tried again; failed tries cost nothing; Try again converts in place", async () => {
        const pg = "busy-" + name;
        server.reader.set("busy");
        await fresh(page, base, pg);
        for (let i = 0; i < 3; i++) await draw(page, penLine([x0 + 20, 200 + i * 40], [x0 + w - 40, 206 + i * 40]));
        await eventually("three strokes", async () => (await count(page)) === 3);
        await mark(page, [x0, 170], [x0 + w, 330]);
        await page.click('#region-menu [data-want="latex"]');
        await page.click('#region-menu [data-act="convert"]');
        const status = page.locator("#overlay .region-status");
        await eventually("the busy line while it is tried again", async () => ((await status.textContent().catch(() => "")) ?? "").includes(BUSY), 15_000);
        assert(await page.locator("#overlay .region-shimmer").isVisible(), "no shimmer on the converting section's edge");
        await page.screenshot({ path: join(shots, name + "-first-busy-trying.png") });
        await eventually("the busy words, naming the provider, with Try again", async () => ((await status.textContent().catch(() => "")) ?? "").includes(BUSY_FINAL) && (await status.locator('[data-act="try-again"]').isVisible()), 25_000);
        assert((await status.locator("button").count()) === 1, "more than one action under the section");
        assert(((await status.locator("details.route").textContent()) ?? "").includes(BUSY_ROUTE), "Where it goes does not name the provider: " + (await status.textContent()));
        assert((await count(page)) === 3, "the ink is not safe");
        await page.screenshot({ path: join(shots, name + "-first-busy-failed.png") });
        // Four tries, each turned away before it ran: booked at 0, with no estimate, so the daily cap is untouched.
        const ledger = (await readFile(join(server.data, "ledger.jsonl"), "utf8")).trim().split("\n").map((l) => JSON.parse(l) as { outcome: string; costUsd?: number; costEstimateUsd?: number });
        const refused = ledger.filter((e) => e.outcome === "provider-error");
        assert(refused.length >= 4 && refused.every((e) => e.costUsd === 0 && e.costEstimateUsd === undefined), "the busy tries were booked: " + JSON.stringify(ledger));
        server.reader.set("ok");
        await status.locator('[data-act="try-again"]').click();
        await eventually("converted on the second press", async () => (await regions(page, base, pg))[0]?.state === "converted", 15_000);
        const [r] = await regions(page, base, pg);
        assert(r !== undefined, "no section");
        const plate = page.locator('#overlay [data-plate="' + r.id + '"]');
        await plate.locator("svg.math").waitFor();
        const p = (await plate.boundingBox())!;
        assert(Math.abs(p.x - r.rect.x) <= 1.5 && Math.abs(p.y - r.rect.y) <= 1.5 && Math.abs(p.width - r.rect.w) <= 1.5, "the result is not in place of the ink: " + JSON.stringify([p, r.rect]));
        assert(!(await plate.evaluate((e) => e.classList.contains("near"))), "the result is beside the ink, not in its place");
        const m = (await plate.locator("svg.math").boundingBox())!;
        assert(Math.abs(m.x - r.rect.x) <= 2 && Math.abs(m.y - r.rect.y) <= 2, "the result does not start at the ink's top-left: " + JSON.stringify([m, r.rect]));
        assert((await plate.evaluate((e) => getComputedStyle(e).pointerEvents)) === "none", "the result takes the pen's pointer");
        assert((await page.locator("#overlay .result:not([hidden])").count()) === 0, "a card opened by itself");
        await page.screenshot({ path: join(shots, name + "-first-in-place.png") });
        // One small handle opens the card: Show my ink, kept on the server for every device; More names the model, who served it and what it cost.
        await openCard(page, r.id);
        const card = page.locator("#card-" + r.id);
        const cardSays = (await card.textContent()) ?? "";
        // The model by its name and the cost in words, once; never its id or a price to four places.
        assert(((await card.locator(".read-by").textContent()) ?? "") === "Read by " + READ_WORDS + " · under a cent.", "the card does not say the model and what it cost: " + cardSays);
        assert(cardSays.split("Read by").length === 2 && !cardSays.includes(READ_MODEL) && !cardSays.includes("$0.0"), "the card repeats the model or shows its id: " + cardSays);
        // Who served it, behind a closed "Where it goes".
        assert(((await card.locator("details.route").textContent()) ?? "").includes("Served by Wafer."), "Where it goes does not say who served it: " + cardSays);
        await page.screenshot({ path: join(shots, name + "-first-card.png") });
        await card.locator('[data-act="show-ink"]').click();
        await plate.waitFor({ state: "detached" });
        await eventually("the show is kept on the server", async () => (await regions(page, base, pg))[0]?.show === "ink");
        // The server has it before the page has its answer: leaving now would cut the PUT short.
        await allSaved(page);
        await page.reload();
        await page.locator('#overlay .handle[aria-controls="card-' + r.id + '"]').waitFor();
        assert((await page.locator('#overlay [data-plate="' + r.id + '"]').count()) === 0, "after a reload the result covers the ink again");
        await openCard(page, r.id);
        // The page's own PUT must have its answer before the next step navigates, or the navigation cancels it
        // (the server may hold the change before the browser has the reply).
        const putAnswered = page.waitForResponse((res) => res.url().endsWith("/api/canvas/region") && res.request().method() === "PUT");
        await page.locator("#card-" + r.id + ' [data-act="show-ink"]').click();
        await page.locator('#overlay [data-plate="' + r.id + '"]').waitFor();
        await putAnswered;
        await eventually("back to the result on the server", async () => (await regions(page, base, pg))[0]?.show === "result");
        await allSaved(page);
        noErrors(watch, "busy " + name);
      });

      await suite.step("first use (" + name + "): a picture keeps everything inside the marked box, at 2 pixels a unit, with no paper baked in; the page draws its ink on the paper", async () => {
        const pg = "picture-" + name;
        await fresh(page, base, pg);
        await openRow(page, "paper");
        await page.click('[data-paper-colour="cream"]');
        await closeMenu(page);
        const top = 300;
        // Inside; across both edges (it joins the section); mostly outside, its foot inside (it does not join, and is shown cut at the edge).
        await draw(page, penLine([x0 + 40, top + 40], [x0 + w - 60, top + 50]));
        await draw(page, penLine([x0 - 20, top + 100], [x0 + w + 20, top + 110]));
        await draw(page, penLine([x0 + w - 30, top - 80], [x0 + w - 30, top + 30]));
        await eventually("three strokes", async () => (await count(page)) === 3);
        await mark(page, [x0, top], [x0 + w, top + 160]);
        await page.click('#region-menu [data-want="image"]');
        await page.click('#region-menu [data-act="convert"]');
        await eventually("kept as a picture", async () => (await regions(page, base, pg))[0]?.state === "converted", 15_000);
        const r = (await regions(page, base, pg))[0]!;
        assert(r.image !== undefined, "no picture kept");
        const foot = [Math.round((x0 + w - 30 - r.rect.x) * 2), Math.round((top + 20 - r.rect.y) * 2)];
        const got = await page.evaluate(pictureAt, { key: r.image.blob, at: [[1, 1], foot, [Math.round((x0 + w / 2 - r.rect.x) * 2), Math.round((top + 105 - r.rect.y) * 2)]] });
        assert(Math.abs(got.w - Math.round(r.rect.w * 2)) <= 2 && Math.abs(got.h - Math.round(r.rect.h * 2)) <= 2, "the picture is not the marked box at 2x: " + JSON.stringify([got.w, got.h, r.rect]));
        const [corner, cut, across] = got.px;
        assert(got.raw[0]![3] === 0, "the picture has a ground baked in: " + JSON.stringify(got.raw[0]));
        assert(corner![3] === 255 && corner![0] === 255, "the picture's corner holds ink: " + JSON.stringify(corner));
        const dark = (c: number[]): boolean => c[0]! + c[1]! + c[2]! < 300;
        assert(dark(cut!), "the stroke that crosses the box's edge is missing from the picture: " + JSON.stringify(cut));
        assert(dark(across!), "the stroke across the box is missing: " + JSON.stringify(across));
        // While the ink is kept, the page draws the section's own ink again in its place, on this paper, with no ground.
        const img = page.locator('#overlay [data-plate="' + r.id + '"] svg.picture-ink');
        await img.waitFor();
        const ib = (await img.boundingBox())!;
        assert(Math.abs(ib.x - r.rect.x) <= 1.5 && Math.abs(ib.y - r.rect.y) <= 1.5 && Math.abs(ib.width - r.rect.w) <= 1.5, "the picture does not lie on its box: " + JSON.stringify([ib, r.rect]));
        await page.screenshot({ path: join(shots, name + "-first-picture.png") });
        noErrors(watch, "picture " + name);
      });

      await suite.step("first use (" + name + "): two-finger tap undoes and three-finger tap redoes with the Pencil in use, the view still; a drag still pans; a palm with the Pencil down undoes nothing", async () => {
        const pg = "taps-" + name;
        await fresh(page, base, pg);
        assert((await page.locator("#ink").evaluate((e) => getComputedStyle(e).touchAction)) === "none", "the canvas lets the browser take touches");
        for (let i = 0; i < 3; i++) await draw(page, penLine([x0 + 10, 200 + i * 50], [x0 + 200, 206 + i * 50]));
        await eventually("three strokes", async () => (await count(page)) === 3);
        const lifted = await page.evaluate(() => performance.now());
        // A hand landing within half a second of the Pencil is a palm; this tap is a deliberate one, after that.
        await eventually("the palm window has passed", async () => page.evaluate((t) => performance.now() - t > 700, lifted), 3000);
        const view = await page.getAttribute("#ink", "data-view");
        const two = [[x0 + 60, 520], [x0 + 140, 530]];
        await page.evaluate(touches, { points: two, ids: (pointer += 10) });
        await eventually("two-finger tap undoes", async () => (await count(page)) === 2);
        assert((await page.textContent("#tap-toast")) === "Undone" && (await page.locator("#tap-toast").isVisible()), "no small Undone word");
        await page.screenshot({ path: join(shots, name + "-first-tap-undo.png") });
        await page.evaluate(touches, { points: two, ids: (pointer += 10) });
        await eventually("again: undoes again", async () => (await count(page)) === 1);
        await page.evaluate(touches, { points: [[x0 + 60, 520], [x0 + 120, 530], [x0 + 180, 525]], ids: (pointer += 10) });
        await eventually("three-finger tap redoes", async () => (await count(page)) === 2);
        assert((await page.textContent("#tap-toast")) === "Redone", "no small Redone word");
        assert((await page.getAttribute("#ink", "data-view")) === view, "a tap moved the view");
        await page.evaluate(touches, { points: two, move: [90, 60], ids: (pointer += 10) });
        await eventually("a two-finger drag moves the page", async () => (await page.getAttribute("#ink", "data-view")) !== view);
        assert((await count(page)) === 2, "a two-finger drag undid or redid");
        // The Pencil down, a palm with two fingers on the glass: nothing is undone.
        const before = await count(page);
        await page.evaluate(() => {
          const t = document.querySelector("#ink")!;
          const o = t.getBoundingClientRect();
          const ev = (type: string, id: number, kind: string, x: number, y: number, b: number) =>
            t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: kind, isPrimary: true, button: 0, buttons: b, pressure: b ? 0.5 : 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y }));
          ev("pointerdown", 7001, "pen", 200, 600, 1);
          ev("pointerdown", 7002, "touch", 260, 640, 1);
          ev("pointerdown", 7003, "touch", 300, 650, 1);
          ev("pointerup", 7002, "touch", 260, 640, 0);
          ev("pointerup", 7003, "touch", 300, 650, 0);
          ev("pointerup", 7001, "pen", 200, 600, 0);
        });
        await eventually("the Pencil's dot is kept", async () => (await count(page)) >= before);
        assert((await count(page)) >= before, "a palm with the Pencil down undid");
        noErrors(watch, "taps " + name);
      });

      await suite.step("first use (" + name + "): Paper is on the menu's first level: black paper, ink shown light on it, and Use for new pages", async () => {
        const pg = "paper-" + name;
        await fresh(page, base, pg);
        await draw(page, penLine([x0 + 20, 220], [x0 + 260, 240]));
        await eventually("a stroke", async () => (await count(page)) === 1);
        await openMenu(page);
        assert(await page.locator("#paper > summary").isVisible(), "Paper is not on the first level");
        await page.click("#paper > summary");
        await page.click('[data-paper-colour="black"]');
        await page.click('[data-paper="grid"]');
        assert((await page.getAttribute('[data-paper-colour="black"]', "aria-pressed")) === "true", "black is not marked");
        await page.click("#paper-for-new");
        assert(((await page.textContent("#paper-for-new")) ?? "") === "New pages use this paper", "Use for new pages did not take");
        // Saved for every device, said in one line, with the one quiet offer to keep it here only.
        await eventually("the paper saved for all", async () => ((await page.textContent("#paper-said")) ?? "") === "New pages start on this paper, on all your devices.");
        assert(((await page.textContent("#paper-offer")) ?? "") === "Only on this device" && (await page.locator("#paper-offer").isVisible()), "no Only on this device offer");
        // Only on this device: kept here, and the Mac (every other device) goes back to no paper for new pages.
        await page.click("#paper-offer");
        await eventually("kept here only", async () => ((await page.textContent("#paper-said")) ?? "").startsWith("Kept on this device only."));
        const shared = (await (await page.request.get(base + "/api/settings")).json()) as { paper?: unknown };
        assert(shared.paper === undefined, "the shared paper did not go back: " + JSON.stringify(shared.paper));
        assert(((await page.textContent("#paper-for-new")) ?? "") === "New pages use this paper", "this device lost its paper for new pages");
        await page.screenshot({ path: join(shots, name + "-first-paper-menu.png") });
        await closeMenu(page);
        assert((await page.locator("#main").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgb(0, 0, 0)", "the paper is not black");
        // The stored colour is unchanged; the colour shown is light on black.
        const ink = await page.evaluate(([x = 0, y = 0]) => {
          const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
          const k = devicePixelRatio || 1;
          let best = 0;
          for (let dx = -4; dx <= 4; dx++) for (let dy = -4; dy <= 4; dy++) {
            const d = c.getContext("2d")!.getImageData(Math.round(x * k) + dx, Math.round(y * k) + dy, 1, 1).data;
            if (d[3]! > 200) best = Math.max(best, d[0]! + d[1]! + d[2]!);
          }
          return best;
        }, [x0 + 140, 230]);
        assert(ink > 360, "the ink is not shown light on black paper: " + ink);
        const stored = ((await (await page.request.get(base + "/api/strokes?page=" + pg)).json()) as { strokes: { color?: string }[] }).strokes;
        assert(stored[0]?.color === "currentColor", "the stored colour changed: " + stored[0]?.color);
        await page.screenshot({ path: join(shots, name + "-first-paper-black.png") });
        // A new page starts on the paper chosen for new pages.
        await openMenu(page);
        await Promise.all([page.waitForURL((u) => !u.search.includes(pg)), page.click("#page-new")]);
        await page.waitForLoadState("networkidle");
        await page.locator("#ink").waitFor();
        assert((await page.locator("#main").evaluate((e) => getComputedStyle(e).backgroundColor)) === "rgb(0, 0, 0)", "the new page is not on black paper");
        await openRow(page, "paper");
        await page.click('[data-paper-colour="auto"]');
        await page.click("#paper-for-new");
        await closeMenu(page);
        noErrors(watch, "paper " + name);
      });

      await suite.step("first use (" + name + "): the menu is headed by the page's name with All saved; New page; the Library most recent first; delete with Undo", async () => {
        await fresh(page, base, "pages-" + name);
        await draw(page, penLine([x0 + 20, 220], [x0 + 200, 230]));
        await eventually("a stroke", async () => (await count(page)) === 1);
        await openMenu(page);
        // A page with no name yet is "Untitled", as the Library says it: never its id.
        assert(((await page.textContent("#page-rename")) ?? "").includes("Untitled") && !((await page.textContent("#page-rename")) ?? "").includes("pages-" + name), "the menu is not headed by the page's name: " + (await page.textContent("#page-rename")));
        await eventually("All saved shows in the menu", async () => ((await page.textContent(PANEL + " .menu-sync")) ?? "").includes("All saved"));
        await page.screenshot({ path: join(shots, name + "-first-menu.png") });
        await page.click("#page-rename");
        await page.fill("#rename-input", "Limits " + name);
        await page.press("#rename-input", "Enter");
        await eventually("renamed", async () => ((await page.textContent("#page-rename")) ?? "").includes("Limits " + name));
        await eventually("the name is kept on the server", async () => ((await (await page.request.get(base + "/api/pages")).json()) as { pages: { title: string }[] }).pages.some((p) => p.title === "Limits " + name));
        // A new page, made after: the newest.
        await Promise.all([page.waitForURL((u) => !u.search.includes("pages-" + name)), page.click("#page-new")]);
        await page.waitForLoadState("networkidle");
        await page.locator("#ink").waitFor();
        const made = new URL(page.url()).searchParams.get("page")!;
        await draw(page, penLine([x0 + 20, 220], [x0 + 200, 230]));
        await eventually("the new page holds a stroke", async () => (await count(page)) === 1);
        // The Library, from ≡'s first row: this project's notes, the one open now first (Continue), then the newest.
        await openMenu(page);
        await page.click("#shell-library");
        await page.locator("html[data-library-ready]").waitFor({ state: "attached" });
        await eventually("the notes, most recent first", async () => (await page.locator(".lib-tile").count()) >= 2);
        const order = await page.locator(".lib-tile").evaluateAll((ts) => ts.map((t) => t.getAttribute("data-note")));
        const names = await page.locator(".lib-tile .lib-name").allTextContents();
        assert(order[0] === made && names.indexOf("Limits " + name) === 1, "not Continue then the newest: " + names.join(" | "));
        // Its options: delete, written at once, with Undo (which takes the focus).
        const tile = page.locator(".lib-tile", { hasText: "Limits " + name });
        await page.locator("html[data-library-drawing]").waitFor({ state: "detached" });
        await tile.locator(".lib-more").click();
        await page.click('#lib-menu [data-act="delete"]');
        await tile.waitFor({ state: "detached" });
        await eventually("deleted on the server at once", async () => !((await (await page.request.get(base + "/api/pages")).json()) as { pages: { title: string }[] }).pages.some((p) => p.title === "Limits " + name));
        await page.locator('#lib-toast [data-act="undo-delete"]').waitFor();
        assert(await page.locator('#lib-toast [data-act="undo-delete"]').evaluate((b) => b === document.activeElement), "Undo does not have the focus");
        await page.screenshot({ path: join(shots, name + "-first-delete-undo.png") });
        await page.click('#lib-toast [data-act="undo-delete"]');
        await tile.waitFor();
        await eventually("back on the server", async () => ((await (await page.request.get(base + "/api/pages")).json()) as { pages: { title: string }[] }).pages.some((p) => p.title === "Limits " + name));
        // Deleted again: under Recently deleted, at the foot of the projects (on a phone, the first screen: ‹ Library).
        await tile.locator(".lib-more").click();
        await page.click('#lib-menu [data-act="delete"]');
        await tile.waitFor({ state: "detached" });
        if (!(await page.locator("#lib-side").isVisible())) await page.click("#lib-back");
        await page.click("#lib-deleted");
        await page.locator('#lib-deleted-list [aria-label="Restore Limits ' + name + '"]').waitFor();
        noErrors(watch, "pages " + name);
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
