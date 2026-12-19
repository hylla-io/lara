/** The Explainers page: its list names every scene, each opens on the stage and draws, and playing changes the frames. */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";

const stage = (page: Page): Promise<string> => page.locator(".paj-player svg").first().innerHTML();

/** The demo scenes sit under a closed "Examples"; this opens it when it is closed. */
export async function openExamples(page: Page): Promise<void> {
  const summary = page.locator("#examples > summary");
  await summary.waitFor();
  if (!(await page.locator("#examples").evaluate((d) => (d as HTMLDetailsElement).open))) await summary.click();
  await page.locator("#explainer-list a.row").first().waitFor();
}

export async function pajSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }, options: { readonly motion: boolean }): Promise<void> {
  await suite.step("the explainers page opens on its list with no error", async () => {
    await page.goto(base + "/paj.html");
    // The demo scenes are examples, closed until asked for: start high, open on request.
    await page.locator("#examples > summary", { hasText: "Examples" }).waitFor();
    assert(!(await page.locator("#explainer-list a.row").first().isVisible()), "the examples are open before they are asked for");
    await openExamples(page);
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
      await openExamples(page);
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

  await suite.step("the stage is dark, and a scene without narration says why in one short line and offers no Sound switch", async () => {
    assert(await page.locator("#app.stage-app").isVisible(), "the stage is not dark");
    assert(!(await page.locator(".paj-sound").isVisible()), "a Sound switch shows for a scene with nothing to hear");
    // The voice line under the player says it; the player's own status says nothing, so nothing is said twice.
    const said = ((await page.locator(".ev-say").textContent()) ?? "").trim();
    assert(said !== "" && (await page.locator(".ev-say").isVisible()), "the voice line does not say why there is no sound");
    const shown = await page.locator(".paj-status, .ev-say, .ev-pick-say").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null && (e.textContent ?? "").trim() !== "").map((e) => e.textContent));
    assert(shown.length === 1, "more than one status line under the player: " + JSON.stringify(shown));
    noErrors(watch, "stage and sound");
  });

  await suite.step("a caption draws its mathematics, never dollar signs or screen-reader words", async () => {
    await page.goto(base + "/paj.html");
    await openExamples(page);
    await page.locator("#explainer-list a.row", { hasText: /derivative is a slope/i }).click();
    await page.locator(".paj-player svg").first().waitFor();
    await page.getByLabel("Position in scene").fill("0");
    const caption = page.locator(".paj-captions [aria-current=true]");
    await eventually("the first caption shows", async () => (await caption.count()) === 1);
    const text = (await caption.textContent()) ?? "";
    assert(!text.includes("$") && !/numerator|end fraction/.test(text), "the caption shows raw or spoken mathematics: " + text);
    assert((await caption.locator(".imath svg[role=img]").count()) >= 1, "the caption's formula is not drawn: " + text);
    const name = (await caption.locator(".imath svg").first().getAttribute("aria-label")) ?? "";
    assert(/fraction/.test(name), "the drawn formula has no exact spoken name: " + name);
    noErrors(watch, "caption mathematics");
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
