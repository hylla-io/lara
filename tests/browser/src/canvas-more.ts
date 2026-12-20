/**
 * What the endless canvas brought back from the old page: check my steps with its quiet marks, a
 * correction that asks why without blocking, a text section in the person's hand, a typed text
 * block with a highlight and inline math, smoothing a stroke and going back to the ink, and the
 * settings (paper, finger draws, clearing a page that asks first and is undone).
 */
import type { Page } from "playwright";
import { assert, eventually, noErrors, type Suite } from "./harness.ts";
import { chooseTool, closeMenu, draw, openCard, openRow } from "./notebook.ts";
import { penLine, type PenPoint } from "./strokes.ts";

const STEPS_LATEX = "\\begin{aligned} 2x + 2 &= 2(x + 1) \\\\ &= 2x + 1 \\\\ &= 3 \\end{aligned}";

async function fresh(page: Page, base: string, pageId: string): Promise<void> {
  await page.goto(base + "/?page=" + pageId);
  await page.locator("#ink").waitFor();
  await page.waitForLoadState("networkidle");
}

/** A region made and given a result by the API, as a conversion would leave it. */
async function convertedRegion(page: Page, base: string, pageId: string, id: string, y: number, result: Record<string, unknown>): Promise<void> {
  const put = await page.request.put(base + "/api/canvas/region", { data: { page: pageId, region: { id, rect: { x: 60, y, w: 320, h: 140 }, strokeIds: ["ink-" + id] } } });
  assert(put.ok(), "PUT region answered " + put.status());
  const res = await page.request.post(base + "/api/canvas/region/" + id + "/result", { data: { page: pageId, result } });
  assert(res.ok(), "POST result answered " + res.status());
}

interface StoredRegion {
  readonly id: string;
  readonly strokeIds: string[];
  readonly result?: { kind: string; text?: string; latex?: string; steps?: unknown[] };
}

async function regionsOf(page: Page, base: string, pageId: string): Promise<StoredRegion[]> {
  const res = await page.request.get(base + "/api/canvas?page=" + pageId);
  return ((await res.json()) as { regions: StoredRegion[] }).regions;
}

interface StoredStroke {
  readonly id: string;
  readonly shape?: unknown;
  readonly written?: { readonly id: string };
}

async function storedStrokes(page: Page, base: string, pageId: string): Promise<StoredStroke[]> {
  const res = await page.request.get(base + "/api/strokes?page=" + pageId);
  return ((await res.json()) as { strokes?: StoredStroke[] }).strokes ?? [];
}

async function drawnCount(page: Page): Promise<number> {
  const m = /Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "");
  return m ? Number(m[1]) : -1;
}

/** The rarer settings sit in the panel's closed "Pen and paper" row. */
const openSettings = (page: Page): Promise<void> => openRow(page, "settings");

/** Runs in the page: the largest alpha of the paper layer in a small square round a point on screen. */
function paperAlpha(args: { x: number; y: number }): number {
  const c = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
  const k = c.width / c.clientWidth;
  const r = 3;
  const data = c.getContext("2d")!.getImageData(Math.round(args.x * k) - r, Math.round(args.y * k) - r, 2 * r + 1, 2 * r + 1).data;
  let most = 0;
  for (let i = 3; i < data.length; i += 4) most = Math.max(most, data[i]!);
  return most;
}

async function viewOf(page: Page): Promise<{ x: number; y: number; scale: number }> {
  const v = ((await page.getAttribute("#ink", "data-view")) ?? "0,0,1").split(",").map(Number);
  return { x: v[0] ?? 0, y: v[1] ?? 0, scale: v[2] ?? 1 };
}

/** A wavy line of many readings, as a hand draws a curve. */
function wave(x: number, y: number): PenPoint[] {
  return Array.from({ length: 40 }, (_, i) => ({ x: x + i * 7, y: y + Math.sin(i / 3) * 18, pressure: 0.5 }));
}

export async function canvasMoreSteps(suite: Suite, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("canvas: check my steps puts a quiet mark between lines: equal, not equal with its line, could not tell", async () => {
    await convertedRegion(page, base, "more-steps", "steps1", 120, { kind: "latex", latex: STEPS_LATEX });
    const stored = (await regionsOf(page, base, "more-steps"))[0]!;
    // No math service runs here: its verdicts are given, the page's part is what is checked.
    await page.route("**/api/canvas/region/steps1/check-steps", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          pairs: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }],
          lines: ["2x + 2 = 2(x + 1)", "2x + 2 = 2x + 1", "2x + 2 = 3"],
          region: { ...stored, result: { ...stored.result, steps: [{ from: 0, to: 1, verdict: "equal" }, { from: 1, to: 2, verdict: "not-equal" }] } },
        }),
      }),
    );
    await fresh(page, base, "more-steps");
    // "Check my steps" is the converted card's one primary action; the card opens from the section's dot.
    await openCard(page, "steps1");
    await page.click('#overlay .result [data-act="check-steps"]');
    // With its ink gone, the section shows its result in place of the ink: the marks are there.
    const marks = page.locator('#overlay [data-plate="steps1"] .between');
    await eventually("two marks between three lines", async () => (await marks.count()) === 2);
    const labels = await marks.evaluateAll((list) => list.map((m) => m.getAttribute("aria-label")));
    assert(labels[0] === "Line 2 follows from line 1" && labels[1] === "Line 3 does not follow from line 2", "marks: " + labels.join(" | "));
    await page.unroute("**/api/canvas/region/steps1/check-steps");
    // The real route, with no math service: a plain sentence, never a crash.
    await page.click('#overlay .result [data-act="check-steps"]');
    await eventually("the refusal is said plainly", async () => ((await page.textContent("#message")) ?? "").includes("math service is not running"));
    watch.take();
    noErrors(watch, "check my steps");
  });

  await suite.step("canvas: a correction asks why beside the editor; an answer goes with the result, no answer sends no reason", async () => {
    await convertedRegion(page, base, "more-fix", "fix1", 120, { kind: "text", text: "helo wrld" });
    await page.route("**/api/hand", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ hand: null, progress: null }) }));
    await fresh(page, base, "more-fix");
    // The result stands in place of the ink; its card, opened by the dot, holds Edit.
    await page.locator('#overlay [data-plate="fix1"]', { hasText: "helo wrld" }).waitFor();
    await openCard(page, "fix1");
    const card = page.locator('#overlay .result[data-region="fix1"]');
    await card.getByRole("button", { name: /^Edit/ }).click();
    const why = page.locator("#overlay .fix .why");
    assert(!(await why.isVisible()), "the question showed before anything changed");
    await page.locator("#overlay .fix textarea").fill("hello wrld");
    await why.waitFor({ state: "visible" });
    await why.getByRole("button", { name: "The reader erred" }).click();
    const [sent] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/region/fix1/result")), page.locator("#overlay .fix").getByRole("button", { name: "Save" }).click()]);
    const body = sent.postDataJSON() as { reason?: string; result: { text: string } };
    assert(body.reason === "misread" && body.result.text === "hello wrld", "first save sent " + JSON.stringify(body));
    await page.locator('#overlay [data-plate="fix1"]', { hasText: "hello wrld" }).waitFor();
    await card.getByRole("button", { name: /^Edit/ }).click();
    await page.locator("#overlay .fix textarea").fill("hello world");
    const [again] = await Promise.all([page.waitForRequest((r) => r.url().endsWith("/region/fix1/result")), page.locator("#overlay .fix").getByRole("button", { name: "Save" }).click()]);
    const body2 = again.postDataJSON() as { reason?: string };
    assert(!("reason" in body2), "a save with no answer sent a reason: " + JSON.stringify(body2));
    noErrors(watch, "corrections");
  });

  await suite.step("canvas: a text section shows as my ink, typed or in my hand; with no hand stored, a link to the My hand page", async () => {
    // The card's head holds one toggle, "Show my ink"; In my hand and side by side are in its More.
    const head = await page.locator("#overlay .result:not([hidden]) .result-head button").allTextContents();
    assert(head.join("|") === "Show my ink", "the card's head: " + head.join("|"));
    const others = await page.locator('#overlay .result:not([hidden]) [role="group"][aria-label="Show"] button').allTextContents();
    assert(others.join("|") === "In my hand|Side by side with my ink", "More's show choices: " + others.join("|"));
    const more = page.locator("#overlay .result:not([hidden]) details.more");
    if (!(await more.evaluate((d: HTMLDetailsElement) => d.open))) await more.locator("> summary").click();
    // The choice is kept on the server for every device: its PUT lands before the page is left.
    await Promise.all([
      page.waitForResponse((res) => res.url().endsWith("/api/canvas/region") && res.request().method() === "PUT"),
      page.click('#overlay .result:not([hidden]) [data-act="show-hand"]'),
    ]);
    await page.locator('#overlay .result.in-hand a[href="/hand.html"]').waitFor();
    await page.unroute("**/api/hand");
    noErrors(watch, "in my hand");
  });

  await suite.step("canvas: the text tool places a typed block with a highlight and inline math; it is stored with no ink and search finds it", async () => {
    await fresh(page, base, "more-text");
    await chooseTool(page, "text");
    await draw(page, [{ x: 200, y: 400, pressure: 0.4 }, { x: 200, y: 400, pressure: 0.4 }]);
    const input = page.locator("#new-text");
    await input.waitFor();
    await input.fill("Area is $\\pi r^2$ for circles");
    await input.evaluate((t: HTMLTextAreaElement) => t.setSelectionRange(t.value.indexOf("circles"), t.value.length));
    await page.locator(".new-text").getByRole("button", { name: "Highlight" }).click();
    await page.locator(".new-text").getByRole("button", { name: "Save" }).click();
    let id = "";
    await eventually("a text region with no ink is stored", async () => {
      const r = (await regionsOf(page, base, "more-text"))[0];
      id = r?.id ?? "";
      return r !== undefined && r.strokeIds.length === 0 && r.result?.kind === "text" && r.result.text === "Area is $\\pi r^2$ for ==circles==";
    });
    // The block is its text on the paper, with no card round it.
    await page.locator("#overlay [data-plate] mark", { hasText: "circles" }).waitFor();
    assert((await page.locator("#overlay [data-plate] svg.math.inline").count()) === 1, "the inline math is not drawn");
    assert((await page.locator("#overlay .result:not([hidden])").count()) === 0, "a card shows at rest");
    const hits = ((await (await page.request.get(base + "/api/search?q=circles&mode=words")).json()) as { hits: { region?: string }[] }).hits;
    assert(hits.some((h) => h.region === id), "search did not find the text block: " + JSON.stringify(hits));
    await chooseTool(page, "pen");
    noErrors(watch, "text block");
  });

  await suite.step("canvas: one selected stroke is smoothed, and Back to my ink gives it back as written", async () => {
    await fresh(page, base, "more-smooth");
    await draw(page, wave(100, 300));
    await eventually("the stroke is stored", async () => (await storedStrokes(page, base, "more-smooth")).length === 1);
    const original = (await storedStrokes(page, base, "more-smooth"))[0]!.id;
    await chooseTool(page, "select");
    await draw(page, [{ x: 100, y: 300, pressure: 0.4 }, { x: 100, y: 300, pressure: 0.4 }]);
    // One stroke: Smooth and Back to my ink are under the bar's More.
    await page.click("#select-more");
    await page.locator("#select-smooth").waitFor({ state: "visible" });
    await page.click("#select-smooth");
    await eventually("a smooth stroke with the writing kept is stored", async () => {
      const list = await storedStrokes(page, base, "more-smooth");
      return list.length === 1 && list[0]!.shape !== undefined && list[0]!.written?.id === original;
    });
    await page.locator("#select-back").waitFor({ state: "visible" });
    await page.click("#select-back");
    await eventually("the ink as written is back", async () => {
      const list = await storedStrokes(page, base, "more-smooth");
      return list.length === 1 && list[0]!.id === original && list[0]!.shape === undefined;
    });
    await page.click("#select-done");
    await chooseTool(page, "pen");
    noErrors(watch, "smooth and back");
  });

  await suite.step("canvas: settings: grid paper moves with the canvas, a finger can draw, and clearing asks first and is undone", async () => {
    await fresh(page, base, "more-paper");
    for (let i = 0; i < 2; i++) await draw(page, penLine([500, 200 + i * 60], [700, 210 + i * 60]));
    await eventually("two strokes", async () => (await drawnCount(page)) === 2);
    await openRow(page, "paper");
    await page.click('[data-paper="grid"]');
    await closeMenu(page);
    // Grid lines fall every 32 canvas units: x = 320 is one, wherever the view is.
    const lineAt = async (): Promise<number> => {
      const v = await viewOf(page);
      return page.evaluate(paperAlpha, { x: (320 - v.x) * v.scale, y: (900 - v.y) * v.scale });
    };
    await eventually("a grid line is drawn", async () => (await lineAt()) > 0);
    await page.focus("#ink");
    await page.keyboard.press("ArrowRight");
    await eventually("the line moved with the canvas", async () => (await viewOf(page)).x > 5 && (await lineAt()) > 0);
    await openRow(page, "paper");
    await page.click('[data-paper="plain"]');
    await closeMenu(page);
    await eventually("plain paper has no line", async () => (await lineAt()) === 0);

    await openSettings(page);
    await page.click("#finger-draws");
    assert((await page.getAttribute("#finger-draws", "aria-checked")) === "true", "finger draws did not turn on");
    await closeMenu(page);
    // Clear of the palm guard's half second after the pen.
    await page.waitForTimeout(600);
    await draw(page, penLine([500, 400], [700, 420]), "touch");
    await eventually("the finger drew", async () => (await drawnCount(page)) === 3);
    await openSettings(page);
    await page.click("#finger-draws");

    await openRow(page, "page-more");
    await page.click("#clear-page");
    assert(((await page.textContent("#clear-question")) ?? "").includes("3 strokes"), "the question does not say how many");
    await page.click("#clear-keep");
    assert((await drawnCount(page)) === 3, "Keep cleared the page");
    await page.click("#clear-page");
    await page.click("#clear-yes");
    await eventually("the page is empty, here and on the server", async () => (await drawnCount(page)) === 0 && (await storedStrokes(page, base, "more-paper")).length === 0, 10_000);
    await page.click("#undo");
    await eventually("undo brings the ink back", async () => (await drawnCount(page)) === 3 && (await storedStrokes(page, base, "more-paper")).length === 3, 10_000);
    await closeMenu(page);
    noErrors(watch, "settings");
  });
}
