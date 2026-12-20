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

const IPAD = { width: 1180, height: 820 };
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

/** Scrolls so the row sits mid-screen, below the dock, and waits until the page is there (a state, not a time). */
async function centre(page: Page, voice: string): Promise<void> {
  const want = await rowOf(page, voice).evaluate((r) => {
    const y = Math.max(0, Math.min(Math.round(window.scrollY + r.getBoundingClientRect().top - window.innerHeight / 2), document.documentElement.scrollHeight - window.innerHeight));
    window.scrollTo({ top: y, behavior: "instant" });
    return y;
  });
  await eventually("scrolled to " + voice, async () => Math.abs((await view(page)).scrollY - want) <= 1);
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

/**
 * Presses every chip; each shows exactly as many rows as its number says, and the voice pinned above stays. With each
 * chip pressed in turn and the rest at rest, once every transition has ended, every chip's label and count reads at
 * 4.5:1 or more: each chip state is measured on purpose, never whatever state a fade leaves.
 */
async function everyChip(page: Page, root: string, list: string, pinned: string | null): Promise<void> {
  const keys = await page.locator(root + " button[data-filter-key]").evaluateAll((bs) => bs.filter((b) => !(b as HTMLElement).hidden).map((b) => b.getAttribute("data-filter-key") ?? ""));
  // Voices come through an API only: the Mac's own voices are off, so no empty "This Mac" chip is offered.
  assert(keys.join(" ") === "rec en-us en-gb other all", "the chips offered are " + keys.join(" "));
  for (const key of [...keys.slice(1), keys[0]!]) {
    const chip = page.locator(root + ' button[data-filter-key="' + key + '"]');
    await chip.scrollIntoViewIfNeeded();
    const y = (await view(page)).scrollY;
    await chip.click();
    // Pressing swaps the fill and the text colour at once; a fill that fades would sit behind text already swapped.
    const fades = await chip.evaluate((b) => b.getAnimations().map((a) => (a as CSSTransition).transitionProperty ?? "animation").filter((p) => !/^border-(top|right|bottom|left)-color$/.test(p)));
    assert(fades.length === 0, "chip " + key + " fades on press: " + fades.join(", "));
    const n = Number(await chip.locator("[data-count]").textContent());
    const shown = await shownRows(page, list);
    assert(n > 0 && shown.length === n, "chip " + key + " says " + n + " and shows " + shown.length);
    assert(new Set(shown.map((r) => r.voice)).size === shown.length, "chip " + key + " shows a voice twice");
    if (pinned !== null) assert(!shown.some((r) => r.voice === pinned), "chip " + key + " repeats the pinned voice");
    assert((await chip.getAttribute("aria-pressed")) === "true", "chip " + key + " is not marked pressed");
    const chipLow = (await looks(page)).low.filter((s) => s.startsWith("button.h-chip") || s.startsWith("span.h-chip-n"));
    assert(chipLow.length === 0, "chip " + key + " pressed, the others at rest: chip text under 4.5:1: " + chipLow.join("; "));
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

/** Every finite animation and transition has ended (a busy spinner runs for ever and is not waited for). */
const settled = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getComputedTiming().endTime === Infinity));

interface Looks {
  readonly words: string[];
  readonly primaries: number;
  readonly cut: string[];
  readonly outside: string[];
  readonly small: string[];
  readonly low: string[];
  readonly seeThrough: string[];
  readonly covers: string[];
}

/**
 * What a demanding designer checks on every screen, measured in the page: no developer words in visible text, the
 * count of filled primary buttons, no text cut by an ellipsis, nothing past the viewport's right edge, targets of
 * 44 px, text contrast of 4.5:1, an opaque bar and dock above the list, and a dock that covers nothing at the top.
 */
async function looks(page: Page): Promise<Looks> {
  await settled(page);
  return page.evaluate(() => {
    const shown = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
    const name = (e: Element) => (e.id ? "#" + e.id : e.tagName.toLowerCase() + "." + [...e.classList].join(".")) + " " + JSON.stringify((e.textContent ?? "").trim().slice(0, 40));
    const text = document.body.innerText;
    const words: string[] = [];
    for (const [label, re] of [
      ["a model slug", /\b[a-z0-9-]+\/[a-z0-9][a-z0-9.-]*\b/],
      ["a variable name", /\b[A-Z]+_API_KEY\b/],
      ["a fixture word", /\bfake-/],
      ["a locale code", /\b[a-z]{2}_[A-Z]{2}\b/],
      ["a four-decimal price", /\$0\.\d{3,}/],
      ["a voice id", /\b(openrouter|openai|mac):\S/],
    ] as const) {
      const m = re.exec(text);
      if (m) words.push(label + ": " + m[0]);
    }
    // Colours as WebKit reports them: rgb(), rgba() or color(srgb r g b / a).
    const rgba = (s: string): [number, number, number, number] => {
      const n = (s.match(/[\d.]+/g) ?? []).map(Number);
      if (s.startsWith("color(")) return [n[0]! * 255, n[1]! * 255, n[2]! * 255, n[3] ?? 1];
      return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0, n[3] ?? 1];
    };
    const over = (top: number[], under: number[]) => [0, 1, 2].map((i) => top[i]! * top[3]! + under[i]! * (1 - top[3]!)).concat(1);
    const ground = (e: Element | null): number[] => {
      const layers: number[][] = [];
      for (let x = e; x; x = x.parentElement) {
        const c = rgba(getComputedStyle(x).backgroundColor);
        if (c[3] > 0) layers.push(c);
        if (c[3] >= 1) break;
      }
      let out = rgba(getComputedStyle(document.documentElement).backgroundColor);
      if (out[3] < 1) out = [255, 255, 255, 1];
      for (const l of layers.reverse()) out = over(l, out) as typeof out;
      return out;
    };
    const lum = (c: number[]) => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
    };
    const opacity = (e: Element) => {
      let o = 1;
      for (let x: Element | null = e; x; x = x.parentElement) o *= Number(getComputedStyle(x).opacity);
      return o;
    };
    const low: string[] = [];
    const cut: string[] = [];
    const outside: string[] = [];
    for (const e of document.querySelectorAll("body *")) {
      if (!shown(e) || e.closest(".h-sr, [disabled], .h-skip, .h-stage, audio, svg")) continue;
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && (n.textContent ?? "").trim() !== "");
      const box = e.getBoundingClientRect();
      if (box.right > window.innerWidth + 0.5 || box.left < -0.5) outside.push(name(e));
      if (!own) continue;
      const s = getComputedStyle(e);
      if (s.textOverflow === "ellipsis" && e.scrollWidth > e.clientWidth + 1) cut.push(name(e));
      const bg = ground(e);
      const fg = rgba(s.color);
      const seen = over([fg[0], fg[1], fg[2], fg[3] * opacity(e)], bg);
      const [a, b] = [lum(seen), lum(bg)].sort((x, y) => y - x);
      const ratio = (a! + 0.05) / (b! + 0.05);
      if (ratio < 4.5) low.push(name(e) + " " + ratio.toFixed(2));
    }
    const small: string[] = [];
    for (const e of document.querySelectorAll("button, a, summary, select, input, textarea")) {
      if (!shown(e) || e.closest(".h-sr, .h-skip, .h-stage")) continue;
      const r = e.getBoundingClientRect();
      if (r.width < 44 || r.height < 44) small.push(name(e) + " " + Math.round(r.width) + "x" + Math.round(r.height));
    }
    const primaries = [...document.querySelectorAll("button, a")].filter((e) => shown(e) && e.classList.contains("h-btn--primary")).length;
    const seeThrough: string[] = [];
    const bar = document.querySelector(".h-bar")!;
    const dock = document.getElementById("dock")!;
    for (const e of [bar, dock]) {
      const s = getComputedStyle(e);
      if (rgba(s.backgroundColor)[3] < 1) seeThrough.push(name(e) + " background " + s.backgroundColor);
    }
    const zDock = Number(getComputedStyle(dock).zIndex);
    const zBar = Number(getComputedStyle(bar).zIndex);
    if (!(zBar > zDock && zDock > 0)) seeThrough.push("z-index bar " + zBar + ", dock " + zDock);
    // The dock may not reach below its spacer, so nothing at the top of the page is ever under it.
    const covers: string[] = [];
    const space = document.querySelector(".dock-space")!.getBoundingClientRect();
    const d = dock.getBoundingClientRect();
    if (window.scrollY === 0 && d.bottom > space.bottom + 1) covers.push("the dock reaches " + Math.round(d.bottom - space.bottom) + " px past its spacer");
    const first = document.querySelector("main .h-title")!.getBoundingClientRect();
    const b = bar.getBoundingClientRect();
    if (window.scrollY === 0 && (first.top < d.bottom || first.top < b.bottom)) covers.push("the title is under the bar or the dock");
    return { words, primaries, cut, outside, small, low, seeThrough, covers };
  });
}

/** Every look check at once; primaries is the number of filled primary buttons the screen should have. */
async function looksRight(page: Page, where: string, primaries: number): Promise<void> {
  const l = await looks(page);
  assert(l.words.length === 0, where + ": developer words on screen: " + l.words.join("; "));
  assert(l.primaries === primaries, where + ": " + l.primaries + " filled primary buttons, not " + primaries);
  assert(l.cut.length === 0, where + ": text cut short: " + l.cut.join("; "));
  assert(l.outside.length === 0, where + ": past the screen's edge: " + l.outside.slice(0, 5).join("; "));
  assert(l.small.length === 0, where + ": targets under 44 px: " + l.small.slice(0, 5).join("; "));
  assert(l.low.length === 0, where + ": text under 4.5:1: " + l.low.slice(0, 5).join("; "));
  assert(l.seeThrough.length === 0, where + ": the bar or dock shows the page through it: " + l.seeThrough.join("; "));
  assert(l.covers.length === 0, where + ": " + l.covers.join("; "));
}

/** The number of times a phrase is in the visible text (of the page, or of one part of it). */
const timesShown = (page: Page, phrase: string, root = "body") =>
  page.evaluate(([p, r]) => ((document.querySelector(r!) as HTMLElement | null)?.innerText ?? "").split(p!).length - 1, [phrase, root]);

/** The boxes of two elements do not meet. */
async function apart(page: Page, a: string, b: string): Promise<void> {
  const [ra, rb] = await Promise.all([page.locator(a).boundingBox(), page.locator(b).boundingBox()]);
  assert(ra !== null && rb !== null, a + " or " + b + " is not shown");
  const meet = ra!.x < rb!.x + rb!.width && rb!.x < ra!.x + ra!.width && ra!.y < rb!.y + rb!.height && rb!.y < ra!.y + ra!.height;
  assert(!meet, a + " and " + b + " overlap: " + JSON.stringify([ra, rb]));
}

/** Keyboard focus on a row's button draws a visible ring (:focus-visible). */
async function focusRing(page: Page, selector: string): Promise<void> {
  await page.locator(selector).first().focus();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  const ring = await page.evaluate(() => {
    const e = document.activeElement as HTMLElement | null;
    if (e === null) return "nothing focused";
    const s = getComputedStyle(e);
    return e.matches(":focus-visible") && s.outlineStyle !== "none" && parseFloat(s.outlineWidth) >= 2 ? "" : "no ring on " + e.outerHTML.slice(0, 80);
  });
  assert(ring === "", ring);
}

/** Both voice pages at one size, on a fresh lara-rost with fakes, in the light scheme. */
async function onePass(suite: Suite, browser: Browser, shots: string, size: "phone" | "ipad"): Promise<void> {
  const phone = size === "phone";
  const server = await startRost();
  const ctx = await browser.newContext({ viewport: phone ? PHONE : IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
  const page = await ctx.newPage();
  const watch = mediaQuiet(watchPage(page));
  const shotName = (what: string) => join(shots, size + "-voices-" + what + "-light.png");
  try {
    await suite.step("voices " + size + ": the chooser opens on the recommended voices, one compact row each, in plain words", async () => {
      await page.goto(server.base + "/");
      await page.locator("#list .v-row").first().waitFor();
      await opensSparse(page, "#list", size);
      assert((await page.locator('.v-row[data-voice^="mac:"]').count()) === 0, "a Mac voice is offered with the Mac's own voices off");
      // OpenAI has no key here: its voices are not offered with dead buttons; one plain line says so, once.
      assert((await page.locator('.v-row[data-voice^="openai:"]').count()) === 0, "a voice with no key is offered");
      assert((await page.locator("#voices button:disabled").count()) === 0, "a dead button in the list");
      assert((await timesShown(page, "need an OpenAI key on the Mac")) === 1, "the key line is not said exactly once");
      const pressed = await page.locator('#voices button[data-filter-key][aria-pressed="true"]').getAttribute("data-filter-key");
      assert(pressed === "rec", "the chip on at open is " + pressed + ", not Recommended");
      // The price in words, never a four-decimal figure; the model named on a wide screen, left out on a phone.
      const heart = rowOf(page, KOKORO + "af_heart");
      assert(((await heart.locator(".v-price").textContent()) ?? "") === "about $0.01", "Heart's price is not in words");
      assert((await heart.locator(".v-model").isVisible()) === !phone, "the model is " + (phone ? "shown on a phone" : "hidden on a wide screen"));
      // Before anything plays, the dock has no dead play button.
      assert(!(await page.locator("#dock-toggle").isVisible()), "the dock's play button shows with nothing to play");
      await looksRight(page, size + " chooser", 0);
      await focusRing(page, '#list button[data-action="choose"]');
      await shot(page, watch, shotName("chooser"));
    });
    await suite.step("voices " + size + ": Play keeps the page still and plays in the dock; a second voice; the dock's button", async () => {
      await page.click('#voices button[data-filter-key="all"]');
      await pressInPlace(page, KOKORO + "bf_emma", "play", "Emma", phone);
      await pressInPlace(page, KOKORO + "bf_isabella", "play", "Isabella", phone);
      await toggleTwice(page);
      // Scrolled into the list: the bar and the dock are opaque, above the rows, and do not overlap each other.
      await apart(page, ".h-bar", "#dock");
      await looksRight(page, size + " chooser playing", 0);
      await shot(page, watch, shotName("chooser-playing"));
    });
    await suite.step("voices " + size + ": each chip shows as many voices as it says", async () => {
      await everyChip(page, "#voices", "#list", null);
      noErrors(watch, "chips");
    });
    await suite.step("voices " + size + ": Choose pins the voice above the list and says so", async () => {
      const voice = KOKORO + "af_heart";
      await rowOf(page, voice).locator('button[data-action="choose"]').click();
      await eventually("the choice line", async () => ((await page.textContent("#current")) ?? "") === "Chosen voice: Heart (Kokoro), normal speed.");
      // Each voice by its name, its accent in words and its model; no id in any text.
      const shown = await rowOf(page, voice).evaluate((r) => ({ name: r.querySelector(".v-name")?.textContent ?? "", meta: r.querySelector(".v-meta")?.textContent ?? "" }));
      assert(shown.name === "Heart" && shown.meta === "US English · Kokoro", "the row shows " + JSON.stringify(shown));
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
    await suite.step("voices " + size + ": About these voices names each model once with its price in words", async () => {
      await page.click(".about summary");
      const models = await page.locator(".about dt").allTextContents();
      assert(new Set(models).size === models.length && models.includes("Kokoro") && models.includes("Qwen3 TTS") && models.includes("OpenAI"), "the models: " + models.join(", "));
      assert((await timesShown(page, "OpenAI ends these voices on 6 January 2027.")) === 3, "the OpenAI end date is not on each OpenAI model");
      await looksRight(page, size + " about the voices", 0);
      await page.click(".about summary");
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
      await shot(page, watch, shotName("chooser-sample"));
    });
    await suite.step("voices " + size + ": Make narration opens priced, with his voice and one primary button, the rest behind Other voices", async () => {
      await page.goto(server.base + "/make");
      await page.locator("#plan").waitFor({ state: "visible" });
      await eventually("the make button", async () => ((await page.textContent("#make")) ?? "").trim() === "Make with Heart (under a cent)");
      // One line above the steps: today's spending in words (the chooser's samples cost a little), then which voices are off.
      const keys = (await page.textContent("#keys")) ?? "";
      assert(/^(Spent today: (under a cent|about \$\d+\.\d\d) of the \$1\.00 daily limit\. )?OpenAI voices are off: they need an OpenAI key on the Mac\.$/.test(keys), "the keys line: " + keys);
      assert(!(await page.locator("#others").evaluate((d) => (d as HTMLDetailsElement).open)), "Other voices is open at first");
      // Every voice costs under a cent for this scene: said once above, not on every row.
      assert(((await page.textContent("#plan-sum")) ?? "") === "Each voice costs under a cent for this scene.", "the plan line: " + (await page.textContent("#plan-sum")));
      assert((await timesShown(page, "under a cent", "#plan")) === 2, "under a cent is said in step 2 more than in its line and on the button");
      assert(!(await page.locator("#show").isVisible()), "a Show voices button with the scene already priced");
      await opensSparse(page, "#rows", size + " make");
      await looksRight(page, size + " make", 1);
      await shot(page, watch, shotName("make"));
    });
    await suite.step("voices " + size + ": Other voices: chips, a sample kept in place, the dock names what it plays, Use", async () => {
      await page.click("#others summary");
      await everyChip(page, "#others", "#rows", KOKORO + "af_heart");
      await page.click('#others button[data-filter-key="all"]');
      await pressInPlace(page, KOKORO + "bf_alice", "sample", "Alice", phone);
      await pressInPlace(page, KOKORO + "am_adam", "sample", "Adam", phone);
      await toggleTwice(page);
      await centre(page, KOKORO + "bm_george");
      const y = (await view(page)).scrollY;
      await rowOf(page, KOKORO + "bm_george").locator('button[data-action="use"]').click();
      await eventually("bm_george to make with", async () => ((await page.textContent("#make")) ?? "") === "Make with George (under a cent)");
      assert((await view(page)).scrollY === y, "Use scrolled the page");
      const pinned = await shownRows(page, "#pin");
      assert(pinned.length === 1 && pinned[0]!.voice === KOKORO + "bm_george", "the pin holds " + JSON.stringify(pinned));
      assert((await page.locator('#rows .v-row[data-voice="' + KOKORO + 'af_heart"]').count()) === 1, "af_heart did not go back to the list");
      // The dock is about the sound: it still names Adam, and its status says nothing of George.
      const v = await view(page);
      assert(v.dockVoice === "Adam" && !v.status.includes("George"), "the dock says " + v.dockVoice + " / " + v.status);
      await looksRight(page, size + " make, other voices", 1);
      await shot(page, watch, shotName("make-others"));
    });
    await suite.step("voices " + size + ": prices refresh, and Make makes the narration with a closed receipt in words", async () => {
      await page.click("#about summary");
      await page.click("#refresh");
      await eventually("prices read", async () => ((await page.textContent("#note")) ?? "").startsWith("Prices read"));
      await eventually("the plan again", async () => ((await page.textContent("#make")) ?? "").startsWith("Make with George ("));
      await page.click("#make");
      await page.locator("#receipt").waitFor({ state: "visible", timeout: 20_000 });
      assert(((await page.textContent("#note")) ?? "").startsWith("Made."), "the note after making: " + (await page.textContent("#note")));
      assert(server.paidCalls() > 0, "the fake paid speaker was never asked");
      assert(((await page.textContent("#receipt-h")) ?? "") === "Receipt: George, under a cent", "the receipt's summary: " + (await page.textContent("#receipt-h")));
      await eventually("today's spending", async () => ((await page.textContent("#keys")) ?? "").startsWith("Spent today: under a cent of the $1.00 daily limit."));
      await page.click("#receipt summary");
      const receipt = (await page.textContent("#receipt-list")) ?? "";
      assert(receipt.includes("George (Kokoro)") && !receipt.includes("openrouter:"), "the receipt: " + receipt);
      assert((await view(page)).overflow === 0, "the made page scrolls sideways");
      await page.selectOption("#scene", "paste");
      assert(await page.locator("#pasted").isVisible(), "the paste box did not open");
      assert(await page.locator("#show").isVisible(), "pasted sentences have no button to price them");
      await shot(page, watch, shotName("make-made"));
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** The two pages again in the dark scheme: the same look checks (contrast above all), and a picture of each. */
async function darkPass(suite: Suite, browser: Browser, shots: string, size: "phone" | "ipad"): Promise<void> {
  const server = await startRost();
  const ctx = await browser.newContext({ viewport: size === "phone" ? PHONE : IPAD, hasTouch: true, deviceScaleFactor: 2, colorScheme: "dark" });
  const page = await ctx.newPage();
  const watch = mediaQuiet(watchPage(page));
  try {
    await suite.step("voices " + size + " dark: the chooser, playing, and the make page with other voices", async () => {
      await page.goto(server.base + "/");
      await page.locator("#list .v-row").first().waitFor();
      await looksRight(page, size + " dark chooser", 0);
      await shot(page, watch, join(shots, size + "-voices-chooser-dark.png"));
      await everyChip(page, "#voices", "#list", null);
      await page.click('#voices button[data-filter-key="all"]');
      await pressInPlace(page, KOKORO + "bf_isabella", "play", "Isabella", size === "phone");
      await looksRight(page, size + " dark chooser playing", 0);
      await shot(page, watch, join(shots, size + "-voices-chooser-playing-dark.png"));
      await rowOf(page, KOKORO + "bm_george").locator('button[data-action="choose"]').click();
      await eventually("George chosen", async () => ((await page.textContent("#current")) ?? "").startsWith("Chosen voice: George"));
      await page.goto(server.base + "/make");
      await eventually("the make button", async () => ((await page.textContent("#make")) ?? "").trim() === "Make with George (under a cent)");
      await page.click("#others summary");
      await looksRight(page, size + " dark make", 1);
      await shot(page, watch, join(shots, size + "-voices-make-dark.png"));
    });
  } finally {
    await ctx.close();
    await server.stop();
  }
}

/** The voice pages at phone and iPad sizes, light and dark. Every button on both pages is pressed by a step here. */
export async function voicesSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  await onePass(suite, browser, shots, "phone");
  await onePass(suite, browser, shots, "ipad");
  await darkPass(suite, browser, shots, "phone");
  await darkPass(suite, browser, shots, "ipad");
}
