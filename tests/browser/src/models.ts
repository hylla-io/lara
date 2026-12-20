/**
 * Settings › Models, on its own lara-server in this process with a fresh data folder, at iPad
 * (1180x820) and phone (390x844) sizes, light and dark. Nothing leaves this Mac: the server's fetch
 * answers nothing, no model is called; the ledgers hold a few made-up calls so spend shows.
 * - At rest: one closed row per job (reading, the tutor, explainers, the agent on the page, search by meaning,
 *   listening, fixing, the voice), each with its model, where it runs and today's and this month's spend.
 * - Listening and fixing show Settings › Speech's real choice, with one quiet link to change it there.
 * - Opened: where it runs, the model with its price ("Price not known" when no price is in the
 *   repository), the provider order within the allowed list, one plain line of what is sent where.
 * - A change is saved for every device (the server's GET says so); one quiet line offers "Only on
 *   this device", which puts the shared choice back, marks the row "This device", and offers "Use everywhere".
 * - "Other…" takes any OpenAI-compatible id; a provider outside Lära's list is refused by the server.
 * - Every control in the section has a name and a 44 px target; the keyboard opens a row.
 */
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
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

export async function startModelsServer() {
  const data = await mkdtemp(join(tmpdir(), "lara-browser-models-"));
  const now = Date.now();
  const line = (o: object) => JSON.stringify(o) + "\n";
  // A few made-up calls today, so spend shows; costs as a provider reports them.
  await writeFile(join(data, "ledger.jsonl"), line({ at: now - 60_000, tag: "lara-read", model: "qwen/qwen3.8-27b", inputTokens: 900, outputTokens: 120, costUsd: 0.0002, outcome: "ok" }) + line({ at: now - 30_000, tag: "convert", model: "qwen/qwen3.8-27b", inputTokens: 900, outputTokens: 120, costUsd: 0.00031, outcome: "ok" }));
  await writeFile(join(data, "ledger-tutor.jsonl"), line({ at: now - 50_000, tag: "tutor", model: "opus", inputTokens: 2000, outputTokens: 400, costUsd: 0.041, outcome: "ok" }));
  await mkdir(join(data, "rost"), { recursive: true });
  await writeFile(join(data, "rost", "voice.json"), JSON.stringify({ voice: "openrouter:hexgrad/kokoro-82m:af_heart", speed: 1, chosenAt: new Date(now).toISOString() }));
  const env: Record<string, string> = { OPENROUTER_API_KEY: FAKE_KEY, LARA_TUTOR: "claude-code:opus" };
  const running = await startLara({
    port: 0,
    tailscale: false,
    allowHosts: [],
    dev: false,
    dataDir: data,
    log: () => undefined,
    env: (name) => env[name],
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    readModel: "qwen/qwen3.8-27b",
    providers: ["wafer", "sail-research", "together"],
    embedSettings: { spec: { provider: "openrouter", model: "google/gemini-embedding-2" }, providers: ["google-vertex", "google-ai-studio"], dimensions: 1536, maxUsdPerDay: 0.5, usdPerMillionTokens: null },
    embedTransport: { id: "google/gemini-embedding-2", embed: async () => ({ vectors: [], model: "google/gemini-embedding-2", usage: { inputTokens: 0, outputTokens: 0 } }) },
  });
  const base = "http://127.0.0.1:" + running.port;
  const put = (patch: unknown) => fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ patch }) });
  return {
    base,
    put,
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
async function namesAndTargets(page: Page, where: string): Promise<void> {
  const bad = await page.locator("#models-sect").evaluate((sect) => {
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
          const readSummary = (await row(page, JOBS[0]!).locator("summary").textContent()) ?? "";
          assert(readSummary.includes("Qwen 3.8 27B · On your Mac, through OpenRouter"), "the reading row: " + readSummary);
          assert(readSummary.includes("Today $0.0005"), "the reader's today total: " + readSummary);
          const tutorSummary = (await row(page, JOBS[1]!).locator("summary").textContent()) ?? "";
          assert(tutorSummary.includes("Opus · On your Mac, through Claude Code") && tutorSummary.includes("list price; on your subscription"), "the tutor row: " + tutorSummary);
          assert((await page.locator("#models-sect .btn.primary").count()) === 0, "the section has a primary button");
          await page.locator("#models-sect").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-rest.png"), fullPage: false });
          await namesAndTargets(page, "at rest");

          // Opened by the keyboard: focus the summary, Enter.
          await row(page, JOBS[0]!).locator("summary").focus();
          await page.keyboard.press("Enter");
          await row(page, JOBS[0]!).locator("details[open]").waitFor();
          const body = (await row(page, JOBS[0]!).locator(".body").textContent()) ?? "";
          assert(body.includes("Where it runs") && body.includes("Price not known") && !body.includes("Price: Price"), "the open row: " + body);
          assert(body.includes("Your writing goes as a picture to Wafer, Sail Research or Together, through OpenRouter."), "the sends line: " + body);
          assert(body.includes("1. Wafer") && body.includes("2. Sail Research") && body.includes("3. Together"), "the provider order: " + body);
          const options = await page.locator("#m-read-model option").allTextContents();
          assert(options.includes("Qwen 3.8 27B — Price not known") && options.at(-1) === "Other…", "the model list: " + options.join(" | "));
          await row(page, JOBS[0]!).scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + size + "-" + theme + "-reading-open.png") });
          await namesAndTargets(page, "reading open");

          // The agent on the page: the tutor's choice by default, a real choice of its own.
          const agentSummary = (await row(page, "The agent on the page").locator("summary").textContent()) ?? "";
          assert(agentSummary.includes("The tutor's choice"), "the agent row: " + agentSummary);
          // Listening: Speech's real choice and price; one editor for one setting, so a quiet link there and no second list.
          await row(page, "Listening").locator("summary").click();
          assert((await page.locator("#m-listen-model").count()) === 0, "listening has a second editor here");
          const listening = (await row(page, "Listening").locator(".body").textContent()) ?? "";
          assert(!listening.includes("Not in use yet") && listening.includes("a minute"), "the listening row: " + listening);
          assert((await page.locator("#m-listen-change-in").textContent()) === "Change in Speech", "no link to Speech");
          await row(page, "Fixing what was heard").locator("summary").click();
          assert((await page.locator("#m-fix-change-in").textContent()) === "Change in Speech", "fixing has no link to Speech");
          await page.locator("#m-listen-change-in").click();
          await eventually("the focus in Speech", async () => page.evaluate(() => document.activeElement?.closest("#speech-sect") !== null));
          await row(page, "The voice of explainers").locator("summary").click();
          const voice = (await row(page, "The voice of explainers").locator(".body").textContent()) ?? "";
          assert(voice.includes("$4 per million characters · reported 2026-12-18, unverified") && voice.includes("You choose the voice when you play an explainer."), "the voice row: " + voice);
          noErrors(watch, "models at rest " + size + " " + theme);
        });
      }

      await suite.step("models " + size + ": a change is saved for every device; Only on this device keeps it here; Use everywhere shares it", async () => {
        await server.reset();
        const { page, watch } = await open(viewport, "light");
        await row(page, JOBS[0]!).locator("summary").click();
        // Another provider order: Together asked first.
        await page.getByRole("button", { name: "Ask Together sooner" }).click();
        await eventually("the order saved", async () => JSON.stringify((await server.models()).find((j) => j.job === "read")?.providers) === JSON.stringify(["wafer", "together", "sail-research"]));
        await page.getByRole("button", { name: "Ask Together sooner" }).click();
        await eventually("together first", async () => (await server.models()).find((j) => j.job === "read")?.providers?.[0] === "together");
        assert(((await page.locator("#m-read-said").textContent()) ?? "") === "Saved for all your devices.", "the saved line: " + (await page.locator("#m-read-said").textContent()));
        // Another model, through Claude Code.
        await page.locator("#m-read-route-claude-code").check();
        await eventually("the route saved", async () => (await server.models()).find((j) => j.job === "read")?.model === "sonnet");
        await page.locator("#m-read-only-here").waitFor();
        await still(page);
        await page.screenshot({ path: join(shots, "models-" + size + "-saved.png") });
        await page.locator("#m-read-only-here").click();
        await row(page, JOBS[0]!).locator(".mark.local", { hasText: "This device" }).waitFor();
        const shared = (await server.models()).find((j) => j.job === "read")!;
        assert(shared.model === "qwen/qwen3.8-27b" && shared.providers?.[0] === "together", "the shared choice did not go back: " + JSON.stringify(shared));
        const summary = (await row(page, JOBS[0]!).locator("summary").textContent()) ?? "";
        assert(summary.includes("Sonnet · On your Mac, through Claude Code"), "this device's choice is not shown: " + summary);
        await still(page);
        await page.screenshot({ path: join(shots, "models-" + size + "-this-device.png") });
        await page.locator("#m-read-everywhere").click();
        await eventually("shared again", async () => (await server.models()).find((j) => j.job === "read")?.model === "sonnet");
        assert((await row(page, JOBS[0]!).locator(".mark.local").count()) === 0, "the This device mark stayed");
        noErrors(watch, "models change " + size);
      });

      await suite.step("models " + size + ": Other… takes any OpenAI-compatible id; a wrong one keeps the one before", async () => {
        await server.reset();
        const { page, watch } = await open(viewport, "light");
        await row(page, JOBS[1]!).locator("summary").click();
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
}

/** Run alone: bun tests/browser/src/models.ts [--shots <folder>] */
if (import.meta.main) {
  const { webkit } = await import("playwright");
  const { Suite } = await import("./harness.ts");
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : await mkdtemp(join(tmpdir(), "lara-browser-shots-"));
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
