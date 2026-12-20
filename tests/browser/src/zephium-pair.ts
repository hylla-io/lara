/**
 * Settings › Zephium, pairing from the page, on its own lara-server in this process with a fresh
 * data folder and an https name on the tailnet (--allow-host mac.tail1.ts.net --behind-https), at
 * iPad (1180x820) and phone (390x844) sizes. Nothing leaves this Mac: no network, no Zephium.
 * - The section is one primary button. Pressed, it asks only a name, prefilled from the device.
 * - Made, the link opens Zephium with one tap on iPad and iPhone (Zephium registers the scheme there),
 *   and can be copied or shown as a code; on a Mac the copy is the primary action and no tap is offered.
 * - The link is cleared after 5 minutes (the page's clock run forward) and by Done.
 * - Paired devices, closed by default, lists the device; Remove asks, then removes it.
 * - Inside Zephium (a fake appletHost) the section says one line and offers nothing.
 */
import { tempDir, shotsDir } from "./test-tmp.ts";
import { readFile, rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { parsePairLink } from "../../../apps/lara-delat/src/pair.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";

const NAME = "mac.tail1.ts.net";
const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const UA = {
  ipad: "Mozilla/5.0 (iPad; CPU OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1",
  phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 26_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Mobile/15E148 Safari/604.1",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.2 Safari/605.1.15",
};
const INSIDE = "Lära is running inside ro on this device.";
const WARNING = "This link lets one device read and write your notebook. Do not share it. It leaves this page in 5 minutes.";
const GONE = "The link is cleared from this page. Make a new one when you need it.";

async function startPairServer() {
  const data = await tempDir("lara-browser-pair-");
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: [NAME],
    behindHttps: true,
    dev: false,
    dataDir: data,
    log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: null,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    data,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const visible = (page: Page, sel: string) => page.locator(sel).isVisible();

/** The section's primary buttons that are on screen: there must be one. */
async function primaries(page: Page): Promise<string[]> {
  return page.locator("#zephium-sect .btn.primary").evaluateAll((els) => els.filter((e) => (e as HTMLElement).offsetParent !== null).map((e) => (e.textContent ?? "").trim()));
}

async function storedDevices(data: string): Promise<{ id: string; label: string; revoked: boolean }[]> {
  return (JSON.parse(await readFile(join(data, "devices.json"), "utf8")) as { devices: { id: string; label: string; revoked: boolean }[] }).devices;
}

async function makeLink(page: Page, expectName: string): Promise<void> {
  await page.locator("#zephium-add").click();
  await page.locator("#zephium-name").waitFor({ state: "visible" });
  const name = await page.locator("#zephium-name").inputValue();
  assert(name === expectName, "the name is not prefilled from the device: " + name);
  await page.locator("#zephium-make").click();
  await page.locator("#zephium-made").waitFor({ state: "visible" });
}

export async function zephiumPairSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startPairServer();
  const contexts: BrowserContext[] = [];
  const open = async (viewport: { width: number; height: number }, userAgent: string, options: { clock?: boolean; host?: boolean } = {}) => {
    const ctx = await browser.newContext({ viewport, userAgent, hasTouch: true, deviceScaleFactor: 2, colorScheme: "light" });
    contexts.push(ctx);
    const page = await ctx.newPage();
    if (options.clock) await page.clock.install();
    if (options.host) {
      await page.addInitScript(`window.appletHost = Object.freeze({ name: "zephium", version: 1, request: async () => { throw new Error("the applet's server cannot be reached; check that Tailscale is on"); } });`);
    }
    const watch = watchPage(page);
    await page.goto(server.base + "/settings.html");
    await page.locator("#zephium-sect").waitFor();
    return { page, watch };
  };
  try {
    for (const [size, viewport] of SIZES) {
      const ua = size === "ipad" ? UA.ipad : UA.phone;
      const kind = size === "ipad" ? "iPad" : "iPhone";
      await suite.step("ro pairing " + size + ": one primary button, then a name, then a ro-applet link that opens ro, copies, and shows a code", async () => {
        const { page, watch } = await open(viewport, ua, { clock: true });
        await page.locator("#zephium-add").waitFor({ state: "visible" });
        assert((await page.locator("#zephium-add").textContent())?.trim() === "Add Lära to ro on this device", "the button's words");
        assert(((await page.locator("#zephium-h").textContent()) ?? "") === "Lära in ro", "the section's heading");
        assert(!/zephium/i.test((await page.locator("#zephium-sect").innerText())), "the section still says Zephium");
        assert(!(await page.locator("#zephium-devices").evaluate((d) => (d as HTMLDetailsElement).open)), "Paired devices is open at first");
        assert(JSON.stringify(await primaries(page)) === JSON.stringify(["Add Lära to ro on this device"]), "not one primary: " + (await primaries(page)).join(" | "));
        await page.locator("#zephium-sect").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(shots, "zephium-" + size + "-start.png") });
        await page.locator("#zephium-add").click();
        await page.locator("#zephium-name").waitFor({ state: "visible" });
        assert((await page.locator("#zephium-name").inputValue()) === kind, "the name is not " + kind);
        await page.screenshot({ path: join(shots, "zephium-" + size + "-name.png") });
        // Cancel goes back to the one button, with the focus on it; pressed again, the name is asked again.
        await page.locator("#zephium-cancel").click();
        await page.locator("#zephium-name-form").waitFor({ state: "hidden" });
        assert(await page.locator("#zephium-add").evaluate((b) => b === document.activeElement), "Cancel did not give the focus back to the button");
        await page.locator("#zephium-add").click();
        await page.locator("#zephium-name").waitFor({ state: "visible" });
        await page.locator("#zephium-make").click();
        await page.locator("#zephium-made").waitFor({ state: "visible" });
        const href = (await page.locator("#zephium-open").getAttribute("href")) ?? "";
        assert(href.startsWith("ro-applet://pair?v=1&name=lara&"), "the link is not printed in the ro-applet form: " + href.slice(0, 40));
        const link = parsePairLink(href);
        assert(link.base === "https://" + NAME, "the link's base: " + link.base);
        assert(await visible(page, "#zephium-open"), "Open in ro is not shown on " + kind);
        assert(JSON.stringify(await primaries(page)) === JSON.stringify(["Open in ro"]), "not one primary: " + (await primaries(page)).join(" | "));
        assert(((await page.locator("#zephium-where").textContent()) ?? "") === "ro asks before it adds Lära.", "the tap's line: " + (await page.locator("#zephium-where").textContent()));
        // What to do is said once; no line says a link is ready while none is shown.
        const words = await page.locator("#zephium-sect").innerText();
        assert(words.split("Settings › Applets").length <= 2 && !/ready for/.test(words), "the section repeats itself: " + words);
        assert(((await page.locator("#zephium-made").textContent()) ?? "").includes(WARNING), "the warning line is missing");
        assert(!/zephium/i.test(await page.locator("#zephium-sect").innerText()), "the made link's words still say Zephium");
        const stored = await storedDevices(server.data);
        assert(stored.some((d) => d.id === link.device && d.label === kind && !d.revoked), "the device is not in the store");
        // The secret is nowhere the page keeps.
        const kept = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage }, url: location.href }));
        assert(!kept.includes(link.secret), "the secret is kept by the page");
        await page.screenshot({ path: join(shots, "zephium-" + size + "-link-light.png") });
        await page.emulateMedia({ colorScheme: "dark" });
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
        await page.screenshot({ path: join(shots, "zephium-" + size + "-link-dark.png") });
        await page.emulateMedia({ colorScheme: "light" });
        // Copy: the clipboard, or the link selected in a field where the clipboard is not given.
        await page.locator("#zephium-copy").click();
        await eventually("the copy said", async () => /^Copied\.$|selected/.test((await page.locator("#zephium-said").textContent()) ?? ""));
        if (await visible(page, "#zephium-link-box")) assert((await page.locator("#zephium-link-text").inputValue()) === href, "the field does not hold the link");
        await page.locator("#zephium-qr-toggle").click();
        await page.locator("#zephium-qr svg").waitFor({ state: "visible" });
        assert((await page.locator("#zephium-qr-toggle").getAttribute("aria-expanded")) === "true", "the code's button is not expanded");
        const box = await page.locator("#zephium-qr svg").boundingBox();
        assert(box !== null && box.width >= 200 && Math.abs(box.width - box.height) < 1, "the code is not a square of a scannable size: " + JSON.stringify(box));
        await page.locator("#zephium-qr").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(shots, "zephium-" + size + "-code.png") });
        // Five minutes on, the link is gone from the page.
        await page.clock.fastForward("05:01");
        await page.locator("#zephium-made").waitFor({ state: "hidden" });
        assert(((await page.locator("#zephium-said").textContent()) ?? "") === GONE, "the cleared line");
        assert((await page.locator("#zephium-open").getAttribute("href")) === null, "the tap still holds the link");
        assert((await page.locator("#zephium-qr").innerHTML()) === "", "the code is still drawn");
        assert(!(await page.content()).includes(link.secret), "the secret is still in the page");
        assert(await visible(page, "#zephium-add"), "the button is not back");
        noErrors(watch, "zephium " + size);
      });

      await suite.step("zephium " + size + ": Done clears the link; Paired devices lists it, and Remove asks before it removes", async () => {
        const { page, watch } = await open(viewport, ua);
        await makeLink(page, kind);
        const link = parsePairLink((await page.locator("#zephium-open").getAttribute("href")) ?? "");
        await page.locator("#zephium-done").click();
        await page.locator("#zephium-made").waitFor({ state: "hidden" });
        assert(!(await page.content()).includes(link.secret), "Done left the secret in the page");
        await page.locator("#zephium-devices summary").click();
        const row = page.locator("#zephium-list li", { hasText: kind }).first();
        await row.waitFor({ state: "visible" });
        assert(/Not seen yet · added \d/.test((await row.textContent()) ?? ""), "the row's times: " + (await row.textContent()));
        // Two devices of one name are told apart: every row's name is its own.
        const names = await page.locator("#zephium-list li b").allTextContents();
        assert(names.length >= 2 && new Set(names).size === names.length, "rows that cannot be told apart: " + names.join(" | "));
        await page.locator("#zephium-devices").scrollIntoViewIfNeeded();
        await page.screenshot({ path: join(shots, "zephium-" + size + "-devices-light.png") });
        await page.emulateMedia({ colorScheme: "dark" });
        await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
        await page.screenshot({ path: join(shots, "zephium-" + size + "-devices-dark.png") });
        await page.emulateMedia({ colorScheme: "light" });
        const before = (await page.locator("#zephium-list li").count());
        await page.locator("#zephium-list li").first().getByRole("button", { name: /^Remove / }).click();
        await page.locator("#zephium-list li").first().getByRole("button", { name: "Keep" }).waitFor({ state: "visible" });
        await page.screenshot({ path: join(shots, "zephium-" + size + "-remove-ask.png") });
        await page.locator("#zephium-list li").first().getByRole("button", { name: "Remove", exact: true }).click();
        await eventually("the device removed", async () => ((await page.locator("#zephium-list-said").textContent()) ?? "").startsWith("Removed"));
        await eventually("the list one shorter", async () => (await page.locator("#zephium-list li").count()) === before - 1);
        const stored = await storedDevices(server.data);
        assert(stored.filter((d) => d.revoked).length >= 1, "no device is revoked in the store");
        noErrors(watch, "zephium devices " + size);
      });
    }

    await suite.step("ro pairing on a Mac: no tap is offered (a click does not open ro there yet); Copy is the one primary, and where to paste it", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, userAgent: UA.mac, deviceScaleFactor: 2 });
      contexts.push(ctx);
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(server.base + "/settings.html");
      await makeLink(page, "Mac");
      assert(!(await visible(page, "#zephium-open")), "Open in ro shows on a Mac");
      assert(((await page.locator("#zephium-where").textContent()) ?? "") === "In ro, paste it under Settings › Applets.", "the paste line on a Mac: " + (await page.locator("#zephium-where").textContent()));
      await page.locator("#zephium-copy").click();
      // Where to paste is said once, under the buttons; the copy says only that it copied.
      await eventually("the copy said", async () => /^Copied\.$|selected/.test((await page.locator("#zephium-said").textContent()) ?? ""));
      assert(JSON.stringify(await primaries(page)) === JSON.stringify(["Copy the link"]), "not one primary: " + (await primaries(page)).join(" | "));
      await page.locator("#zephium-sect").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "zephium-mac-link.png") });
      noErrors(watch, "zephium mac");
    });

    await suite.step("ro pairing inside ro: one line and nothing to press", async () => {
      const { page } = await open({ width: 1180, height: 820 }, UA.ipad, { host: true });
      await page.locator("#zephium-inside").waitFor({ state: "visible" });
      assert(((await page.locator("#zephium-inside").textContent()) ?? "") === INSIDE, "the inside line");
      assert(!(await visible(page, "#zephium-add")), "the pairing button shows inside ro");
      await page.locator("#zephium-sect").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "zephium-inside.png") });
    });
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await server.stop();
  }
}

/** Run alone: bun tests/browser/src/zephium-pair.ts [--shots <folder>] */
if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { Suite } = await import("./harness.ts");
  const { mkdir } = await import("node:fs/promises");
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await shotsDir("lara-browser-shots-");
  await mkdir(shots, { recursive: true });
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await zephiumPairSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
