/**
 * The reader out of room, on its own lara-server in this process whose reader is a fake OpenRouter behind a fake
 * fetch (no network, no model; a test key that is not a key), at iPad (1180x820) and phone (390x844) sizes:
 * - A reading with "Let it think" on: the fake answers as the owner's real calls did (finish "length", no content,
 *   4000 thinking tokens, $0.0019); asked again with thinking off it answers. The page converts with no error, and
 *   the ledger holds both calls at their real costs, the failed one with why in numbers and no content.
 * - Out of room every time: the person reads the one sentence, and the ink is safe.
 * - Settings › Models: "Let it think" on the reading and tutor rows (a switch, by keyboard), its price words when on,
 *   and the reading row's Test listing each call; light and dark.
 */
import { tempDir, shotsDir } from "./test-tmp.ts";
import { readFile, rm } from "node:fs/promises";

import { join } from "node:path";
import type { Browser, Page } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import { READ_WORDS, thinkWords } from "../../../apps/lara-delat/src/index.ts";
import { plainCost } from "../../../apps/lara-sida/src/read-by.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { chooseTool, draw, openCard } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const THEMES = ["light", "dark"] as const;
const READ_MODEL = "deepseek/deepseek-v4.1-flash";
const PROVIDERS = ["wafer", "sail-research", "together"];

type Mode = "think-then-good" | "always-room";

/** The fake OpenRouter: out of room while thinking is on (or always), else a good reading of "2+2=4". */
function fakeOpenRouter() {
  let mode: Mode = "think-then-good";
  const bodies: Record<string, unknown>[] = [];
  const region = { kind: "text", text: "2+2=4", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
  const fetch = (async (url: unknown, init?: { body?: string }) => {
    if (!String(url).endsWith("/chat/completions")) throw new Error("no network in the browser test");
    const body = JSON.parse(init?.body ?? "{}") as Record<string, unknown>;
    bodies.push(body);
    const thinking = (body.reasoning as { enabled?: boolean } | undefined)?.enabled !== false;
    const max = Number(body.max_tokens);
    const reply =
      mode === "always-room" || thinking
        ? { model: READ_MODEL, provider: "Wafer", choices: [{ finish_reason: "length", message: { role: "assistant", content: null, reasoning: "long private thinking" } }], usage: { prompt_tokens: 1200, completion_tokens: max, completion_tokens_details: { reasoning_tokens: max }, cost: max > 4000 ? 0.0035 : 0.0019 } }
        : { model: READ_MODEL, provider: "Wafer", choices: [{ finish_reason: "stop", message: { role: "assistant", content: JSON.stringify(region) } }], usage: { prompt_tokens: 1200, completion_tokens: 221, completion_tokens_details: { reasoning_tokens: 0 }, cost: 0.00016 } };
    return new Response(JSON.stringify(reply), { status: 200, headers: { "content-type": "application/json" } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, bodies, set: (m: Mode) => void (mode = m) };
}

async function roomServer() {
  const data = await tempDir("lara-reader-room-browser-");
  const reader = fakeOpenRouter();
  const env: Record<string, string> = { OPENROUTER_API_KEY: "test-key-not-a-key", LARA_TUTOR: "openrouter:vendor/tutor-model", LARA_TUTOR_PROVIDERS: "wafer,together" };
  const running = await startLara({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined, env: (n) => env[n], readModel: READ_MODEL, providers: PROVIDERS, fetch: reader.fetch });
  const base = "http://127.0.0.1:" + running.port;
  const put = (patch: unknown) => fetch(base + "/api/models", { method: "PUT", headers: { "content-type": "application/json", origin: base }, body: JSON.stringify({ patch }) });
  return {
    base,
    reader,
    put,
    async think(on: boolean) {
      const r = await put({ read: { route: "openrouter", model: READ_MODEL, providers: PROVIDERS, think: on } });
      assert(r.status === 200, "the think choice answered " + r.status);
    },
    async readJob(): Promise<{ think?: { on: boolean } }> {
      return ((await (await fetch(base + "/api/models")).json()) as { jobs: { job: string; think?: { on: boolean } }[] }).jobs.find((j) => j.job === "read")!;
    },
    async ledger(): Promise<{ outcome: string; costUsd?: number; costEstimateUsd?: number; why?: Record<string, unknown> }[]> {
      return (await readFile(join(data, "ledger.jsonl"), "utf8").catch(() => "")).trim().split("\n").filter((l) => l !== "").map((l) => JSON.parse(l));
    },
    async ledgerText(): Promise<string> {
      return readFile(join(data, "ledger.jsonl"), "utf8").catch(() => "");
    },
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const strokes = async (page: Page): Promise<number> => Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);
async function regions(page: Page, base: string, pg: string): Promise<{ id: string; state: string; error?: string }[]> {
  return ((await (await page.request.get(base + "/api/canvas?page=" + pg)).json()) as { regions: { id: string; state: string; error?: string }[] }).regions;
}

/** Writes two lines, marks them, and converts them as text. */
async function convertTwoLines(page: Page, base: string, pg: string, x0: number, w: number): Promise<void> {
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
  for (let i = 0; i < 2; i++) await draw(page, penLine([x0 + 20, 220 + i * 50], [x0 + w - 40, 226 + i * 50]));
  await eventually("two strokes", async () => (await strokes(page)) === 2);
  await chooseTool(page, "section");
  await draw(page, penLine([x0, 190], [x0 + w, 310], 16));
  await page.locator("#region-menu").waitFor();
  await page.click('#region-menu [data-want="text"]');
  await page.click('#region-menu [data-act="convert"]');
}

/** Each control of the section has a name and a 44 by 44 px target. */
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

const still = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running"));
const row = (page: Page, title: string) => page.locator("#models-list > li", { has: page.locator("summary b", { hasText: title }) });

export async function readerRoomSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await roomServer();
  try {
    for (const [name, viewport] of SIZES) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const x0 = name === "phone" ? 30 : 120;
      const w = name === "phone" ? 300 : 420;

      await suite.step("reader out of room (" + name + "): thinking on runs out of room, thinking off reads it; no error shown; both calls booked at their real cost with why", async () => {
        await server.think(true);
        server.reader.set("think-then-good");
        const before = (await server.ledger()).length;
        const pg = "room-good-" + name;
        await convertTwoLines(page, server.base, pg, x0, w);
        await eventually("converted", async () => (await regions(page, server.base, pg))[0]?.state === "converted", 15_000);
        const r = (await regions(page, server.base, pg))[0]!;
        assert((await page.locator("#overlay .region-status").count()) === 0 || !((await page.locator("#overlay .region-status").first().textContent()) ?? "").includes("Try again"), "an error is shown");
        const got = (await server.ledger()).slice(before);
        assert(got.length === 2, "two calls booked: " + JSON.stringify(got));
        assert(got[0]!.outcome === "out-of-room" && got[0]!.costUsd === 0.0019 && got[0]!.costEstimateUsd === undefined, "the call out of room at its real cost: " + JSON.stringify(got[0]));
        assert(JSON.stringify(got[0]!.why) === JSON.stringify({ kind: "out-of-room", finish: "length", completionTokens: 4000, reasoningTokens: 4000 }), "why: " + JSON.stringify(got[0]!.why));
        assert(got[1]!.outcome === "ok" && got[1]!.costUsd === 0.00016, "the reading at its real cost: " + JSON.stringify(got[1]));
        assert(!(await server.ledgerText()).includes("private thinking"), "the ledger holds the thinking");
        const sent = server.reader.bodies.slice(-2);
        assert(JSON.stringify(sent.map((b) => b.reasoning)) === JSON.stringify([{ enabled: true }, { enabled: false }]), "thinking asked: " + JSON.stringify(sent.map((b) => b.reasoning)));
        assert(JSON.stringify(sent[0]!.provider) === JSON.stringify({ order: PROVIDERS, only: PROVIDERS, allow_fallbacks: false }), "routing: " + JSON.stringify(sent[0]!.provider));
        await openCard(page, r.id);
        const card = page.locator("#card-" + r.id);
        // The chain's cost, both calls, in plain words once; who served it behind Where it goes.
        const more = (await card.textContent()) ?? "";
        const readBy = ((await card.locator(".read-by").textContent()) ?? "").trim();
        assert(readBy.startsWith("Read by ") && readBy.endsWith(" · " + plainCost(0.0019 + 0.00016) + ".") && !readBy.includes(READ_MODEL) && ((await card.locator("details.route").textContent()) ?? "").includes("Served by Wafer."), "the chain's cost on the card: " + more);
        await page.screenshot({ path: join(shots, name + "-reader-room-converted.png") });
        noErrors(watch, "room good " + name);
      });

      await suite.step("reader out of room (" + name + "): out of room every time, the person reads the one sentence and the ink is safe", async () => {
        await server.think(false);
        server.reader.set("always-room");
        const before = (await server.ledger()).length;
        const pg = "room-bad-" + name;
        await convertTwoLines(page, server.base, pg, x0, w);
        const status = page.locator("#overlay .region-status");
        await eventually("the sentence", async () => ((await status.textContent().catch(() => "")) ?? "").includes(READ_WORDS.room), 15_000);
        assert(!((await status.textContent()) ?? "").includes("could not be understood"), "said 'could not be understood'");
        assert((await regions(page, server.base, pg))[0]?.error === READ_WORDS.room, "the region's error: " + (await regions(page, server.base, pg))[0]?.error);
        assert((await strokes(page)) === 2, "the ink is not safe");
        const got = (await server.ledger()).slice(before);
        assert(JSON.stringify(got.map((e) => [e.outcome, e.costUsd])) === JSON.stringify([["out-of-room", 0.0019], ["out-of-room", 0.0035]]), "thinking off, then twice the room, each booked: " + JSON.stringify(got));
        await page.screenshot({ path: join(shots, name + "-reader-room-failed.png") });
        noErrors(watch, "room bad " + name);
      });
      await ctx.close();
    }

    for (const [name, viewport] of SIZES) {
      for (const theme of THEMES) {
        await suite.step("models " + name + " " + theme + ": Let it think by keyboard, its price words, and Test lists each call", async () => {
          await server.think(false);
          server.reader.set("think-then-good");
          const ctx = await browser.newContext({ viewport, colorScheme: theme, hasTouch: true, deviceScaleFactor: 2 });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(server.base + "/settings.html");
          await page.locator("#models-sect").waitFor({ state: "visible" });
          await eventually("the rows", async () => (await page.locator("#models-list > li").count()) === 8);
          // At rest nothing new shows: no switch, no Test, until a row is opened.
          assert((await page.locator("#m-read-think").isVisible()) === false && (await page.locator("#m-read-test").isVisible()) === false, "a switch or Test shows at rest");
          await row(page, "Reading your handwriting").locator(":scope > details > summary").focus();
          await page.keyboard.press("Enter");
          await row(page, "Reading your handwriting").locator("details[open]").waitFor();
          const sw = page.locator("#m-read-think");
          assert((await sw.getAttribute("role")) === "switch" && (await sw.getAttribute("aria-checked")) === "false", "the reading switch at rest: off");
          assert(!((await page.locator("#m-read-price").textContent()) ?? "").includes("Thinking"), "the price says thinking while off");
          await sw.focus();
          await page.keyboard.press("Space");
          await eventually("thinking on, saved", async () => (await server.readJob()).think?.on === true);
          await eventually("the switch on", async () => (await page.locator("#m-read-think").getAttribute("aria-checked")) === "true");
          assert(await page.locator("#m-read-think").evaluate((n) => n === document.activeElement), "the focus left the switch");
          assert(((await page.locator("#m-read-price").textContent()) ?? "").endsWith(thinkWords()), "the price line: " + (await page.locator("#m-read-price").textContent()));
          await page.locator("#m-read-price").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + name + "-" + theme + "-think-on.png") });
          // The tutor through OpenRouter thinks by default; Claude Code rows show no switch.
          await row(page, "The tutor").locator(":scope > details > summary").click();
          assert((await page.locator("#m-tutor-think").getAttribute("aria-checked")) === "true", "the tutor's switch is not on");
          await row(page, "The tutor").locator(":scope > details > summary").click();
          // Test, under Details, by keyboard: the outcome in one line, each call in the closed list of attempts.
          await page.locator("#m-read-more > summary").click();
          await page.locator("#m-read-test").focus();
          await page.keyboard.press("Enter");
          await eventually("the test's outcome", async () => ((await page.locator("#m-read-test-said").textContent()) ?? "").startsWith("Works: read the test picture"), 15_000);
          const steps = await page.locator("#m-read-test-steps li").allTextContents();
          assert(steps.length === 2 && steps[0]!.includes("4000 tokens, 4000 thinking") && steps[0]!.includes("Ran out of room") && steps[1]!.includes("via Wafer") && steps[1]!.includes("Answered (thinking off)."), "the steps: " + steps.join(" | "));
          await namesAndTargets(page, "reading open with the test");
          await page.locator("#m-read-test").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + name + "-" + theme + "-think-test.png") });
          await page.locator("#m-read-think").click();
          await eventually("thinking off again", async () => (await server.readJob()).think?.on === false);
          // The page draws the row again when its own answer to the press arrives, after the server has saved it.
          await eventually("the switch off", async () => (await page.locator("#m-read-think").getAttribute("aria-checked")) === "false");
          await row(page, "Reading your handwriting").scrollIntoViewIfNeeded();
          await still(page);
          await page.screenshot({ path: join(shots, "models-" + name + "-" + theme + "-think-off.png") });
          noErrors(watch, "models think " + name + " " + theme);
          await ctx.close();
        });
      }
    }
  } finally {
    await server.stop();
  }
}

/** Run alone: bun tests/browser/src/reader-room.ts [--shots <folder>] */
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
    await readerRoomSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
