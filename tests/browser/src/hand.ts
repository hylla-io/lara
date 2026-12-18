/**
 * The "My hand" page: it opens on its calm start with no error; in the Train step five writings of
 * one letter, as synthesised pen events in the writing box (the box to write in, of five), give a
 * fitted shape, and the Variations step shows six fresh writings; the per-letter variation slider
 * redraws them; every control is reached by keyboard with a name; and the hand is saved to the server.
 * (hand-pages.ts presses every control of the page at iPad and phone sizes.)
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { type PenPoint, penLine, playStroke } from "./strokes.ts";

const PAD = ".box.now .hs-pad";
let nextPointer = 500;

/** Runs in the page: the writing box's x-line and baseline, from the guide lines it draws. */
function padGuides(selector: string): { xLine: number; baseline: number; width: number } {
  const pad = document.querySelector(selector);
  if (!pad) throw new Error("no " + selector);
  const base = pad.querySelector("line.hs-guide-base");
  const lines = [...pad.querySelectorAll("line.hs-guide")].map((l) => Number(l.getAttribute("y1")));
  const baseline = Number(base?.getAttribute("y1"));
  const above = lines.filter((y) => y < baseline).sort((a, b) => b - a);
  return { xLine: above[0] ?? baseline - 60, baseline, width: pad.getBoundingClientRect().width };
}

/**
 * One small "o"-like loop with a short stem, sitting between the x-line and the baseline; `k`
 * moves it a little, so three writings are alike but not the same.
 */
export function letterStrokes(guides: { xLine: number; baseline: number; width?: number }, k: number): PenPoint[][] {
  const h = guides.baseline - guides.xLine;
  const cx = (guides.width ?? 240) / 2 - h / 6 + k * 2;
  const cy = guides.xLine + h / 2;
  const loop: PenPoint[] = [];
  for (let i = 0; i <= 24; i++) {
    const a = -Math.PI / 2 + (i / 24) * 2 * Math.PI;
    loop.push({ x: cx + (h / 2.4 + k) * Math.cos(a), y: cy + (h / 2) * Math.sin(a), pressure: 0.4 + 0.2 * Math.sin(a) ** 2 });
  }
  const stem = penLine([cx + h / 2.4 + k, guides.xLine], [cx + h / 2.4 + k, guides.baseline], 10);
  return [loop, stem];
}

export async function writeOnce(page: Page, k: number): Promise<void> {
  const guides = await page.evaluate(padGuides, PAD);
  for (const points of letterStrokes(guides, k)) {
    await page.evaluate(playStroke, { selector: PAD, points, pointerType: "pen" as const, pointerId: nextPointer++ });
  }
  await page.getByRole("button", { name: /^Keep box \d+$/ }).click();
  // A writing far from the others is held as a slip; these three are meant alike, so keep it.
  const keep = page.getByRole("button", { name: "Keep anyway" });
  if (await keep.isVisible()) await keep.click();
}

const variations = (page: Page) => page.locator(".hand-vary-row svg");

/** Writes the current letter until its five boxes are full. */
export async function writeAll(page: Page): Promise<void> {
  for (let k = 0; k < 8 && (await page.getByRole("button", { name: /^Keep box \d+$/ }).isVisible()); k++) await writeOnce(page, k % 3);
}

export async function handSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("hand: /hand.html opens on its start with no error", async () => {
    await page.goto(base + "/hand.html");
    await page.locator("#start-train").waitFor();
    await page.waitForLoadState("networkidle");
    assert(await page.locator("#steps").isHidden(), "the steps show before one is asked for");
    noErrors(watch, "opening /hand.html");
  });

  await suite.step("hand: five writings of one letter fill its boxes, give a fitted shape and six variations", async () => {
    await page.click("#start-train");
    await page.locator(PAD).waitFor();
    const heading = (await page.textContent("#step-h")) ?? "";
    assert(/^Write the letter [a-z], five times$/.test(heading), "the first letter asked for is not a small letter: " + heading);
    await writeAll(page);
    assert((await page.locator(".hand-boxes .box.filled").count()) === 5, "five boxes are not filled");
    await page.locator('.hs-compare svg[aria-label^="Fitted ideal of"]').waitFor({ state: "attached" });
    await page.click('[data-step-link="variations"]');
    await eventually("six variations", async () => (await variations(page).count()) === 6);
    const name = await page.locator(".hand-vary-row").getAttribute("aria-label");
    assert(name !== null && /fresh writings of/.test(name), "the variations have no name: " + String(name));
    noErrors(watch, "writing five samples");
  });

  await suite.step("hand: the per-letter variation slider redraws the variations", async () => {
    const before = await page.locator(".hand-vary-row").innerHTML();
    const slider = page.getByLabel(/^How much .+ varies$/);
    assert(!(await slider.isDisabled()), "the variation slider is off after a fit");
    const now = Number(await slider.inputValue());
    const next = now >= 2 ? 0.5 : now + 1;
    await slider.evaluate((el, v) => {
      const input = el as HTMLInputElement;
      input.value = String(v);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, next);
    await eventually("the variations redrawn", async () => (await page.locator(".hand-vary-row").innerHTML()) !== before);
    assert((await variations(page).count()) === 6, "the redraw lost variations");
    noErrors(watch, "moving the variation slider");
  });

  await suite.step("hand: the hand is saved to the server", async () => {
    await eventually("a hand on the server", async () => {
      const res = await page.request.get(base + "/api/hand");
      const body = (await res.json()) as { hand?: unknown; progress?: unknown };
      return res.ok() && body.hand !== null && body.hand !== undefined && body.progress !== null;
    }, 10_000);
    await eventually("the sync dot says saved", async () => /All saved/.test((await page.getAttribute(".menu-btn", "aria-label")) ?? ""));
    noErrors(watch, "saving the hand");
  });

  await suite.step("hand: every control is reached by keyboard and has a name", async () => {
    await checkKeyboard(page, "hand");
    noErrors(watch, "hand keyboard");
  });
}
