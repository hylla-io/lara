/**
 * Search by meaning, pressed in the browser at iPad (1180×820) and phone (390×844) sizes, each on
 * its own lara-server in this process with a fresh data folder, the course fixture, and a fake
 * embedder in place of the network: it maps known words and one known picture to fixed vectors,
 * so nothing is paid and no request leaves the Mac.
 * - Settings shows one switch, off, with what is sent and to whom in plain words; the model waits
 *   under "For setting up". Turning it on indexes the notes and the course.
 * - A query that shares no word with a concept finds it, under Concepts, and it opens its place.
 * - A query of words finds a notebook section that is only a picture, shown with a thumbnail.
 * - Handwriting converted to LaTeX is found by its text, and its ink picture was never sent;
 *   handwriting not converted yet sends nothing (asserted on what the fake embedder received).
 * - Offline, the word hits answer and the panel says so in one line; switched off, nothing is sent.
 */
import { tempDir } from "./test-tmp.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { type Embedder, ModelError } from "../../../packages/uttag/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, openMenu, PANEL } from "./notebook.ts";
import { FOR_DEVELOPERS } from "./plain-and-search.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const MODEL = "google/gemini-embedding-2";
const DIMENSIONS = 1536;

/** A unit vector on one axis, leaning a little toward the next: near its own axis, far from every other. */
function axis(i: number, lean = 0): Float32Array {
  const v = new Float32Array(DIMENSIONS);
  v[i] = 1;
  v[(i + 1) % DIMENSIONS] = lean;
  return v;
}

/** The fake embedder: known texts and the one known picture on their own axes; anything else on an axis of its own, far from all. */
function fakeEmbedder() {
  const state = { picture: "", offline: false, calls: 0, received: [] as { text: string; image?: string }[] };
  let next = 100;
  const seen = new Map<string, number>();
  const own = (key: string): Float32Array => {
    if (!seen.has(key)) seen.set(key, next++);
    return axis(seen.get(key) as number);
  };
  const embedder: Embedder = {
    id: MODEL,
    async embed(request) {
      state.calls += 1;
      if (state.offline) throw new ModelError({ kind: "unreachable", message: "the fake service is offline" });
      if (request.dimensions !== DIMENSIONS) throw new Error("the fake embedder was asked for " + request.dimensions + " dimensions");
      request.texts.forEach((text, i) => {
        const data = request.images?.[i]?.data;
        state.received.push(data !== undefined ? { text, image: data } : { text });
      });
      const vectors = request.texts.map((text, i) => {
        const image = request.images?.[i];
        if (text.includes("\\oint")) return axis(4);
        if (text === "circulation of the magnetic field") return axis(4, 0.1);
        if (image !== undefined && image.data === state.picture) return axis(3);
        if (text.startsWith("Derivative")) return axis(2);
        if (text === "steepness") return axis(2, 0.1);
        if (text === "a sketched triangle") return axis(3, 0.1);
        return own(text + (image?.data ?? ""));
      });
      return { vectors, model: MODEL, usage: { inputTokens: request.texts.length, outputTokens: 0, costUsd: 0.00001 } };
    },
  };
  return { embedder, state };
}

async function meaningServer() {
  const data = await tempDir("lara-meaning-browser-");
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const fake = fakeEmbedder();
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: data,
    log: () => undefined,
    env: () => undefined,
    // Nothing may reach the network: the embedder is the fake, given as the transport.
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: null,
    embedSettings: { spec: { provider: "openrouter", model: MODEL }, providers: ["google-vertex", "google-ai-studio"], dimensions: DIMENSIONS, maxUsdPerDay: 0.5, usdPerMillionTokens: null },
    embedTransport: fake.embedder,
    embedSleep: async () => undefined,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    fake: fake.state,
    /** The handwriting region's ink picture, set by the first step. */
    handPng: "",
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

/** A real PNG of a scribble standing in for handwriting, made by the browser's own canvas. */
const handwritingPng = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 160;
    c.height = 60;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 160, 60);
    g.strokeStyle = "#000";
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(10, 40);
    g.bezierCurveTo(30, 5, 50, 55, 70, 20);
    g.bezierCurveTo(90, 5, 110, 55, 150, 30);
    g.stroke();
    return c.toDataURL("image/png").slice("data:image/png;base64,".length);
  });

/** The LaTeX the handwriting region is converted to (set by hand: this server has no reader). */
const HAND_LATEX = "\\oint_C B \\cdot d\\ell = \\mu_0 I";

/** A real PNG of a drawn triangle, made by the browser's own canvas. */
const trianglePng = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const c = document.createElement("canvas");
    c.width = 120;
    c.height = 90;
    const g = c.getContext("2d")!;
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 120, 90);
    g.strokeStyle = "#123";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(10, 80);
    g.lineTo(60, 10);
    g.lineTo(110, 80);
    g.closePath();
    g.stroke();
    return c.toDataURL("image/png").slice("data:image/png;base64,".length);
  });

async function search(page: Page, q: string): Promise<string> {
  await openMenu(page);
  await page.fill(PANEL + " input[type=search]", q);
  await Promise.all([page.waitForResponse((r) => r.url().includes("/api/search?")), page.press(PANEL + " input[type=search]", "Enter")]);
  await eventually("the search answered", async () => ((await page.textContent(PANEL + " .menu-note")) ?? "") !== "Searching…");
  return (await page.textContent(PANEL + " .menu-note")) ?? "";
}

interface Facts {
  embeddings?: { on?: boolean; indexed?: { notes: number; concepts: number; pictures: string; updating: boolean } };
}

export async function meaningSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) {
    const server = await meaningServer();
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const base = server.base;
    try {
      await suite.step("meaning (" + name + "): Settings says what is sent and to whom; the switch is off, and turning it on indexes notes and course", async () => {
        // A notebook section that is only a picture, put there before the switch is on.
        await page.goto(base + "/settings.html");
        const png = await trianglePng(page);
        server.fake.picture = png;
        const put = await page.request.put(base + "/api/canvas/region", { data: { page: "pics", region: { id: "tri", rect: { x: 60, y: 120, w: 240, h: 180 }, strokeIds: [] } } });
        assert(put.ok(), "PUT region answered " + put.status());
        const conv = await page.request.post(base + "/api/canvas/region/tri/convert", { data: { page: "pics", want: "image", png, width: 120, height: 90 } });
        assert(conv.ok(), "convert answered " + conv.status());
        await eventually("the picture is kept", async () => {
          const c = (await (await page.request.get(base + "/api/canvas?page=pics")).json()) as { regions: { state: string }[] };
          return c.regions[0]?.state === "converted";
        });
        // Handwriting converted to LaTeX: the region keeps its ink picture, and its result is LaTeX.
        const hand = await handwritingPng(page);
        server.handPng = hand;
        const putHand = await page.request.put(base + "/api/canvas/region", { data: { page: "pics", region: { id: "hand", rect: { x: 400, y: 120, w: 320, h: 120 }, strokeIds: [] } } });
        assert(putHand.ok(), "PUT hand region answered " + putHand.status());
        const convHand = await page.request.post(base + "/api/canvas/region/hand/convert", { data: { page: "pics", want: "image", png: hand, width: 160, height: 60 } });
        assert(convHand.ok(), "convert hand answered " + convHand.status());
        await eventually("the hand region is converted", async () => {
          const c = (await (await page.request.get(base + "/api/canvas?page=pics")).json()) as { regions: { id: string; state: string }[] };
          return c.regions.find((r) => r.id === "hand")?.state === "converted";
        });
        const asLatex = await page.request.post(base + "/api/canvas/region/hand/result", { data: { page: "pics", result: { kind: "latex", latex: HAND_LATEX } } });
        assert(asLatex.ok(), "the LaTeX result answered " + asLatex.status());
        const handNow = (await (await page.request.get(base + "/api/canvas?page=pics")).json()) as { regions: { id: string; image?: { blob: string }; result?: { kind: string } }[] };
        const handRegion = handNow.regions.find((r) => r.id === "hand");
        assert(handRegion?.image !== undefined && handRegion.result?.kind === "latex", "the hand region should keep its ink picture and hold LaTeX: " + JSON.stringify(handRegion));
        // Handwriting not converted yet: a region with a title and no result.
        const putRaw = await page.request.put(base + "/api/canvas/region", { data: { page: "pics", region: { id: "raw", title: "unconverted scribble", rect: { x: 400, y: 300, w: 200, h: 100 }, strokeIds: [] } } });
        assert(putRaw.ok(), "PUT raw region answered " + putRaw.status());
        await page.reload();
        // Its switch is in its Models row: opened, as a person opens it.
        await page.locator("#m-meaning-d").waitFor();
        if (!(await page.locator("#m-meaning-d").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#m-meaning-d > summary");
        await page.locator("#meaning-sect:not([hidden])").waitFor();
        const sect = (await page.textContent("#meaning-sect")) ?? "";
        assert(sect.includes("Your handwriting itself is never sent for search."), "the row says: " + sect);
        // Where it goes is said once in the row, by the row's own line, not again by the switch's note.
        const rowText = (await page.textContent("#m-meaning-d")) ?? "";
        assert(rowText.split("go to Google").length - 1 <= 1 && !sect.includes("Google"), "where it goes is said twice: " + rowText);
        assert(!/gemini|1536/i.test(sect) && !FOR_DEVELOPERS.test(sect), "the row shows words for setting up: " + sect);
        const sw = page.locator("#meaning-switch");
        assert((await sw.getAttribute("aria-checked")) === "false", "search by meaning is on at the start");
        assert(server.fake.calls === 0, "something was sent before the switch was on");
        await page.click("#setup > summary");
        assert(((await page.textContent("#setup-list")) ?? "").includes(MODEL), "the model is not under For setting up");
        await page.click("#setup > summary");
        await sw.click();
        await eventually("the switch is on", async () => (await sw.getAttribute("aria-checked")) === "true");
        // The switch says it is on; no line repeats it.
        assert(((await page.textContent("#meaning-said")) ?? "") === "", "a line repeats the switch: " + (await page.textContent("#meaning-said")));
        await eventually(
          "notes and concepts indexed",
          async () => {
            const f = (await (await page.request.get(base + "/api/config")).json()) as Facts;
            const ix = f.embeddings?.indexed;
            return f.embeddings?.on === true && ix !== undefined && ix.notes >= 1 && ix.concepts >= 3 && !ix.updating && ix.pictures === "sent";
          },
          15_000,
        );
        // What the embedder received: the LaTeX as text with no picture, the kept picture once, no ink picture, nothing of the unconverted region.
        const got = server.fake.received;
        const latexSent = got.filter((r) => r.text.includes("\\oint"));
        assert(latexSent.length === 1 && latexSent[0]?.image === undefined, "the LaTeX region was sent as: " + JSON.stringify(latexSent));
        assert(!got.some((r) => r.image === server.handPng), "the handwriting picture was sent to the embedder");
        assert(got.filter((r) => r.image !== undefined).every((r) => r.image === png), "a picture other than the kept one was sent");
        assert(got.filter((r) => r.image === png).length === 1, "the kept picture was sent " + got.filter((r) => r.image === png).length + " times");
        assert(!got.some((r) => r.text.includes("unconverted scribble")), "the unconverted region was sent");
        await page.screenshot({ path: join(shots, name + "-meaning-settings.png"), fullPage: true });
        await noSideways(page, "settings");
        noErrors(watch, "meaning settings " + name);
      });

      await suite.step("meaning (" + name + "): a query that shares no word with a concept finds it, and it opens its place", async () => {
        await page.goto(base + "/?page=pics");
        await page.locator("#ink").waitFor();
        await page.waitForLoadState("networkidle");
        const note = await search(page, "steepness");
        assert(note === "", "the note says: " + note);
        const concepts = page.locator(PANEL + " .menu-concepts:not([hidden]) a");
        await concepts.first().waitFor();
        assert((await concepts.count()) === 1, "concepts listed: " + (await concepts.allInnerTexts()).join(" | "));
        const row = (await concepts.first().innerText()) ?? "";
        assert(row.includes("Derivative") && row.includes("The rate of change"), "the concept row says: " + row);
        assert(((await page.textContent(PANEL + " .menu-concepts .sect-h")) ?? "").startsWith("Concepts"), "no Concepts heading");
        assert(await page.locator(PANEL + " .menu-hits").isHidden(), "a weak notebook hit is listed beside the strong concept");
        await page.screenshot({ path: join(shots, name + "-meaning-concept.png") });
        await noSideways(page, "concept hit");
        await Promise.all([page.waitForURL(/\/course\.html#\/concept\/c%2Fderivative$/), concepts.first().click()]);
        await page.waitForLoadState("networkidle");
        noErrors(watch, "meaning concept " + name);
      });

      await suite.step("meaning (" + name + "): a query of words finds a section that is only a picture, shown with its thumbnail", async () => {
        await page.goto(base + "/?page=pics");
        await page.locator("#ink").waitFor();
        await page.waitForLoadState("networkidle");
        await search(page, "a sketched triangle");
        const hit = page.locator(PANEL + " .menu-hits:not([hidden]) a").first();
        await hit.waitFor();
        const text = (await hit.innerText()) ?? "";
        assert(text.includes("A marked picture") && text.includes("by meaning"), "the hit says: " + text);
        const thumb = hit.locator("img.thumb");
        await thumb.waitFor();
        await eventually("the thumbnail drew", async () => (await thumb.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth)) === 120);
        await page.screenshot({ path: join(shots, name + "-meaning-picture.png") });
        await noSideways(page, "picture hit");
        await closeMenu(page);
        noErrors(watch, "meaning picture " + name);
      });

      await suite.step("meaning (" + name + "): handwriting converted to LaTeX is found by its text, with no thumbnail, and no picture of it was sent", async () => {
        await page.goto(base + "/?page=pics");
        await page.locator("#ink").waitFor();
        await page.waitForLoadState("networkidle");
        const before = server.fake.received.length;
        await search(page, "circulation of the magnetic field");
        const hit = page.locator(PANEL + " .menu-hits:not([hidden]) a").first();
        await hit.waitFor();
        const text = (await hit.innerText()) ?? "";
        // The hit's LaTeX is drawn, never shown as raw backslashes.
        assert((await hit.locator("b .imath svg").count()) === 1 && !text.includes("\\") && text.includes("by meaning"), "the hit says: " + text);
        assert((await hit.getAttribute("href"))?.includes("region=hand") === true, "the hit does not open the hand region: " + (await hit.getAttribute("href")));
        assert((await hit.locator("img.thumb").count()) === 0, "the handwriting hit shows a thumbnail");
        const query = server.fake.received.slice(before);
        assert(query.length === 1 && query[0]?.image === undefined, "the query sent: " + JSON.stringify(query));
        assert(!server.fake.received.some((r) => r.image === server.handPng), "the handwriting picture was sent to the embedder");
        await page.screenshot({ path: join(shots, name + "-meaning-latex.png") });
        await noSideways(page, "latex hit");
        await closeMenu(page);
        noErrors(watch, "meaning latex " + name);
      });

      await suite.step("meaning (" + name + "): offline, word hits answer with one plain line; switched off, nothing is sent", async () => {
        server.fake.offline = true;
        await page.reload();
        await page.locator("#ink").waitFor();
        const note = await search(page, "derivative");
        assert(note === "Search by meaning could not be reached, so these are word matches.", "the offline note says: " + note);
        const words = page.locator(PANEL + " .menu-concepts:not([hidden]) a");
        assert((await words.count()) === 1 && ((await words.first().innerText()) ?? "").includes("Derivative"), "the word match for the concept is missing");
        await page.screenshot({ path: join(shots, name + "-meaning-offline.png") });
        await closeMenu(page);
        server.fake.offline = false;
        await page.goto(base + "/settings.html");
        // Its switch is in its Models row: opened, as a person opens it.
        await page.locator("#m-meaning-d").waitFor();
        if (!(await page.locator("#m-meaning-d").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#m-meaning-d > summary");
        await page.locator("#meaning-sect:not([hidden])").waitFor();
        await page.click("#meaning-switch");
        await eventually("the switch is off", async () => (await page.getAttribute("#meaning-switch", "aria-checked")) === "false");
        await page.locator("#meaning-said", { hasText: "Nothing more is sent." }).waitFor();
        const before = server.fake.calls;
        const off = await search(page, "steepness");
        assert(off === "Nothing found in your notebook.", "switched off, the note says: " + off);
        assert(server.fake.calls === before, "a query was sent while switched off");
        await closeMenu(page);
        noErrors(watch, "meaning offline " + name);
      });
    } finally {
      await ctx.close();
      await server.stop();
    }
  }
}
