/**
 * The suite's first pages on one shared server: the notebook (with ink, more of the canvas, the keyboard, the looks in
 * dark and on the phone, and reduced motion), and the demo and "My hand". These steps lean on what the ones before them
 * left on the server (p1's strokes, its handles and its portal), so each function is one chain and runs in that order.
 */
import { join } from "node:path";
import { type Browser, type BrowserContextOptions } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { handSteps } from "./hand.ts";
import { canvasMoreSteps } from "./canvas-more.ts";
import { inkSteps } from "./ink.ts";
import { checkKeyboard } from "./keyboard.ts";
import { draw, notebookSteps } from "./notebook.ts";
import { pajSteps } from "./paj.ts";
import { penLine } from "./strokes.ts";

const IPAD = { width: 1024, height: 1366 };
const PHONE = { width: 390, height: 844 };

async function context(browser: Browser, options: BrowserContextOptions) {
  return browser.newContext({ hasTouch: true, deviceScaleFactor: 2, ...options });
}

/** The notebook at iPad size, every behaviour; then p1 looked at in dark and on the phone; then reduced motion. */
export async function notebookCoreSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  {
    const ctx = await context(browser, { viewport: IPAD, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await notebookSteps(suite, page, base, watch);
    await inkSteps(suite, page, base, watch);
    await canvasMoreSteps(suite, page, base, watch);
    await suite.step("notebook: keyboard reach and names (iPad)", async () => {
      await page.goto(base + "/?page=p1");
      await page.locator("#overlay .handle").first().waitFor();
      await page.screenshot({ path: join(shots, "ipad-light-notebook.png") });
      await checkKeyboard(page, "notebook");
      // Open, the panel's controls are reached and named too.
      await page.click(".menu-btn");
      await page.locator("#shell-menu").waitFor({ state: "visible" });
      await page.screenshot({ path: join(shots, "ipad-light-notebook-menu.png") });
      await checkKeyboard(page, "notebook with the menu open");
      await page.keyboard.press("Escape");
      noErrors(watch, "keyboard");
    });
    await ctx.close();
  }
  // Dark, iPad and phone: the same pages, looked at.
  for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
    for (const scheme of ["light", "dark"] as const) {
      if (name === "ipad" && scheme === "light") continue;
      await suite.step(name + " " + scheme + ": pages open with no error", async () => {
        const ctx = await context(browser, { viewport, colorScheme: scheme });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await page.goto(base + "/?page=p1");
        await page.locator("#overlay .handle").first().waitFor();
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-notebook.png") });
        await page.click(".menu-btn");
        await page.locator("#shell-menu").waitFor({ state: "visible" });
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-menu.png") });
        if (name === "phone") await checkKeyboard(page, name + " notebook");
        await page.keyboard.press("Escape");
        await page.goto(base + "/paj.html#scene-1");
        await page.locator(".paj-player svg").first().waitFor();
        await page.getByLabel("Position in scene").fill("500");
        await page.screenshot({ path: join(shots, name + "-" + scheme + "-paj.png"), fullPage: true });
        noErrors(watch, name + " " + scheme);
        await ctx.close();
      });
    }
  }
  {
    const ctx = await context(browser, { viewport: IPAD, colorScheme: "light", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await suite.step("reduced motion: the notebook draws, and a portal jumps at once", async () => {
      // Opened at a fixed place, centred on the portal: the view p1 saved earlier (a keyboard check on
      // the phone may have panned it) must not decide whether the portal is on screen.
      const canvas = await page.request.get(base + "/api/canvas?page=p1");
      assert(canvas.ok(), "GET /api/canvas answered " + canvas.status());
      const portal = ((await canvas.json()) as { portals: { from: { x: number; y: number } }[] }).portals[0];
      assert(portal !== undefined, "p1 has no portal for the reduced-motion step");
      await page.goto(base + "/?page=p1&at=" + portal.from.x.toFixed(1) + "," + portal.from.y.toFixed(1) + ",1");
      await page.locator("#overlay .chip.portal").first().waitFor();
      const label = async (): Promise<string> => (await page.getAttribute("#ink", "aria-label")) ?? "";
      const before = await label();
      await draw(page, penLine([60, 900], [300, 920]));
      await eventually("one more stroke", async () => (await label()) !== before);
      await page.focus("#ink");
      await page.keyboard.press("Control+z");
      await eventually("the stroke undone", async () => (await label()) === before);
      const view = async (): Promise<string> => (await page.getAttribute("#ink", "data-view")) ?? "";
      const v0 = await view();
      await page.locator("#overlay .chip.portal").first().click();
      // With reduced motion the jump has no frames: the very next read sees the end.
      await page.waitForTimeout(50);
      assert((await view()) !== v0, "the portal did not jump at once");
      await page.waitForLoadState("networkidle");
      noErrors(watch, "reduced motion notebook");
    });
    await ctx.close();
  }
}

/** The demo (with motion, then reduced) and "My hand" at iPad size. */
export async function pajHandSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  {
    const ctx = await context(browser, { viewport: IPAD, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await pajSteps(suite, page, base, watch, { motion: true });
    await suite.step("demo: keyboard reach and names (iPad)", async () => {
      await page.screenshot({ path: join(shots, "ipad-light-paj.png") });
      await checkKeyboard(page, "demo");
      noErrors(watch, "keyboard");
    });
    await handSteps(suite, page, base, watch);
    await suite.step("hand: screenshot", async () => {
      await page.screenshot({ path: join(shots, "ipad-light-hand.png"), fullPage: true });
    });
    await ctx.close();
  }
  {
    const ctx = await context(browser, { viewport: IPAD, colorScheme: "light", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await pajSteps(suite, page, base, watch, { motion: false });
    await suite.step("reduced motion: screenshot", async () => {
      await page.screenshot({ path: join(shots, "ipad-reduced-paj.png"), fullPage: true });
    });
    await ctx.close();
  }
}
