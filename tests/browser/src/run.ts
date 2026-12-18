#!/usr/bin/env bun
/**
 * The browser suite: starts lara-server on a free loopback port with a temporary data folder,
 * drives the pages in headless WebKit at iPad and phone sizes, in light and dark, and once with
 * reduced motion, and saves screenshots for a person to look at. Exits 1 on any failure.
 *
 *   bun run browser [--shots <folder>]
 */
import { mkdir, mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, webkit } from "playwright";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";
import { handSteps } from "./hand.ts";
import { canvasMoreSteps } from "./canvas-more.ts";
import { inkSteps } from "./ink.ts";
import { checkKeyboard } from "./keyboard.ts";
import { mapSteps } from "./map.ts";
import { draw, notebookSteps } from "./notebook.ts";
import { pajSteps } from "./paj.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const IPAD = { width: 1024, height: 1366 };
const PHONE = { width: 390, height: 844 };

function shotsArg(argv: readonly string[]): string | null {
  const i = argv.indexOf("--shots");
  return i >= 0 ? (argv[i + 1] ?? null) : null;
}

async function context(browser: Browser, options: BrowserContextOptions) {
  return browser.newContext({ hasTouch: true, deviceScaleFactor: 2, ...options });
}

async function main(): Promise<number> {
  const given = shotsArg(process.argv.slice(2));
  const shots = given ?? (await mkdtemp(join(tmpdir(), "lara-browser-shots-")));
  await mkdir(shots, { recursive: true });
  const server = await startServer();
  console.log("lara-server " + server.base + " (pid " + server.pid + ")");
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    // 1. iPad, light: every behaviour.
    {
      const ctx = await context(browser, { viewport: IPAD, colorScheme: "light" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await notebookSteps(suite, page, server.base, watch);
      await inkSteps(suite, page, server.base, watch);
      await canvasMoreSteps(suite, page, server.base, watch);
      await suite.step("notebook: keyboard reach and names (iPad)", async () => {
        await page.goto(server.base + "/?page=p1");
        await page.locator("#overlay .handle").first().waitFor();
        await page.screenshot({ path: join(shots, "ipad-light-notebook.png") });
        await checkKeyboard(page, "notebook");
        // Open, the panel's controls are reached and named too.
        await page.click("#menu");
        await page.locator("#panel .more").waitFor({ state: "visible" });
        await page.screenshot({ path: join(shots, "ipad-light-notebook-menu.png") });
        await checkKeyboard(page, "notebook with the menu open");
        await page.keyboard.press("Escape");
        noErrors(watch, "keyboard");
      });
      await pajSteps(suite, page, server.base, watch, { motion: true });
      await suite.step("demo: keyboard reach and names (iPad)", async () => {
        await page.screenshot({ path: join(shots, "ipad-light-paj.png") });
        await checkKeyboard(page, "demo");
        noErrors(watch, "keyboard");
      });
      await handSteps(suite, page, server.base, watch);
      await suite.step("hand: screenshot", async () => {
        await page.screenshot({ path: join(shots, "ipad-light-hand.png"), fullPage: true });
      });
      // The map's first step needs the fresh server's empty graph: nothing before here puts one.
      await mapSteps(suite, page, server.base, watch);
      await suite.step("map: screenshot", async () => {
        await page.goto(server.base + "/map.html");
        // The page remembers the person's last choice of map or list, and the list step chose List.
        await page.locator("#map-region:not([hidden]), #map-list:not([hidden])").first().waitFor();
        if ((await page.getAttribute("#show-map", "aria-pressed")) !== "true") await page.click("#show-map");
        await page.locator("#map-canvas button.node").first().waitFor();
        await page.screenshot({ path: join(shots, "ipad-light-map.png"), fullPage: true });
      });
      await ctx.close();
    }
    // 2. Dark, iPad and phone: the same pages, looked at.
    for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
      for (const scheme of ["light", "dark"] as const) {
        if (name === "ipad" && scheme === "light") continue;
        await suite.step(name + " " + scheme + ": pages open with no error", async () => {
          const ctx = await context(browser, { viewport, colorScheme: scheme });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(server.base + "/?page=p1");
          await page.locator("#overlay .handle").first().waitFor();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-notebook.png") });
          await page.click("#menu");
          await page.locator("#panel .more").waitFor({ state: "visible" });
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-menu.png") });
          if (name === "phone") await checkKeyboard(page, name + " notebook");
          await page.keyboard.press("Escape");
          await page.goto(server.base + "/paj.html");
          await page.locator(".paj-player svg").first().waitFor();
          await page.getByLabel("Position in scene").fill("500");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-paj.png"), fullPage: true });
          noErrors(watch, name + " " + scheme);
          await ctx.close();
        });
      }
    }
    // 3. Reduced motion.
    {
      const ctx = await context(browser, { viewport: IPAD, colorScheme: "light", reducedMotion: "reduce" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await suite.step("reduced motion: the notebook draws, and a portal jumps at once", async () => {
        await page.goto(server.base + "/?page=p1");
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
      await pajSteps(suite, page, server.base, watch, { motion: false });
      await suite.step("reduced motion: screenshot", async () => {
        await page.screenshot({ path: join(shots, "ipad-reduced-paj.png"), fullPage: true });
      });
      await ctx.close();
    }
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  const failed = suite.failed;
  console.log(suite.outcomes.length - failed.length + " passed, " + failed.length + " failed");
  return failed.length === 0 ? 0 : 1;
}

process.exit(await main());
