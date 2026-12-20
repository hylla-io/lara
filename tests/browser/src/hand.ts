/**
 * "My hand": the calm start, the full-screen walk (a word written with synthesised Pencil events,
 * Next, a palm on Next while the Pencil is down doing nothing, the page turned and the writing
 * kept upright, two fingers twisting it), and stopping early to see the hand built from what was
 * written. (hand-pages.ts presses every control at iPad and phone sizes, light and dark.)
 *
 * Run alone: bun src/hand.ts [--shots <folder>]
 */
import { shotsDir } from "./test-tmp.ts";
import { mkdir } from "node:fs/promises";

import { join } from "node:path";
import { type Page, webkit } from "playwright";
import { BUILTIN_HAND, write } from "../../../packages/handstil/src/index.ts";
import { assert, eventually, noErrors, Suite, type Suite as SuiteType, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { startServer } from "./server.ts";
import { type PenPoint, playMany } from "./strokes.ts";

let nextPointer = 700;

export interface WalkLine {
  readonly text: string;
  readonly x0: number;
  readonly x1: number;
  readonly baseline: number;
  readonly xHeight: number;
}

/** Runs in the page: the walk's ruled lines in page units, and how the page shows on the stage (zoomed, panned, turned or not). */
export function walkGeometry(): { lines: WalkLine[]; m: [number, number, number, number, number, number]; text: string } {
  const stage = document.querySelector(".walk-stage")!.getBoundingClientRect();
  const guides = document.querySelector("#walk .walk-guides") as SVGSVGElement;
  const lines = [...document.querySelectorAll<SVGGElement>("#walk .walk-line")].map((g) => ({ text: g.dataset.text ?? "", x0: Number(g.dataset.x0), x1: Number(g.dataset.x1), baseline: Number(g.dataset.baseline), xHeight: Number(g.dataset.xHeight) }));
  const c = guides.getScreenCTM()!;
  return { lines, m: [c.a, c.b, c.c, c.d, c.e - stage.left, c.f - stage.top], text: document.querySelector("#walk-text")?.textContent ?? "" };
}

/** Page points to the stage's pixels, as the page itself draws them. */
export const onStage = (m: readonly number[], x: number, y: number): { x: number; y: number } => ({ x: m[0]! * x + m[2]! * y + m[4]!, y: m[1]! * x + m[3]! * y + m[5]! });

/** The prompt written in the built-in hand on the walk's ruled lines, each line from its start, as strokes in the stage's pixels. Only the lines asked for. */
export async function promptStrokes(page: Page, text?: string, only?: readonly number[]): Promise<PenPoint[][]> {
  const g = await page.evaluate(walkGeometry);
  const lines = text !== undefined ? [{ ...g.lines[0]!, text }] : g.lines;
  return lines.flatMap((l, i) => {
    if (only !== undefined && !only.includes(i)) return [];
    const size = l.xHeight / BUILTIN_HAND.metrics.xHeight;
    const w = write(l.text, BUILTIN_HAND, { seed: 9 + i, x: l.x0 + l.xHeight * 0.4, y: l.baseline, size, settings: { jitterScale: 0.4 } });
    return w.strokes.map((s) => s.samples.map((q) => ({ ...onStage(g.m, q.x, q.y), pressure: Math.max(0.15, Math.min(0.9, q.pressure)) })));
  });
}

/** Writes the current prompt (or only some of its lines) on the walk's surface with the Pencil. */
export async function writeCurrent(page: Page, text?: string, only?: readonly number[]): Promise<void> {
  const strokes = await promptStrokes(page, text, only);
  await page.evaluate(playMany, { selector: ".walk-stage", strokes, firstPointerId: nextPointer });
  nextPointer += strokes.length + 1;
  await page.locator(".walk-again:visible").waitFor();
}

/** The prompt as asked, its lines joined again. */
export const promptText = async (page: Page): Promise<string> => ((await page.textContent("#walk-text")) ?? "").replace(/\n/g, " ");

/** Writes the current prompt and presses Next; resolves when the next prompt shows. */
export async function writeAndNext(page: Page): Promise<string> {
  const before = await promptText(page);
  await writeCurrent(page);
  await page.click(".walk-next");
  await eventually("the next prompt", async () => (await promptText(page)) !== before);
  return before;
}

type Stored = { progress?: { entries?: Record<string, { status?: string; samples?: { baseline: number; xHeight: number; scale?: number; strokes: { samples: { x: number; y: number }[] }[] }[] }>; walk?: { patches?: Record<string, unknown[]>; handEdits?: unknown[]; setup?: { allCaps?: boolean; handed?: string }; turn?: number; zoom?: number; done?: string[] } } | null };
export async function stored(page: Page, base: string): Promise<Stored> {
  return (await (await page.request.get(base + "/api/hand")).json()) as Stored;
}

/** Runs in the page: pointer events of one kind on an element, with a click after a touch, as a finger makes. */
export function fire(args: { selector: string; type: string; pointerType: "pen" | "touch"; pointerId: number; x?: number; y?: number; click?: boolean }): void {
  const t = document.querySelector(args.selector)!;
  const r = t.getBoundingClientRect();
  const x = r.left + (args.x ?? r.width / 2);
  const y = r.top + (args.y ?? r.height / 2);
  t.dispatchEvent(new PointerEvent(args.type, { bubbles: true, cancelable: true, composed: true, pointerId: args.pointerId, pointerType: args.pointerType, isPrimary: args.pointerType === "pen", button: args.type === "pointermove" ? -1 : 0, buttons: args.type === "pointerup" ? 0 : 1, pressure: args.type === "pointerup" ? 0 : 0.5, width: 30, height: 30, clientX: x, clientY: y }));
  if (args.click) t.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
}

/** Each letter of a word, as stored, stands on its own baseline (letters with tails and tall f aside). */
export async function onTheLine(page: Page, base: string, word: string): Promise<void> {
  const entries = (await stored(page, base)).progress?.entries ?? {};
  for (const k of [...word].filter((ch) => /[a-z]/.test(ch) && !"gjpqyf".includes(ch))) {
    const s = entries[k]?.samples?.at(-1);
    if (s === undefined) continue;
    const bottom = Math.max(...s.strokes.flatMap((st) => st.samples.map((q) => q.y)));
    assert(Math.abs(bottom - s.baseline) < s.xHeight * 0.35, k + " is not on its line: its foot is " + (bottom - s.baseline).toFixed(1) + " px off");
  }
}

export async function handSteps(suite: SuiteType, page: Page, base: string, watch: { take(): string[] }): Promise<void> {
  await suite.step("hand: /hand.html opens on its calm start: one primary action and the rows; which hand and all caps live in the hand's settings", async () => {
    await page.goto(base + "/hand.html");
    await eventually("the gist", async () => !((await page.textContent("#start-gist")) ?? "").startsWith("Loading"));
    await page.waitForLoadState("networkidle");
    assert((await page.locator(".btn.primary:visible").count()) === 1, "the start has more or less than one primary action");
    assert((await page.textContent("#start-train")) === "Start training", "the action: " + (await page.textContent("#start-train")));
    assert((await page.locator("#start [data-all-caps], #start [data-handed]").count()) === 0, "which hand or all caps is on the start too");
    assert((await page.locator("[data-all-caps]").count()) === 1 && (await page.locator("[data-handed]").count()) === 2, "which hand or all caps is not there once");
    assert((await page.locator('#place [data-handed="right"]').getAttribute("aria-pressed")) === "true", "right-handed is not the default");
    // Letters with nothing written: the way to begin is a real control (a link that looks and acts as the one primary button).
    await page.goto(base + "/hand.html#hand");
    await page.locator("#hand-empty-train").waitFor({ state: "visible" });
    assert((await page.locator("#hand-empty-train").evaluate((a) => a.tagName === "A" && a.getAttribute("href") === "#walk" && a.classList.contains("btn") && a.classList.contains("primary"))), "Start training on the empty Letters is not a primary link to the walk");
    assert((await page.locator(".btn.primary:visible").count()) === 1, "the empty Letters has more or less than one primary action");
    await page.goto(base + "/hand.html");
    await eventually("the gist again", async () => !((await page.textContent("#start-gist")) ?? "").startsWith("Loading"));
    noErrors(watch, "opening /hand.html");
  });

  await suite.step("hand: the walk fills the screen: the prompt in a band of its own with ✕ at its left and the turn at its right, the pen in the notebook's pill, Next at the bottom right, the line's margins equal", async () => {
    await page.click("#start-train");
    await page.locator("#walk:not([hidden])").waitFor();
    const box = await page.locator("#walk").boundingBox();
    const view = page.viewportSize()!;
    assert(box !== null && box.width === view.width && box.height === view.height, "the walk does not fill the screen");
    assert((await promptText(page)) === "the", "the first prompt is " + (await promptText(page)));
    assert((await page.locator(".walk-guides line").count()) === 4, "not four guide lines");
    const shown = await page.locator("#walk button:visible").evaluateAll((bs) => bs.map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim() ?? ""));
    assert(JSON.stringify(shown) === JSON.stringify(["Stop here and see my hand", "Turn the page", "Write with the pen", "Next"]), "the walk shows " + shown.join(", "));
    // Close at the top left, as every full-screen editor has it; Next at the bottom right, where a line of writing ends.
    const close = (await page.locator(".walk-close").boundingBox())!;
    assert(close.x < 40 && close.y < 40, "✕ is not at the top left: " + JSON.stringify(close));
    const next = (await page.locator(".walk-next").boundingBox())!;
    assert(next.x > view.width * 0.75 && next.y > view.height * 0.85, "Next is not at the bottom right: " + JSON.stringify(next));
    // The tools are the notebook's pill, its look and all.
    assert(await page.locator("#walk .toolpill .tool.walk-pen").isVisible(), "the walk's tools are not the notebook's pill");
    // The prompt's band: nothing of the surface, no ink and no line, reaches into it.
    const band = (await page.locator(".walk-top").boundingBox())!;
    const stage = (await page.locator(".walk-stage").boundingBox())!;
    assert(stage.y >= band.y + band.height - 0.5, "the writing surface starts inside the prompt's band");
    assert((await page.locator(".walk-stage").evaluate((s) => getComputedStyle(s).overflow)) === "hidden", "ink can leave the writing surface");
    // The line keeps the same room at its left and its right, clear of the pill.
    const line = (await page.locator(".walk-line .walk-base").boundingBox())!;
    const pill = (await page.locator("#walk .toolpill").boundingBox())!;
    const left = line.x - stage.x;
    const right = stage.x + stage.width - (line.x + line.width);
    assert(Math.abs(left - right) <= 4, "the line's margins differ: " + left.toFixed(0) + " at the left, " + right.toFixed(0) + " at the right");
    assert(line.x >= pill.x + pill.width + 8, "the line runs under the pill");
    assert(await page.locator("#app").evaluate((a) => (a as HTMLElement).inert), "the page under the walk is not inert");
    noErrors(watch, "opening the walk");
  });

  await suite.step("hand: a written word is taken in, Write again shows, and Next asks for the next word", async () => {
    await writeCurrent(page);
    assert((await page.locator(".walk-ink path").count()) > 2, "the writing did not draw");
    assert((await page.textContent(".walk-again")) === "Write again", "the button reads " + (await page.textContent(".walk-again")));
    await page.click(".walk-again");
    await eventually("Write again cleared the writing", async () => (await page.locator(".walk-ink path").count()) === 0);
    assert(await page.locator(".walk-again").isHidden(), "Write again shows with nothing written");
    const was = await writeAndNext(page);
    assert(was === "the" && (await promptText(page)) === "and", "the walk went from " + was + " to " + (await promptText(page)));
    await eventually("t, h and e saved as trained", async () => {
      const e = (await stored(page, base)).progress?.entries ?? {};
      return ["t", "h", "e"].every((k) => e[k]?.status === "accepted");
    }, 10_000);
    noErrors(watch, "writing a word");
  });

  await suite.step("hand: a palm on Next while the Pencil is down, or just after it lifts, does nothing", async () => {
    const before = await promptText(page);
    await page.evaluate(fire, { selector: ".walk-stage", type: "pointerdown", pointerType: "pen" as const, pointerId: 901, x: 200, y: 300 });
    await page.evaluate(fire, { selector: ".walk-next", type: "pointerdown", pointerType: "touch" as const, pointerId: 902 });
    await page.evaluate(fire, { selector: ".walk-next", type: "pointerup", pointerType: "touch" as const, pointerId: 902, click: true });
    await page.evaluate(fire, { selector: ".walk-stage", type: "pointerup", pointerType: "pen" as const, pointerId: 901, x: 200, y: 300 });
    await page.evaluate(fire, { selector: ".walk-next", type: "pointerdown", pointerType: "touch" as const, pointerId: 903 });
    await page.evaluate(fire, { selector: ".walk-next", type: "pointerup", pointerType: "touch" as const, pointerId: 903, click: true });
    assert((await promptText(page)) === before, "a palm pressed Next: " + (await promptText(page)));
    // The Pencil's own dot is cleared; the keyboard always works.
    await page.click(".walk-again");
    await page.focus(".walk-next");
    await page.keyboard.press("Enter");
    await eventually("Next by the keyboard", async () => (await promptText(page)) !== before);
    noErrors(watch, "a palm on Next");
  });

  await suite.step("hand: the page turns by its handle and by a two-finger twist, and writing on it is kept upright", async () => {
    await page.focus(".walk-handle");
    for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
    assert((await page.getAttribute(".walk-handle", "aria-valuenow")) === "30", "the handle did not turn the page to 30°");
    assert(/rotate\(30deg\)/.test((await page.locator(".walk-sheet").getAttribute("style")) ?? ""), "the sheet is not turned");
    assert(await page.locator(".walk-upright").isVisible(), "no Upright on a turned page");
    const word = await writeAndNext(page);
    await eventually("the turned writing saved", async () => {
      const e = (await stored(page, base)).progress?.entries ?? {};
      return [...word].every((k) => e[k]?.status === "accepted");
    }, 10_000);
    // Each letter sits on its baseline as written: kept upright, not along the turned line.
    await onTheLine(page, base, word);
    await page.click(".walk-upright");
    await eventually("upright again", async () => (await page.getAttribute(".walk-handle", "aria-valuenow")) === "0");
    // Two fingers twist it.
    const at = (id: number, type: string, x: number, y: number) => page.evaluate(fire, { selector: ".walk-stage", type, pointerType: "touch" as const, pointerId: id, x, y });
    await at(911, "pointerdown", 300, 400);
    await at(912, "pointerdown", 500, 400);
    await at(912, "pointermove", 500, 450);
    await at(912, "pointermove", 490, 520);
    await at(911, "pointerup", 300, 400);
    await at(912, "pointerup", 490, 520);
    const turned = Number(await page.getAttribute(".walk-handle", "aria-valuenow"));
    assert(turned > 20 && turned < 60, "two fingers did not twist the page: " + turned);
    await page.click(".walk-upright");
    await eventually("upright after the twist", async () => (await page.getAttribute(".walk-handle", "aria-valuenow")) === "0");
    // Upright is kept on the server before the next step: later steps on this server open the walk as it was left.
    await eventually("the upright page kept with the hand", async () => (await stored(page, base)).progress?.walk?.turn === 0, 10_000);
    noErrors(watch, "turning the page");
  });

  await suite.step("hand: the walk's controls are reached by keyboard with names", async () => {
    await checkKeyboard(page, "the walk");
    noErrors(watch, "walk keyboard");
  });

  await suite.step("hand: ✕ stops here and shows the hand built from what was written", async () => {
    await page.click(".walk-close");
    await page.locator("#walk").waitFor({ state: "hidden" });
    assert(new URL(page.url()).hash === "#hand", "✕ went to " + page.url());
    assert((await page.textContent("#place-h")) === "Letters", "the heading: " + (await page.textContent("#place-h")));
    const chips = await page.locator(".glyph-chip").allTextContents();
    for (const c of ["t", "h", "e"]) assert(chips.includes(c), "the hand has no " + c + ": " + chips.join(" "));
    assert(await page.locator(".hand-line svg path").first().isVisible(), "no line written in the hand");
    assert(!(await page.locator("#app").evaluate((a) => (a as HTMLElement).inert)), "the page stayed inert");
    await checkKeyboard(page, "your hand");
    noErrors(watch, "stopping early");
  });
}

if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 ? process.argv[i + 1]! : await shotsDir("lara-hand-shots-");
  await mkdir(shots, { recursive: true });
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1024, height: 1366 }, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    await handSteps(suite, page, server.base, watch);
    await ctx.close();
    const { handPagesSteps } = await import("./hand-pages.ts");
    await handPagesSteps(suite, browser, server.base, shots, { explainers: false });
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("shots: " + shots);
  console.log(suite.failed.length === 0 ? "all " + suite.outcomes.length + " steps passed" : suite.failed.length + " of " + suite.outcomes.length + " steps failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
