/**
 * The tutorials that ship with Lära, run as browser tests: each one's steps on the real pages, on its own fixture
 * server with fake models, with no recording and no pacing (tutorials/play.ts). A change to a screen that breaks a
 * tutorial fails here, so a video cannot go stale without the suite saying so. Then the Help page that shows them:
 * with no media (the list, the not-made line, each read as text), and with media made here (a short WebM recorded in
 * this run, silent narration): the player plays the video and the narration together, captions, chapters, speed,
 * Read as text, stills when the video cannot play, reduced motion, and keyboard reach.
 */
import { tempDir, shotsDir } from "./test-tmp.ts";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { HELP_TUTORIALS } from "../../../apps/lara-sida/src/help-catalog.ts";
import { clockText, NOT_MADE } from "../../../apps/lara-sida/src/help-data.ts";
import { TUTORIALS } from "../../../tutorials/all.ts";
import { indexVtt, parseManifest } from "../../../tutorials/manifest.ts";
import { silenceWav } from "../../../tutorials/narration.ts";
import { playTutorial } from "../../../tutorials/play.ts";
import { clock, sentencesOf, toVtt } from "../../../tutorials/timing.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { startServer } from "./server.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const TYPES: Record<string, string> = { vtt: "text/vtt; charset=utf-8", webm: "video/webm", jpg: "image/jpeg", wav: "audio/wav" };

/** The watch, without what the Help page fetches on purpose and may not find: media not made here. */
function quietMedia(watch: { take(): string[] }): { take(): string[] } {
  return { take: () => watch.take().filter((l) => !l.includes("/help/media/") && !/Failed to load resource/.test(l)) };
}

/** Media for the first tutorial, made in this run: a short WebM of a page that changes, stills, silent narration. */
async function fixtureMedia(browser: Browser, dir: string): Promise<{ chapters: number; stepMs: number }> {
  const t = HELP_TUTORIALS.find((x) => !x.rebuilding)!;
  const out = join(dir, t.id);
  await mkdir(join(out, "rec"), { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, recordVideo: { dir: join(out, "rec"), size: { width: 1180, height: 820 } } });
  const page = await ctx.newPage();
  const stepMs = 700;
  const n = t.steps.length;
  await page.setContent("<body style='margin:0;font:600 64px system-ui;display:grid;place-items:center;height:100vh'><p id=n>1</p></body>");
  const stills: string[] = [];
  for (let i = 0; i < n; i++) {
    await page.evaluate((k) => {
      document.getElementById("n")!.textContent = "Step " + k;
      document.body.style.background = "hsl(" + k * 40 + ",60%,85%)";
    }, i + 1);
    const still = "still-" + String(i + 1).padStart(2, "0") + ".jpg";
    await page.screenshot({ path: join(out, still), type: "jpeg", quality: 50 });
    stills.push(still);
    await page.waitForTimeout(stepMs);
  }
  const video = page.video()!;
  await ctx.close();
  await writeFile(join(out, "video.webm"), await readFile(await video.path()));
  await rm(join(out, "rec"), { recursive: true, force: true });
  const chapters = t.steps.map((s, i) => {
    const audio = "say-" + String(i + 1).padStart(2, "0") + ".wav";
    return { title: s.title, say: s.say, startMs: i * stepMs, endMs: (i + 1) * stepMs, still: stills[i]!, audio, audioMs: 500 };
  });
  for (const c of chapters) await writeFile(join(out, c.audio), silenceWav(500));
  await writeFile(join(out, "poster.jpg"), await readFile(join(out, stills[0]!)));
  await writeFile(join(out, "captions.vtt"), toVtt(t.steps.map((s, i) => ({ startMs: i * stepMs, endMs: i * stepMs + 600, text: sentencesOf(s.say)[0]! }))));
  const manifest = parseManifest({
    v: 1, id: t.id, number: t.number, title: t.title, summary: t.summary, device: t.device, width: 1180, height: 820, hash: t.hash, voice: "fake",
    durationMs: n * stepMs, video: { src: "video.webm", type: "video/webm", bytes: 1, withNarration: false }, poster: "poster.jpg", captions: "captions.vtt", chapters,
  });
  await writeFile(join(out, "manifest.json"), JSON.stringify(manifest));
  await writeFile(join(dir, "index.vtt"), indexVtt([manifest]));
  return { chapters: n, stepMs };
}

/** Serves /help/media/ from a folder (or from nowhere), whatever the server's own folder holds. */
async function serveMedia(ctx: BrowserContext, dir: string | null, broken = false): Promise<void> {
  await ctx.route("**/help/media/**", async (route) => {
    const rel = decodeURIComponent(new URL(route.request().url()).pathname.slice("/help/media/".length));
    if (dir === null || rel.includes("..")) return route.fulfill({ status: 404, body: "" });
    if (broken && rel.endsWith(".webm")) return route.fulfill({ status: 200, contentType: "video/webm", body: "not a video" });
    try {
      const body = await readFile(join(dir, rel));
      return route.fulfill({ status: 200, contentType: TYPES[rel.slice(rel.lastIndexOf(".") + 1)] ?? "application/octet-stream", body });
    } catch {
      return route.fulfill({ status: 404, body: "" });
    }
  });
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
const videoState = (page: Page) => page.evaluate(() => {
  const v = document.getElementById("tut-video") as HTMLVideoElement;
  const a = document.querySelector("#tut-loaders > audio") as HTMLAudioElement;
  return { t: v.currentTime, paused: v.paused, rate: v.playbackRate, ready: v.readyState, voiceSrc: a.getAttribute("src") ?? "", voicePaused: a.paused, voiceRate: a.playbackRate };
});
const currentChapter = (page: Page) => page.evaluate(() => [...document.querySelectorAll("#tut-chapters .row")].findIndex((b) => b.getAttribute("aria-current") === "true"));

/** The tutorials the first of the two play units plays (by number, from 1); the second plays the rest. Balanced by time. */
export const PLAY_A_LAST = 7;

/** One control is at least 44 by 44 points, by its box. */
async function targets44(page: Page, selector: string, what: string): Promise<void> {
  const small = await page.locator(selector).evaluateAll((list) => list.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => ({ name: e.getAttribute("aria-label") ?? e.id ?? e.textContent, r: e.getBoundingClientRect() })).filter((e) => e.r.width < 43.5 || e.r.height < 43.5).map((e) => e.name + " " + Math.round(e.r.width) + "x" + Math.round(e.r.height)));
  assert(small.length === 0, what + ": targets under 44 points: " + small.join(", "));
}

/**
 * parts: the tutorials played (all, or one of two halves), the Help page, or everything (the suite runs play-a,
 * play-b and help as separate units, in parallel).
 */
export async function tutorialSteps(suite: Suite, browser: Browser, shots: string, only: readonly string[] | null = null, parts: "all" | "play" | "play-a" | "play-b" | "help" = "all"): Promise<void> {
  const played = parts === "help" ? [] : parts === "play-a" ? TUTORIALS.filter((l) => l.number <= PLAY_A_LAST) : parts === "play-b" ? TUTORIALS.filter((l) => l.number > PLAY_A_LAST) : TUTORIALS;
  for (const l of played) {
    if (l.tutorial.rebuilding === true || (only !== null && !only.includes(l.tutorial.id))) continue;
    await suite.step("tutorial " + l.number + " (" + l.tutorial.title + "): every step runs on the real pages", async () => {
      let watch: { take(): string[] } | null = null;
      await playTutorial(browser, l.tutorial, { paced: false, onPage: (p) => void (watch = watchPage(p)) });
      noErrors(watch!, "tutorial " + l.number);
    });
  }

  if (only !== null || parts === "play" || parts === "play-a" || parts === "play-b") return;
  const server = await startServer();
  const media = await tempDir("lara-help-media-");
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        await suite.step("help " + name + " " + scheme + ": no videos made: every tutorial listed, one line says how to make them, each reads as text", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
          await serveMedia(ctx, null);
          const page = await ctx.newPage();
          const watch = quietMedia(watchPage(page));
          try {
            await page.goto(server.base + "/?page=p1");
            await page.locator("#ink").waitFor();
            await page.click(".menu-btn");
            const help = page.locator("#shell-menu .menu-help a");
            await help.waitFor({ state: "visible" });
            assert((await help.getAttribute("href")) === "/help.html" && ((await help.textContent()) ?? "").trim() === "Help", "the menu's Help row");
            await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
            const box = (await help.boundingBox())!;
            assert(box.height >= 43.5, "the Help row is under 44 points: " + box.height);
            await help.click();
            await page.waitForURL(/\/help\.html$/);
            await page.locator("#help-not-made").waitFor({ state: "visible" });
            assert(((await page.textContent("#help-not-made")) ?? "") === NOT_MADE, "the not-made line: " + (await page.textContent("#help-not-made")));
            const rows = await page.locator("#help-list > li").count();
            assert(rows === HELP_TUTORIALS.length, "the list has " + rows + " rows for " + HELP_TUTORIALS.length + " tutorials");
            // Each row says about how long it plays, from its narration, before a video is made.
            const ends = await page.locator("#help-list .help-row-end").allTextContents();
            assert(JSON.stringify(ends) === JSON.stringify(HELP_TUTORIALS.map((t) => clockText(t.estimateMs))), "the rows' lengths: " + ends.join(", "));
            await targets44(page, "#help-list a.row", "the list");
            for (const t of HELP_TUTORIALS.filter((x) => x.rebuilding)) assert((await page.locator("#help-list > li", { hasText: t.title }).locator("a").count()) === 0, t.title + " is being rebuilt and still links somewhere");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-not-made.png") });
            assert((await sideways(page)) <= 0, "the list scrolls sideways");
            // The menu on Help: Help is the current row, and the focus goes to it.
            await page.click(".menu-btn");
            await eventually("the focus on Help", async () => page.evaluate(() => document.activeElement?.textContent?.trim() === "Help" && document.activeElement.getAttribute("aria-current") === "page"));
            assert((await page.locator('#shell-menu .places a[aria-current]').count()) === 0, "Settings is marked as the place on Help");
            await page.keyboard.press("Escape");
            if (scheme === "light") await checkKeyboard(page, "help list " + name);
            const first = HELP_TUTORIALS.find((t) => !t.rebuilding)!;
            await page.locator("#help-list a.row").first().click();
            await page.locator("#help-read").waitFor({ state: "visible" });
            assert((await page.locator("#tut-steps > li").count()) === first.steps.length, "Read as text does not hold every step");
            assert(((await page.textContent("#tut-steps")) ?? "").includes(first.steps[0]!.say), "the first step's words are missing");
            assert(await page.locator("#help-read-note").isVisible(), "reading with no media does not say why there is no video");
            assert(!(await page.locator("#tut-to-watch").isVisible()), "Watch the video is offered with no video");
            // Try it leads into the real place the tutorial shows.
            assert(first.tryIt !== null && (await page.getAttribute("#tut-try", "href")) === first.tryIt.href && ((await page.textContent("#tut-try")) ?? "") === "Try it: " + first.tryIt.label, "Try it: " + (await page.getAttribute("#tut-try", "href")) + " " + (await page.textContent("#tut-try")));
            await targets44(page, "#tut-try", "Try it");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-read-text.png") });
            noErrors(watch, "help no media " + name + " " + scheme);
          } finally {
            await ctx.close();
          }
        });
      }
    }

    const made = await fixtureMedia(browser, media);
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        await suite.step("help " + name + " " + scheme + ": with videos: poster and length; Play plays the video and its narration; captions, speed, chapters, Read as text", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
          await serveMedia(ctx, media);
          const page = await ctx.newPage();
          const watch = quietMedia(watchPage(page));
          try {
            await page.goto(server.base + "/help.html");
            const row = page.locator("#help-list a.row").first();
            await row.locator("img.help-thumb").waitFor();
            await eventually("the poster loads", async () => row.locator("img.help-thumb").evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0));
            assert(((await row.locator(".help-row-end").textContent()) ?? "") === clock(made.chapters * made.stepMs), "the length: " + (await row.locator(".help-row-end").textContent()));
            assert(!(await page.locator("#help-not-made").isVisible()), "the not-made line shows with videos made");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-list.png") });
            await row.click();
            await page.locator("#help-watch").waitFor({ state: "visible" });
            await eventually("the video's first frame", async () => (await videoState(page)).ready >= 1);
            assert(await page.locator("#tut-chapters .row").count() === made.chapters, "not one chapter a step");
            assert((await page.getAttribute("#tut-cc", "aria-checked")) === "true", "captions are not on at first");
            assert((await page.locator(".tut-bar .play-btn").count()) === 1 && (await page.locator(".tut-bar .btn.primary").count()) === 0, "not one primary action: the round Play");
            assert((await page.locator("#help-one .btn.primary:visible, #help-one .play-btn:visible").count()) === 1, "not one primary action on the page");
            await targets44(page, "#tut-play, #tut-pos, #tut-cc, #tut-speed button, #tut-chapters .row, #tut-to-read, #tut-try", "the player");
            assert(await page.locator("#tut-try").isVisible(), "no Try it under the player");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-watch.png") });
            await page.click("#tut-play");
            await eventually("the video plays", async () => (await videoState(page)).t > 0.3);
            await eventually("the narration plays beside it", async () => {
              const s = await videoState(page);
              return /say-0\d\.wav$/.test(s.voiceSrc) && !s.voicePaused;
            });
            await eventually("a caption", async () => (await page.locator("#tut-cap").isVisible()) && ((await page.textContent("#tut-cap")) ?? "") !== "");
            await eventually("a later chapter is marked", async () => (await currentChapter(page)) >= 1);
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-playing.png") });
            await page.click("#tut-play");
            await eventually("paused, the narration too", async () => {
              const s = await videoState(page);
              return s.paused && s.voicePaused;
            });
            assert(((await page.getAttribute("#tut-play", "aria-label")) ?? "") === "Play", "the button is not named Play when paused");
            // Captions off: none shows; on again.
            await page.click("#tut-cc");
            assert((await page.getAttribute("#tut-cc", "aria-checked")) === "false" && !(await page.locator("#tut-cap").isVisible()), "captions did not go off");
            await page.click("#tut-cc");
            // Speed: the video and the narration both.
            await page.locator("#tut-speed button", { hasText: "1.5×" }).click();
            await eventually("the speed taken", async () => (await videoState(page)).rate === 1.5);
            await page.locator("#tut-speed button", { hasText: "1×" }).first().click();
            // A chapter: the video goes there.
            await page.locator("#tut-chapters .row").nth(3).click();
            await eventually("at chapter 4", async () => Math.abs((await videoState(page)).t - (3 * made.stepMs) / 1000) < 0.3 && (await currentChapter(page)) === 3);
            if (scheme === "light") await checkKeyboard(page, "help player " + name);
            assert((await sideways(page)) <= 0, "the player scrolls sideways");
            await page.click("#tut-to-read");
            await page.waitForURL(/#t=[a-z0-9-]+&read$/);
            await page.locator("#tut-steps img").first().waitFor();
            assert((await page.locator("#tut-steps img").count()) === made.chapters, "Read as text has not a still a step");
            assert(await page.locator("#tut-to-watch").isVisible(), "no way back to the video");
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-help-read.png"), fullPage: true });
            await page.click("#tut-to-watch");
            await page.locator("#help-watch").waitFor({ state: "visible" });
            noErrors(watch, "help with media " + name + " " + scheme);
          } finally {
            await ctx.close();
          }
        });
      }
    }

    for (const [name, viewport] of SIZES) {
      await suite.step("help " + name + ": the player fits one screen: title, video with its captions, and controls, with no scrolling", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        await serveMedia(ctx, media);
        const page = await ctx.newPage();
        const watch = quietMedia(watchPage(page));
        try {
          await page.goto(server.base + "/help.html#t=" + HELP_TUTORIALS[0]!.id);
          await page.locator("#help-watch").waitFor({ state: "visible" });
          await eventually("the video's first frame", async () => (await videoState(page)).ready >= 1);
          const measure = () => page.evaluate(() => {
            const view = document.getElementById("main")!;
            const r = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
            return { scroll: view.scrollTop, viewTop: view.getBoundingClientRect().top, viewBottom: view.getBoundingClientRect().bottom, title: r("#help-one-h").top, stage: r("#tut-stage"), bar: r(".tut-bar").bottom, opts: r(".tut-opts").bottom, column: r("#help-one").width };
          });
          await eventually("the player fitted", async () => {
            const m = await measure();
            return m.opts <= m.viewBottom;
          });
          const m = await measure();
          assert(m.scroll === 0, "the page scrolled: " + m.scroll);
          assert(m.title >= m.viewTop, "the title is above the screen: " + m.title + " < " + m.viewTop);
          assert(m.stage.top > m.title && m.stage.bottom <= m.bar && m.bar <= m.opts && m.opts <= m.viewBottom, "title, video and controls are not all on screen: " + JSON.stringify(m));
          // As wide as the height allows, not a thumbnail: the 1180 by 820 video at least 560 wide on the iPad, the column on the phone.
          const want = name === "ipad" ? 560 : viewport.width - 48;
          assert(m.stage.width >= want, "the video is " + Math.round(m.stage.width) + " px wide, under " + want);
          await page.screenshot({ path: join(shots, name + "-help-player-fits.png") });
          noErrors(watch, "help player fits " + name);
        } finally {
          await ctx.close();
        }
      });
    }

    await suite.step("help: a video that cannot play gives way to the stills, the narration and the clock", async () => {
      const ctx = await browser.newContext({ viewport: SIZES[0][1], hasTouch: true, deviceScaleFactor: 2 });
      await serveMedia(ctx, media, true);
      const page = await ctx.newPage();
      const watch = quietMedia(watchPage(page));
      try {
        await page.goto(server.base + "/help.html#t=" + HELP_TUTORIALS[0]!.id);
        await page.locator("#tut-still").waitFor({ state: "visible" });
        assert(!(await page.locator("#tut-video").isVisible()), "the broken video still shows");
        const first = await page.getAttribute("#tut-still", "src");
        await page.click("#tut-play");
        await eventually("the next still", async () => (await page.getAttribute("#tut-still", "src")) !== first);
        await eventually("the narration plays", async () => !(await videoState(page)).voicePaused);
        await page.click("#tut-play");
        await page.screenshot({ path: join(shots, "ipad-light-help-stills.png") });
        noErrors(watch, "help stills");
      } finally {
        await ctx.close();
      }
    });

    await suite.step("help: with reduced motion a tutorial opens as text with its stills, and the video waits for a press", async () => {
      const ctx = await browser.newContext({ viewport: SIZES[0][1], hasTouch: true, deviceScaleFactor: 2, reducedMotion: "reduce" });
      await serveMedia(ctx, media);
      const page = await ctx.newPage();
      const watch = quietMedia(watchPage(page));
      try {
        await page.goto(server.base + "/help.html");
        const row = page.locator("#help-list a.row").first();
        await row.locator("img.help-thumb").waitFor();
        assert(((await row.getAttribute("href")) ?? "").endsWith("&read"), "the row does not open as text: " + (await row.getAttribute("href")));
        await row.click();
        await page.locator("#tut-steps img").first().waitFor();
        assert(!(await page.locator("#help-watch").isVisible()), "the player shows first with reduced motion");
        await page.click("#tut-to-watch");
        await page.locator("#help-watch").waitFor({ state: "visible" });
        assert((await videoState(page)).paused, "the video plays by itself");
        noErrors(watch, "help reduced motion");
      } finally {
        await ctx.close();
      }
    });
  } finally {
    await server.stop();
    await rm(media, { recursive: true, force: true });
  }
}

/** Run alone: bun src/tutorials.ts [--shots <folder>] [--only <id>[,<id>]] (with --only, just those tutorials' steps). */
if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { Suite } = await import("./harness.ts");
  const argv = process.argv.slice(2);
  const at = (name: string): string | null => (argv.indexOf(name) >= 0 ? (argv[argv.indexOf(name) + 1] ?? null) : null);
  const shots = at("--shots") ?? (await shotsDir("lara-browser-shots-"));
  await mkdir(shots, { recursive: true });
  const only = at("--only")?.split(",").filter((s) => s !== "") ?? null;
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await tutorialSteps(suite, browser, shots, only);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
