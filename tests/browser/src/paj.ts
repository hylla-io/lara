/** The Explainers page: its list names every scene, each opens on the stage and draws, and playing changes the frames. */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";

const stage = (page: Page): Promise<string> => page.locator(".paj-player svg").first().innerHTML();

export async function pajSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }, options: { readonly motion: boolean }): Promise<void> {
  await suite.step("the explainers page opens on its list with no error", async () => {
    await page.goto(base + "/paj.html");
    await page.locator("#explainer-list a.row").first().waitFor();
    assert((await page.locator(".paj-player").count()) === 0, "a player is mounted before a scene is chosen");
    noErrors(watch, "opening /paj.html");
  });

  await suite.step("both demo scenes are listed, and each opens on the stage and renders", async () => {
    const rows = page.locator("#explainer-list a.row");
    const titles = await rows.allTextContents();
    assert(titles.some((t) => /unit circle/i.test(t)), "no unit circle scene: " + titles.join(" | "));
    assert(titles.some((t) => /complet/i.test(t) && /square/i.test(t)), "no completing-the-square scene: " + titles.join(" | "));
    for (let i = 0; i < titles.length; i++) {
      await page.goto(base + "/paj.html#all");
      await rows.nth(i).click();
      await page.locator(".paj-player svg").first().waitFor();
      const crumbs = await page.locator(".bar .crumbs").innerText();
      const title = (await page.locator(".paj-player").getAttribute("aria-label")) ?? "";
      assert(title !== "" && crumbs.includes(title), "scene " + (i + 1) + ": the trail does not name it: " + crumbs);
      await page.getByLabel("Position in scene").fill("600");
      await eventually("scene " + (i + 1) + " draws shapes", async () => (await page.locator(".paj-player svg *").count()) > 3);
    }
    noErrors(watch, "scenes");
  });

  await suite.step("the stage is dark, and a scene without narration says so and offers no Sound switch", async () => {
    assert(await page.locator("#app.stage-app").isVisible(), "the stage is not dark");
    assert(!(await page.locator(".paj-sound").isVisible()), "a Sound switch shows for a scene with nothing to hear");
    const said = (await page.textContent(".paj-status")) ?? "";
    assert(/No narration has been made/.test(said), "the status does not say there is no narration: " + said);
    noErrors(watch, "stage and sound");
  });

  if (!options.motion) return;
  await suite.step("playing changes the frames", async () => {
    await page.goto(base + "/paj.html#scene-1");
    await page.locator(".paj-player svg").first().waitFor();
    await page.getByRole("button", { name: "Play" }).click();
    const first = await stage(page);
    await eventually("a new frame", async () => (await stage(page)) !== first, 3000);
    await page.getByRole("button", { name: "Pause" }).click();
    noErrors(watch, "playing");
  });
}
