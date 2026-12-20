/**
 * Explainers with a voice, in the one app: lara-server runs in this process with lara-rost's fake speakers (the
 * Mac's say is a fake runner, the paid voice's fetch answers silent MP3 frames), so nothing is paid and no request
 * leaves the Mac. At iPad and phone sizes: Add voice makes the narration and the player plays it, captions moving
 * with the sound; a new visit finds it made; Change voice, under More, opens the chooser, a sample plays from its own
 * row's round Play and pauses there, a chip sorts, the current voice is marked Current, and Choose changes the voice
 * the line offers.
 */
import { tempDir } from "./test-tmp.ts";
import { rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import type { Model } from "../../../packages/uttag/src/index.ts";
import { createVoiceEngine } from "../../../apps/lara-rost/src/engine.ts";
import { envWith, fakeFetch, fakeMacRunner, fixedClock } from "../../../apps/lara-rost/src/testing/fakes.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { silentMp3 } from "./voices.ts";

interface VoiceServer {
  readonly base: string;
  /** The server's data folder. */
  readonly data: string;
  readonly paidCalls: () => number;
  stop(): Promise<void>;
}

export interface VoiceServerOptions {
  readonly withKey?: boolean;
  /** The tutor's model; none by default. */
  readonly tutorModel?: Model | null;
  /** Fills the data folder before the server starts (a course, kept explainers, made narrations). */
  readonly seed?: (data: string) => Promise<void>;
}

const KEY = { OPENROUTER_API_KEY: "fake-key-for-the-browser-test" };

/** lara-server on a free loopback port, a fresh data folder, a key that is only a name, and fake speakers. */
export async function startVoiceServer(given: boolean | VoiceServerOptions = true): Promise<VoiceServer> {
  const opts: VoiceServerOptions = typeof given === "boolean" ? { withKey: given } : given;
  const withKey = opts.withKey ?? true;
  const data = await tempDir("lara-voice-browser-");
  await opts.seed?.(data);
  // About two seconds of silence a sentence, and the fake probe says two seconds: captions move every two seconds.
  const mp3 = silentMp3(77);
  const fetch = fakeFetch(() => new Response(mp3, { status: 200, headers: { "content-type": "audio/mpeg" } }));
  const env = envWith(withKey ? KEY : {});
  const voiceEngine = await createVoiceEngine({ run: fakeMacRunner({ seconds: 2 }), fetch, env, clock: fixedClock, dir: join(data, "rost"), runId: "browser", capUsd: 1 });
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: data,
    log: () => undefined,
    env,
    // Nothing else may reach the network.
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: opts.tutorModel ?? null,
    voiceEngine,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    data,
    paidCalls: () => fetch.requests.length,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

/** Each press gives an audio element a new source at once, so the browser cancels the load before; that is the design. */
const REPLACED_MEDIA = /^request failed: GET \S+\/(silence\.wav|api\/narration\/clip\/[0-9a-f]{64}\.\w+) cancelled$/;
const mediaQuiet = (watch: { take(): string[] }): { take(): string[] } => ({ take: () => watch.take().filter((m) => !REPLACED_MEDIA.test(m.trim())) });

interface Seen {
  readonly line: string;
  readonly add: string | null;
  readonly scrollTop: number;
  readonly overflow: number;
  readonly narration: { paused: boolean; time: number; src: string } | null;
  readonly sample: { paused: boolean; src: string } | null;
  readonly caption: string;
}

function seen(page: Page): Promise<Seen> {
  return page.evaluate(() => {
    const audio = (k: string) => document.querySelector<HTMLAudioElement>('audio[data-audio="' + k + '"]');
    const add = document.querySelector<HTMLButtonElement>(".ev-line .ev-add");
    const n = audio("narration");
    const s = audio("sample");
    return {
      line: (document.querySelector(".ev-line .ev-say")?.textContent ?? "").trim(),
      add: add && !add.hidden && add.getClientRects().length > 0 ? (add.textContent ?? "").trim() : null,
      scrollTop: Math.round(document.getElementById("main")!.scrollTop),
      overflow: document.documentElement.scrollWidth - innerWidth,
      narration: n ? { paused: n.paused, time: n.currentTime, src: n.currentSrc } : null,
      sample: s ? { paused: s.paused, src: s.currentSrc } : null,
      caption: (document.querySelector(".paj-captions .paj-on")?.textContent ?? "").trim(),
    };
  });
}

/** Every visible button and summary in the voice part is at least 44 px each way. */
export async function bigEnough(page: Page, where: string): Promise<void> {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("#voice button, #voice summary, .ev-line button, .ev-line summary")]
      .filter((e) => e.getClientRects().length > 0)
      .filter((e) => {
        const r = e.getBoundingClientRect();
        return r.height < 44 || r.width < 44;
      })
      .map((e) => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)),
  );
  assert(small.length === 0, where + ": targets under 44 px: " + small.join(", "));
}

/** Each of these is inside the viewport as the page opens: seen without scrolling. */
export async function onScreen(page: Page, selectors: readonly string[], where: string): Promise<void> {
  const off = await page.evaluate((sels) => {
    const main = document.getElementById("main");
    return sels.flatMap((s) => {
      const e = document.querySelector(s);
      if (e === null || e.getClientRects().length === 0) return [s + " (not shown)"];
      const r = e.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && (main === null || main.scrollTop === 0) ? [] : [s + " " + JSON.stringify([Math.round(r.top), Math.round(r.bottom)]) + " of " + innerHeight];
    });
  }, selectors);
  assert(off.length === 0, where + ": not on screen without scrolling: " + off.join(", "));
}

const SIZES = [
  ["ipad", { width: 1180, height: 820 }],
  ["phone", { width: 390, height: 844 }],
] as const;

async function onePass(suite: Suite, browser: Browser, shots: string, name: string, viewport: { width: number; height: number }): Promise<void> {
  const server = await startVoiceServer();
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await ctx.newPage();
  const watch = mediaQuiet(watchPage(page));
  const shot = async (what: string) => {
    noErrors(watch, "before the screenshot " + what);
    await page.screenshot({ path: join(shots, name + "-voice-" + what + ".png") });
  };
  try {
    await suite.step("explainer voice " + name + ": under Play, one button with its price and nothing said at rest; More says where the captions go and holds Change voice", async () => {
      await page.goto(server.base + "/paj.html#scene-1");
      await eventually("the Add voice button", async () => /^Add voice: Heart, (under a cent|\$\d+\.\d\d)$/.test((await seen(page)).add ?? ""));
      assert((await seen(page)).line === "", "the line says at rest: " + (await seen(page)).line);
      assert(await page.locator(".ev-line .ev-change").isHidden(), "Change voice shows outside More");
      await onScreen(page, [".paj-play", ".ev-line .ev-add", ".ev-line .ev-more summary"], name + " no voice yet");
      assert(!(await page.locator(".ev-line .ev-more").evaluate((d) => (d as HTMLDetailsElement).open)), "More is open at first");
      assert((await page.locator("#voice .ev-pick").isHidden()), "the chooser is open at first");
      await page.click(".ev-line .ev-more summary");
      const where = (await page.locator(".ev-line .ev-more .body p").innerText()).trim();
      assert(await page.locator(".ev-line .ev-more .ev-change").isVisible(), "More does not hold Change voice");
      assert(where === "The captions are sent to OpenRouter, which passes them only to Together.", "More says: " + where);
      await shot("add");
      await page.click(".ev-line .ev-more summary");
      assert(server.paidCalls() === 0, "something was paid before Add voice");
      await bigEnough(page, name + " add");
      assert((await seen(page)).overflow === 0, "the page scrolls sideways");
    });

    await suite.step("explainer voice " + name + ": Add voice makes it, then the player plays the voice and the captions move", async () => {
      await page.click(".ev-line .ev-add");
      // What it cost is said once, in the same place.
      await eventually("made", async () => /^Voice made for (under a cent|\$\d+\.\d\d)\.$/.test((await seen(page)).line), 20_000);
      assert(server.paidCalls() > 0, "the fake paid speaker was never asked");
      assert((await seen(page)).add === null, "Add voice is still offered");
      await eventually("the narration playing", async () => {
        const n = (await seen(page)).narration;
        return n !== null && !n.paused && n.src.includes("/api/narration/clip/") && n.time > 0;
      });
      const first = (await seen(page)).caption;
      await eventually("the next caption", async () => {
        const v = await seen(page);
        return v.caption !== "" && v.caption !== first;
      }, 8000);
      await shot("playing");
      await page.click(".paj-play");
      await eventually("paused", async () => (await seen(page)).narration?.paused === true);
      noErrors(watch, "add voice");
    });

    await suite.step("explainer voice " + name + ": a new visit finds the voice made; Play plays it", async () => {
      await page.goto(server.base + "/paj.html");
      await page.goto(server.base + "/paj.html#scene-1");
      await eventually("the made line", async () => (await seen(page)).line === "Voice: Heart");
      const calls = server.paidCalls();
      assert((await seen(page)).add === null, "Add voice is offered again");
      await page.click(".paj-play");
      await eventually("playing again", async () => {
        const n = (await seen(page)).narration;
        return n !== null && !n.paused && n.src.includes("/api/narration/clip/");
      });
      await page.click(".paj-play");
      assert(server.paidCalls() === calls, "playing a made voice paid again");
      noErrors(watch, "a new visit");
    });

    await suite.step("explainer voice " + name + ": Change voice opens the chooser; a sample plays in place from its row's Play, which pauses and plays it", async () => {
      await page.click(".ev-line .ev-more summary");
      await page.click(".ev-line .ev-change");
      await page.locator("#voice .ev-pin .voice").first().waitFor();
      const pinned = await page.locator("#voice .ev-pin .voice").getAttribute("data-voice");
      assert(pinned === "openrouter:hexgrad/kokoro-82m:af_heart", "the first voice is " + pinned);
      assert(((await page.locator("#voice .ev-pin .voice .end").textContent()) ?? "").trim() === "Current", "the current voice is not marked Current");
      // No box waits at the top with nothing in it, and a row names no model.
      assert((await page.locator("#voice .ev-np, #voice .nowplaying").count()) === 0, "an empty samples box is drawn");
      const about = ((await page.locator("#voice .ev-pin .voice .t span").textContent()) ?? "").trim();
      assert(/^(free|under a cent|\$\d+\.\d\d) · [^·]+$/.test(about), "the row says more than its price and language: " + about);
      assert((await page.getAttribute(".ev-line .ev-change", "aria-expanded")) === "true", "Change voice is not marked open");
      const rec = await page.locator('#voice .ev-chips .chip[aria-pressed="true"]').getAttribute("data-key");
      assert(rec === "rec", "the chip on at open is " + rec);
      const shownRec = await page.locator("#voice .ev-list li:not([hidden])").count();
      assert(shownRec > 0 && shownRec <= 5, shownRec + " voices shown on open");
      // Every chip shows as many voices as it says.
      for (const key of await page.locator("#voice .ev-chips .chip").evaluateAll((cs) => cs.map((c) => c.getAttribute("data-key") ?? ""))) {
        const chip = page.locator('#voice .ev-chips .chip[data-key="' + key + '"]');
        await chip.click();
        const n = Number(await chip.locator(".n").textContent());
        const shown = await page.locator("#voice .ev-list li:not([hidden])").count();
        assert(shown === n, "chip " + key + " says " + n + " and shows " + shown);
      }
      await page.click('#voice .ev-chips .chip[data-key="en-gb"]');
      const emma = page.locator('#voice .voice[data-voice="openrouter:hexgrad/kokoro-82m:bf_emma"]');
      await emma.scrollIntoViewIfNeeded();
      const y = (await seen(page)).scrollTop;
      await emma.locator('button[data-action="sample"]').click();
      await eventually("the sample playing", async () => {
        const s = (await seen(page)).sample;
        return s !== null && !s.paused && s.src.includes("/api/narration/clip/");
      });
      assert((await seen(page)).scrollTop === y, "the sample press scrolled the page");
      assert(await emma.evaluate((r) => r.classList.contains("on")), "the row is not marked as playing");
      const emmaPlay = emma.locator('button[data-action="sample"]');
      await eventually("its Play named Pause while it plays", async () => (await emmaPlay.getAttribute("aria-label")) === "Pause the sample of Emma");
      const calls = server.paidCalls();
      await emmaPlay.click();
      await eventually("the sample paused", async () => (await seen(page)).sample?.paused === true);
      assert((await emmaPlay.getAttribute("aria-label")) === "Play a sample of Emma", "the paused row's button is not named Play");
      await emmaPlay.click();
      await eventually("the sample again", async () => (await seen(page)).sample?.paused === false);
      assert(server.paidCalls() === calls, "playing the paused sample on asked for it again");
      await bigEnough(page, name + " chooser");
      assert((await seen(page)).overflow === 0, "the chooser scrolls sideways");
      await shot("chooser");
      noErrors(watch, "chooser");
    });

    await suite.step("explainer voice " + name + ": Choose changes the voice the line offers; Heart again plays its made voice", async () => {
      await page.locator('#voice .voice[data-voice="openrouter:hexgrad/kokoro-82m:bf_emma"] button[data-action="choose"]').click();
      await eventually("bf_emma offered", async () => /^Add voice: Emma, (under a cent|\$\d+\.\d\d)$/.test((await seen(page)).add ?? ""));
      assert(await page.locator("#voice .ev-pick").isHidden(), "the chooser stayed open");
      assert((await seen(page)).sample?.paused === true, "the sample plays on after Choose");
      await page.click(".ev-line .ev-change");
      await page.locator("#voice .ev-pin .voice").first().waitFor();
      assert((await page.locator("#voice .ev-pin .voice").getAttribute("data-voice")) === "openrouter:hexgrad/kokoro-82m:bf_emma", "bf_emma is not first");
      await page.click('#voice .ev-chips .chip[data-key="all"]');
      await page.locator('#voice .voice[data-voice="openrouter:hexgrad/kokoro-82m:af_heart"] button[data-action="choose"]').click();
      await eventually("af_heart made again", async () => (await seen(page)).line === "Voice: Heart");
      // The Change voice link closes the chooser too.
      await page.click(".ev-line .ev-change");
      await page.locator("#voice .ev-pin .voice").first().waitFor();
      await page.click(".ev-line .ev-change");
      assert(await page.locator("#voice .ev-pick").isHidden(), "Change voice did not close the chooser");
      await shot("chosen");
      noErrors(watch, "choose");
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** Without the key: one plain line, no button, nothing run or paid. */
async function notSetUp(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startVoiceServer(false);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await ctx.newPage();
  const watch = mediaQuiet(watchPage(page));
  try {
    await suite.step("explainer voice phone: without the key, one plain line says voice is not set up, with no button", async () => {
      await page.goto(server.base + "/paj.html#scene-1");
      await eventually("the line", async () => (await seen(page)).line === "Captions only: voice is not set up on your Mac yet.");
      const buttons = await page.locator("#voice button:visible, #voice summary:visible, .ev-line button:visible, .ev-line summary:visible").count();
      assert(buttons === 0, buttons + " controls under the player without the key");
      assert(server.paidCalls() === 0, "something was paid without the key");
      noErrors(watch, "not set up");
      await page.screenshot({ path: join(shots, "phone-voice-not-set-up.png") });
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** The voice of Explainers at iPad and phone sizes. Every control the voice part puts on the page is pressed here. */
export async function explainerVoiceSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  for (const [name, viewport] of SIZES) await onePass(suite, browser, shots, name, viewport);
  await notSetUp(suite, browser, shots);
}
