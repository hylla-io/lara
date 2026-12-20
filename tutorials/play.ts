/**
 * Plays one tutorial in a browser: its own world, its own context at the tutorial's device size, its setup, then each
 * step. Recording (paced), each step lasts at least its narration (paceStep), the screen is kept at the end of each
 * step as a still, and Playwright records the video. In the suite (not paced) the steps run as fast as the page lets
 * them, and a failure names the step.
 */
import type { Browser, Page } from "./pw.ts";
import { type Tutorial, VIEWPORTS } from "./format.ts";
import { createKit } from "./kit.ts";
import { paceStep, sentencesOf, type Span } from "./timing.ts";
import { startWorld } from "./world.ts";

export interface PlayOptions {
  readonly paced: boolean;
  /** Record the video into this folder (paced runs only). */
  readonly videoDir?: string;
  /** Each step's narration length, in order; recording waits for it. */
  readonly narrationMs?: readonly number[];
  /** Called at the end of each step's actions, before its wait: the still is taken here. */
  readonly afterStep?: (index: number, page: Page) => Promise<void>;
  readonly colorScheme?: "light" | "dark";
  /** Given the page as soon as it is made: the suite watches it for errors. */
  readonly onPage?: (page: Page) => void;
}

export interface Played {
  /** Each step's start and end, from the video's first frame. */
  readonly spans: readonly Span[];
  readonly videoPath: string | null;
}

export class StepError extends Error {}

/** "step 3 (Tap Convert)": a failure's place, in the tutorial's own words. */
export function stepName(t: Tutorial, i: number): string {
  const first = sentencesOf(t.steps[i]?.say ?? "")[0] ?? "";
  return "step " + (i + 1) + " (" + (first.length > 50 ? first.slice(0, 50) + "…" : first) + ")";
}

/** Runs in the page: resolves when the drawing layer's fades have ended. */
async function settleLayer(): Promise<void> {
  const layer = document.getElementById("tut-layer");
  if (!layer) return;
  const fades = document.getAnimations().filter((a) => {
    const target = (a.effect as KeyframeEffect | null)?.target ?? null;
    return target !== null && layer.contains(target);
  });
  await Promise.all(fades.map((a) => a.finished.catch(() => undefined)));
}

export async function playTutorial(browser: Browser, t: Tutorial, options: PlayOptions): Promise<Played> {
  const world = await startWorld(t.world ?? {});
  const viewport = VIEWPORTS[t.device];
  const recording = options.paced && options.videoDir !== undefined;
  const ctx = await browser.newContext({
    viewport,
    hasTouch: true,
    deviceScaleFactor: recording ? 1 : 2,
    colorScheme: options.colorScheme ?? "light",
    ...(world.userAgent === null ? {} : { userAgent: world.userAgent }),
    ...(recording ? { recordVideo: { dir: options.videoDir!, size: viewport } } : {}),
  });
  try {
    for (const s of world.initScripts) await ctx.addInitScript(s);
    const page = await ctx.newPage();
    options.onPage?.(page);
    const t0 = Date.now();
    const kit = createKit(page, { base: world.base, device: t.device, paced: options.paced });
    if (t.setup) {
      try {
        await t.setup(page, kit);
      } catch (e) {
        throw new StepError("setup: " + (e instanceof Error ? e.message : String(e)));
      }
    }
    const spans: Span[] = [];
    for (const [i, step] of t.steps.entries()) {
      const start = Date.now();
      try {
        await step.do(page, kit);
      } catch (e) {
        throw new StepError(stepName(t, i) + ": " + (e instanceof Error ? e.message : String(e)));
      }
      const actionMs = Date.now() - start;
      if (options.afterStep) {
        // A still shows the step's end: the ring and the dot fade out first (their transitions are what is awaited).
        if (options.paced) await page.evaluate(settleLayer).catch(() => undefined);
        await options.afterStep(i, page);
      }
      if (options.paced) {
        const pace = paceStep({ narrationMs: options.narrationMs?.[i] ?? 0, actionMs, holdMs: step.hold ?? 0 });
        const rest = start + pace.slotMs - Date.now();
        if (rest > 0) await page.waitForTimeout(rest);
      }
      spans.push({ startMs: start - t0, endMs: Date.now() - t0 });
    }
    if (recording) await page.waitForTimeout(700);
    const video = page.video();
    await ctx.close();
    return { spans, videoPath: video === null ? null : await video.path() };
  } finally {
    await ctx.close().catch(() => undefined);
    await world.stop();
  }
}
