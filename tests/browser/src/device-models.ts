/**
 * Device models: inside Zephium with the Mac off, a fake window.appletHost with connections
 * (crates/zephium-applet/src/BRIDGE.md) put in before the page's scripts. Its request fails with
 * Zephium's words, as when the Mac is off; its connections reach a fake OpenAI-compatible endpoint
 * on the test's side, which answers by the schema asked for. A streamed answer reaches the page as
 * applet-stream events after the call settles, cut at awkward places (inside a line, between "\r"
 * and "\n"), as the host may cut it. Nothing reaches a network.
 *
 * Steps, at iPad (1180x820) and phone (390x844): a marked section converted on the device, with its
 * result shown and the host's log holding the reader's canvas.region.state entry; the tutor's answer
 * streamed; with no connection, the one calm line; the Settings section.
 */
import { rawIn } from "./settings-look.ts";
import type { Browser, Page } from "playwright";
import { join } from "node:path";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { chooseTool, draw, openCard } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const UNREACHABLE = "the applet's server cannot be reached; check that Tailscale is on";
const NO_CONNECTION_LINE = "To read handwriting with the Mac off, add a connection in ro under Settings › Applets.";
/** Zephium's fixed words over a daily cap (BRIDGE.md), and the same sentence as the person reads it. */
const OVER_CAP = "connections.request: this connection has made its requests for today; the cap resets at midnight, this device's time";
const OVER_CAP_SHOWN = "This connection has made its requests for today; the cap resets at midnight, this device's time.";
const PASSED = ["content-type", "accept", "openai-organization", "openai-project", "openai-beta", "http-referer", "x-title"];
const IPAD = { width: 1180, height: 820 };
const PHONE = { width: 390, height: 844 };

interface HostEntry { order: number; id: string; device: string; seq: number; time: number; kind: string; payload: unknown; mine: boolean; sent: boolean }
interface Outside { path: string; headers: Record<string, string>; body: Record<string, unknown>; stream: boolean }

/** The host's side: what Zephium keeps on disk, here in the test, and what reached the outside. */
class HostState {
  entries: HostEntry[] = [];
  kv = new Map<string, string>();
  blobs = new Map<string, string>();
  connections: { name: string; host: string }[] = [{ name: "openrouter", host: "openrouter.ai" }];
  outside: Outside[] = [];
  /** Zephium's own count for a connection (connections.usage). */
  usage = { tokensToday: 0, requestsToday: 0, tokenCap: 2000000, requestCap: 2000 };
  /** Set: connections.request rejects with these words, as over a daily cap, and sends nothing. */
  refusal: string | null = null;
  /** Set: the Mac answers GET /api/models with this, badly; every other request still finds the Mac off. */
  macModels: { status: number; body: string } | null = null;
  status() {
    return { name: "lara", server: "https://mac.tail1.ts.net", pendingEntries: this.entries.filter((e) => e.mine && !e.sent).length, refusedEntries: 0, pendingBlobs: 0, lastSync: null, lastError: UNREACHABLE, cursor: "", syncing: false };
  }
}

const tutorBlock = (kind: string, text: string) => ({ kind, text, latex: null, display: null, conceptId: null, source: null, chapter: null, section: null, level: null, question: null, answer: null, note: null });
const READ_TEXT = "the slope is rise over run";
const TUTOR_TEXT = "A slope tells how fast a line climbs: rise over run. Your course is on the Mac, so I cannot point to its section now.";

/** Cuts at 1, 2, 3, 5, 8, 13 characters in turn: inside "data:", inside JSON, between "\r" and "\n". */
function awkward(text: string): string[] {
  const steps = [1, 2, 3, 5, 8, 13];
  const out: string[] = [];
  for (let at = 0, i = 0; at < text.length; i++) {
    const end = Math.min(text.length, at + steps[i % steps.length]!);
    out.push(text.slice(at, end));
    at = end;
  }
  return out;
}

/** The fake endpoint: a reading, a tutor reply or an explainer, by the schema's name; streamed as server-sent events when asked. */
function answer(body: Record<string, unknown>): { status: number; text: string } {
  const name = (body.response_format as { json_schema?: { name?: string } } | undefined)?.json_schema?.name;
  const content = JSON.stringify(
    name === "region"
      ? { kind: "text", text: READ_TEXT, latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] }
      : { blocks: [tutorBlock("text", TUTOR_TEXT)] },
  );
  const usage = { prompt_tokens: 900, completion_tokens: 60, total_tokens: 960 };
  if (body.stream !== true) return { status: 200, text: JSON.stringify({ model: "qwen/qwen3.8-27b", choices: [{ message: { role: "assistant", content } }], usage }) };
  const chunks = (content.match(/[\s\S]{1,7}/g) ?? []).map((c, i) => ({ ...(i === 0 ? { model: "qwen/qwen3.8-27b" } : {}), choices: [{ delta: { content: c } }] }));
  return { status: 200, text: ": OPENROUTER PROCESSING\r\n\r\n" + [...chunks, { choices: [], usage }].map((c) => "data: " + JSON.stringify(c) + "\r\n\r\n").join("") + "data: [DONE]\r\n\r\n" };
}

/** The fake host as page script; every member is one call to the test's side, except the stream's events, which the page side fires. */
const HOST_SCRIPT = `(() => {
  const call = (op, args) => window.__laraHost(op, args).then((r) => { if (r && r.error) throw new Error(r.error); return r ? r.value : undefined; });
  const b64 = (bytes) => { let s = ""; for (const b of bytes) s += String.fromCharCode(b); return btoa(s); };
  const unb64 = (t) => Uint8Array.from(atob(t), (c) => c.charCodeAt(0));
  const streams = new Map();
  let next = 1;
  window.__streamParts = 0;
  window.appletHost = Object.freeze({
    name: "zephium", version: 1,
    pencil: { model: "unknown", hover: false, squeeze: false, roll: false, haptics: false },
    pencilStream() {}, pencilFeedback() {}, inkSurface() {},
    request: (r) => call("request", { method: r.method, path: r.path }),
    log: Object.freeze({ append: (e) => call("append", e), since: (order, limit) => call("since", { after: order || 0, limit: limit || 200 }) }),
    blobs: Object.freeze({ put: async (d) => call("blobPut", { data: b64(d instanceof Uint8Array ? d : new Uint8Array(d)) }), get: async (hash) => { const r = await call("blobGet", { hash }); return r === null ? null : unb64(r); } }),
    kv: Object.freeze({ get: (key) => call("kvGet", { key }), set: (key, value) => call("kvSet", { key, value }), delete: (key) => call("kvDelete", { key }) }),
    sync: Object.freeze({
      status: () => call("status", {}),
      now: async () => { const s = await call("status", {}); dispatchEvent(new CustomEvent("applet-sync", { detail: Object.assign({}, s, { pulled: 0 }) })); return s; },
    }),
    connections: Object.freeze({
      list: () => call("connList", {}),
      usage: (connection) => call("connUsage", { connection }),
      cancel: async (id) => { const s = streams.get(id); if (!s || s.ended || s.cancelled) return false; s.cancelled = true; return true; },
      request: async (r) => {
        const got = await call("connRequest", { connection: r.connection, method: r.method, path: r.path, headers: r.headers || {}, body: typeof r.body === "string" ? r.body : "", stream: !!r.stream });
        if (!r.stream) return { status: got.status, headers: got.headers, body: got.text };
        const id = next++;
        const s = { cancelled: false, ended: false };
        streams.set(id, s);
        const fire = (detail) => dispatchEvent(new CustomEvent("applet-stream", { detail }));
        (async () => {
          for (const text of got.parts) {
            await new Promise((res) => setTimeout(res, 4));
            if (s.cancelled) { s.ended = true; fire({ streamId: id, done: true, error: "the stream was cancelled" }); return; }
            window.__streamParts++;
            fire({ streamId: id, text, done: false });
          }
          s.ended = true;
          fire({ streamId: id, done: true });
        })();
        return { status: got.status, headers: got.headers, streamId: id };
      },
    }),
  });
})();`;

async function hostPage(browser: Browser, state: HostState, viewport: { width: number; height: number }): Promise<{ page: Page; close: () => Promise<void>; raw: string[] }> {
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const raw: string[] = [];
  page.on("request", (r) => {
    if (new URL(r.url()).pathname.startsWith("/api/")) raw.push(r.method() + " " + r.url());
  });
  await page.exposeFunction("__laraHost", async (op: string, a: Record<string, unknown>) => {
    try {
      switch (op) {
        case "append": {
          const id = String(a.id);
          const had = state.entries.find((e) => e.id === id);
          const e = had ?? { order: state.entries.length + 1, id, device: "dGhpcy1pcy1hLWRldmljZQ", seq: state.entries.length + 1, time: Date.now(), kind: String(a.kind), payload: a.payload, mine: true, sent: false };
          if (!had) state.entries.push(e);
          return { value: { order: e.order, id: e.id, device: e.device, seq: e.seq, time: e.time } };
        }
        case "since": {
          const after = Number(a.after);
          const limit = Math.min(500, Math.max(1, Number(a.limit)));
          const all = state.entries.filter((e) => e.order > after);
          const out = all.slice(0, limit);
          return { value: { entries: out, last: out.at(-1)?.order ?? after, more: all.length > out.length } };
        }
        case "kvGet":
          return { value: state.kv.has(String(a.key)) ? JSON.parse(state.kv.get(String(a.key))!) : null };
        case "kvSet":
          state.kv.set(String(a.key), JSON.stringify(a.value));
          return { value: undefined };
        case "kvDelete":
          return { value: state.kv.delete(String(a.key)) };
        case "blobPut": {
          const bytes = Uint8Array.from(atob(String(a.data)), (c) => c.charCodeAt(0));
          const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
          state.blobs.set(hash, String(a.data));
          return { value: { hash, size: bytes.length } };
        }
        case "blobGet":
          return { value: state.blobs.get(String(a.hash)) ?? null };
        case "status":
          return { value: state.status() };
        case "request":
          if (state.macModels !== null && String(a.path).startsWith("/api/models")) return { value: { status: state.macModels.status, headers: { "content-type": "application/json" }, body: state.macModels.body } };
          // The Mac is off.
          return { error: UNREACHABLE };
        case "connList":
          return { value: state.connections };
        case "connUsage":
          return { value: { ...state.usage, resetsAt: Date.now() + 3600000 } };
        case "connRequest": {
          if (!state.connections.some((c) => c.name === a.connection)) return { error: "connections.request: no connection is named " + String(a.connection) };
          if (state.refusal !== null) return { error: state.refusal };
          const headers = a.headers as Record<string, string>;
          for (const n of Object.keys(headers)) if (!PASSED.includes(n.toLowerCase())) return { error: "connections.request: the header " + n.toLowerCase() + " is not allowed" };
          const body = JSON.parse(String(a.body)) as Record<string, unknown>;
          state.outside.push({ path: String(a.path), headers, body, stream: a.stream === true });
          state.usage = { ...state.usage, tokensToday: state.usage.tokensToday + 960, requestsToday: state.usage.requestsToday + 1 };
          const got = answer(body);
          return { value: a.stream === true ? { status: got.status, headers: { "content-type": "text/event-stream" }, parts: awkward(got.text) } : { status: got.status, headers: { "content-type": "application/json" }, text: got.text } };
        }
      }
      return { error: "bad arguments: unknown op " + op };
    } catch (e) {
      return { error: (e as Error).message };
    }
  });
  await page.addInitScript(HOST_SCRIPT);
  return { page, close: () => ctx.close(), raw };
}

const states = (s: HostState) => s.entries.filter((e) => e.kind === "canvas.region.state").map((e) => e.payload as Record<string, unknown>);

// ---- the tutor with the Mac off: how it looks (its steps are the tutor and over-cap steps below) ----------------

/** Words a person should never read: a model's id, a key's name, a lowercase service slug, a test fixture, "$0.0000". */
const RAW_WORDS = [/\b[a-z0-9.-]+\/[a-z0-9.:-]+\b/, /\b[A-Z][A-Z0-9]*_API_KEY\b/, /\bopenrouter\b/, /\bfake-/, /\$0\.0000/];
const rawWords = (text: string): string[] => RAW_WORDS.map((r) => r.exec(text)?.[0] ?? "").filter((w) => w !== "");

/** The lowest contrast of the visible text matching sel against what is behind it, and the visible filled (primary) buttons. */
async function tutorLooks(page: Page, sel: string): Promise<{ contrast: number; primaries: number }> {
  return page.evaluate((sel) => {
    const rgb = (s: string): number[] => {
      const m = /rgba?\(([^)]+)\)/.exec(s);
      const p = m === null ? [0, 0, 0, 0] : m[1]!.split(/[ ,/]+/).filter((x) => x !== "").map(Number);
      return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
    };
    const lum = (c: number[]): number => {
      const f = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * f(c[0]!) + 0.7152 * f(c[1]!) + 0.0722 * f(c[2]!);
    };
    const behind = (e: Element | null): number[] => {
      for (let x = e; x !== null; x = x.parentElement) {
        const c = rgb(getComputedStyle(x).backgroundColor);
        if (c[3]! > 0.5) return c;
      }
      return rgb(getComputedStyle(document.body).backgroundColor);
    };
    const shown = (e: Element) => e.getBoundingClientRect().width > 0 && getComputedStyle(e).visibility !== "hidden";
    let contrast = 21;
    for (const e of document.querySelectorAll(sel)) {
      if (!shown(e)) continue;
      const a = lum(rgb(getComputedStyle(e).color));
      const b = lum(behind(e));
      contrast = Math.min(contrast, (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05));
    }
    const primaries = [...document.querySelectorAll(".btn.primary")].filter(shown).length;
    return { contrast, primaries };
  }, sel);
}

/** The colours have settled (a change of light or dark eases in): no animation or transition is running. */
const settled = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

/** One line of text: the element is no taller than one line and its padding. */
async function oneLine(page: Page, sel: string): Promise<boolean> {
  return page.locator(sel).evaluate((e) => {
    const s = getComputedStyle(e);
    return e.getBoundingClientRect().height <= parseFloat(s.lineHeight) * 1.5 + parseFloat(s.paddingTop) + parseFloat(s.paddingBottom) + parseFloat(s.borderTopWidth) + parseFloat(s.borderBottomWidth);
  });
}

/** The tutor page with the Mac off, as a demanding eye checks it: one line, a plain footer, the box on the text column. */
async function checkMacOffTutor(page: Page, width: number): Promise<void> {
  const lede = (await page.textContent("#lede")) ?? "";
  assert(lede === "The Mac is off. Answers can't use your notes.", "the Mac-off line: " + lede);
  assert(await oneLine(page, "#lede"), "the Mac-off line is more than one line");
  const goes = (await page.textContent(".xr-under .goes")) ?? "";
  assert(/^Qwen 3\.8 27B answers on this device, through OpenRouter\. Up to [\d,]+ tokens a day\.$/.test(goes), "the footer: " + goes);
  const body = await page.locator("body").innerText();
  const raw = rawWords(body);
  assert(raw.length === 0, "the page shows words no one should read: " + raw.join(", "));
  assert(body.split("The Mac is off").length === 2, "the Mac-off line is said more than once");
  assert(body.split("tokens a day").length === 2, "the limit is said more than once");
  // The box's left edge on the text column (the title's), and fully on screen.
  const h1 = (await page.locator(".tutor-page h1").boundingBox())!;
  const field = (await page.locator("#ask-form .field").boundingBox())!;
  assert(Math.abs(field.x - h1.x) <= 2, "the box starts at " + field.x + ", the text column at " + h1.x);
  assert(field.x >= 0 && field.x + field.width <= width, "the box is cut off: " + JSON.stringify(field));
  const look = await tutorLooks(page, "#lede, .xr-under .goes, #thread .body");
  assert(look.contrast >= 4.5, "text contrast " + look.contrast.toFixed(2));
  assert(look.primaries === 1, "primary buttons shown: " + look.primaries);
}

export async function deviceModelSteps(suite: Suite, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport] of [["ipad", IPAD], ["phone", PHONE]] as const) {
    await suite.step(name + ": Mac off and a connection chosen: a marked section is read on the device, and the host's log holds the reader's entry", async () => {
      const state = new HostState();
      state.kv.set("lara.device.connection", JSON.stringify("openrouter"));
      const { page, close, raw } = await hostPage(browser, state, viewport);
      const watch = watchPage(page);
      const pageId = "device-" + name;
      await page.goto(base + "/?page=" + pageId);
      await page.locator("#ink").waitFor();
      for (let i = 0; i < 2; i++) await draw(page, penLine([90, 220 + i * 60], [300, 230 + i * 60]));
      await eventually("two strokes in the host's log", async () => state.entries.filter((e) => e.kind === "stroke.add").length === 2);
      await chooseTool(page, "section");
      await draw(page, penLine([60, 180], [330, 330], 16));
      await page.locator("#region-menu").waitFor();
      await page.click('#region-menu [data-want="text"]');
      await page.click('#region-menu [data-act="convert"]');
      await eventually("the reader's converted entry in the host's log", async () => states(state).some((p) => p.state === "converted"), 15_000);
      const done = states(state);
      assert(done[0]?.state === "converting" && typeof (done[0]?.image as { blob?: unknown } | undefined)?.blob === "string", "no converting entry with its picture: " + JSON.stringify(done[0]));
      const converted = done.find((p) => p.state === "converted")!;
      assert((converted.result as { kind?: string; text?: string }).text === READ_TEXT, "the result is " + JSON.stringify(converted.result));
      assert(converted.by === "reader" && converted.model === "qwen/qwen3.8-27b", "by " + String(converted.by) + ", model " + String(converted.model));
      const sent = state.outside[0]!;
      assert(sent.path === "chat/completions" && !sent.stream, "the reading went to " + sent.path);
      assert(JSON.stringify(sent.body.provider) === JSON.stringify({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false }), "provider routing " + JSON.stringify(sent.body.provider));
      assert(!Object.keys(sent.headers).some((h) => h.toLowerCase() === "authorization"), "the page sent an authorization header");
      const region = String(converted.region);
      // At rest the text shows on the canvas, in the section's plate.
      await eventually("the result shows on the page", async () => ((await page.locator('#overlay [data-plate="' + region + '"]').textContent().catch(() => "")) ?? "").includes(READ_TEXT), 8000).catch(async (e: unknown) => {
        await page.screenshot({ path: join(shots, name + "-device-convert-failed.png") });
        throw e;
      });
      await openCard(page, region);
      assert(JSON.parse(state.kv.get("lara.device.usage") ?? "{}").tokens === 960, "the tokens were not counted: " + state.kv.get("lara.device.usage"));
      await page.screenshot({ path: join(shots, name + "-device-convert.png") });
      assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
      noErrors(watch, name + " device convert");
      await close();
    });

    await suite.step(name + ": Mac off: the tutor's answer streams in on the device; one line says the Mac is off, the footer names the model plainly", async () => {
      const state = new HostState();
      state.kv.set("lara.device.connection", JSON.stringify("openrouter"));
      const { page, close, raw } = await hostPage(browser, state, viewport);
      const watch = watchPage(page);
      await page.goto(base + "/tutor.html");
      await eventually("the Mac-off line", async () => ((await page.textContent("#lede")) ?? "").includes("The Mac is off."));
      await page.fill("#q", "What is a slope?");
      await page.keyboard.press("Enter");
      await eventually("the streamed answer is shown", async () => ((await page.locator("#thread .msg.tutor .body").last().textContent()) ?? "").includes("rise over run"), 15_000);
      const parts = await page.evaluate(() => (window as unknown as { __streamParts: number }).__streamParts);
      assert(parts > 10, "the answer came in " + parts + " parts");
      const sent = state.outside[0]!;
      assert(sent.stream && sent.body.stream === true, "the tutor did not stream");
      assert(JSON.stringify(sent.body.messages).includes("Not available to you this time"), "the tutor was not told what it cannot see");
      assert(state.kv.has("lara.device.tutor"), "the conversation was not kept on the device");
      await checkMacOffTutor(page, viewport.width);
      assert(!(await page.isVisible("#mac-next")), "a next step shows while the tutor can answer");
      await page.screenshot({ path: join(shots, name + "-light-device-tutor.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await settled(page);
      await checkMacOffTutor(page, viewport.width);
      await page.screenshot({ path: join(shots, name + "-dark-device-tutor.png") });
      assert(raw.length === 0, "the page reached /api/ without the host: " + raw.join(", "));
      noErrors(watch, name + " device tutor");
      await close();
    });

    await suite.step(name + ": Mac off and over the daily cap: one plain line, the question kept; with no connection, one line and the next step", async () => {
      const state = new HostState();
      state.kv.set("lara.device.connection", JSON.stringify("openrouter"));
      state.refusal = OVER_CAP;
      const { page, close } = await hostPage(browser, state, viewport);
      const watch = watchPage(page);
      await page.goto(base + "/tutor.html");
      await eventually("the Mac-off line", async () => ((await page.textContent("#lede")) ?? "").includes("The Mac is off."));
      await page.fill("#q", "What is a slope?");
      await page.keyboard.press("Enter");
      // Zephium's sentence (OVER_CAP_SHOWN) is said in plain words, with no unit and with when to ask again.
      await eventually("the cap line is shown", async () => ((await page.textContent("#off-words").catch(() => "")) ?? "") === "Today's limit is reached. Ask again after midnight.");
      assert(OVER_CAP_SHOWN.includes("midnight"), "the host's words changed");
      assert(await page.isVisible("#off"), "the sentence is hidden");
      assert(state.outside.length === 0, "something was sent over the cap");
      assert((await page.inputValue("#q")) === "What is a slope?", "the question was lost");
      // "Show me" sits in the footer's line, or starts the next line on the footer's left edge: never floating apart.
      await page.locator("#explain").waitFor({ state: "visible" });
      const goes = (await page.locator(".xr-under .goes").boundingBox())!;
      const show = (await page.locator("#explain").boundingBox())!;
      const sameRow = show.y < goes.y + goes.height && goes.y < show.y + show.height;
      assert(sameRow || Math.abs(show.x - goes.x) <= 3, "Show me floats apart from the footer: " + JSON.stringify({ goes, show }));
      assert(show.height >= 44 && show.x + show.width <= viewport.width, "Show me is small or cut off: " + JSON.stringify(show));
      await checkMacOffTutor(page, viewport.width);
      await page.screenshot({ path: join(shots, name + "-light-device-over-cap.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await settled(page);
      await checkMacOffTutor(page, viewport.width);
      await page.screenshot({ path: join(shots, name + "-dark-device-over-cap.png") });
      await page.emulateMedia({ colorScheme: "light" });
      // No connection chosen: one line ending in what to do, and that step as the one control.
      state.kv.delete("lara.device.connection");
      await page.reload();
      await eventually("the choose line", async () => ((await page.textContent("#lede")) ?? "") === "The Mac is off. To ask from this device, choose a connection in Settings.");
      const go = page.locator("#mac-next-go");
      await go.waitFor({ state: "visible" });
      assert(((await go.textContent()) ?? "") === "Choose a connection" && (await go.getAttribute("href")) === "/settings.html", "the next step: " + (await go.textContent()));
      assert(!(await page.isVisible("#ask-form")), "the question box shows though nothing can be asked");
      // No connection at all: the line names where to add one, once, and the step is to try again.
      state.connections = [];
      await page.reload();
      await eventually("the add line", async () => /^The Mac is off\. To ask from this device, add a connection in ro's Settings\s›\sApplets\.$/.test((await page.textContent("#lede")) ?? ""));
      await go.waitFor({ state: "visible" });
      assert(((await go.textContent()) ?? "") === "Try again", "the next step: " + (await go.textContent()));
      const goBox = (await go.boundingBox())!;
      assert(goBox.height >= 44 && goBox.width >= 44, "the next step is under 44 points: " + JSON.stringify(goBox));
      const body = await page.locator("body").innerText();
      assert(body.split(/Settings\s›\sApplets/).length === 2, "the instruction is said more than once");
      assert(rawWords(body).length === 0, "the page shows words no one should read: " + rawWords(body).join(", "));
      await go.focus();
      assert(await go.evaluate((e) => e.matches(":focus-visible") || getComputedStyle(e).outlineStyle !== "none"), "the next step shows no focus");
      await page.screenshot({ path: join(shots, name + "-light-device-tutor-no-connection.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await settled(page);
      await page.screenshot({ path: join(shots, name + "-dark-device-tutor-no-connection.png") });
      await go.click();
      await eventually("asked again", async () => ((await page.textContent("#lede")) ?? "").startsWith("The Mac is off."));
      noErrors(watch, name + " device over cap");
      await close();
    });

    await suite.step(name + ": Mac off and no connection: converting says the one calm line, and nothing is sent", async () => {
      const state = new HostState();
      state.connections = [];
      const { page, close } = await hostPage(browser, state, viewport);
      const watch = watchPage(page);
      await page.goto(base + "/?page=none-" + name);
      await page.locator("#ink").waitFor();
      await draw(page, penLine([90, 240], [300, 250]));
      await chooseTool(page, "section");
      await draw(page, penLine([60, 200], [330, 300], 16));
      await page.locator("#region-menu").waitFor();
      await page.click('#region-menu [data-want="text"]');
      await page.click('#region-menu [data-act="convert"]');
      await eventually("the calm line", async () => ((await page.textContent("#message")) ?? "") === NO_CONNECTION_LINE);
      await page.screenshot({ path: join(shots, name + "-device-no-connection.png") });
      assert(state.outside.length === 0 && !states(state).some((p) => p.state === "converting"), "something was sent with no connection");
      noErrors(watch, name + " no connection");
      await close();
    });

    await suite.step(name + ": Settings: When the Mac is off, a connection chosen, the models, the count and the honest line", async () => {
      const state = new HostState();
      state.connections = [{ name: "openrouter", host: "openrouter.ai" }, { name: "work", host: "llm.example.com:8443" }];
      state.kv.set("lara.device.usage", JSON.stringify({ day: new Date().toISOString().slice(0, 10), tokens: 0 }));
      state.usage = { tokensToday: 1234, requestsToday: 7, tokenCap: 2000000, requestCap: 2000 };
      const { page, close } = await hostPage(browser, state, viewport);
      const watch = watchPage(page);
      await page.goto(base + "/settings.html");
      await page.locator("#away-sect").waitFor();
      await page.locator("#away-conns input").first().waitFor();
      await page.check("#away-conn-work");
      await eventually("the choice is kept in kv", async () => state.kv.get("lara.device.connection") === JSON.stringify("work"));
      // A known connection by its company's name; the person's own name as it is.
      assert(((await page.textContent('label[for="away-conn-openrouter"] b')) ?? "") === "OpenRouter" && ((await page.textContent('label[for="away-conn-work"] b')) ?? "") === "work", "the connections' names");
      assert(((await page.textContent("#away-said")) ?? "") === "Saved.", "the choice is echoed: " + (await page.textContent("#away-said")));
      // The Mac off is no fault: Models says so, and lists this device's models under it, each named by its job, once.
      await eventually("the Mac-off line in Models", async () => (await page.isVisible("#models-failed")) && ((await page.textContent("#models-failed")) ?? "") === "The Mac is off. These are the models this device uses.");
      await eventually("this device's models under it", async () => (await page.locator("#models-away > #away-read-d").count()) === 1 && (await page.locator("#models-away > #away-tutor-d").count()) === 1);
      const titles = [await page.textContent("#away-read-what"), await page.textContent("#away-tutor-what")];
      assert(JSON.stringify(titles) === JSON.stringify(["Reading", "Tutor and explainers"]), "the device's models are titled " + JSON.stringify(titles));
      // Each is named as a person reads it, never by its id (the id stays in the field inside).
      for (const now of ["#away-read-now", "#away-tutor-now"]) {
        const said = (await page.textContent(now)) ?? "";
        assert(said === "" || !said.includes("/"), now + " names a model by its id: " + said);
      }
      await page.locator("#models-sect").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, name + "-device-settings-models.png") });
      // The models used with the Mac off are in the reading and tutor rows of Models (or here, when Models cannot show).
      const openAway = async (d: string): Promise<void> => {
        await page.locator(d).waitFor({ state: "attached" });
        const row = page.locator("#models-list li:has(" + d + ") > details");
        if ((await row.count()) > 0 && !(await row.evaluate((x: HTMLDetailsElement) => x.open))) await row.locator("> summary").click();
        if (!(await page.locator(d).evaluate((x: HTMLDetailsElement) => x.open))) await page.click(d + " > summary");
      };
      await openAway("#away-read-d");
      assert((await page.inputValue("#away-read")) === "qwen/qwen3.8-27b", "the reading model is " + (await page.inputValue("#away-read")));
      await page.fill("#away-read", "google/gemini-3-flash");
      await page.press("#away-read", "Tab");
      await eventually("the reading model is kept in kv", async () => state.kv.get("lara.device.readModel") === JSON.stringify("google/gemini-3-flash"));
      // Named as a person reads it; the id stays in the field.
      assert(((await page.textContent("#away-read-d > summary")) ?? "").includes("Gemini 3 Flash"), "the row's summary does not say the model used with the Mac off: " + (await page.textContent("#away-read-d > summary")));
      await openAway("#away-tutor-d");
      await page.fill("#away-tutor", "not a model");
      await page.press("#away-tutor", "Tab");
      await page.locator("#away-tutor-said", { hasText: "The one before is kept." }).waitFor();
      await page.fill("#away-cap", "150,000");
      await page.press("#away-cap", "Tab");
      await eventually("the cap is kept", async () => state.kv.get("lara.device.capTokens") === "150000");
      // The limit is the field, shown with its thousands mark; the line under it says only what is used, and Saved.
      await eventually("the count is shown", async () => ((await page.textContent("#away-used")) ?? "") === "Used today: 0.");
      assert((await page.inputValue("#away-cap")) === "150,000", "the field reads " + (await page.inputValue("#away-cap")));
      assert(((await page.textContent("#away-said")) ?? "") === "Saved.", "the limit is said again: " + (await page.textContent("#away-said")));
      // ro's own limit, in one unit, said once.
      const zephium = (await page.textContent("#away-spend")) ?? "";
      assert(zephium === "ro's own limit for this connection: 1,234 of 2,000,000 tokens used today.", "ro's line is " + JSON.stringify(zephium));
      assert(((await page.textContent('label[for="away-cap"]')) ?? "").includes("Daily limit, in tokens"), "the limit's label");
      const awayText = await page.locator("#away-sect").innerText();
      assert(awayText.split("150,000").length === 1 && rawIn(awayText).length === 0, "the section repeats the limit or shows raw words: " + awayText);
      await page.locator("#away-sect").scrollIntoViewIfNeeded();
      await page.screenshot({ path: join(shots, name + "-light-device-settings.png") });
      await page.emulateMedia({ colorScheme: "dark" });
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
      await page.screenshot({ path: join(shots, name + "-dark-device-settings.png") });
      await page.emulateMedia({ colorScheme: "light" });
      // The Mac answers, but badly: that is said, and the device's models stay in reach under When the Mac is off.
      state.macModels = { status: 500, body: JSON.stringify({ error: "store", message: "the models could not be read" }) };
      await page.reload();
      await eventually("the bad answer said", async () => (await page.isVisible("#models-failed")) && ((await page.textContent("#models-failed")) ?? "") === "Lära on your Mac did not say which models it uses. Reload to try again.");
      await eventually("the device's models in When the Mac is off", async () => (await page.locator("#away-models > #away-read-d").count()) === 1 && (await page.locator("#away-models > #away-tutor-d").count()) === 1);
      state.macModels = null;
      // Settings with no connection: the calm line, and Models, with nothing true to list, is not shown.
      state.connections = [];
      await page.reload();
      await eventually("the calm line on Settings", async () => ((await page.textContent("#away-none")) ?? "").includes(NO_CONNECTION_LINE));
      await eventually("Models hidden with no model on the Mac or here", async () => page.locator("#models-sect").isHidden());
      // What failed on purpose (the Mac away) is not an error of the page.
      noErrors(watch, name + " device settings");
      await close();
    });
  }
}
