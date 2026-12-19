/**
 * Explainers the tutor makes, and the tutor at a place, on their own lara-server in this process with a fake tutor
 * model (no model is called, nothing leaves the Mac) and lara-server's small course fixture. At iPad (1180x820) and
 * phone (390x844) sizes: an explainer is made from a concept (its cost said first), it plays and its captions move,
 * the View slot switches it to Read, it is found from the concept ("Explainers: 1") and from the Explainers list
 * (the person's own first, the examples closed), and the tutor is asked from a problem with the place as a chip the
 * person can remove. Then it is deleted after a confirm. No console error, nothing scrolls sideways.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import type { Model, Request } from "../../../packages/uttag/src/index.ts";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";

/** What the fake tutor writes: a short explainer with two pictures and a step of words, every caption short. */
export const FAKE_EXPLAINER = {
  lara: "explainer", v: 1, title: "Why a limit can be reached without arriving", concepts: ["c/limit"],
  gist: "Values can head for a number even where the function is never that number.",
  steps: [
    { idea: "Watch the values of $2x$ as $x$ comes close to 3.", say: "Watch the values. They climb.", scene: { kind: "graph", x: [0, 5], curves: [{ fn: "2x", label: "f" }], points: [{ x: 3, label: "P" }] } },
    { idea: "From both sides they head for 6.", math: "\\lim_{x \\to 3} 2x = 6", say: "From both sides. They head for six." },
    { idea: "Near the point, not at it: that is all a limit asks.", say: "Here are the numbers near 3. An open stretch around it. The point itself is left out of the question.", scene: { kind: "numberLine", range: [0, 6], intervals: [{ from: 2.5, to: 3.5, left: "open", right: "open" }], points: [{ at: 3, label: "3" }] } },
  ],
  newIdeas: [{ name: "Epsilon-delta definition", why: "the exact form of near" }],
};

/** A tutor model that answers by what it is asked for: an explainer, or the tutor's blocks. Counts its calls. */
function fakeTutor(): Model & { calls: () => number } {
  let calls = 0;
  return {
    id: "fake-tutor",
    calls: () => calls,
    async complete(request: Request) {
      calls += 1;
      const json = request.tag?.startsWith("explainer")
        ? FAKE_EXPLAINER
        : { blocks: [{ kind: "hint", level: 1, text: "Put the number in: what is $x$ at 3?" }, { kind: "concept", conceptId: "c/limit", text: "Limit" }] };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake-tutor" };
    },
  };
}

async function explainerServer(): Promise<{ base: string; calls: () => number; stop(): Promise<void> }> {
  const data = await mkdtemp(join(tmpdir(), "lara-explainers-browser-"));
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const model = fakeTutor();
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: model,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    calls: model.calls,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const sideways = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
async function noSideways(page: Page, where: string): Promise<void> {
  const over = await sideways(page);
  assert(over <= 0, where + ": the page scrolls sideways by " + over + " px");
}

export async function explainerSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await explainerServer();
  try {
    for (const [name, viewport] of [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const shot = (what: string) => page.screenshot({ path: join(shots, name + "-explainers-" + what + ".png"), fullPage: true });
      const base = server.base;

      await suite.step("explainers " + name + ": from a concept, Explain this to me says its cost, then makes one on the press", async () => {
        await page.goto(base + "/course.html#/concept/c%2Flimit");
        const entry = page.locator("a[data-explain=make]");
        await entry.waitFor();
        assert((await entry.textContent())?.trim() === "Explain this to me", "the entry is not named Explain this to me");
        assert((await page.locator(".xr-count a").count()) === 0 || name === "phone", "a count shows before any explainer is kept");
        const before = server.calls();
        await entry.click();
        await page.waitForURL(/\/paj\.html#make\?concept=c%2Flimit$/);
        await page.locator("#make-go", { hasText: "Make it" }).waitFor();
        assert(server.calls() === before, "a model was called before the person pressed Make it");
        assert(/one or two of today's 50 tutor questions/.test(await page.locator("#make-cost").innerText()), "the cost is not said before making");
        assert(/Of the idea: Limit/.test(await page.locator("#make-what").innerText()), "the making does not say what it explains");
        await noSideways(page, "the making");
        await shot("make");
        await page.click("#make-go");
        await page.waitForURL(/\/paj\.html#x\/[0-9a-f-]+$/);
        await page.locator(".paj-player svg").first().waitFor();
        assert(server.calls() === before + 1, "making took " + (server.calls() - before) + " model calls, not one");
        noErrors(watch, "making an explainer");
      });

      await suite.step("explainers " + name + ": it plays, the captions move, and the voice line offers the voice at its price", async () => {
        assert(await page.locator("#app.stage-app").isVisible(), "the explainer is not on the dark stage");
        const crumbs = await page.locator(".bar .crumbs").innerText();
        assert(crumbs.includes(FAKE_EXPLAINER.title) || name === "phone", "the trail does not name the explainer: " + crumbs);
        const caption = page.locator(".paj-captions [aria-current=true]");
        await eventually("a caption", async () => (await caption.count()) === 1);
        const first = (await caption.textContent()) ?? "";
        assert(!first.includes("$"), "a caption shows raw mathematics: " + first);
        await page.getByRole("button", { name: "Play" }).click();
        await eventually("the next caption", async () => ((await caption.textContent()) ?? "") !== first, 9000);
        await page.getByRole("button", { name: "Pause" }).click();
        const said = ((await page.locator(".ev-line .ev-say").textContent()) ?? "").trim();
        assert(said !== "", "no voice line under the player");
        await noSideways(page, "watch");
        // Two stills to look at: the graph built, and the last step's number line.
        await page.getByLabel("Position in scene").fill("300");
        await shot("watch");
        await page.getByLabel("Position in scene").fill("1000");
        await shot("watch-end");
        noErrors(watch, "watching");
      });

      await suite.step("explainers " + name + ": the View slot switches the same explainer to Read, its maths drawn, the new idea listed", async () => {
        await page.click(".menu-btn");
        await page.locator("#shell-menu").waitFor({ state: "visible" });
        await page.locator('#shell-menu button[data-view="read"]').click();
        await page.keyboard.press("Escape");
        await page.waitForURL(/\?view=read$/);
        await page.locator("#read-h", { hasText: FAKE_EXPLAINER.title }).waitFor();
        assert((await page.locator("#read-steps > li").count()) === FAKE_EXPLAINER.steps.length, "Read does not list every step");
        assert((await page.locator("#read-steps .bmath svg").count()) >= 1, "the step's formula is not drawn");
        assert((await page.locator("#read-steps").innerText()).indexOf("$") < 0, "Read shows raw dollar signs");
        const more = (await page.locator("#read-more").textContent()) ?? "";
        assert(/Not in your course yet/.test(more) && /Epsilon-delta definition/.test(more), "the new idea is not listed as not in the course: " + more);
        assert((await page.locator(".paj-player").count()) === 0, "the player stayed mounted in Read");
        await page.locator("#read-more a", { hasText: "Limit" }).waitFor();
        await noSideways(page, "read");
        await shot("read");
        await checkKeyboard(page, "explainer read " + name);
        // The view is kept for explainers: Watch again, so a plain link to an explainer plays it.
        await page.click(".menu-btn");
        await page.locator('#shell-menu button[data-view="watch"]').click();
        await page.locator(".paj-player svg").first().waitFor();
        noErrors(watch, "reading");
      });

      await suite.step("explainers " + name + ": found from the concept (Explainers: 1) and from the list, the person's own first, the examples closed", async () => {
        await page.goto(base + "/course.html#/concept/c%2Flimit");
        const count = page.locator(".xr-count a");
        await count.waitFor();
        assert((await count.textContent())?.trim() === "Explainers: " + (name === "ipad" ? 1 : 2), "the concept's count is wrong: " + (await count.textContent()));
        await count.click();
        await page.waitForURL(/\/paj\.html#concept=c%2Flimit$/);
        await page.locator("#list-h", { hasText: "Explainers of Limit" }).waitFor();
        assert(await page.locator("#examples").isHidden(), "the examples show on a concept's list");
        await page.locator("#my-explainers a.row").first().waitFor();
        await page.goto(base + "/paj.html");
        await page.locator("#my-explainers a.row").first().waitFor();
        assert(!(await page.locator("#examples").evaluate((d) => (d as HTMLDetailsElement).open)), "the examples are open on arrival");
        assert(!(await page.locator("#explainer-list a.row").first().isVisible()), "an example row shows before Examples is opened");
        await noSideways(page, "the list");
        await shot("list");
        await page.locator("#my-explainers a.row").first().click();
        await page.locator(".paj-player svg").first().waitFor();
        // Settled: the voice's line has answered (its request done), so leaving next cancels nothing.
        await eventually("the voice line", async () => ((await page.locator(".ev-line .ev-say").textContent()) ?? "").trim() !== "");
        noErrors(watch, "finding it");
      });

      await suite.step("tutor " + name + ": asked from a problem, the place shows as a chip, its turns are its own, and the chip can be removed", async () => {
        await page.goto(base + "/course.html#/problem/p%2Flimit-1");
        await page.locator("a", { hasText: "Ask the tutor about it" }).click();
        await page.waitForURL(/\/tutor\.html#problem=p%2Flimit-1$/);
        const chip = page.locator("#about .chip");
        await chip.waitFor();
        assert(/Find the limit/.test(await chip.innerText()), "the chip does not name the problem: " + (await chip.innerText()));
        assert((await page.locator("#explain").textContent())?.trim() === "Explain this to me", "the quiet explain entry is missing at a place");
        await page.fill("#q", "How do I start?");
        assert((await page.locator("#explain").textContent())?.trim() === "Show me", "a typed question does not offer Show me");
        await page.click("#ask");
        await page.locator(".msg.tutor .hint").first().waitFor();
        await noSideways(page, "the tutor");
        await shot("tutor-place");
        // Removing the place: the chip goes, and the talk shown is the one about nothing in particular.
        await page.click("#about-drop");
        assert(await page.locator("#about").isHidden(), "the chip was not removed");
        await eventually("the place's turns put away", async () => (await page.locator(".msg").count()) === 0);
        await page.goto(base + "/tutor.html#problem=p%2Flimit-1");
        await page.locator(".msg.you", { hasText: "How do I start?" }).first().waitFor();
        await page.waitForLoadState("networkidle");
        noErrors(watch, "the tutor at a place");
      });

      if (name === "phone") {
        await suite.step("explainers phone: deleted after a plain confirm; Keep it keeps it", async () => {
          await page.goto(base + "/paj.html");
          const rows = page.locator("#my-explainers a.row");
          await rows.first().waitFor();
          const n = await rows.count();
          await rows.first().click();
          await page.locator(".paj-player svg").first().waitFor();
          await page.click(".menu-btn");
          await page.locator("#shell-menu button", { hasText: "Delete this explainer" }).click();
          await page.locator("#confirm").waitFor();
          await shot("confirm");
          await page.click("#confirm-no");
          assert(await page.locator("#confirm").isHidden(), "Keep it did not close the confirm");
          await page.click(".menu-btn");
          await page.locator("#shell-menu button", { hasText: "Delete this explainer" }).click();
          await page.click("#confirm-yes");
          await page.waitForURL(/\/paj\.html#all$/);
          await eventually("one fewer", async () => (await page.locator("#my-explainers a.row").count()) === n - 1);
          noErrors(watch, "deleting");
        });
      }
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
