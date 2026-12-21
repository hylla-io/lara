/**
 * Settings › Models, on its own lara-server in this process with a fresh data folder, at iPad
 * (1180x820) and phone (390x844) sizes, light and dark. Nothing leaves this Mac: the server's fetch
 * answers nothing, no model is called; the ledgers hold a few made-up calls so spend shows.
 * - At rest: one closed row per job (reading, the tutor, explainers, the agent on the page, search by meaning,
 *   listening, fixing, the voice), each with its model and price once, and this month's spend when above zero.
 * - Listening and fixing show Settings › Speech's real choice, with one quiet link to change it there.
 * - Opened: the model (its name only in the list) with its price once below ("Price not known" when no price is in
 *   the repository), one plain line of what is sent where; where it runs and the provider order under one Details.
 * - A change is saved for every device (the server's GET says so); one quiet line offers "Only on
 *   this device", which puts the shared choice back, marks the row "This device", and offers "Use everywhere".
 * - "Other…" takes any OpenAI-compatible id; a provider outside Lära's list is refused by the server.
 * - Every control in the section has a name and a 44 px target; the keyboard opens a row.
 */
import { tempDir, shotsDir } from "./test-tmp.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { thinkWords } from "../../../apps/lara-delat/src/index.ts";

/** A picture once nothing moves: a row's chevron turns as it opens. */
const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const THEMES = ["light", "dark"] as const;
const JOBS = ["Reading your handwriting", "The tutor", "Making explainers", "The agent on the page", "Search by meaning", "Listening", "Fixing what was heard", "The voice of explainers"];
/** Not a key: the server only checks that one is set, and its fetch answers nothing. */
const FAKE_KEY = "browser-test-placeholder";
/** Not keys either: with them set, the routes straight to Anthropic and OpenAI are offered, and their calls go to the fake below. */
const FAKE_DIRECT_KEYS = { ANTHROPIC_API_KEY: "browser-test-anthropic-placeholder", OPENAI_API_KEY: "browser-test-openai-placeholder" };

/** One call the server sent: where, the key header it carried and its body. */
export interface AskedCall {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: Record<string, unknown>;
}

/**
 * The fake endpoint of the direct routes: each call recorded, and answered in that API's documented shape
 * (Anthropic's Messages API, OpenAI's Chat Completions), so nothing leaves this Mac. OpenRouter is not answered.
 */
function fakeDirectFetch(asked: AskedCall[]): typeof globalThis.fetch {
  return (async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith("https://api.anthropic.com/") && !url.startsWith("https://api.openai.com/")) throw new Error("no network in the browser test");
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    asked.push({ url, headers: { ...(init?.headers as Record<string, string>) }, body });
    const said = "2+2=4";
    const reply = url.startsWith("https://api.anthropic.com/")
      ? { id: "msg_fake", type: "message", role: "assistant", model: body.model, content: [{ type: "text", text: said }], stop_reason: "end_turn", usage: { input_tokens: 120, output_tokens: 6 } }
      : { model: body.model, choices: [{ message: { role: "assistant", content: said }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 6 } };
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
}

/** The models server; with direct, it also has the two fake direct keys and the fake endpoint that records their calls. */
export async function startModelsServer(options: { direct?: boolean } = {}) {
  const asked: AskedCall[] = [];
  const data = await tempDir("lara-browser-models-");
  const now = Date.now();
  const line = (o: object) => JSON.stringify(o) + "\n";
  // A few made-up calls today, so spend shows; costs as a provider reports them.
  await writeFile(join(data, "ledger.jsonl"), line({ at: now - 60_000, tag: "lara-read", model: "qwen/qwen3.8-27b", inputTokens: 900, outputTokens: 120, costUsd: 0.0002, outcome: "ok" }) + line({ at: now - 30_000, tag: "convert", model: "qwen/qwen3.8-27b", inputTokens: 900, outputTokens: 120, costUsd: 0.00031, outcome: "ok" }));
  await writeFile(join(data, "ledger-tutor.jsonl"), line({ at: now - 50_000, tag: "tutor", model: "opus", inputTokens: 2000, outputTokens: 400, costUsd: 0.041, outcome: "ok" }));
  await mkdir(join(data, "rost"), { recursive: true });
  await writeFile(join(data, "rost", "voice.json"), JSON.stringify({ voice: "openrouter:hexgrad/kokoro-82m:af_heart", speed: 1, chosenAt: new Date(now).toISOString() }));
  const env: Record<string, string> = { OPENROUTER_API_KEY: FAKE_KEY, LARA_TUTOR: "claude-code:opus", ...(options.direct === true ? FAKE_DIRECT_KEYS : {}) };
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: data,
    log: () => undefined,
    env: (name) => env[name],
    fetch:
      options.direct === true
        ? fakeDirectFetch(asked)
        : ((async () => {
            throw new Error("no network in the browser test");
          }) as unknown as typeof globalThis.fetch),
    readModel: "qwen/qwen3.8-27b",
    providers: ["wafer", "sail-research", "together"],
    embedSettings: { spec: { provider: "openrouter", model: "google/gemini-embedding-2" }, providers: ["google-vertex", "google-ai-studio"], dimensions: 1536, maxUsdPerDay: 0.5, usdPerMillionTokens: null },
    embedTransport: { id: "google/gemini-embedding-2", embed: async () => ({ vectors: [], model: "google/gemini-embedding-2", usage: { inputTokens: 0, outputTokens: 0 } }) },
  });
  const base = "http://127.0.0.1:" + running.port;
  const put = (patch: unknown) => fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ patch }) });
  return {
    base,
    asked,
    put,
    /** One job as GET /api/models says it, whole. */
    async job(name: string): Promise<{ job: string; route: string | null; model: string | null; think?: { on: boolean } }> {
      return ((await (await fetch(base + "/api/models")).json()) as { jobs: { job: string; route: string | null; model: string | null; think?: { on: boolean } }[] }).jobs.find((j) => j.job === name)!;
    },
    async models(): Promise<{ job: string; model: string | null; providers?: string[]; saved: boolean }[]> {
      return ((await (await fetch(base + "/api/models")).json()) as { jobs: { job: string; model: string | null; providers?: string[]; saved: boolean }[] }).jobs;
    },
    async reset() {
      const r = await put({ read: null, tutor: null, explainer: null, agent: null, meaning: null });
      assert(r.status === 200, "reset answered " + r.status);
    },
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

/** Each control of the section has a name, and a target of at least 44 by 44 px (a radio by its label row). */
async function namesAndTargets(page: Page, where: string, scope = "#models-sect"): Promise<void> {
  const bad = await page.locator(scope).evaluate((sect) => {
    const out: string[] = [];
    for (const n of sect.querySelectorAll<HTMLElement>("button, select, input, summary")) {
      if (n.offsetParent === null) continue;
      const label = n.getAttribute("aria-label") ?? (n.id ? document.querySelector("label[for='" + n.id + "']")?.textContent : null) ?? n.textContent ?? "";
      if (label.trim() === "") out.push("no name: " + n.outerHTML.slice(0, 80));
      const box = (n instanceof HTMLInputElement && n.type === "radio" ? (n.closest("li") as HTMLElement) : n).getBoundingClientRect();
      if (box.height < 44 || box.width < 44) out.push("small target " + Math.round(box.width) + "x" + Math.round(box.height) + ": " + (label.trim() || n.tagName));
    }
    return out;
  });
  assert(bad.length === 0, where + ":\n" + bad.join("\n"));
}

const row = (page: Page, title: string) => page.locator("#models-list > li", { has: page.locator("summary b", { hasText: title }) });

export async function modelsSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startModelsServer();
  const contexts: BrowserContext[] = [];
  const open = async (viewport: { width: number; height: number }, colorScheme: "light" | "dark") => {
    const ctx = await browser.newContext({ viewport, colorScheme, hasTouch: true, deviceScaleFactor: 2 });
    contexts.push(ctx);
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await page.goto(server.base + "/settings.html");
    await page.locator("#models-sect").waitFor({ state: "visible" });
    await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8);
    return { page, watch };
  };
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("models " + size + " " + theme + ": each job closed at rest, with its model, where and spend", async () => {
          await server.reset();
          const { page, watch } = await open(viewport, theme);
          const titles = await page.locator("#models-list summary b").allTextContents();
          assert(JSON.stringify(titles) === JSON.stringify(JOBS), "the jobs: " + titles.join(" | "));
          assert((await page.locator("#models-list details[open]").count()) === 0, "a row is open at rest");
          const readSummary = (await row(page, JOBS[0]!).locator(":scope > details > summary").textContent()) ?? "";
          assert(readSummary.includes("Qwen 3.8 27B · price not known"), "the reading row: " + readSummary);
          assert(readSummary.includes("Spent this month: under a cent"), "the reader's spend: " + readSummary);
          const tutorSummary = (await row(page, JOBS[1]!).locator(":scope > details > summary").textContent()) ?? "";
          assert(tutorSummary.includes("Opus · on your Claude plan") && tutorSummary.includes("at list price, on your Claude plan"), "the tutor row: " + tutorSummary);
          assert((await page.locator("#models-sect .btn.primary").count()) === 0, "the section has a primary button");
          await page.locator("#models-sect").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-rest.png"), fullPage: false });
          await namesAndTargets(page, "at rest");

          // Opened by the keyboard: focus the summary, Enter.
          await row(page, JOBS[0]!).locator(":scope > details > summary").focus();
          await page.keyboard.press("Enter");
          await row(page, JOBS[0]!).locator("details[open]").waitFor();
          // Where it runs, the providers and Test wait under one Details.
          await page.locator("#m-read-more > summary").click();
          const body = (await row(page, JOBS[0]!).locator(".body").first().textContent()) ?? "";
          assert(body.includes("Where it runs") && body.includes("Price not known") && !body.includes("Price: Price"), "the open row: " + body);
          assert(body.includes("Your writing goes as a picture to Wafer, Sail Research or Together, through OpenRouter."), "the sends line: " + body);
          assert(body.includes("1. Wafer") && body.includes("2. Sail Research") && body.includes("3. Together"), "the provider order: " + body);
          const options = await page.locator("#m-read-model option").allTextContents();
          assert(options.includes("Qwen 3.8 27B") && options.at(-1) === "Other…", "the model list: " + options.join(" | "));
          await row(page, JOBS[0]!).scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-reading-open.png") });
          await namesAndTargets(page, "reading open");

          // The agent on the page: the tutor's choice by default, a real choice of its own.
          const agentSummary = (await row(page, "The agent on the page").locator(":scope > details > summary").textContent()) ?? "";
          assert(agentSummary.includes("same as the tutor"), "the agent row: " + agentSummary);
          // Listening: Speech's real choice and price; one editor for one setting, so a quiet link there and no second list.
          await row(page, "Listening").locator(":scope > details > summary").click();
          assert((await page.locator("#m-listen-model").count()) === 0, "listening has a second editor here");
          const listening = (await row(page, "Listening").locator(".body").first().textContent()) ?? "";
          assert(!listening.includes("Not in use yet") && listening.includes("a minute"), "the listening row: " + listening);
          assert((await page.locator("#m-listen-change-in").textContent()) === "Change in Speech", "no link to Speech");
          await row(page, "Fixing what was heard").locator(":scope > details > summary").click();
          assert((await page.locator("#m-fix-change-in").textContent()) === "Change in Speech", "fixing has no link to Speech");
          await page.locator("#m-listen-change-in").click();
          await eventually("the focus in Speech", async () => page.evaluate(() => document.activeElement?.closest("#speech-sect") !== null));
          await row(page, "The voice of explainers").locator(":scope > details > summary").click();
          await row(page, "The voice of explainers").locator("details.m-more > summary").click();
          const voice = (await row(page, "The voice of explainers").locator(".body").first().textContent()) ?? "";
          assert(voice.includes("$4 per million characters · reported 2026-12-18, unverified") && voice.includes("You choose the voice when you play an explainer."), "the voice row: " + voice);
          // The voice is named as a person reads it, never by its id.
          const voiceSummary = (await row(page, "The voice of explainers").locator(":scope > details > summary").textContent()) ?? "";
          assert(voiceSummary.includes("Heart") && !voiceSummary.includes("af_heart") && !voiceSummary.includes("kokoro"), "the voice row's summary: " + voiceSummary);
          noErrors(watch, "models at rest " + size + " " + theme);
        });
      }

      await suite.step("models " + size + ": a change is saved for every device; Only on this device keeps it here; Use everywhere shares it", async () => {
        await server.reset();
        const { page, watch } = await open(viewport, "light");
        await row(page, JOBS[0]!).locator(":scope > details > summary").click();
        await page.locator("#m-read-more > summary").click();
        // Another provider order: Together asked first.
        await page.getByRole("button", { name: "Ask Together sooner" }).click();
        await eventually("the order saved", async () => JSON.stringify((await server.models()).find((j) => j.job === "read")?.providers) === JSON.stringify(["wafer", "together", "sail-research"]));
        // The server has a change before its answer has drawn the row again: each next press waits for the row drawn.
        await page.locator("#m-read .m-item", { hasText: "2. Together" }).waitFor();
        await page.getByRole("button", { name: "Ask Together sooner" }).click();
        await eventually("together first", async () => (await server.models()).find((j) => j.job === "read")?.providers?.[0] === "together");
        await page.locator("#m-read .m-item", { hasText: "1. Together" }).waitFor();
        assert(((await page.locator("#m-read-said").textContent()) ?? "") === "Saved for all your devices.", "the saved line: " + (await page.locator("#m-read-said").textContent()));
        // Another model, through Claude Code.
        await page.locator("#m-read-route-claude-code").check();
        await eventually("the route saved", async () => (await server.models()).find((j) => j.job === "read")?.model === "sonnet");
        // "Only on this device" already stands from the change before: the row's own line says when Sonnet is drawn.
        await row(page, JOBS[0]!).locator(":scope > details > summary", { hasText: "Sonnet · on your Claude plan" }).waitFor({ state: "attached" });
        await page.locator("#m-read-only-here").waitFor();
        await still(page);
        await page.screenshot({ path: join(shots, "models-" + size + "-saved.png") });
        await page.locator("#m-read-only-here").click();
        await row(page, JOBS[0]!).locator(".mark.local", { hasText: "This device" }).waitFor();
        const shared = (await server.models()).find((j) => j.job === "read")!;
        assert(shared.model === "qwen/qwen3.8-27b" && shared.providers?.[0] === "together", "the shared choice did not go back: " + JSON.stringify(shared));
        const summary = (await row(page, JOBS[0]!).locator(":scope > details > summary").textContent()) ?? "";
        assert(summary.includes("Sonnet · on your Claude plan"), "this device's choice is not shown: " + summary);
        await still(page);
        await page.screenshot({ path: join(shots, "models-" + size + "-this-device.png") });
        await page.locator("#m-read-everywhere").click();
        await eventually("shared again", async () => (await server.models()).find((j) => j.job === "read")?.model === "sonnet");
        // The mark goes when the answer is back, a moment after the server has the choice; the row then says so.
        await eventually("the This device mark gone", async () => (await row(page, JOBS[0]!).locator(".mark.local").count()) === 0);
        const shareSaid = (await page.locator("#m-read-said").textContent()) ?? "";
        assert(shareSaid === "Saved for all your devices.", "after Use everywhere the row says: " + shareSaid);
        assert((await page.locator("#m-read-everywhere").count()) === 0, "Use everywhere is still offered");
        noErrors(watch, "models change " + size);
      });

      await suite.step("models " + size + ": Other… takes any OpenAI-compatible id; a wrong one keeps the one before", async () => {
        await server.reset();
        const { page, watch } = await open(viewport, "light");
        await row(page, JOBS[1]!).locator(":scope > details > summary").click();
        await page.locator("#m-tutor-more > summary").click();
        await page.locator("#m-tutor-route-openrouter").check();
        await eventually("the tutor on OpenRouter", async () => (await server.models()).find((j) => j.job === "tutor")?.model === "qwen/qwen3.8-27b");
        await page.locator("#m-tutor-model").selectOption("__other__");
        await page.locator("#m-tutor-other").waitFor({ state: "visible" });
        await page.locator("#m-tutor-other").fill("not an id");
        await page.locator("#m-tutor-use").click();
        await eventually("the refusal line", async () => ((await page.locator("#m-tutor-said").textContent()) ?? "").startsWith("A model id is like vendor/model."));
        await page.locator("#m-tutor-other").fill("vendor/typed-model");
        await page.keyboard.press("Enter");
        await eventually("the typed model saved", async () => (await server.models()).find((j) => j.job === "tutor")?.model === "vendor/typed-model");
        await eventually("the typed model drawn", async () => (await page.locator("#m-tutor-model").inputValue()) === "vendor/typed-model");
        const price = (await page.locator("#m-tutor-price").textContent()) ?? "";
        // The tutor through OpenRouter thinks by default, so its price line says what thinking costs (lara-delat think.ts).
        assert(price === "Price not known. " + thinkWords(), "a typed model's price: " + price);
        noErrors(watch, "models other " + size);
      });
    }

    await suite.step("models: a provider outside Lära's list is refused by the server with a plain reason", async () => {
      const r = await server.put({ read: { route: "openrouter", model: "vendor/x", providers: ["deepinfra"] } });
      const body = (await r.json()) as { error: string; message: string };
      assert(r.status === 400 && body.error === "provider-not-allowed" && body.message.includes("deepinfra is not allowed"), "answered " + r.status + " " + JSON.stringify(body));
    });
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await server.stop();
  }
  await directRouteSteps(suite, browser, shots);
}

/**
 * The routes straight to Anthropic and to OpenAI, on a server started with fake keys and a fake endpoint for both
 * APIs: each is shown with plain words, its listed models and their list prices, chosen by its radio, and the reading
 * row's Test sends one picture to the fake endpoint in Anthropic's shape. "Let it think" shows only for a model with a
 * switch. Neither key is ever on the page.
 */
export async function directRouteSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startModelsServer({ direct: true });
  const contexts: BrowserContext[] = [];
  // A row's own summary and body, by its id: a row may hold a nested part of its own.
  const bodyOf = async (page: Page, job: string) => (await page.locator("#m-" + job + "-d > .body").textContent()) ?? "";
  try {
    for (const [size, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("models " + size + " " + theme + ": straight to Anthropic and to OpenAI, shown and chosen; the keys stay on the Mac", async () => {
          await server.reset();
          const ctx = await browser.newContext({ viewport, colorScheme: theme, hasTouch: true, deviceScaleFactor: 2 });
          contexts.push(ctx);
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(server.base + "/settings.html");
          await page.locator("#models-sect").waitFor({ state: "visible" });
          await eventually("eight model rows", async () => (await page.locator("#models-list > li").count()) === 8);

          // Reading: both new routes offered, in plain words; Anthropic chosen by its radio.
          await page.locator("#m-read-d > summary").click();
          await page.locator("#m-read-more > summary").click();
          assert((await page.locator("label[for='m-read-route-anthropic']").textContent()) === "On your Mac, straight to Anthropic", "no Anthropic route on the reading row");
          assert((await page.locator("label[for='m-read-route-openai']").textContent()) === "On your Mac, straight to OpenAI", "no OpenAI route on the reading row");
          await page.locator("#m-read-route-openai").check();
          await eventually("reading straight to OpenAI", async () => (await server.job("read")).route === "openai");
          await eventually("the OpenAI sends line", async () => (await bodyOf(page, "read")).includes("Your writing goes as a picture to OpenAI."));
          await page.locator("#m-read-route-anthropic").check();
          await eventually("reading straight to Anthropic", async () => (await server.job("read")).route === "anthropic");
          await eventually("the Anthropic sends line", async () => (await bodyOf(page, "read")).includes("Your writing goes as a picture to Anthropic."));
          const options = await page.locator("#m-read-model option").allTextContents();
          assert(
            JSON.stringify(options) ===
              JSON.stringify(["Claude Opus 5.6", "Claude Sonnet 5.6", "Claude Haiku 5.5"]),
            "the Anthropic models: " + options.join(" | "),
          );
          // Opus 5.6 always thinks: no switch to show.
          assert((await page.locator("#m-read-think").count()) === 0, "Let it think shows for a model that always thinks");
          await page.locator("#m-read-model").selectOption("claude-haiku-5-5");
          await eventually("Haiku saved", async () => (await server.job("read")).model === "claude-haiku-5-5");
          await page.locator("#m-read-think").waitFor();
          assert((await page.locator("#m-read-think").getAttribute("aria-checked")) === "false", "reading thinks by default");
          await page.locator("#m-read-think").click();
          await eventually("thinking on, saved", async () => (await server.job("read")).think?.on === true);
          await eventually("what thinking costs, as the docs say it", async () => ((await page.locator("#m-read-price").textContent()) ?? "").endsWith("Thinking is on: slower, and its thinking is paid as output tokens."));
          const summary = (await page.locator("#m-read-d > summary").textContent()) ?? "";
          assert(summary.includes("Claude Haiku 5.5 · $0.1 in, $0.5 out per million tokens"), "the reading summary: " + summary);
          // The Test: one picture to the fake endpoint, in Anthropic's documented shape, the key only in its header.
          server.asked.length = 0;
          await page.locator("#m-read-test").click();
          await eventually("the test's calls listed", async () => (await page.locator("#m-read-test-steps li").count()) > 0);
          const call = server.asked[0];
          assert(call !== undefined && call.url === "https://api.anthropic.com/v1/messages", "the test went to " + call?.url);
          assert(call.headers["x-api-key"] === FAKE_DIRECT_KEYS.ANTHROPIC_API_KEY && call.headers["anthropic-version"] !== undefined, "the call's headers: " + Object.keys(call.headers).join(", "));
          const content = (call.body.messages as { content: { type: string; source?: { type: string } }[] }[])[0]!.content;
          assert(content.some((c) => c.type === "image" && c.source?.type === "base64") && JSON.stringify(call.body.thinking) === JSON.stringify({ type: "adaptive" }), "the call's body: " + JSON.stringify(call.body).slice(0, 300));
          await page.locator("#m-read-d").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-anthropic.png") });
          await namesAndTargets(page, "reading straight to Anthropic", "#m-read-d");

          // The tutor straight to OpenAI: Astra always thinks, Luna has the switch.
          await page.locator("#m-tutor-d > summary").click();
          await page.locator("#m-tutor-more > summary").click();
          await page.locator("#m-tutor-route-openai").check();
          await eventually("the tutor straight to OpenAI", async () => (await server.job("tutor")).model === "gpt-6.3-astra");
          await eventually("the tutor's sends line", async () => (await bodyOf(page, "tutor")).includes("Your question and the text you ask about go to OpenAI."));
          assert((await page.locator("#m-tutor-think").count()) === 0, "Let it think shows for GPT-6.3 Astra");
          await page.locator("#m-tutor-model").selectOption("gpt-6-luna");
          await eventually("Luna saved", async () => (await server.job("tutor")).model === "gpt-6-luna");
          await page.locator("#m-tutor-think").waitFor();
          await page.locator("#m-tutor-think").click();
          await eventually("the tutor's thinking off, saved", async () => (await server.job("tutor")).think?.on === false);
          const tutorSummary = (await page.locator("#m-tutor-d > summary").textContent()) ?? "";
          assert(tutorSummary.includes("GPT-6 Luna · $") && tutorSummary.includes("per million tokens"), "the tutor summary: " + tutorSummary);
          await page.locator("#m-tutor-d").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-openai.png") });
          await namesAndTargets(page, "the tutor straight to OpenAI", "#m-tutor-d");

          // Explainers and the agent take the same two routes.
          await page.locator("#m-explainer-d > summary").click();
          await page.locator("#m-explainer-more > summary").click();
          await page.locator("#m-explainer-route-anthropic").check();
          await eventually("explainers straight to Anthropic", async () => (await server.job("explainer")).route === "anthropic");
          await page.locator("#m-agent-d > summary").click();
          await page.locator("#m-agent-more > summary").click();
          await page.locator("#m-agent-route-openai").check();
          await eventually("the agent straight to OpenAI", async () => (await server.job("agent")).route === "openai");

          const html = await page.content();
          for (const key of Object.values(FAKE_DIRECT_KEYS)) assert(!html.includes(key), "a key is on the page");
          noErrors(watch, "models direct " + size + " " + theme);
        });
      }
    }
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    await server.stop();
  }
}

/** Run alone: bun tests/browser/src/models.ts [--shots <folder>] */
if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { Suite } = await import("./harness.ts");
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await shotsDir("lara-browser-shots-");
  await mkdir(shots, { recursive: true });
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await modelsSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
