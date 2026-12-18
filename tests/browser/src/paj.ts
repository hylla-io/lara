/** The animation demo page: it plays, its frames change, and every demo scene renders. */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";

const stage = (page: Page): Promise<string> => page.locator(".paj-player svg").first().innerHTML();

export async function pajSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }, options: { readonly motion: boolean }): Promise<void> {
  await suite.step("the demo page opens with no error", async () => {
    await page.goto(base + "/paj.html");
    await page.locator(".paj-player").waitFor();
    noErrors(watch, "opening /paj.html");
  });

  await suite.step("both demo scenes are listed and render", async () => {
    const chips = page.locator("[data-scene]");
    const titles = await chips.allTextContents();
    assert(titles.some((t) => /unit circle/i.test(t)), "no unit circle scene: " + titles.join(" | "));
    assert(titles.some((t) => /complet/i.test(t) && /square/i.test(t)), "no completing-the-square scene: " + titles.join(" | "));
    for (let i = 0; i < titles.length; i++) {
      await chips.nth(i).click();
      await eventually("scene " + (i + 1) + " is current", async () => (await chips.nth(i).getAttribute("aria-current")) === "step");
      const scrub = page.getByLabel("Position in scene");
      await scrub.fill("600");
      await eventually("scene " + (i + 1) + " draws shapes", async () => (await page.locator(".paj-player svg *").count()) > 3);
    }
    noErrors(watch, "scenes");
  });

  await suite.step("the sound switch shows, and the theme picker changes the player's theme", async () => {
    assert(await page.getByRole("button", { name: /Sound (on|off)/ }).isVisible(), "no visible sound switch");
    await page.getByLabel("Theme").selectOption("chalk");
    await eventually("the chalk theme", async () => (await page.locator(".paj-player").getAttribute("data-theme")) === "chalk");
    await page.getByLabel("Theme").selectOption("system");
    noErrors(watch, "theme and sound");
  });

  if (!options.motion) return;
  await suite.step("playing changes the frames", async () => {
    await page.locator("[data-scene]").first().click();
    await page.getByRole("button", { name: "Play" }).click();
    const first = await stage(page);
    await eventually("a new frame", async () => (await stage(page)) !== first, 3000);
    await page.getByRole("button", { name: "Pause" }).click();
    noErrors(watch, "playing");
  });
}
