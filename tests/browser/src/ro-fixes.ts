/**
 * The rename of the host browser to ro, and the rough spots found on the iPad, each checked in the page:
 * - Inside ro (a fake appletHost whose request, like ro's, sends no header but content-type and accept, and refuses
 *   any other): Settings › Models "Only on this device" is kept in the host's kv and its choices reach the Mac as the
 *   lara-models query field; Settings › Speech's own settings and the notebook's paper for new pages are kept in the
 *   host's kv, never in localStorage.
 * - The shared .seg control: the pressed side's fill is at least 3:1 against the control's, and every label 4.5:1,
 *   light and dark, measured from the computed colours.
 * - The agent: both sides are headed "Agent"; History is a view of its own that takes the conversation's place, with
 *   Back; an inline formula's full stop sits against it ("named it A."), at iPad and phone sizes, light and dark.
 * - Settings › Models, a row opened: its words keep clear of the focus ring, and the opened row's labels line up
 *   with the summary's.
 * - Projects: a delete whose answer comes late (a slow link) does not close the menu the person opened again since.
 * Nothing leaves this Mac: the servers run in this process or as the suite's own, and no model is called.
 */
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Browser, type Page, type Route, webkit } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, Suite as Runner, watchPage } from "./harness.ts";
import { HostState, hostPage as logHostPage } from "./applet-log.ts";
import { startModelsServer } from "./models.ts";
import { fakeAgent } from "./page-agent.ts";
import { ensureProject } from "./projects.ts";
import { closeMenu, openMenu, PANEL } from "./notebook.ts";
import { startServer } from "./server.ts";
import { roughTriangle, strokeJson } from "../../../apps/lara-delat/src/agent-fixture.ts";

const IPAD = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };
const SIZES = [["ipad", IPAD], ["phone", PHONE]] as const;
const THEMES = ["light", "dark"] as const;
/** The headers ro's request sends (BRIDGE.md, "request"); any other is refused with its words. */
const PASSED = ["content-type", "accept"];
const ANSWER_HEADERS = ["content-type", "location", "content-disposition"];
const UNREACHABLE = "the applet's server cannot be reached; check that Tailscale is on";

/** A picture once nothing moves. */
const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

// ---- a strict fake ro: request as ro checks it, kv and log kept here --------------------------------------------

interface StrictHost {
  readonly kv: Map<string, string>;
  /** Every request as it reached the Mac: method and path. */
  readonly served: string[];
  /** Refusals the host gave, in ro's words. */
  readonly refused: string[];
}

const STRICT_SCRIPT = `(() => {
  const call = (op, args) => window.__roHost(op, args).then((r) => { if (r && r.error) throw new Error(r.error); return r ? r.value : undefined; });
  window.appletHost = Object.freeze({
    name: "zephium", version: 1,
    pencil: { model: "unknown", hover: false, squeeze: false, roll: false, haptics: false },
    pencilStream() {}, pencilFeedback() {}, inkSurface() {},
    request: (r) => call("request", { method: r.method, path: r.path, headers: r.headers || {}, body: typeof r.body === "string" ? r.body : "" }),
    log: Object.freeze({ append: async (e) => ({ order: 1, id: e.id, device: "dGhpcy1pcy1hLWRldmljZQ", seq: 1, time: Date.now() }), since: async (after) => ({ entries: [], last: after || 0, more: false }) }),
    blobs: Object.freeze({ put: async () => { throw new Error("not in this test"); }, get: async () => null }),
    kv: Object.freeze({ get: (key) => call("kvGet", { key }), set: (key, value) => call("kvSet", { key, value }), delete: (key) => call("kvDelete", { key }) }),
    sync: Object.freeze({
      status: async () => ({ name: "lara", server: "https://mac.tail1.ts.net", pendingEntries: 0, refusedEntries: 0, pendingBlobs: 0, lastSync: Date.now(), lastError: null, cursor: "", syncing: false }),
      now: async () => ({}),
    }),
  });
})();`;

async function strictHostPage(browser: Browser, base: string, host: StrictHost, viewport: { width: number; height: number }, colorScheme: "light" | "dark" = "light") {
  const ctx = await browser.newContext({ viewport, colorScheme, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const raw: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) raw.push(r.method() + " " + r.url());
  });
  await page.exposeFunction("__roHost", async (op: string, a: Record<string, unknown>) => {
    switch (op) {
      case "kvGet":
        return { value: host.kv.has(String(a.key)) ? JSON.parse(host.kv.get(String(a.key))!) : null };
      case "kvSet":
        host.kv.set(String(a.key), JSON.stringify(a.value));
        return { value: undefined };
      case "kvDelete":
        return { value: host.kv.delete(String(a.key)) };
      case "request": {
        const headers = a.headers as Record<string, string>;
        for (const n of Object.keys(headers)) {
          if (!PASSED.includes(n.toLowerCase())) {
            const words = "request: the header " + n.toLowerCase() + " is not allowed";
            host.refused.push(words);
            return { error: words };
          }
        }
        const path = String(a.path);
        if (!path.startsWith("/api/") || path.length > 2048 || !/^[A-Za-z0-9\-._~!$&'()*+,;=:@/?%]+$/.test(path)) {
          const words = "request: path must be a plain path under /api/ on the applet's own server";
          host.refused.push(words + ": " + path);
          return { error: words };
        }
        const method = String(a.method);
        host.served.push(method + " " + path);
        const res = await fetch(base + path, { method, headers, ...(method === "GET" || method === "HEAD" ? {} : { body: String(a.body ?? "") }) });
        const out: Record<string, string> = {};
        for (const n of ANSWER_HEADERS) {
          const v = res.headers.get(n);
          if (v !== null) out[n] = v;
        }
        return { value: { status: res.status, headers: out, body: await res.text() } };
      }
    }
    return { error: "bad arguments: unknown op " + op };
  });
  await page.addInitScript(STRICT_SCRIPT);
  return { page, ctx, raw };
}

// ---- contrast, as WCAG reckons it ------------------------------------------------------------------------------

type Rgb = readonly [number, number, number, number];
function rgba(css: string): Rgb {
  const m = /rgba?\(([^)]+)\)/.exec(css);
  if (m === null) throw new Error("not a colour: " + css);
  const p = m[1]!.split(/[ ,/]+/).filter((x) => x !== "").map(Number);
  return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
}
const over = (top: Rgb, under: Rgb): Rgb => {
  const a = top[3];
  return [top[0] * a + under[0] * (1 - a), top[1] * a + under[1] * (1 - a), top[2] * a + under[2] * (1 - a), 1];
};
const lum = (c: Rgb): number => {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
export const contrast = (a: Rgb, b: Rgb): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

/** Each visible .seg with a pressed side: the fills and labels, as the page computes them, over the page's own background. */
async function segColours(page: Page): Promise<{ id: string; pressedFill: string; segFill: string; pageFill: string; pressedText: string; otherText: string }[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".seg")]
      .filter((s) => s.offsetParent !== null && s.querySelector('[aria-pressed="true"], [aria-current]') !== null && s.querySelector('button[aria-pressed="false"], a:not([aria-current])') !== null)
      .map((s) => {
        const on = s.querySelector<HTMLElement>('[aria-pressed="true"], [aria-current]')!;
        const off = s.querySelector<HTMLElement>('button[aria-pressed="false"], a:not([aria-current])')!;
        return {
          id: s.id || s.className,
          pressedFill: getComputedStyle(on).backgroundColor,
          segFill: getComputedStyle(s).backgroundColor,
          pageFill: getComputedStyle(document.body).backgroundColor,
          pressedText: getComputedStyle(on).color,
          otherText: getComputedStyle(off).color,
        };
      }),
  );
}

// ---- the steps ------------------------------------------------------------------------------------------------

export async function roFixesSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  // ---- inside ro: Models, Speech, Paper on this device only, in the host's kv ----
  const models = await startModelsServer();
  try {
    await suite.step("inside ro: Models' Only on this device is kept in the host's kv, and goes to the Mac as the lara-models field (no header)", async () => {
      await models.reset();
      const host: StrictHost = { kv: new Map(), served: [], refused: [] };
      const { page, ctx, raw } = await strictHostPage(browser, models.base, host, IPAD);
      const watch = watchPage(page);
      await page.goto(models.base + "/settings.html");
      await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8, 10000);
      const read = page.locator("#m-read-d");
      await read.locator("summary").click();
      await page.locator("#m-read-model").waitFor({ state: "visible" });
      const before = (await models.models()).find((j) => j.job === "read")!.model;
      // Any OpenAI-compatible id, typed under Other…
      const other = "vendor/this-device";
      await page.selectOption("#m-read-model", "__other__");
      await page.fill("#m-read-other", other);
      await page.click("#m-read-use");
      await page.locator("#m-read-only-here").waitFor({ state: "visible" });
      await page.click("#m-read-only-here");
      await eventually("kept on this device", async () => ((await page.textContent("#m-read-said")) ?? "").startsWith("Kept on this device only."));
      const kept = host.kv.get("lara.models.thisDevice");
      assert(kept !== undefined && JSON.parse(JSON.parse(kept) as string).read.model === other, "the host's kv does not hold this device's choice: " + kept);
      assert(!(await page.evaluate(() => Object.keys(localStorage).includes("lara.models.thisDevice"))), "the choice is in localStorage inside ro");
      assert((await models.models()).find((j) => j.job === "read")!.model === before, "the shared choice did not go back");
      // Opened again: the row is this device's, read from the kv.
      await page.reload();
      await eventually("eight model rows again", async () => (await page.locator("#models-list > li").count()) === 8, 10000);
      await eventually("the row marked This device", async () => ((await page.textContent("#m-read-d summary")) ?? "").includes("This device"));
      // Every request to the Mac carries the choices in its path; the host refused nothing.
      const carried = host.served.filter((s) => s.includes("lara-models="));
      assert(carried.length > 0, "no request carried this device's choices: " + host.served.join(", "));
      assert(!host.served.some((s) => s.startsWith("PUT /api/models") && s.includes("lara-models=")), "the models' own write carried a device's choice");
      assert(host.refused.length === 0, "the host refused: " + host.refused.join("; "));
      assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
      // The Mac reads them as that device's: its reader is the device's model.
      const sent = carried[0]!.split(" ")[1]!;
      const field = new URL(models.base + sent).searchParams.get("lara-models")!;
      const config = (await (await fetch(models.base + "/api/config?lara-models=" + field)).json()) as { reader: { model: string } };
      assert(config.reader.model === other, "the Mac did not read this device's choice from the field: " + config.reader.model);
      await page.locator("#m-read-d").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "ro-models-this-device.png") });
      noErrors(watch, "models inside ro");
      await ctx.close();
    });

    await suite.step("inside ro: Speech's own settings (Only on this device) are kept in the host's kv, and read back from it", async () => {
      const host: StrictHost = { kv: new Map(), served: [], refused: [] };
      const { page, ctx } = await strictHostPage(browser, models.base, host, IPAD);
      const watch = watchPage(page);
      await page.goto(models.base + "/settings.html");
      await page.locator("#speech-body .speech-sum").waitFor({ timeout: 10000 });
      await page.click("#speech-more > summary");
      const len = page.locator("#speech-len");
      await len.waitFor({ state: "visible" });
      const now = await len.inputValue();
      await page.selectOption("#speech-len", now === "60" ? "120" : "60");
      await eventually("the offer", async () => (await page.locator("#speech-offer").isVisible()) && ((await page.textContent("#speech-offer")) ?? "") === "Only on this device");
      await page.click("#speech-offer");
      await eventually("kept here", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Kept on this device only."));
      const kept = host.kv.get("lara.speech.thisDevice");
      assert(kept !== undefined && typeof JSON.parse(kept) === "string", "the host's kv does not hold this device's speech settings: " + kept);
      assert(!(await page.evaluate(() => Object.keys(localStorage).includes("lara.speech.thisDevice"))), "the speech settings are in localStorage inside ro");
      await page.reload();
      await eventually("read back from the kv", async () => ((await page.textContent("#speech-said")) ?? "") === "This device keeps its own speech settings.", 10000);
      assert(host.refused.length === 0, "the host refused: " + host.refused.join("; "));
      noErrors(watch, "speech inside ro");
      // Back to the shared settings, so the next step starts clean.
      await page.click("#speech-offer");
      await eventually("shared again", async () => ((await page.textContent("#speech-said")) ?? "") === "Saved for all your devices.");
      assert(!host.kv.has("lara.speech.thisDevice"), "Use everywhere left the kv's copy");
      await ctx.close();
    });
  } finally {
    await models.stop();
  }

  await suite.step("inside ro: the paper for new pages, Only on this device, is kept in the host's kv", async () => {
    const state = new HostState();
    const { page, close } = await logHostPage(browser, base, state, { viewport: IPAD });
    const watch = watchPage(page);
    await page.goto(base + "/?page=ro-paper");
    await page.locator("#ink").waitFor();
    await openMenu(page);
    await page.click("#paper > summary");
    await page.click('[data-paper-colour="black"]');
    await page.click("#paper-for-new");
    await eventually("saved for all", async () => ((await page.textContent("#paper-said")) ?? "") === "New pages start on this paper, on all your devices.", 10000);
    await page.click("#paper-offer");
    await eventually("kept here only", async () => ((await page.textContent("#paper-said")) ?? "").startsWith("Kept on this device only."));
    const kept = state.kv.get("lara-paper-new");
    assert(kept !== undefined && (JSON.parse(JSON.parse(kept) as string) as { colour: string }).colour === "black", "the host's kv does not hold the paper: " + kept);
    assert(!(await page.evaluate(() => Object.keys(localStorage).includes("lara-paper-new"))), "the paper is in localStorage inside ro");
    // Only on this device put the shared paper back: every other device starts new pages on none.
    const shared = (await (await page.request.get(base + "/api/settings")).json()) as { paper?: unknown };
    assert(shared.paper === undefined || shared.paper === null, "the shared paper did not go back: " + JSON.stringify(shared.paper));
    // A new page on this device starts on it, read from the kv.
    await page.goto(base + "/?page=ro-paper-2");
    await page.locator("#ink").waitFor();
    await eventually("the new page is on black paper", async () => (await page.evaluate(() => document.documentElement.style.getPropertyValue("--page-paper"))) !== "", 10000);
    noErrors(watch, "paper inside ro");
    await close();
  });

  // ---- the .seg control: pressed vs not, light and dark ----
  for (const theme of THEMES) {
    await suite.step("the .seg control (" + theme + "): the pressed fill is 3:1 or more against the control, every label 4.5:1 or more", async () => {
      const ctx = await browser.newContext({ viewport: IPAD, colorScheme: theme, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(base + "/settings.html");
      await page.locator("#theme").waitFor();
      const segs = await segColours(page);
      assert(segs.length > 0, "no .seg with a pressed side on Settings");
      const bad: string[] = [];
      for (const s of segs) {
        const pageFill = rgba(s.pageFill);
        const segFill = over(rgba(s.segFill), pageFill);
        const pressed = over(rgba(s.pressedFill), segFill);
        const fills = contrast(pressed, segFill);
        const onText = contrast(over(rgba(s.pressedText), pressed), pressed);
        const offText = contrast(over(rgba(s.otherText), segFill), segFill);
        if (fills < 3 || onText < 4.5 || offText < 4.5) bad.push(s.id + ": fills " + fills.toFixed(2) + ", pressed label " + onText.toFixed(2) + ", other label " + offText.toFixed(2));
      }
      assert(bad.length === 0, bad.join("\n"));
      await page.locator("#theme").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, "ro-seg-" + theme + ".png") });
      await ctx.close();
    });
  }

  // ---- the agent: one heading, History as a view, a formula's full stop ----
  const data = await mkdtemp(join(tmpdir(), "lara-ro-fixes-agent-"));
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined, env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    agentModel: fakeAgent(),
  });
  const agentBase = "http://127.0.0.1:" + running.port;
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("agent (" + size + ", " + theme + "): both sides headed Agent; History takes the conversation's place with Back; A's full stop sits against it", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: theme, hasTouch: true, deviceScaleFactor: 2 });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          const pg = "ro-agent-" + size + "-" + theme;
          // A rough triangle to tidy: the fake agent draws it neatly and names it $A$.
          const put = await page.request.post(agentBase + "/api/strokes?page=" + pg, { data: strokeJson("tri-" + pg, roughTriangle(40, 110)) });
          assert(put.ok(), "the triangle was not kept: " + put.status());
          await page.goto(agentBase + "/?page=" + pg);
          await page.locator("#ink").waitFor();
          await openMenu(page);
          await page.click(PANEL + " #agent-open");
          await page.locator("#note-tutor").waitFor({ state: "visible" });
          assert(((await page.textContent("#note-tutor-h")) ?? "") === "Agent", "the Explain side is headed " + (await page.textContent("#note-tutor-h")));
          await page.click("#tutor-mode-do");
          await page.locator("#agent-sheet").waitFor({ state: "visible" });
          assert(((await page.textContent("#agent-h")) ?? "") === "Agent", "the Do side is headed " + (await page.textContent("#agent-h")));
          // Three turns, so the conversation is longer than the sheet: the last reply has a formula and a full stop.
          for (const [i, ask] of ["make it nicer", "tidy this", "tidy this"].entries()) {
            await page.fill("#agent-q", ask);
            await page.click("#agent-send");
            // A reply is drawn when its cost line is.
            await eventually("the reply to " + ask, async () => (await page.locator("#agent-thread .agent-cost").count()) === i + 1, 10000);
          }
          await eventually("the history button", async () => page.locator("#agent-history-open").isVisible());
          // Every control of the sheet is in reach: inside the window, however small the sheet.
          const out = await page.locator("#agent-sheet").evaluate((s) =>
            [...s.querySelectorAll<HTMLElement>("button, textarea, select, a[href]")]
              .filter((b) => b.offsetParent !== null && !b.closest("#agent-thread"))
              .map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent ?? "", r: b.getBoundingClientRect() }))
              .filter((b) => b.r.bottom > innerHeight + 0.5 || b.r.top < -0.5 || b.r.right > innerWidth + 0.5)
              .map((b) => b.name.trim() + " at " + Math.round(b.r.top) + ".." + Math.round(b.r.bottom)),
          );
          assert(out.length === 0, "out of the window: " + out.join("; "));
          // The full stop after $A$: no gap wider than a hair between the formula's glyph and the stop.
          const gap = await page.locator("#agent-thread .msg.tutor").last().evaluate((li) => {
            const nobr = [...li.querySelectorAll<HTMLElement>(".nobr")].find((n) => (n.textContent ?? "").endsWith("."));
            if (nobr === undefined) return null;
            const glyph = nobr.querySelector("svg text, svg path");
            const dot = nobr.lastChild!;
            const r = document.createRange();
            r.selectNodeContents(dot);
            const g = glyph!.getBoundingClientRect();
            const svg = nobr.querySelector("svg")!;
            const t = svg.querySelector("text");
            // The glyph's ink, as the canvas measures it in the same font: its right edge, not its advance.
            const c = document.createElement("canvas").getContext("2d")!;
            c.font = t?.style.font ?? "";
            const ink = t === null ? null : c.measureText(t.textContent ?? "");
            const svgBox = svg.getBoundingClientRect();
            const scale = svgBox.width / Number(svg.getAttribute("width"));
            const inkRight = t === null || ink === null ? g.right : svgBox.left + (Number(t.getAttribute("x")) + ink.actualBoundingBoxRight) * scale;
            return { gap: r.getBoundingClientRect().left - inkRight, advanceGap: r.getBoundingClientRect().left - g.right, svgRight: svgBox.right, inkRight, dotLeft: r.getBoundingClientRect().left, width: svg.getAttribute("width"), x: t?.getAttribute("x"), font: t?.style.font };
          });
          await still(page);
          await page.screenshot({ path: join(shots, "ro-agent-" + size + "-" + theme + "-thread.png") });
          assert(gap !== null, "no formula with its full stop in the last reply: " + ((await page.locator("#agent-thread .msg.tutor").last().textContent()) ?? ""));
          assert(gap.gap <= 2, "a space before the full stop after the formula: " + JSON.stringify(gap));
          // The last reply ends inside the sheet's thread, not cut mid-line.
          const cut = await page.evaluate(() => {
            const t = document.querySelector<HTMLElement>("#agent-thread")!;
            const last = [...t.querySelectorAll<HTMLElement>(".msg.tutor")].at(-1)!;
            return { thread: t.getBoundingClientRect().height, lastBottom: last.getBoundingClientRect().bottom, threadBottom: t.getBoundingClientRect().bottom };
          });
          assert(cut.thread >= 96, "the thread is squeezed to " + cut.thread + " px");
          assert(cut.lastBottom <= cut.threadBottom + 1, "the last reply is cut: " + JSON.stringify(cut));
          // History: a view in the conversation's place, with Back; Escape goes back too.
          await page.click("#agent-history-open");
          await page.locator("#agent-history").waitFor({ state: "visible" });
          assert(!(await page.locator("#agent-thread").isVisible()) && !(await page.locator("#agent-form").isVisible()), "the conversation shows beside History");
          assert((await page.evaluate(() => document.activeElement?.id)) === "agent-history-back", "the focus is not on Back");
          assert((await page.getAttribute("#agent-history-open", "aria-expanded")) === "true", "History does not say it is open");
          const rows = await page.locator("#agent-history li > span").allTextContents();
          assert(rows.length >= 1, "History is empty");
          await still(page);
          await page.screenshot({ path: join(shots, "ro-agent-" + size + "-" + theme + "-history.png") });
          await page.keyboard.press("Escape");
          await page.locator("#agent-thread").waitFor({ state: "visible" });
          assert((await page.locator("#agent-sheet").isVisible()), "Escape in History closed the sheet");
          assert((await page.evaluate(() => document.activeElement?.id)) === "agent-history-open", "the focus did not come back to History");
          await page.click("#agent-history-open");
          await page.click("#agent-history-back");
          await page.locator("#agent-thread").waitFor({ state: "visible" });
          noErrors(watch, "agent " + size + " " + theme);
          await ctx.close();
        });
      }
    }
  } finally {
    running.stop();
    await rm(data, { recursive: true, force: true });
  }

  // ---- Settings › Models, a row opened: words clear of the focus ring, labels in line ----
  const models2 = await startModelsServer();
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("models row (" + size + ", " + theme + "): opened, its words keep clear of the focus ring and line up with the summary", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: theme, hasTouch: true, deviceScaleFactor: 2 });
          const page = await ctx.newPage();
          await page.goto(models2.base + "/settings.html");
          await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8, 10000);
          const summary = page.locator("#m-read-d > summary");
          await summary.focus();
          await page.keyboard.press("Enter");
          await page.locator("#m-read-model").waitFor({ state: "visible" });
          const m = await page.evaluate(() => {
            const s = document.querySelector<HTMLElement>("#m-read-d > summary")!;
            const t = s.querySelector<HTMLElement>(".t b")!;
            const cs = getComputedStyle(s);
            const ring = parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset);
            const sb = s.getBoundingClientRect();
            const tb = t.getBoundingClientRect();
            // The label's words, not its box: a legend's own padding moves its words in.
            const words = document.createRange();
            words.selectNodeContents(document.querySelector<HTMLElement>("#m-read-d .body legend, #m-read-d .body .more-h")!);
            const label = words.getBoundingClientRect();
            const select = document.querySelector<HTMLElement>("#m-read-model")!.getBoundingClientRect();
            return { inset: tb.left - sb.left, ring, labelLeft: label.left, textLeft: tb.left, selectLeft: select.left, summaryLeft: sb.left };
          });
          await page.locator("#m-read-d").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "ro-models-" + size + "-" + theme + "-open-focus.png") });
          assert(m.inset >= m.ring + 4, "the summary's words touch its focus ring: " + JSON.stringify(m));
          assert(Math.abs(m.labelLeft - m.textLeft) <= 1, "the opened row's label is not in line with the summary's words: " + JSON.stringify(m));
          await ctx.close();
        });
      }
    }
  } finally {
    await models2.stop();
  }

  // ---- Projects: a late delete answer leaves the menu opened since alone ----
  await suite.step("projects: a delete answered late (a slow link) does not close the menu opened again since", async () => {
    const ctx = await browser.newContext({ viewport: IPAD, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const a = await ensureProject(page, base, "Slow A");
    const b = await ensureProject(page, base, "Slow B");
    await page.goto(base + "/?page=ro-slow");
    await page.locator("#ink").waitFor();
    await openMenu(page);
    await page.locator("#project-chip").waitFor({ state: "visible" });
    await page.click("#project-chip");
    await page.locator("#projects").waitFor({ state: "visible" });
    // The delete's answer is held until the menu has been closed and opened again.
    let release: (() => Promise<void>) | null = null;
    let heldNow: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (heldNow = resolve));
    await page.route("**/api/projects/entry", async (route: Route) => {
      release = () => route.continue();
      heldNow();
    });
    await page.click('[data-act="project-options"][data-for="' + a + '"]');
    await page.click("#project-acts-" + a + ' [data-act="project-delete"]');
    await held;
    await closeMenu(page);
    await openMenu(page);
    if ((await page.getAttribute("#project-chip", "aria-expanded")) !== "true") await page.click("#project-chip");
    await page.click('[data-act="project-options"][data-for="' + b + '"]');
    await page.locator("#project-acts-" + b).waitFor({ state: "visible" });
    const focusBefore = await page.evaluate(() => document.activeElement?.getAttribute("data-for") ?? document.activeElement?.id ?? "");
    await release!();
    await page.unroute("**/api/projects/entry");
    // The late answer: the project is gone from the list and Undo is offered, but the menu opened since stays.
    await eventually("the delete answered", async () => (await page.locator('[data-act="project-options"][data-for="' + a + '"]').count()) === 0, 10000);
    await page.locator('[data-act="undo-project-delete"]').waitFor({ state: "attached" });
    assert(await page.locator(PANEL).isVisible(), "the late answer closed the menu opened since");
    assert(await page.locator("#project-acts-" + b).isVisible(), "the late answer closed the other project's options");
    const focusAfter = await page.evaluate(() => document.activeElement?.getAttribute("data-for") ?? document.activeElement?.id ?? "");
    assert(focusAfter === focusBefore, "the late answer took the focus: " + focusBefore + " -> " + focusAfter);
    await page.screenshot({ path: join(shots, "ro-projects-late-delete.png") });
    noErrors(watch, "late delete");
    await ctx.close();
  });
}

/** Run alone: bun tests/browser/src/ro-fixes.ts [--shots <folder>] */
if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await mkdtemp(join(tmpdir(), "lara-ro-fixes-shots-"));
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Runner();
  try {
    await roFixesSteps(suite, browser, server.base, shots);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
