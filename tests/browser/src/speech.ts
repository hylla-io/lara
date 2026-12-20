/**
 * Speech to text, at iPad (1180x820) and phone (390x844) sizes, light and dark, on its own lara-server in this process.
 * The microphone is a fake put in before the page's scripts (navigator.mediaDevices.getUserMedia and MediaRecorder,
 * recording a few bytes of audio/mp4 as Safari does); the outside world is a fake OpenRouter on the server's fetch:
 * its listener hears "the koshy schwarz inequality", and its chat model fixes it to "Cauchy–Schwarz" only when the
 * page's terms reached it. No model, network or microphone is used.
 *
 * - The tutor beside a page: speak into its box; the words appear fixed from the page's converted text, with the cost.
 * - A text box on the canvas: ≡ › More › Dictate here drops one at the middle of the view, listening; the words land
 *   in it and are kept.
 * - Cancel: Escape while listening stops, and nothing is sent.
 * - No microphone here: the calm line, and Apple dictation's hint.
 * - Settings › Speech shows each choice with its price, the hour's estimate, today's spend and this device's facts.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import type { Model } from "../../../packages/uttag/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { openMenu, openMore, PANEL } from "./notebook.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const PAGE_TEXT = "The Cauchy–Schwarz inequality bounds an inner product by the product of the norms. Augustin-Louis Cauchy proved it for sums; Hermann Schwarz for integrals.";
const HEARD = "the koshy schwarz inequality";
const FIXED = "the Cauchy–Schwarz inequality";

/** The fake microphone, as page script: a stream with one track and a recorder of a few bytes of audio/mp4. */
export const FAKE_MIC = "(() => {\n" +
  "  const bytes = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 77, 52, 65, 32, 0, 0, 0, 0]);\n" +
  "  class FakeRecorder {\n" +
  "    constructor(stream, options) { this.mimeType = (options && options.mimeType) || 'audio/mp4'; this.state = 'inactive'; this.ondataavailable = null; this.onstop = null; this.onerror = null; }\n" +
  "    static isTypeSupported(t) { return t === 'audio/mp4'; }\n" +
  "    start() { this.state = 'recording'; window.__micOn = (window.__micOn || 0) + 1; }\n" +
  "    stop() { this.state = 'inactive'; const data = new Blob([bytes], { type: 'audio/mp4' }); setTimeout(() => { if (this.ondataavailable) this.ondataavailable({ data }); if (this.onstop) this.onstop(); }, 0); }\n" +
  "  }\n" +
  "  window.MediaRecorder = FakeRecorder;\n" +
  "  const stream = { getTracks: () => [{ stop() { window.__micOff = (window.__micOff || 0) + 1; } }] };\n" +
  "  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: async () => stream } });\n" +
  "})();";

/** No microphone API at all, as in a web view whose custom scheme is not a secure context. */
export const NO_MIC = "Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });";

interface Outside {
  readonly path: string;
  readonly body: Record<string, unknown>;
}

async function speechServer() {
  const data = await mkdtemp(join(tmpdir(), "lara-speech-browser-"));
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const outside: Outside[] = [];
  // The fake OpenRouter: the listener hears the name wrong; the chat model spells it as the page does, when told the page's terms.
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname;
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    outside.push({ path, body });
    if (path.endsWith("/audio/transcriptions")) return Response.json({ text: HEARD, usage: { seconds: 2, cost: 0.000015, input_tokens: 0, output_tokens: 6, total_tokens: 6 } });
    if (path.endsWith("/chat/completions")) {
      const messages = (body.messages ?? []) as { role: string; content: unknown }[];
      const textOf = (c: unknown): string => (typeof c === "string" ? c : Array.isArray(c) ? c.map((p) => (typeof p === "object" && p !== null && typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : "")).join("") : "");
      const user = messages.map((m) => textOf(m.content)).join("\n");
      const raw = /<<<\n([\s\S]*)\n>>>/.exec(user)?.[1] ?? "";
      const told = /Page terms: .*Cauchy/.test(user);
      const answer = told ? { text: raw.replace("koshy schwarz", "Cauchy–Schwarz"), changes: [{ from: "koshy schwarz", to: "Cauchy–Schwarz", why: "the page's name" }] } : { text: raw, changes: [] };
      return Response.json({ model: "deepseek/deepseek-v4.1-flash", choices: [{ message: { role: "assistant", content: JSON.stringify(answer) } }], usage: { prompt_tokens: 420, completion_tokens: 30, total_tokens: 450, cost: 0.00002 } });
    }
    return new Response("{}", { status: 404 });
  }) as unknown as typeof globalThis.fetch;
  const tutor: Model = {
    id: "fake-tutor",
    async complete() {
      const json = { blocks: [{ kind: "text", text: "Yes: it bounds the inner product." }] };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake-tutor" };
    },
  };
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    // A made-up key name's value: the fake upstream never checks it, and nothing reaches a network.
    env: (name) => (name === "OPENROUTER_API_KEY" ? "test-key-not-real" : undefined),
    fetch,
    tutorModel: tutor,
    speechHarness: false,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    outside,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

async function seedPage(page: Page, base: string, pg: string): Promise<void> {
  const id = "sec-" + pg;
  await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 60, y: 140, w: 320, h: 120 }, strokeIds: ["ink-" + id] } } });
  await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: PAGE_TEXT } } });
}

async function open(page: Page, base: string, path: string): Promise<void> {
  await page.goto(base + path);
  await page.waitForLoadState("networkidle");
}

/** Taps the mic and waits until it listens and its clock has passed a second (a tap shorter than half a second is a slip). */
async function talk(page: Page, scope: string): Promise<void> {
  await page.click(scope + ' [data-speech="mic"]');
  await page.locator(scope + ' [data-speech="line"][data-phase="listening"]').waitFor();
  await eventually("a second of listening", async () => ((await page.textContent(scope + ' [data-speech="line"] .t')) ?? "").startsWith("Listening 0:01"));
}

const lineOf = async (page: Page, scope: string): Promise<string> => (await page.textContent(scope + ' [data-speech="line"] .t')) ?? "";
const sideways = async (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

export async function speechSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await speechServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        const ctx: BrowserContext = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
        await ctx.addInitScript(FAKE_MIC);
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const tag = name + " " + scheme;
        const pg = "speech-" + name + "-" + scheme;

        await suite.step("speech (" + tag + "): speak to the tutor beside a page; the words come fixed from the page's text, with the cost", async () => {
          await seedPage(page, base, pg);
          await open(page, base, "/?page=" + pg);
          await openMenu(page);
          await page.click("#agent-open");
          await page.locator("#note-form").waitFor({ state: "visible" });
          const mic = page.locator('#note-form [data-speech="mic"]');
          assert((await mic.getAttribute("aria-label")) === "Start talking", "the mic's name: " + (await mic.getAttribute("aria-label")));
          const box = await mic.boundingBox();
          assert(box !== null && box.width >= 44 && box.height >= 44, "the mic is under 44 points: " + JSON.stringify(box));
          assert(!(await page.locator('#note-tutor [data-speech="line"]').isVisible()), "the speech line shows at rest");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-tutor-rest.png") });
          const before = server.outside.length;
          await talk(page, "#note-tutor");
          assert((await mic.getAttribute("aria-pressed")) === "true", "the mic is not pressed while listening");
          const said = await lineOf(page, "#note-tutor");
          assert(said === "Listening 0:01 of 2:00.", "the first turn's line: " + said);
          // One or two lines: the time, then where the voice goes and about what it costs; the whole line on a tap.
          const where = page.locator('#note-tutor [data-speech="where"]');
          assert(((await where.textContent()) ?? "") === "to Together · about $0.0009 + fixing", "the short where-and-cost: " + (await where.textContent()));
          const lineBox = await page.locator('#note-tutor [data-speech="line"]').boundingBox();
          const lineHeight = await page.locator('#note-tutor [data-speech="line"] .t').evaluate((e) => parseFloat(getComputedStyle(e).lineHeight));
          assert(lineBox !== null && lineBox.height <= 2 * 44 + 8, "the listening line is more than two lines tall: " + JSON.stringify(lineBox) + " line " + lineHeight);
          assert(!(await page.locator('#note-tutor [data-speech="more"]').isVisible()), "the whole line shows before a tap");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-tutor-listening.png") });
          await where.click();
          await page.locator('#note-tutor [data-speech="more"]').waitFor({ state: "visible" });
          const more = (await page.textContent('#note-tutor [data-speech="more"]')) ?? "";
          assert(more === "Your voice and this page's names go to Together, through OpenRouter; the words and the names go to DeepSeek V4.1 Flash. About $0.0009 for 2 minutes, plus fixing.", "the whole line: " + more);
          assert((await where.getAttribute("aria-expanded")) === "true", "the tap does not say it is open");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-tutor-listening-details.png") });
          await mic.click();
          await eventually("the fixed words in the box", async () => (await page.inputValue("#note-q")) === FIXED);
          await eventually("the cost line", async () => /^Done\. 1 fix\. Cost: \$0\.000035\.$/.test(await lineOf(page, "#note-tutor")));
          const sent = server.outside.slice(before);
          assert(sent.length === 2, "calls outside: " + sent.map((s) => s.path).join(", "));
          const listen = sent[0]!.body;
          assert(JSON.stringify(listen.provider) === JSON.stringify({ only: ["together"], allow_fallbacks: false }), "the listener's routing: " + JSON.stringify(listen.provider));
          assert(String(listen.prompt).includes("Cauchy–Schwarz"), "the page's terms did not reach the listener: " + String(listen.prompt));
          assert(JSON.stringify(sent[1]!.body.provider) === JSON.stringify({ order: ["wafer", "sail-research", "together"], only: ["wafer", "sail-research", "together"], allow_fallbacks: false }), "the fixer's routing");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-tutor-done.png") });
          assert((await sideways(page)) === 0, "the page scrolls sideways");
          // The question asks as typed.
          await page.click("#note-ask");
          await page.locator("#note-tutor .msg.tutor .body:not(.thinking)").first().waitFor();
          await page.keyboard.press("Escape");
          noErrors(watch, "tutor " + tag);
        });

        await suite.step("speech (" + tag + "): Dictate here drops a text box at the middle of the view, listening; the words land in it and are kept", async () => {
          await open(page, base, "/?page=" + pg);
          await openMore(page);
          const item = page.locator(PANEL + " #dictate-here");
          await item.waitFor({ state: "visible" });
          await item.click();
          await page.locator("#new-text").waitFor({ state: "visible" });
          await page.locator('.new-text [data-speech="line"][data-phase="listening"]').waitFor();
          await eventually("a second of listening", async () => (await lineOf(page, ".new-text")).startsWith("Listening 0:01"));
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-textbox-listening.png") });
          await page.click('.new-text [data-speech="mic"]');
          await eventually("the words in the text box", async () => (await page.inputValue("#new-text")) === FIXED);
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-speech-textbox-done.png") });
          await page.click('.new-text button[type="submit"]');
          await eventually("the text block kept", async () => {
            const c = (await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: { result?: { kind: string; text?: string } }[] };
            return c.regions.some((r) => r.result?.kind === "text" && r.result.text === FIXED);
          });
          noErrors(watch, "text box " + tag);
        });

        if (scheme === "light") {
          await suite.step("speech (" + tag + "): Escape while listening stops; nothing is sent", async () => {
            await open(page, base, "/tutor.html");
            await page.locator("#ask-form").waitFor({ state: "visible" });
            const before = server.outside.length;
            await talk(page, "#ask-form");
            await page.keyboard.press("Escape");
            await eventually("stopped", async () => (await lineOf(page, "#ask-form")) === "Stopped. Nothing was sent.");
            assert((await page.getAttribute('#ask-form [data-speech="mic"]', "aria-label")) === "Start talking", "the mic did not come back");
            assert(await page.evaluate(() => (window as { __micOff?: number }).__micOff === (window as { __micOn?: number }).__micOn), "the microphone was not let go");
            assert(server.outside.length === before, "something was sent after Escape");
            assert((await page.inputValue("#q")) === "", "words landed after Escape");
            noErrors(watch, "cancel " + tag);
          });
        }
        await ctx.close();
      }

      await suite.step("speech (" + name + "): no microphone here: the calm line, and Apple dictation's hint", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        await ctx.addInitScript(NO_MIC);
        const page = await ctx.newPage();
        const watch = watchPage(page);
        const pg = "speech-nomic-" + name;
        await seedPage(page, base, pg);
        await open(page, base, "/?page=" + pg);
        await openMenu(page);
        await page.click("#agent-open");
        await page.locator("#note-form").waitFor({ state: "visible" });
        const before = server.outside.length;
        await page.click('#note-form [data-speech="mic"]');
        await eventually("the calm line", async () => (await lineOf(page, "#note-tutor")).startsWith("The microphone is not available here yet. Tap the microphone key on the keyboard and speak."));
        assert(await page.evaluate(() => document.activeElement?.id === "note-q"), "the box is not focused for the keyboard's dictation");
        assert((await page.getAttribute('#note-form [data-speech="mic"]', "aria-label")) === "Stop dictating", "the mic's name while dictating");
        await page.screenshot({ path: join(shots, name + "-speech-no-mic.png") });
        // The keyboard's dictation types; leaving the box sends only that part to the fixer, and it comes back fixed.
        await page.fill("#note-q", "Is " + HEARD);
        await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
        await eventually("the dictated words fixed", async () => (await page.inputValue("#note-q")) === "Is " + FIXED);
        assert(server.outside.slice(before).every((o) => o.path.endsWith("/chat/completions")), "a recording was sent without a microphone");
        noErrors(watch, "no microphone " + name);
        await ctx.close();
      });

      for (const scheme of ["light", "dark"] as const) {
        await suite.step("speech (" + name + " " + scheme + "): Settings › Speech shows each choice with its price", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, hasTouch: true, deviceScaleFactor: 2 });
          await ctx.addInitScript(FAKE_MIC);
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await open(page, base, "/settings.html");
          await page.locator("#speech-listeners").waitFor();
          const listeners = await page.locator("#speech-listeners li").allInnerTexts();
          assert(listeners[0]!.startsWith("Apple dictation"), "Apple dictation is not first: " + listeners[0]);
          assert(listeners.some((l) => l.includes("Whisper large v3") && l.includes("$0.00045 a minute") && l.includes("on Together, through OpenRouter")), "Whisper's price: " + listeners.join(" | "));
          assert(listeners.some((l) => l.includes("GPT Transcribe") && l.includes("$0.0045 a minute")), "OpenAI's price");
          assert(await page.isChecked("#speech-listener-whisper-large-v3-openrouter"), "the owner's listener is not chosen");
          const fixers = await page.locator("#speech-fixers li").allInnerTexts();
          assert(fixers.some((f) => f.includes("DeepSeek V4.1 Flash") && f.includes("on Wafer, then Sail Research, then Together")), "the fixer: " + fixers.join(" | "));
          assert(fixers.some((f) => f.includes("Claude Code on the Mac") && f.includes("subscription")), "Claude Code's row");
          assert(((await page.textContent("#speech-hour")) ?? "").startsWith("About $0.027 for an hour of talking"), "the hour: " + (await page.textContent("#speech-hour")));
          assert(((await page.textContent("#speech-today")) ?? "").startsWith("Today: $"), "today's spend: " + (await page.textContent("#speech-today")));
          assert((await page.getAttribute("#speech-ctx", "aria-checked")) === "true", "Use the page for spelling is off");
          await page.locator("#speech-sect").scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-settings-speech.png") });
          await page.click("#speech-more > summary");
          assert(((await page.textContent("#speech-device")) ?? "").startsWith("About this device: secure context yes; navigator.mediaDevices is object"), "this device: " + (await page.textContent("#speech-device")));
          await page.locator("#speech-more").scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-settings-speech-more.png") });
          if (scheme === "light" && name === "ipad") {
            // A choice is kept on the Mac, said in one line, and Apple dictation needs nothing.
            await page.click('label[for="speech-listener-apple-dictation"]');
            await eventually("kept", async () => ((await page.textContent("#speech-said")) ?? "") === "Apple dictation listens from now on.");
            await page.locator("#speech-listener-apple-dictation:checked").waitFor();
            await page.click('label[for="speech-listener-whisper-large-v3-openrouter"]');
            await eventually("kept again", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Whisper large v3"));
            // The arrow keys walk the list: each one is kept, and the focus stays on the list while it is drawn again.
            await page.focus("#speech-listener-whisper-large-v3-openrouter");
            await page.keyboard.press("ArrowDown");
            await page.locator("#speech-listener-parakeet-openrouter:checked").waitFor();
            await eventually("kept by the arrow key", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Parakeet"));
            assert((await page.evaluate(() => document.activeElement?.id)) === "speech-listener-parakeet-openrouter", "the focus left the list: " + (await page.evaluate(() => document.activeElement?.id)));
            await page.keyboard.press("ArrowUp");
            await eventually("back by the arrow key", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Whisper large v3"));
            assert((await page.evaluate(() => document.activeElement?.id)) === "speech-listener-whisper-large-v3-openrouter", "the focus left the list on the way back");
            // From the last one the arrow goes round to the first, as the radio pattern says (WebKit alone stops at the end).
            await page.focus("#speech-listener-gpt-transcribe-openai");
            await page.keyboard.press("ArrowDown");
            await eventually("round to the first", async () => ((await page.textContent("#speech-said")) ?? "") === "Apple dictation listens from now on.");
            assert((await page.evaluate(() => document.activeElement?.id)) === "speech-listener-apple-dictation", "the arrow did not go round to Apple dictation");
            await page.keyboard.press("ArrowDown");
            await eventually("back to the owner's listener", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Whisper large v3"));
            // A change inside More keeps More open.
            await page.selectOption("#speech-lang", "en");
            await eventually("the language kept", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("The listener expects"));
            assert(await page.evaluate(() => (document.getElementById("speech-more") as HTMLDetailsElement).open), "More closed after a change inside it");
            await page.selectOption("#speech-lang", "");
            await eventually("the language found again", async () => ((await page.textContent("#speech-said")) ?? "") === "The listener finds the language itself.");
            // Only on this device: the last change stays here, and the Mac (every other device) goes back to the one before.
            await page.click('label[for="speech-listener-apple-dictation"]');
            await eventually("kept for all", async () => ((await page.textContent("#speech-said")) ?? "") === "Apple dictation listens from now on.");
            await page.locator("#speech-offer", { hasText: "Only on this device" }).click();
            await eventually("kept here only", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Kept on this device only."));
            const macNow = (await (await page.request.get(base + "/api/speech")).json()) as { settings: { listener: string } };
            assert(macNow.settings.listener === "whisper-large-v3@openrouter", "the Mac's listener did not go back: " + macNow.settings.listener);
            assert(await page.isChecked("#speech-listener-apple-dictation"), "this device does not show its own listener");
            await page.locator("#speech-offer", { hasText: "Use everywhere" }).waitFor();
            await page.screenshot({ path: join(shots, name + "-" + scheme + "-settings-speech-this-device.png") });
            await page.click("#speech-offer");
            await eventually("shared again", async () => ((await page.textContent("#speech-said")) ?? "") === "Saved for all your devices.");
            const shared = (await (await page.request.get(base + "/api/speech")).json()) as { settings: { listener: string } };
            assert(shared.settings.listener === "apple-dictation", "Use everywhere did not share it: " + shared.settings.listener);
            await page.click('label[for="speech-listener-whisper-large-v3-openrouter"]');
            await eventually("the owner's again", async () => ((await page.textContent("#speech-said")) ?? "").startsWith("Whisper large v3"));
          }
          assert((await sideways(page)) === 0, "Settings scrolls sideways");
          noErrors(watch, "settings " + name + " " + scheme);
          await ctx.close();
        });
      }
    }
  } finally {
    await server.stop();
  }
}
