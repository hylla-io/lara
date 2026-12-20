/**
 * The app shell (lara-sida's shell.ts) and the Settings page built on it, at iPad and phone sizes:
 * every control is pressed and must change something, with no console error. The shell's canvas
 * mode is mounted on a small fixture page served through a route on the server's own origin.
 */
import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";

const FIXTURE_ENTRY = join(import.meta.dir, "shell-fixture.ts");
const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const FIXTURE_HTML =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Shell on a canvas</title>' +
  '<link rel="stylesheet" href="/lara.css"><script src="/assets/theme-boot.js"></script><script type="module" src="/shell-fixture.js"></script></head>' +
  '<body><div class="app" id="app"><main class="canvas" id="main" aria-label="A test canvas"><p id="out" role="status">nothing yet</p>' +
  '<button id="sync-saved" type="button" class="btn">saved</button><button id="sync-saving" type="button" class="btn">saving</button><button id="sync-offline" type="button" class="btn">offline</button></main></div></body></html>';

const SIZES = [
  ["ipad", { width: 1180, height: 820 }],
  ["phone", { width: 390, height: 844 }],
] as const;

async function fixtureScript(): Promise<string> {
  const built = await Bun.build({ entrypoints: [FIXTURE_ENTRY], target: "browser", format: "esm" });
  if (!built.success) throw new Error("the shell fixture does not build:\n" + built.logs.join("\n"));
  return built.outputs[0]!.text();
}

const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};

const menuOpen = (page: Page): Promise<boolean> => page.locator("#shell-menu").isVisible();

export async function shellSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  const seeded = await fetch(base + "/api/sections", {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: base },
    body: JSON.stringify({ page: "p9", section: { kind: "text", text: { blocks: [{ kind: "text", text: "If x is odd then x squared is odd" }] } } }),
  });
  const fixtureJs = await fixtureScript();

  for (const [name, viewport] of SIZES) {
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const shot = (what: string) => page.screenshot({ path: join(shots, name + "-" + what + ".png"), animations: "disabled", fullPage: true });

    await suite.step("shell " + name + ": Settings shows the server's facts and switches light and dark", async () => {
      assert(seeded.ok, "a text section could not be put on p9 (" + seeded.status + ")");
      await page.goto(base + "/settings.html");
      await page.locator("#facts:not([hidden])").waitFor();
      const facts = await page.locator("#facts").innerText();
      assert(facts.includes("of $") && facts.includes("Checking your steps"), "the facts are missing: " + facts);
      await noSideways(page, "settings");
      await shot("settings");
      const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      const light = await bg();
      await page.click("#theme button[data-theme-choice=dark]");
      assert((await page.getAttribute("html", "data-theme")) === "dark" && (await bg()) !== light, "Dark did not turn the page dark");
      await page.reload();
      await page.locator("#facts:not([hidden])").waitFor();
      assert((await page.getAttribute("html", "data-theme")) === "dark", "the dark choice was not kept");
      assert((await page.getAttribute("#theme button[data-theme-choice=dark]", "aria-pressed")) === "true", "Dark is not shown as chosen");
      await shot("settings-dark");
      await page.click("#theme button[data-theme-choice=light]");
      assert((await page.getAttribute("html", "data-theme")) === "light" && (await bg()) === light, "Light did not come back");
      await page.click("#theme button[data-theme-choice=system]");
      assert((await page.getAttribute("html", "data-theme")) === null, "System did not clear the choice");
      noErrors(watch, "settings");
    });

    await suite.step("shell " + name + ": the menu opens and closes by the button, Escape, an outside press and Tab", async () => {
      const button = page.locator(".bar .menu-btn");
      await button.click();
      assert(await menuOpen(page), "the menu did not open");
      assert((await button.getAttribute("aria-expanded")) === "true", "aria-expanded is not true");
      assert(await page.evaluate(() => document.activeElement?.getAttribute("aria-current") === "page"), "focus did not go to the current place");
      await noSideways(page, "settings with the menu open");
      await shot("settings-menu");
      await page.keyboard.press("Escape");
      assert(!(await menuOpen(page)), "Escape did not close the menu");
      assert(await page.evaluate(() => document.activeElement?.classList.contains("menu-btn") === true), "focus did not come back to the button");
      // Every control in the open panel is reached by Tab and named; leaving it by Tab closes it.
      await button.click();
      await checkKeyboard(page, "settings with the menu open");
      assert(!(await menuOpen(page)), "the menu stayed open after Tab left it");
      await button.click();
      await page.mouse.click(viewport.width - 20, viewport.height - 20);
      if (name === "ipad") assert(!(await menuOpen(page)), "an outside press did not close the menu");
      else {
        // On a phone the sheet fills the bottom; the outside is above it.
        if (await menuOpen(page)) await page.mouse.click(viewport.width / 2, 80);
        assert(!(await menuOpen(page)), "an outside press did not close the sheet");
      }
      await button.focus();
      await page.keyboard.press("Enter");
      assert(await menuOpen(page), "Enter on the button did not open the menu");
      for (let i = 0; i < 12 && (await menuOpen(page)); i++) await page.keyboard.press("Tab");
      assert(!(await menuOpen(page)), "tabbing out did not close the menu");
      await checkKeyboard(page, "settings");
      noErrors(watch, "the menu");
    });

    await suite.step("shell " + name + ": search lists notebook hits and opens one", async () => {
      await page.locator(".bar .menu-btn").click();
      const box = page.locator("#shell-menu input[type=search]");
      await box.fill("zzzqqq");
      await box.press("Enter");
      await page.locator(".menu-note", { hasText: "Nothing found" }).waitFor();
      assert(await page.locator(".menu-hits").isHidden(), "an empty list is shown");
      await box.fill("odd");
      await box.press("Enter");
      await page.locator(".menu-hits:not([hidden]) a").first().waitFor();
      await shot("settings-search");
      await page.locator(".menu-hits a").first().click();
      await page.waitForURL(/\/\?page=p9/);
      noErrors(watch, "search");
    });

    await suite.step("shell " + name + ": every place in the menu opens its page", async () => {
      await page.goto(base + "/settings.html");
      const names = await page.locator("#shell-menu .places a").allInnerTexts();
      assert(names.join(",") === "Library,Course,Tutor,My hand,Explainers,Settings", "the places are " + names.join(","));
      for (const [label, path] of [["Library", "/"], ["Course", "/course.html"], ["Tutor", "/tutor.html"], ["My hand", "/hand.html"], ["Explainers", "/paj.html"]] as const) {
        await page.goto(base + "/settings.html");
        await page.locator(".bar .menu-btn").click();
        await page.locator("#shell-menu .places a", { hasText: label }).click();
        await page.waitForURL(base + path);
      }
      await page.waitForLoadState("networkidle");
      watch.take(); // the other pages are their builders' to check
    });

    await suite.step("shell " + name + ": a server that does not answer, then Ask again", async () => {
      await page.route(base + "/api/config", (r) => r.abort());
      await page.goto(base + "/settings.html");
      await page.locator("#facts-failed:not([hidden])").waitFor();
      assert((await page.getAttribute("#app", "data-sync")) === "offline", "the dot does not say offline");
      await shot("settings-failed");
      await page.unroute(base + "/api/config");
      watch.take(); // the refused request was ours
      await page.click("#facts-retry");
      await page.locator("#facts:not([hidden])").waitFor();
      assert(await page.locator("#facts-failed").isHidden(), "the failure stays after Ask again");
      assert((await page.getAttribute("#app", "data-sync")) === null, "the offline dot stays");
      noErrors(watch, "ask again");
    });

    await suite.step("shell " + name + ": on a canvas the button drags to a corner, and the View and tool slots work", async () => {
      await page.route(base + "/shell-fixture.html", (r) => r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", headers: { "Content-Security-Policy": CSP }, body: FIXTURE_HTML }));
      await page.route(base + "/shell-fixture.js", (r) => r.fulfill({ status: 200, contentType: "text/javascript; charset=utf-8", headers: { "Content-Security-Policy": CSP }, body: fixtureJs }));
      await page.goto(base + "/shell-fixture.html");
      const fb = page.locator(".menu-btn.float");
      await fb.waitFor();
      const b0 = (await fb.boundingBox())!;
      await page.mouse.move(b0.x + 22, b0.y + 22);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(b0.x + 22 - ((b0.x - 30) * i) / 10, b0.y + 22 + ((viewport.height - 80 - b0.y) * i) / 10);
      await page.mouse.up();
      await eventually("the button at the bottom left", async () => (await fb.getAttribute("data-side")) === "bottom-left");
      assert(!(await menuOpen(page)), "a drag opened the menu");
      await fb.click();
      assert(await menuOpen(page), "the press after a drag did not open the menu");
      await noSideways(page, "canvas menu");
      await shot("canvas-menu");
      for (const v of ["Typed", "Both", "Ink"]) {
        if (!(await menuOpen(page))) await fb.click();
        await page.locator("#shell-menu .menu-views button", { hasText: v }).click();
        assert((await page.textContent("#out")) === "view " + v.toLowerCase(), "View " + v + " did not reach the page");
        assert((await page.locator("#shell-menu .menu-views button", { hasText: v }).getAttribute("aria-pressed")) === "true", "View " + v + " is not shown as chosen");
        // The choice is made: the panel closes and the page shows it.
        assert(!(await menuOpen(page)), "picking View " + v + " left the panel open");
      }
      await fb.click();
      await page.locator("#shell-menu .menu-tools button", { hasText: "Pen" }).click();
      assert((await page.textContent("#out")) === "tool pen", "the tool in the slot did nothing");
      await page.keyboard.press("Escape");
      await page.reload();
      await fb.waitFor();
      assert((await fb.getAttribute("data-side")) === "bottom-left", "the corner was not remembered");
      await fb.focus();
      await page.keyboard.press("ArrowRight");
      assert((await fb.getAttribute("data-side")) === "bottom-right", "ArrowRight did not move the button");
      await page.keyboard.press("ArrowUp");
      assert((await fb.getAttribute("data-side")) === null, "ArrowUp did not move the button");
      assert(!(await menuOpen(page)), "an arrow key opened the menu");
      for (const [s, words] of [["saving", "Saving"], ["offline", "Offline"], ["saved", "All saved"]] as const) {
        await page.click("#sync-" + s);
        assert((await page.getAttribute("#app", "data-sync")) === s, "the dot is not " + s);
        assert(((await fb.getAttribute("aria-label")) ?? "").includes(words), "the button's name does not say " + words);
        // Not colour alone: saved a filled disc, saving a ring, offline a ring struck through.
        const shape = await page.locator(".menu-btn .sync").evaluate((d) => ({ fill: getComputedStyle(d).backgroundColor, ring: getComputedStyle(d).boxShadow.includes("inset"), strike: !["none", "normal", ""].includes(getComputedStyle(d, "::after").content) }));
        const want = s === "saved" ? { filled: true, ring: false, strike: false } : s === "saving" ? { filled: false, ring: true, strike: false } : { filled: false, ring: true, strike: true };
        const filled = !/rgba\(0, 0, 0, 0\)|transparent/.test(shape.fill);
        assert(filled === want.filled && shape.ring === want.ring && shape.strike === want.strike, "the dot's shape for " + s + ": " + JSON.stringify(shape));
      }
      await fb.click();
      assert((await page.locator(".menu-sync").innerText()).includes("All saved"), "the panel does not say the sync state");
      await page.keyboard.press("Escape");
      noErrors(watch, "canvas shell");
    });
    await ctx.close();
  }

  await suite.step("shell: with reduced motion the panel opens with no animation", async () => {
    const ctx = await browser.newContext({ viewport: SIZES[0][1], colorScheme: "dark", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await page.goto(base + "/settings.html");
    await page.locator("#facts:not([hidden])").waitFor();
    await page.locator(".bar .menu-btn").click();
    const anim = await page.locator("#shell-menu").evaluate((e) => getComputedStyle(e).animationName);
    assert(anim === "none", "the panel animates: " + anim);
    await page.screenshot({ path: join(shots, "ipad-dark-reduced-menu.png") });
    noErrors(watch, "reduced motion");
    await ctx.close();
  });
}
