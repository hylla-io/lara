/**
 * The two voice pages of lara-rost, the chooser "/" and "Make narration" "/make", clicked through at phone and iPad
 * sizes. lara-rost's handler runs in this process on a free loopback port with fake speakers: the Mac's say is a fake
 * runner and the paid voice's fetch answers silent MP3 frames, so nothing is paid and no request leaves the Mac.
 */
import { tempDir } from "./test-tmp.ts";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { createVoiceEngine } from "../../../apps/lara-rost/src/engine.ts";
import { createRostHandler } from "../../../apps/lara-rost/src/serve.ts";
import { envWith, fakeFetch, fakeMacRunner, fixedClock } from "../../../apps/lara-rost/src/testing/fakes.ts";

/** Silent MPEG-1 Layer III frames (128 kb/s, 44.1 kHz, mono; all-zero side info decodes to silence), about 10 s. */
export function silentMp3(frames = 380): Uint8Array<ArrayBuffer> {
  const size = 417;
  const out = new Uint8Array(size * frames);
  for (let i = 0; i < frames; i += 1) out.set([0xff, 0xfb, 0x90, 0xc4], i * size);
  return out;
}

export interface RostServer {
  readonly base: string;
  /** Requests the fake paid speaker got (none reach the network). */
  readonly paidCalls: () => number;
  stop(): Promise<void>;
}

/** lara-rost on 127.0.0.1 with a free port, a fresh data folder, an OpenRouter key that is only a name, and fakes. */
export async function startRost(): Promise<RostServer> {
  const dir = await tempDir("lara-rost-browser-");
  const mp3 = silentMp3();
  const fetch = fakeFetch(() => new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } }));
  const engine = await createVoiceEngine({
    run: fakeMacRunner({ seconds: 10 }),
    fetch,
    env: envWith({ OPENROUTER_API_KEY: "fake-key-for-the-browser-test" }),
    clock: fixedClock,
    dir,
    runId: "browser",
    capUsd: 1,
  });
  const models = { data: [{ id: "hexgrad/kokoro-82m", pricing: { per_character: "0.000004" } }] };
  const get = async () => new Response(JSON.stringify(models), { status: 200, headers: { "content-type": "application/json" } });
  // Port 0: the kernel picks a free one; the handler needs it for its Host check, so bind first, then route.
  let route: ((r: Request) => Promise<Response>) | null = null;
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (r) => (route === null ? new Response("starting", { status: 503 }) : route(r)) });
  const port = server.port;
  if (port === undefined) throw new Error("lara-rost: no port");
  route = await createRostHandler({ engine, host: "127.0.0.1", port, dir, clock: fixedClock, get });
  return {
    base: "http://127.0.0.1:" + port,
    paidCalls: () => fetch.requests.length,
    async stop() {
      await server.stop(true);
      await rm(dir, { recursive: true, force: true });
    },
  };
}

const IPAD = { width: 1024, height: 1366 };
const PHONE = { width: 390, height: 844 };

/**
 * Playwright's own screenshot adds a style element to the page, which the chooser's policy (style-src 'self') rightly
 * refuses; that refusal is the tool's, not the page's. A shot is taken only after the page's errors were checked, and
 * only that one message, seen during the shot, is dropped.
 */
const SHOT_REFUSAL = "Refused to apply a stylesheet because its hash, its nonce, or 'unsafe-inline' does not appear in the style-src directive";
async function shot(page: Page, watch: { take(): string[] }, path: string): Promise<void> {
  noErrors(watch, "before the screenshot " + path);
  await page.screenshot({ path });
  const left = watch.take().filter((m) => !m.includes(SHOT_REFUSAL));
  assert(left.length === 0, "during the screenshot " + path + ":\n" + left.join("\n"));
}

/**
 * Each press gives the one audio element a new source at once (silence inside the tap, then the clip), so the browser
 * cancels the load the press before had started. Those cancelled media loads are the design, not a failure; any
 * other failed request, and any media load that failed another way, still fails the step.
 */
const REPLACED_MEDIA = /^request failed: GET \S+\/(silence\.wav|audio\/[0-9a-f]{64}\.\w+|api\/narration\/clip\/[0-9a-f]{64}\.\w+) cancelled$/;
function mediaQuiet(watch: { take(): string[] }): { take(): string[] } {
  return { take: () => watch.take().filter((m) => !REPLACED_MEDIA.test(m.trim())) };
}

interface View {
  readonly scrollY: number;
  readonly overflow: number;
  readonly status: string;
  readonly paused: boolean;
  readonly dockInView: boolean;
  readonly dockVoice: string;
  readonly dockModelShown: boolean;
  readonly dockNameCut: boolean;
  readonly playing: string[];
}

function view(page: Page): Promise<View> {
  return page.evaluate(() => {
    const dock = document.getElementById("dock")!.getBoundingClientRect();
    const audio = document.querySelector("audio")!;
    const voice = document.getElementById("dock-voice")!;
    const model = document.getElementById("dock-model")!;
    return {
      scrollY: Math.round(window.scrollY),
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      status: (document.getElementById("status")!.textContent ?? "").trim(),
      paused: audio.paused,
      dockInView: dock.top >= 0 && dock.bottom <= window.innerHeight,
      dockVoice: (voice.textContent ?? "").trim(),
      dockModelShown: model.getClientRects().length > 0 && (model.textContent ?? "") !== "",
      dockNameCut: voice.parentElement!.scrollWidth > voice.parentElement!.clientWidth,
      playing: [...document.querySelectorAll(".v-row.is-playing[aria-current]")].map((r) => r.getAttribute("data-voice") ?? ""),
    };
  });
}

/** The voice rows a person can see (not hidden, in a closed details or off the screen sideways). */
function shownRows(page: Page, list: string): Promise<{ voice: string; height: number }[]> {
  return page.evaluate(
    (sel) =>
      [...document.querySelectorAll(sel + " .v-row")]
        .filter((r) => r.getClientRects().length > 0)
        .map((r) => ({ voice: r.getAttribute("data-voice") ?? "", height: Math.round(r.getBoundingClientRect().height) })),
    list,
  );
}

const rowOf = (page: Page, voice: string) => page.locator('.v-row[data-voice="' + voice + '"]');
const KOKORO = "openrouter:hexgrad/kokoro-82m:";

/** Scrolls so the row sits mid-screen, below the dock. */
async function centre(page: Page, voice: string): Promise<void> {
  await rowOf(page, voice).evaluate((r) => window.scrollTo(0, window.scrollY + r.getBoundingClientRect().top - window.innerHeight / 2));
  await page.waitForTimeout(100);
}

/** Scrolls so the row sits mid-screen, then presses one of its buttons and checks the press moved nothing. */
async function pressInPlace(page: Page, voice: string, action: string, name: string, phone: boolean): Promise<void> {
  const row = rowOf(page, voice);
  await centre(page, voice);
  const before = await view(page);
  await row.locator('button[data-action="' + action + '"]').click();
  await eventually(name + " playing", async () => {
    const v = await view(page);
    return v.status.startsWith("Playing") && !v.paused;
  });
  const after = await view(page);
  assert(after.scrollY === before.scrollY, "the press scrolled the page: " + before.scrollY + " to " + after.scrollY);
  assert(after.dockInView, "the dock is not in view after the press");
  assert(after.status.includes(name), "the status names another voice: " + after.status);
  assert(after.playing.length === 1 && after.playing[0] === voice, "the row is not marked: " + JSON.stringify(after.playing));
  assert(after.dockVoice === name, "the dock names " + after.dockVoice + ", not " + name);
  assert(!after.dockNameCut, "the dock's name is cut");
  assert(after.dockModelShown === !phone, "the dock's model is " + (after.dockModelShown ? "shown" : "hidden") + " at this width");
  assert(after.overflow === 0, "the page scrolls sideways by " + after.overflow + " px");
}

/** Presses the dock's button twice: it pauses, then plays again. */
async function toggleTwice(page: Page): Promise<void> {
  await page.click("#dock-toggle");
  await eventually("paused by the dock", async () => (await view(page)).paused);
  assert((await page.getAttribute("#dock-toggle", "aria-label")) === "Play", "the paused dock's button is not named Play");
  await page.click("#dock-toggle");
  await eventually("playing again from the dock", async () => !(await view(page)).paused);
  assert((await page.getAttribute("#dock-toggle", "aria-label")) === "Pause", "the playing dock's button is not named Pause");
}

/** Presses every chip; each shows exactly as many rows as its number says, and the voice pinned above stays. */
async function everyChip(page: Page, root: string, list: string, pinned: string | null): Promise<void> {
  const keys = await page.locator(root + " button[data-filter-key]").evaluateAll((bs) => bs.filter((b) => !(b as HTMLElement).hidden).map((b) => b.getAttribute("data-filter-key") ?? ""));
  // Voices come through an API only: the Mac's own voices are off, so no empty "This Mac" chip is offered.
  assert(keys.join(" ") === "rec en-us en-gb other all", "the chips offered are " + keys.join(" "));
  for (const key of [...keys.slice(1), keys[0]!]) {
    const chip = page.locator(root + ' button[data-filter-key="' + key + '"]');
    await chip.scrollIntoViewIfNeeded();
    const y = (await view(page)).scrollY;
    await chip.click();
    const n = Number(await chip.locator("[data-count]").textContent());
    const shown = await shownRows(page, list);
    assert(n > 0 && shown.length === n, "chip " + key + " says " + n + " and shows " + shown.length);
    assert(new Set(shown.map((r) => r.voice)).size === shown.length, "chip " + key + " shows a voice twice");
    if (pinned !== null) assert(!shown.some((r) => r.voice === pinned), "chip " + key + " repeats the pinned voice");
    assert((await chip.getAttribute("aria-pressed")) === "true", "chip " + key + " is not marked pressed");
    // A shorter list may leave less to scroll; otherwise the page stays where it was.
    const room = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);
    assert((await view(page)).scrollY === Math.min(y, room), "chip " + key + " scrolled the page");
  }
}

async function opensSparse(page: Page, list: string, size: string): Promise<void> {
  const v = await view(page);
  assert(v.overflow === 0, size + ": the page scrolls sideways by " + v.overflow + " px");
  const rows = [...(await shownRows(page, "#pin")), ...(await shownRows(page, list))];
  assert(rows.length > 0 && rows.length <= 12, size + ": " + rows.length + " voice rows on open, not 1 to 12");
  assert(new Set(rows.map((r) => r.voice)).size === rows.length, size + ": a voice is shown twice on open");
  const tall = rows.filter((r) => r.height > 64);
  assert(tall.length === 0, size + ": rows taller than 64 px: " + JSON.stringify(tall));
}

/** Both voice pages at one size, on a fresh lara-rost with fakes. */
async function onePass(suite: Suite, browser: Browser, shots: string, size: "phone" | "ipad"): Promise<void> {
  const phone = size === "phone";
  const server = await startRost();
  const ctx = await browser.newContext({ viewport: phone ? PHONE : IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await ctx.newPage();
  const watch = mediaQuiet(watchPage(page));
  try {
    await suite.step("voices " + size + ": the chooser opens on the recommended voices, one compact row each", async () => {
      await page.goto(server.base + "/");
      await page.locator("#list .v-row").first().waitFor();
      await opensSparse(page, "#list", size);
      assert((await page.locator('.v-row[data-voice^="mac:"]').count()) === 0, "a Mac voice is offered with the Mac's own voices off");
      const pressed = await page.locator('#voices button[data-filter-key][aria-pressed="true"]').getAttribute("data-filter-key");
      assert(pressed === "rec", "the chip on at open is " + pressed + ", not Recommended");
      await shot(page, watch, join(shots, size + "-voices-chooser.png"));
    });
    await suite.step("voices " + size + ": Play keeps the page still and plays in the dock; a second voice; the dock's button", async () => {
      await page.click('#voices button[data-filter-key="all"]');
      await pressInPlace(page, KOKORO + "bf_emma", "play", "Emma", phone);
      await pressInPlace(page, KOKORO + "bf_isabella", "play", "Isabella", phone);
      await toggleTwice(page);
      await shot(page, watch, join(shots, size + "-voices-chooser-playing.png"));
    });
    await suite.step("voices " + size + ": each chip shows as many voices as it says", async () => {
      await everyChip(page, "#voices", "#list", null);
      noErrors(watch, "chips");
    });
    await suite.step("voices " + size + ": Choose pins the voice above the list and says so", async () => {
      const voice = KOKORO + "af_heart";
      await rowOf(page, voice).locator('button[data-action="choose"]').click();
      await eventually("the choice line", async () => ((await page.textContent("#current")) ?? "").startsWith("Chosen voice: Heart"));
      // Each voice by its name; its id only in the small line under it.
      const shown = await rowOf(page, voice).evaluate((r) => ({ name: r.querySelector(".v-name")?.textContent ?? "", meta: r.querySelector(".v-meta")?.textContent ?? "" }));
      assert(shown.name === "Heart" && shown.meta.endsWith(voice), "the row shows " + JSON.stringify(shown));
      const pinned = await shownRows(page, "#pin");
      assert(pinned.length === 1 && pinned[0]!.voice === voice, "the pin holds " + JSON.stringify(pinned));
      assert((await page.locator('#list .v-row[data-voice="' + voice + '"]').count()) === 0, "the chosen voice is still in the list too");
      // Choose another, then af_heart again: each goes back to its place in the list, each voice once.
      await page.click('#voices button[data-filter-key="en-gb"]');
      await rowOf(page, KOKORO + "bm_george").locator('button[data-action="choose"]').click();
      await eventually("bm_george chosen", async () => ((await page.textContent("#current")) ?? "").startsWith("Chosen voice: George"));
      await page.click('#voices button[data-filter-key="rec"]');
      await rowOf(page, voice).locator('button[data-action="choose"]').click();
      await eventually("af_heart chosen again", async () => ((await page.textContent("#current")) ?? "").startsWith("Chosen voice: Heart"));
      const total = await page.locator(".v-row").count();
      const all = Number(await page.locator('#voices [data-count="all"]').textContent());
      assert(total === all + 1, "rows " + total + " are not the All count " + all + " plus the pinned one");
      noErrors(watch, "choose");
    });
    await suite.step("voices " + size + ": the sample text opens, resets, and its speed is read", async () => {
      await page.click(".sample summary");
      await page.fill("#text", "Hello there.");
      await page.click("#reset");
      assert(((await page.inputValue("#text")) ?? "").startsWith("A point walks once round"), "reset did not restore the sample");
      await page.selectOption("#speed", "1.1");
      await page.click('#voices button[data-filter-key="en-gb"]');
      await pressInPlace(page, KOKORO + "bf_lily", "play", "Lily", phone);
      assert((await view(page)).overflow === 0, "the open sample scrolls sideways");
      await shot(page, watch, join(shots, size + "-voices-chooser-sample.png"));
    });
    await suite.step("voices " + size + ": Make narration opens with his voice and one button, the rest behind Other voices", async () => {
      await page.goto(server.base + "/make");
      await eventually("the keys line", async () => ((await page.textContent("#keys")) ?? "").includes("OPENROUTER_API_KEY is set"));
      await page.click("#show");
      await page.locator("#plan").waitFor({ state: "visible" });
      await eventually("the make button", async () => /^Make with Heart for \$0\.\d+$/.test(((await page.textContent("#make")) ?? "").trim()));
      assert(!(await page.locator("#others").evaluate((d) => (d as HTMLDetailsElement).open)), "Other voices is open at first");
      await opensSparse(page, "#rows", size + " make");
      await shot(page, watch, join(shots, size + "-voices-make.png"));
    });
    await suite.step("voices " + size + ": Other voices: chips, a sample kept in place, the dock, Use", async () => {
      await page.click("#others summary");
      await everyChip(page, "#others", "#rows", KOKORO + "af_heart");
      await page.click('#others button[data-filter-key="all"]');
      await pressInPlace(page, KOKORO + "bf_alice", "sample", "Alice", phone);
      await pressInPlace(page, KOKORO + "am_adam", "sample", "Adam", phone);
      await toggleTwice(page);
      await centre(page, KOKORO + "bm_george");
      const y = (await view(page)).scrollY;
      await rowOf(page, KOKORO + "bm_george").locator('button[data-action="use"]').click();
      await eventually("bm_george to make with", async () => ((await page.textContent("#make")) ?? "").startsWith("Make with George for $"));
      assert((await view(page)).scrollY === y, "Use scrolled the page");
      const pinned = await shownRows(page, "#pin");
      assert(pinned.length === 1 && pinned[0]!.voice === KOKORO + "bm_george", "the pin holds " + JSON.stringify(pinned));
      assert((await page.locator('#rows .v-row[data-voice="' + KOKORO + 'af_heart"]').count()) === 1, "af_heart did not go back to the list");
      await shot(page, watch, join(shots, size + "-voices-make-others.png"));
    });
    await suite.step("voices " + size + ": prices refresh, and Make makes the narration with a receipt", async () => {
      await page.click("#refresh");
      await eventually("prices read", async () => ((await view(page)).status).startsWith("Prices read"));
      await eventually("the plan again", async () => ((await page.textContent("#make")) ?? "").startsWith("Make with George for $"));
      await page.click("#make");
      await page.locator("#receipt").waitFor({ state: "visible", timeout: 20_000 });
      assert((await view(page)).status.startsWith("Made."), "the status after making: " + (await view(page)).status);
      assert(server.paidCalls() > 0, "the fake paid speaker was never asked");
      assert((await view(page)).overflow === 0, "the made page scrolls sideways");
      await page.selectOption("#scene", "paste");
      assert(await page.locator("#pasted").isVisible(), "the paste box did not open");
      await shot(page, watch, join(shots, size + "-voices-make-made.png"));
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** The voice pages at phone and iPad sizes. Every button on both pages is pressed by a step here. */
export async function voicesSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  await onePass(suite, browser, shots, "phone");
  await onePass(suite, browser, shots, "ipad");
}
