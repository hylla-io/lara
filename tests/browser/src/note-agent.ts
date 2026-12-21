/**
 * The notebook's agent and its menu, at iPad (1180x820) and phone (390x844) sizes, on their own lara-server in this
 * process with a fake tutor model and a fake embedder (no model is called, nothing leaves the Mac):
 * - The ≡ menu shows only what is used daily (‹ Library first, the page's name and project, then New page, Mark to
 *   convert, Undo, Paper, Agent; search and Settings are the shell's), the rest behind one closed More.
 * - "Agent" with nothing selected opens on Explain (the tutor) beside the page, with the calm line and
 *   no box; nothing of it is on the canvas at rest.
 * - A converted section's card More has "Ask about this" and "Explain this to me". Asking opens the side sheet with
 *   the place chip and the sends line naming the model; only the section's text reaches the model (no picture); on the
 *   iPad the canvas still takes the pen beside it; the conversation is kept per section, apart from the page's.
 * - An explainer made from the section links back to it ("Explainers: 1" in its card's More), and is found in search
 *   by meaning, under Explainers.
 */
import { tempDir } from "./test-tmp.ts";
import { mkdir, rm, writeFile } from "node:fs/promises";

import { dirname, join } from "node:path";
import type { Browser, Page } from "playwright";
import { builtCourse } from "../../../apps/lara-server/src/course-fixture.ts";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import type { Embedder, Model, Request } from "../../../packages/uttag/src/index.ts";
import { FAKE_EXPLAINER } from "./explainers.ts";
import { assert, eventually, noErrors, type Suite, watchPage } from "./harness.ts";
import { closeMenu, draw, MENU, openCard, openMenu, PANEL, pressDot } from "./notebook.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const SECTION_TEXT = "f(x) = x^2 is an even function";
const PROBLEM_TEXT = "Solve $x^2 - 5x + 6 = 0$ for $x$.";
/** Wider than the sheet at any size: it must scroll inside its own box, never be cut at the sheet's edge. */
const LONG_FORMULA = "x^2 - 5x + 6 = (x - 2)(x - 3) = 0 \\quad\\Longrightarrow\\quad x - 2 = 0 \\text{ or } x - 3 = 0 \\quad\\Longrightarrow\\quad x = 2 \\text{ or } x = 3";
const DIMENSIONS = 64;

const axis = (i: number, lean = 0): Float32Array => {
  const v = new Float32Array(DIMENSIONS);
  v[i] = 1;
  v[(i + 1) % DIMENSIONS] = lean;
  return v;
};

async function agentServer() {
  const data = await tempDir("lara-note-agent-browser-");
  for (const [name, text] of builtCourse().files) {
    const path = join(data, "course", name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  }
  const requests: Request[] = [];
  const tutor: Model = {
    id: "fake-tutor",
    async complete(request: Request) {
      requests.push(request);
      const asked = request.messages.at(-1)?.parts.map((p) => (p.type === "text" ? p.text : "")).join("") ?? "";
      // A note that holds a problem: a first hint while locked, the answer (a long display formula) when asked plainly.
      const blocks = asked.includes(PROBLEM_TEXT)
        ? asked.endsWith("Please show me the answer.")
          ? [{ kind: "answer", text: "Factor it, so $x = 2$ or $x = 3$." }, { kind: "math", latex: LONG_FORMULA }]
          : [{ kind: "hint", level: 1, text: "Look for two numbers whose product is $6$." }]
        : [{ kind: "text", text: "Even means $f(-x) = f(x)$. Try $x = 2$ and $x = -2$." }];
      const json = request.tag?.startsWith("explainer") ? FAKE_EXPLAINER : { blocks };
      return { text: JSON.stringify(json), json, usage: { inputTokens: 0, outputTokens: 0 }, model: "fake-tutor" };
    },
  };
  const embedded: string[] = [];
  let next = 10;
  const own = new Map<string, number>();
  const embedder: Embedder = {
    id: "fake-embed",
    async embed(request) {
      const vectors = request.texts.map((text) => {
        embedded.push(text);
        // The explainer's meaning text, and a query that shares no word with it.
        if (text.startsWith(FAKE_EXPLAINER.title)) return axis(2);
        if (text === "close in but never there") return axis(2, 0.1);
        if (!own.has(text)) own.set(text, next++ % DIMENSIONS);
        return axis(own.get(text)!);
      });
      return { vectors, model: "fake-embed", usage: { inputTokens: request.texts.length, outputTokens: 0, costUsd: 0 } };
    },
  };
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    tutorModel: tutor,
    embedSettings: { spec: { provider: "openrouter", model: "fake-embed" }, providers: ["fake"], dimensions: DIMENSIONS, maxUsdPerDay: 0.5, usdPerMillionTokens: null },
    embedTransport: embedder,
    embedSleep: async () => undefined,
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    requests,
    embedded,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

const count = async (page: Page): Promise<number> => Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);
const noSideways = async (page: Page, where: string): Promise<void> => {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(over === 0, where + ": the page scrolls sideways by " + over + " px");
};
/** What a request sends as text: the system prompt (the place's context goes there) and the messages. */
const sentText = (r: Request): string => (r.system ?? "") + "\n" + r.messages.map((m) => m.parts.map((p) => (p.type === "text" ? p.text : "")).join("")).join("\n");

async function seedSection(page: Page, base: string, pg: string, id: string): Promise<void> {
  await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 60, y: 140, w: 280, h: 90 }, strokeIds: ["ink-" + id] } } });
  await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: SECTION_TEXT } } });
}

async function seedProblem(page: Page, base: string, pg: string, id: string): Promise<void> {
  await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 60, y: 300, w: 280, h: 90 }, strokeIds: ["ink-" + id] } } });
  await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pg, result: { kind: "text", text: PROBLEM_TEXT } } });
}

/** A section marked but not converted: its ink only. */
async function seedUnconverted(page: Page, base: string, pg: string, id: string): Promise<void> {
  await page.request.put(base + "/api/canvas/region", { data: { page: pg, region: { id, rect: { x: 60, y: 460, w: 280, h: 90 }, strokeIds: ["ink-" + id] } } });
}

async function fresh(page: Page, base: string, pg: string): Promise<void> {
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
}

export async function noteAgentSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await agentServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      const pg = "agent-" + name;
      const sid = "sec-" + name;

      await suite.step("note agent (" + name + "): the menu shows what is used daily, the rest behind one closed More", async () => {
        await fresh(page, base, pg);
        assert(!(await page.locator("#note-tutor").isVisible()), "the tutor shows on the canvas at rest");
        await openMenu(page);
        assert(!(await page.locator("#nb-more").evaluate((d: HTMLDetailsElement) => d.open)), "More is open at first");
        const pillOn = await page.locator("#toolpill").isVisible();
        const shown = await page.locator(PANEL + " .menu-tools > .nb-rows > li:not([hidden])").evaluateAll((ls) =>
          ls.flatMap((li) => [...li.querySelectorAll<HTMLElement>(":scope > button, :scope > .btns > button, :scope > details > summary > .t > b")].map((e) => e.textContent?.trim() ?? "")),
        );
        // With the tools on the page, the menu does not say Mark to convert, Undo or Redo again (the pill holds them).
        // With them off, Dictate is on the first level (with them on, the pill's Text opens the box that has the mic).
        const daily = pillOn ? ["New page", "Paper", "Agent", "More"] : ["New page", "Mark to convert", "Undo", "Redo", "Dictate", "Paper", "Agent", "More"];
        assert(JSON.stringify(shown) === JSON.stringify(daily), "the daily items (tools on the page: " + pillOn + "): " + JSON.stringify(shown));
        // Pages and projects are the Library's: the menu leads there first, and lists neither.
        assert((await page.locator(PANEL + " > *:not([hidden])").first().getAttribute("id")) === "shell-library", "‹ Library is not the menu's first row");
        assert((await page.locator(PANEL + " #page-list, " + PANEL + " #projects, " + PANEL + " #pages").count()) === 0, "the menu still lists pages or projects");
        // Every first-level item is an icon and a word, at least 44 points tall.
        const rows = await page.locator(PANEL + " .menu-tools > .nb-rows > li:not([hidden])").evaluateAll((ls) =>
          ls.flatMap((li) => [...li.querySelectorAll<HTMLElement>(":scope > button, :scope > .btns > button, :scope > details > summary")].map((e) => ({ icon: e.querySelector("svg") !== null, h: e.getBoundingClientRect().height, t: e.textContent?.trim() ?? "" }))),
        );
        for (const r of rows) assert(r.icon && r.h >= 44, "a first-level item without an icon or under 44 points: " + JSON.stringify(r));
        // The page's name heads the menu, and the saved line is there.
        assert(((await page.textContent("#page-rename")) ?? "").trim() !== "", "the menu has no page name");
        assert(await page.locator(PANEL + ' input[type="search"]').isVisible(), "search is not in the menu");
        assert(await page.locator(PANEL + ' a[href="/settings.html"]').isVisible(), "Settings is not in the menu");
        for (const hidden of ['[data-tool="pen"]', '[data-ink="red"]', "#tools-switch", "#clear-page", '[data-paper="grid"]']) assert(!(await page.locator(PANEL + " " + hidden).isVisible()), hidden + " shows outside More");
        await page.screenshot({ path: join(shots, name + "-agent-menu.png") });
        await page.click("#nb-more > summary");
        await page.locator(PANEL + (pillOn ? ' [data-tool="portal"]' : ' [data-tool="pen"]')).waitFor({ state: "visible" });
        if (pillOn) for (const t of ["pen", "text"]) assert(!(await page.locator(PANEL + ' [data-tool="' + t + '"]').isVisible()), "with the tools on the page, More repeats the pill's " + t);
        await page.screenshot({ path: join(shots, name + "-agent-menu-more.png") });
        await page.click("#nb-more > summary");
        await noSideways(page, "menu");
        noErrors(watch, "menu " + name);
      });

      await suite.step("note agent (" + name + "): Agent with nothing selected explains; nothing converted is said calmly, with no box; the switch goes to Do and back", async () => {
        await openMenu(page);
        await page.click("#agent-open");
        await page.locator("#note-tutor").waitFor({ state: "visible" });
        assert(!(await page.locator(PANEL).isVisible()), "the menu stayed open over the tutor");
        assert((await page.textContent("#note-tutor .nt-place")) === "This page", "the chip does not say This page");
        await eventually("the calm line", async () => ((await page.textContent("#note-tutor .nt-lede")) ?? "") === "Convert a section of this page first, so the tutor can read it.");
        assert(!(await page.locator("#note-form").isVisible()), "a box shows with nothing to send");
        await page.screenshot({ path: join(shots, name + "-agent-unconverted.png") });
        // One entry, two ways: Explain is marked; Do shows the page agent's sheet in the same place, the focus on the switch.
        assert((await page.getAttribute("#tutor-mode-explain", "aria-pressed")) === "true", "Explain is not marked");
        await page.click("#tutor-mode-do");
        await page.locator("#agent-sheet").waitFor({ state: "visible" });
        assert(!(await page.locator("#note-tutor").isVisible()), "the tutor stayed open beside the agent");
        await eventually("the focus on Do", async () => page.evaluate(() => document.activeElement?.id === "agent-mode-do"));
        await page.screenshot({ path: join(shots, name + "-agent-do.png") });
        await page.click("#agent-mode-explain");
        await page.locator("#note-tutor").waitFor({ state: "visible" });
        assert(!(await page.locator("#agent-sheet").isVisible()), "the agent stayed open beside the tutor");
        await eventually("the focus on Explain", async () => page.evaluate(() => document.activeElement?.id === "tutor-mode-explain"));
        await page.keyboard.press("Escape");
        await page.locator("#note-tutor").waitFor({ state: "hidden" });
        assert(await page.evaluate((sel) => document.activeElement === document.querySelector(sel), MENU), "the focus did not go back to the menu button");
        noErrors(watch, "unconverted " + name);
      });

      await suite.step("note agent (" + name + "): a section's card asks about it beside the page, sending only its text; kept per section", async () => {
        await seedSection(page, base, pg, sid);
        await fresh(page, base, pg);
        await openCard(page, sid);
        const card = page.locator("#card-" + sid);
        // Ask and Explain are rows of the card's one plain list: no More to open first.
        await card.locator('.card-acts [data-act="ask"]').waitFor({ state: "visible" });
        const explainHref = (await card.locator('[data-act="explain"]').getAttribute("href")) ?? "";
        assert(explainHref.startsWith("/paj.html#make?") && explainHref.includes("note=" + pg) && explainHref.includes("section=" + sid), "Explain this to me: " + explainHref);
        await card.locator('[data-act="ask"]').click();
        await page.locator("#note-form").waitFor({ state: "visible" });
        assert((await page.textContent("#note-tutor .nt-place")) === "This section", "the chip does not say This section");
        assert((await page.textContent("#note-goes")) === "Sends the text of this section to Fake Tutor.", "sends line: " + (await page.textContent("#note-goes")));
        await eventually("the focus is in the box", async () => page.evaluate(() => document.activeElement?.id === "note-q"));
        const before = server.requests.length;
        await page.fill("#note-q", "Why is it even?");
        await page.keyboard.press("Enter");
        // The answer, not the "Thinking…" row before it.
        await page.locator("#note-tutor .msg.tutor .body:not(.thinking)").first().waitFor();
        const asked = server.requests.slice(before);
        assert(asked.length === 1 && sentText(asked[0]!).includes(SECTION_TEXT), "the section's text did not reach the model");
        assert(asked.every((r) => r.messages.every((m) => m.parts.every((p) => p.type === "text"))), "a picture was sent");
        assert(((await page.textContent("#note-tutor .msg.tutor .body")) ?? "").includes("Even means"), "the answer is not shown");
        if (name === "ipad") {
          // The canvas beside the sheet still takes the pen.
          const n = await count(page);
          await draw(page, penLine([80, 520], [300, 540]));
          await eventually("a stroke beside the open tutor", async () => (await count(page)) === n + 1);
          assert(await page.locator("#note-tutor").isVisible(), "drawing closed the tutor");
        }
        await page.screenshot({ path: join(shots, name + "-agent-section.png") });
        await noSideways(page, "tutor sheet");
        await page.click('#note-tutor [data-act="close-tutor"]');
        await page.locator("#note-tutor").waitFor({ state: "hidden" });
        // Kept per section: asked again, the turns are there; the page's talk is its own.
        await openCard(page, sid);
        await card.locator('[data-act="ask"]').click();
        await eventually("the kept turns", async () => (await page.locator("#note-tutor .msg").count()) === 2);
        await page.click('#note-tutor [data-act="close-tutor"]');
        await openMenu(page);
        await page.click("#agent-open");
        await page.locator("#note-form").waitFor({ state: "visible" });
        assert((await page.locator("#note-tutor .msg").count()) === 0, "the page shows the section's conversation");
        assert((await page.textContent("#note-goes")) === "Sends the text of this page to Fake Tutor.", "page sends line");
        await page.keyboard.press("Escape");
        noErrors(watch, "section " + name);
      });

      await suite.step("note agent (" + name + "): a note that holds a problem gets a first hint and the two next asks; the answer's long formula scrolls inside the sheet", async () => {
        const pid = "prob-" + name;
        await seedProblem(page, base, pg, pid);
        await fresh(page, base, pg);
        // The section's text on the paper draws its maths: never a raw "$x^2$".
        const plate = page.locator('#overlay [data-plate="' + pid + '"]');
        await plate.locator(".imath svg").first().waitFor();
        const plateText = (await plate.textContent()) ?? "";
        assert(!plateText.includes("$") && plateText.includes("Solve") && plateText.includes("for"), "the problem's text on the paper: " + plateText);
        await openCard(page, pid);
        const card = page.locator("#card-" + pid);
        await card.locator('[data-act="ask"]').click();
        await page.locator("#note-form").waitFor({ state: "visible" });
        await page.fill("#note-q", "How do I solve this?");
        await page.keyboard.press("Enter");
        await page.locator("#note-tutor .msg.tutor .hint").waitFor();
        const asks = page.locator('#note-tutor [role="group"][aria-label="Ask on"] button');
        await eventually("the two next asks", async () => (await asks.allInnerTexts()).join(" | ") === "A bigger hint | Show me the answer");
        assert(((await page.textContent("#note-tutor .msg.tutor .who")) ?? "").includes("a hint, not the answer"), "the first answer is not a hint");
        await page.screenshot({ path: join(shots, name + "-agent-problem-hint.png") });
        await asks.filter({ hasText: "Show me the answer" }).click();
        const box = page.locator("#note-tutor .msg.tutor .bmath").last();
        await box.waitFor();
        // The formula stays inside the sheet: its box ends at the sheet's edge or before, and scrolls sideways.
        const fit = await box.evaluate((b) => {
          const sheet = document.getElementById("note-tutor")!.getBoundingClientRect();
          const r = b.getBoundingClientRect();
          return { inside: r.right <= sheet.right + 1 && r.left >= sheet.left - 1, scrolls: b.scrollWidth > b.clientWidth, overflow: getComputedStyle(b).overflowX };
        });
        assert(fit.inside && fit.scrolls && fit.overflow === "auto", "the long formula: " + JSON.stringify(fit));
        // The full stop after the inline formula is kept with it: never alone on a line.
        const stop = await page.locator("#note-tutor .msg.tutor .answer .nobr").last().evaluate((s) => ({ text: s.textContent ?? "", math: s.querySelector("svg") !== null, nowrap: getComputedStyle(s).whiteSpace }));
        assert(stop.text.endsWith(".") && stop.math && stop.nowrap === "nowrap", "the full stop: " + JSON.stringify(stop));
        await page.screenshot({ path: join(shots, name + "-agent-problem-answer.png") });
        await noSideways(page, "the answer in the sheet");
        await page.click('#note-tutor [data-act="close-tutor"]');
        noErrors(watch, "problem note " + name);
      });

      await suite.step("note agent (" + name + "): a section not converted offers Ask about this; the sheet holds only the calm line and Convert", async () => {
        const uid = "raw-" + name;
        await seedUnconverted(page, base, pg, uid);
        await fresh(page, base, pg);
        await pressDot(page, '#overlay .handle[aria-controls="region-menu"]');
        const menu = page.locator(".region-sheet");
        await menu.locator('[data-act="ask"]').waitFor({ state: "visible" });
        await menu.locator('[data-act="ask"]').click();
        await page.locator("#note-tutor").waitFor({ state: "visible" });
        await eventually("the calm line", async () => ((await page.textContent("#note-tutor .nt-lede")) ?? "") === "Convert this section first, so the tutor can read it.");
        const convert = page.locator('#note-tutor [data-act="convert-section"]');
        assert(await convert.isVisible(), "no Convert in the sheet");
        assert((await page.locator("#note-tutor .btn.primary:visible").count()) === 1, "more than one primary action in the sheet");
        assert(!(await page.locator("#note-form").isVisible()) && !(await page.locator("#note-tutor .nt-thread").isVisible()), "a box or a conversation shows with nothing to send");
        await page.screenshot({ path: join(shots, name + "-agent-raw-section.png") });
        await convert.click();
        await page.locator("#note-tutor").waitFor({ state: "hidden" });
        await menu.locator('[data-act="convert"]').waitFor({ state: "visible" });
        await page.keyboard.press("Escape");
        noErrors(watch, "unconverted section " + name);
      });

      await suite.step("note agent (" + name + "): an explainer made from the section links back to it, and is found by meaning", async () => {
        const made = await page.request.post(base + "/api/explainers/make", { data: { note: { page: pg, section: sid, text: SECTION_TEXT } } });
        const id = ((await made.json()) as { explainer: { id: string } }).explainer.id;
        const graph = (await (await page.request.get(base + "/api/explainers/graph")).json()) as { edges: { from: string; to: string }[] };
        assert(graph.edges.some((e) => e.from === "explainer:" + id && e.to === "note:" + pg + "/" + sid), "no edge back to the note");
        await fresh(page, base, pg);
        await openCard(page, sid);
        const card = page.locator("#card-" + sid);
        const link = card.locator('[data-act="explainers"]');
        await link.waitFor({ state: "visible" });
        assert((await link.textContent()) === "Explainers: 1" && (await link.getAttribute("href")) === "/paj.html#x/" + encodeURIComponent(id), "the explainers link: " + (await link.getAttribute("href")));
        // Its name says the title's formulas in words: never raw LaTeX.
        const linkName = (await link.getAttribute("aria-label")) ?? "";
        assert(linkName.startsWith("Explainers: 1: ") && !/[$\\]/.test(linkName), "the link's name: " + linkName);
        await page.screenshot({ path: join(shots, name + "-agent-explainers.png") });
        // Search by meaning: switched on, the explainer's title, gist and step ideas are indexed, text only.
        await page.request.put(base + "/api/search/meaning", { data: { on: true } });
        await eventually("the explainer is indexed by its meaning text", async () => server.embedded.some((t) => t.startsWith(FAKE_EXPLAINER.title) && t.includes(FAKE_EXPLAINER.steps[1]!.idea) && !t.includes("\\lim")));
        await openMenu(page);
        await eventually("found by meaning under Explainers", async () => {
          await page.fill(PANEL + ' input[type="search"]', "close in but never there");
          await page.press(PANEL + ' input[type="search"]', "Enter");
          await page.waitForLoadState("networkidle");
          return (await page.locator(PANEL + " .menu-explainers").isVisible()) && ((await page.textContent(PANEL + " .menu-explainers")) ?? "").includes(FAKE_EXPLAINER.title);
        });
        await page.screenshot({ path: join(shots, name + "-agent-search.png") });
        await closeMenu(page);
        await page.request.put(base + "/api/search/meaning", { data: { on: false } });
        noErrors(watch, "explainers " + name);
      });
      await ctx.close();
    }
  } finally {
    await server.stop();
  }
}
