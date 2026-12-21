/**
 * Settings › Models when a person is quicker than the Mac: each step holds the answer of one PUT /api/models (the
 * server has the change; the page does not know it yet), presses again meanwhile, then lets the answer through.
 * - Two quick presses on "Ask … sooner" move the provider two places.
 * - "Only on this device" pressed while a change waits keeps that change here, and shares the choice before it.
 * - "Use everywhere" on one job loses no choice made on this device for another job meanwhile.
 * - The row drawn again when the answer comes keeps what is being typed, the focus, and a row closed or left meanwhile.
 * On its own lara-server (models.ts); no model is called.
 */
import type { Browser, BrowserContext, Page } from "playwright";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { startModelsServer } from "./models.ts";

const IPAD = { width: 1180, height: 820 };
const KEPT_HERE = "lara.models.thisDevice";
const SAVED = "Saved for all your devices.";

/** Holds the next PUT /api/models at its answer until release(); every other goes straight through. */
async function holdAnswers(page: Page) {
  let answered = 0;
  let arrived = 0;
  let gate: Promise<void> | null = null;
  let open: () => void = () => undefined;
  await page.route("**/api/models", async (route) => {
    if (route.request().method() !== "PUT") return route.continue();
    const wait = gate;
    gate = null;
    const response = await route.fetch();
    arrived += 1;
    if (wait !== null) await wait;
    await route.fulfill({ response });
    answered += 1;
  });
  return {
    holdNext(): void {
      gate = new Promise<void>((resolve) => (open = resolve));
    },
    release: (): void => open(),
    /** PUTs the server has answered, held ones too. */
    arrived: () => arrived,
    /** PUTs whose answer reached the page. */
    answered: () => answered,
  };
}

const said = async (page: Page, job: string): Promise<string> => (await page.locator("#m-" + job + "-said").textContent()) ?? "";
const keptHere = (page: Page): Promise<Record<string, { model?: string }>> => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? "{}"), KEPT_HERE);

/** Types a model id under Other… and presses Use. */
async function useModel(page: Page, job: string, model: string): Promise<void> {
  await page.locator("#m-" + job + "-model").selectOption("__other__");
  await page.locator("#m-" + job + "-other").fill(model);
  await page.locator("#m-" + job + "-use").click();
}

export async function modelRaceSteps(suite: Suite, browser: Browser): Promise<void> {
  const server = await startModelsServer();
  const contexts: BrowserContext[] = [];
  const shared = async (job: string) => (await server.models()).find((j) => j.job === job)!;
  const open = async (here: Record<string, unknown> | null = null) => {
    await server.reset();
    const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true });
    contexts.push(ctx);
    if (here !== null) await ctx.addInitScript(([k, v]) => localStorage.setItem(k!, v!), [KEPT_HERE, JSON.stringify(here)]);
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await page.goto(server.base + "/settings.html");
    await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8);
    await page.locator("#m-read-d > summary").click();
    return { page, watch, puts: await holdAnswers(page) };
  };
  try {
    await suite.step("models: two quick presses on Ask Together sooner move it two places", async () => {
      const { page, watch, puts } = await open();
      await page.locator("#m-read-more > summary").click();
      const sooner = page.getByRole("button", { name: "Ask Together sooner" });
      puts.holdNext();
      await sooner.click();
      await eventually("the first move's answer held", async () => puts.arrived() === 1);
      await sooner.click();
      puts.release();
      await eventually("both moves answered", async () => puts.answered() === 2);
      const order = (await shared("read")).providers;
      assert(JSON.stringify(order) === JSON.stringify(["together", "wafer", "sail-research"]), "the order after two presses: " + JSON.stringify(order));
      await page.locator("#m-read .m-item", { hasText: "1. Together" }).waitFor();
      noErrors(watch, "two quick moves");
    });

    await suite.step("models: Only on this device, pressed while a change waits, keeps that change and shares the one before", async () => {
      const { page, watch, puts } = await open();
      await useModel(page, "read", "vendor/one");
      await page.locator("#m-read-only-here").waitFor();
      puts.holdNext();
      await useModel(page, "read", "vendor/two");
      await eventually("the second change's answer held", async () => puts.arrived() === 2);
      await page.locator("#m-read-only-here").click();
      puts.release();
      await eventually("all answered", async () => puts.answered() === 3);
      await page.locator("#m-read .mark.local", { hasText: "This device" }).waitFor();
      const here = (await keptHere(page)).read?.model;
      const everywhere = (await shared("read")).model;
      assert(here === "vendor/two" && everywhere === "vendor/one", "this device keeps " + here + ", the others " + everywhere);
      noErrors(watch, "only here while a change waits");
    });

    await suite.step("models: Use everywhere on one job loses no choice made here for another job meanwhile", async () => {
      const { page, watch, puts } = await open({ read: { route: "openrouter", model: "vendor/mine" }, tutor: { route: "openrouter", model: "vendor/old" } });
      await page.locator("#m-tutor-d > summary").click();
      puts.holdNext();
      await page.locator("#m-read-everywhere").click();
      await eventually("Use everywhere's answer held", async () => puts.arrived() === 1);
      // The mark stays until the Mac's answer is here.
      assert((await page.locator("#m-read .mark.local").count()) === 1, "the mark went before the answer");
      await useModel(page, "tutor", "vendor/new");
      puts.release();
      await eventually("reading shared", async () => (await said(page, "read")) === SAVED);
      await eventually("the tutor's choice kept", async () => (await said(page, "tutor")) === "Kept on this device only.");
      const here = await keptHere(page);
      assert(here.tutor?.model === "vendor/new" && here.read === undefined, "this device keeps " + JSON.stringify(here));
      assert((await shared("read")).model === "vendor/mine", "reading was not shared");
      noErrors(watch, "use everywhere and another job");
    });

    await suite.step("models: an answer that draws the row again keeps the id being typed", async () => {
      const { page, watch, puts } = await open();
      puts.holdNext();
      await useModel(page, "read", "vendor/one");
      await eventually("the answer held", async () => puts.arrived() === 1);
      await page.locator("#m-read-other").fill("vendor/tw");
      puts.release();
      await eventually("saved", async () => (await said(page, "read")) === SAVED);
      const now = await page.evaluate(() => {
        const i = document.querySelector<HTMLInputElement>("#m-read-other")!;
        return { value: i.value, shown: i.offsetParent !== null, focused: document.activeElement === i };
      });
      assert(now.value === "vendor/tw" && now.shown && now.focused, "the id being typed: " + JSON.stringify(now));
      // And the typing goes on into it.
      await page.keyboard.type("o");
      await page.keyboard.press("Enter");
      await eventually("the typed id saved", async () => (await shared("read")).model === "vendor/two");
      noErrors(watch, "typing while a change waits");
    });

    await suite.step("models: an answer that draws the row again keeps the focus on the provider's button", async () => {
      const { page, watch, puts } = await open();
      await page.locator("#m-read-more > summary").click();
      puts.holdNext();
      await page.getByRole("button", { name: "Ask Together sooner" }).focus();
      await page.keyboard.press("Enter");
      await eventually("the answer held", async () => puts.arrived() === 1);
      puts.release();
      await page.locator("#m-read .m-item", { hasText: "2. Together" }).waitFor();
      const name = await page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent);
      assert(name === "Ask Together sooner", "the focus is on " + name);
      noErrors(watch, "the focus after a move");
    });

    await suite.step("models: an answer that draws the row again leaves a row closed meanwhile closed, and the focus where it went", async () => {
      const { page, watch, puts } = await open();
      puts.holdNext();
      await useModel(page, "read", "vendor/one");
      await eventually("the answer held", async () => puts.arrived() === 1);
      await page.locator("#m-read-d > summary").click();
      await page.locator("#m-tutor-d > summary").focus();
      puts.release();
      await eventually("saved", async () => (await said(page, "read")) === SAVED);
      const now = await page.evaluate(() => ({ open: document.querySelector<HTMLDetailsElement>("#m-read-d")!.open, tutor: document.activeElement === document.querySelector("#m-tutor-d > summary") }));
      assert(!now.open && now.tutor, "the row open: " + now.open + ", the focus still on the tutor: " + now.tutor);
      noErrors(watch, "a row left while its change waits");
    });
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await server.stop();
  }
}
