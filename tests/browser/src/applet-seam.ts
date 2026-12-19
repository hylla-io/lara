/**
 * The page inside Zephium, without Zephium: a fake window.appletHost is put in before the page's
 * own scripts, as Zephium's door script does. Its request hands each call to the test, which asks
 * lara-server and answers in Zephium's shape ({status, headers, body}); the page itself must make
 * no request to /api/. With the Mac unreachable the host fails the call with Zephium's own words,
 * and the page says one calm line.
 */
import type { Browser, Page } from "playwright";
import { join } from "node:path";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";

const NEEDS_MAC = "This needs the Mac. It is not reachable right now.";
const UNREACHABLE = "the applet's server cannot be reached; check that Tailscale is on";
const ANSWER_HEADERS = ["content-type", "location", "content-disposition"];

interface HostCall {
  readonly method: string;
  readonly path: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

/** The fake host, as page script; reachable false makes every request fail as Zephium does when the Mac is off. */
function fakeHostScript(reachable: boolean): string {
  return `(() => {
  const reachable = ${reachable};
  window.__hostCalls = [];
  const words = ${JSON.stringify(UNREACHABLE)};
  window.appletHost = Object.freeze({
    name: "zephium", version: 1,
    request: async (r) => {
      window.__hostCalls.push(r.method + " " + r.path);
      if (!reachable) throw new Error(words);
      return window.__laraHostSend(r);
    },
    log: { append: async () => { throw new Error("not in this test"); }, since: async () => ({ entries: [], last: 0, more: false }) },
    sync: { status: async () => ({ name: "lara", server: "https://mac.tail1.ts.net", pendingEntries: 0, refusedEntries: 0, pendingBlobs: 0, lastSync: reachable ? Date.now() : null, lastError: reachable ? null : words, cursor: "", syncing: false }), now: async () => ({}) },
  });
})();`;
}

async function hostPage(browser: Browser, base: string, reachable: boolean): Promise<{ page: Page; close: () => Promise<void>; raw: string[]; served: string[] }> {
  const ctx = await browser.newContext({ viewport: { width: 1024, height: 1366 }, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const raw: string[] = [];
  const served: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) raw.push(r.method() + " " + r.url());
  });
  // Zephium's native side: the call goes to the paired server; only three answer headers come back.
  await page.exposeFunction("__laraHostSend", async (call: HostCall) => {
    served.push(call.method + " " + call.path);
    const res = await fetch(base + call.path, { method: call.method, headers: call.headers ?? {}, ...(call.method === "GET" || call.method === "HEAD" ? {} : { body: call.body ?? "" }) });
    const headers: Record<string, string> = {};
    for (const n of ANSWER_HEADERS) {
      const v = res.headers.get(n);
      if (v !== null) headers[n] = v;
    }
    return { status: res.status, headers, body: await res.text() };
  });
  await page.addInitScript(fakeHostScript(reachable));
  return { page, close: () => ctx.close(), raw, served };
}

export async function appletSeamSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  await suite.step("inside Zephium (a fake appletHost): the tutor's calls go through request, never fetch, and it draws the answer", async () => {
    const direct = (await (await fetch(base + "/api/tutor")).json()) as { on?: boolean };
    const { page, close, raw, served } = await hostPage(browser, base, true);
    const watch = watchPage(page);
    await page.goto(base + "/tutor.html");
    const lede = page.locator("#lede");
    const first = "Ask about anything in your course. On a problem it gives hints before answers.";
    if (direct.on === true) await page.locator("#ask-form").waitFor({ state: "visible" });
    else await eventually("the tutor's state drawn from the server's answer", async () => ((await lede.textContent()) ?? "") !== first);
    const said = (await lede.textContent()) ?? "";
    assert(!/cannot be reached/.test(said) && said !== NEEDS_MAC, "the tutor did not get the server's answer through the host: " + said);
    assert(served.includes("GET /api/tutor"), "GET /api/tutor did not go through appletHost.request: " + served.join(", "));
    assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
    await page.screenshot({ path: join(shots, "applet-tutor.png") });
    noErrors(watch, "tutor through the host");
    await close();
  });

  await suite.step("inside Zephium with the Mac unreachable: the tutor says one calm line, at once", async () => {
    const { page, close, raw } = await hostPage(browser, base, false);
    const watch = watchPage(page);
    await page.goto(base + "/tutor.html");
    await eventually("the needs-the-Mac line", async () => ((await page.locator("#lede").textContent()) ?? "") === NEEDS_MAC, 3000);
    const calls = (await page.evaluate(() => (window as unknown as { __hostCalls: string[] }).__hostCalls)) ?? [];
    assert(calls.includes("GET /api/tutor"), "the tutor did not ask the host: " + calls.join(", "));
    assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
    assert(!(await page.locator("#ask-form").isVisible()), "the question box shows though nothing can be asked");
    await page.screenshot({ path: join(shots, "applet-tutor-no-mac.png") });
    noErrors(watch, "tutor with no Mac");
    await close();
  });
}
