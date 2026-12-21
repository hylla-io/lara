/**
 * "Train your hand" behaves like the notebook's page, at iPad and phone sizes, light and dark:
 * one finger pans and draws nothing; a pinch zooms and the letters written after it are kept at
 * the same size in real units, with the zoom beside them; a two-finger tap undoes, a hold undoes
 * again and again, three fingers redo (with "Draw with a finger" on, so the fingers write the
 * strokes); the eraser at two dragged sizes takes the right strokes and its size is kept for every
 * device; a long line wraps onto ruled lines and, after a lift near the edge, the view goes on to
 * the next line; each pen tip shows its own icon, name and sample. Every wait is for a state.
 *
 * Run alone: bun src/hand-train.ts [--shots <folder>]
 */
import { mkdir, mkdtemp } from "node:fs/promises";
import { testTmpBase } from "./test-tmp.ts";
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { BUILTIN_HAND, write } from "../../../packages/handstil/src/index.ts";
import { fire, onStage, stored, walkGeometry, writeCurrent } from "./hand.ts";
import { assert, eventually, noErrors, Suite, type Suite as SuiteType, watchPage } from "./harness.ts";
import { checkKeyboard } from "./keyboard.ts";
import { noOverlap, shotName, wholeOnScreen } from "./look.ts";
import { startServer } from "./server.ts";
import { type PenPoint, playMany, playStroke } from "./strokes.ts";

const SIZES = [
  ["ipad", { width: 1180, height: 820 }, "light"],
  ["phone", { width: 390, height: 844 }, "light"],
  ["ipad-dark", { width: 1180, height: 820 }, "dark"],
  ["phone-dark", { width: 390, height: 844 }, "dark"],
] as const;

/** The view as the stage says it: page x, page y, zoom. */
const viewOf = async (page: Page): Promise<[number, number, number]> => ((await page.getAttribute(".walk-stage", "data-view")) ?? "0,0,1").split(",").map(Number) as [number, number, number];
const inkCount = (page: Page): Promise<number> => page.locator(".walk-ink path").count();
let pointer = 4000;

/** One finger (or several, each its own pointer) on the stage: down, moves, up, in stage pixels. */
async function touches(page: Page, steps: readonly { id: number; type: "pointerdown" | "pointermove" | "pointerup"; x: number; y: number }[]): Promise<void> {
  for (const s of steps) await page.evaluate(fire, { selector: ".walk-stage", type: s.type, pointerType: "touch" as const, pointerId: s.id, x: s.x, y: s.y });
}

/** Runs in the page: a drag on the eraser's size, from its middle to a fraction of its track (0 bottom, 1 top), and whether the ring showed meanwhile. */
function dragSize(args: { to: number; id: number }): { ring: boolean; size: string } {
  const t = document.querySelector(".walk-eraser-size")!;
  const track = t.querySelector(".size-track")!.getBoundingClientRect();
  const x = track.left + track.width / 2;
  const y = (f: number): number => track.bottom - track.height * f;
  // The Pencil drags it: a finger just after writing is a palm and presses nothing.
  const ev = (type: string, f: number, buttons: number): boolean => t.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: args.id, pointerType: "pen", isPrimary: true, buttons, pressure: buttons ? 0.5 : 0, clientX: x, clientY: y(f) }));
  ev("pointerdown", 0.5, 1);
  for (let i = 1; i <= 6; i++) ev("pointermove", 0.5 + ((args.to - 0.5) * i) / 6, 1);
  const r = document.querySelector<HTMLElement>(".size-preview");
  const ring = r !== null && !r.hidden && r.getBoundingClientRect().width > 0;
  const size = r?.style.width ?? "";
  ev("pointerup", args.to, 0);
  return { ring, size };
}

/** Skips prompts (Next on an empty page) until the walk asks for a line. */
async function toALine(page: Page): Promise<void> {
  for (let i = 0; i < 40 && !/^Write this line/.test((await page.textContent("#walk-say")) ?? ""); i++) {
    if (await page.locator(".walk-again").isVisible()) await page.click(".walk-again");
    const before = await page.textContent("#walk-text");
    await page.click(".walk-next");
    await eventually("the next prompt", async () => (await page.textContent("#walk-text")) !== before);
  }
  assert(/^Write this line/.test((await page.textContent("#walk-say")) ?? ""), "the walk never asked for a line");
}

/** Line `i` of the prompt written so that it ends near the line's end, as strokes in stage pixels. */
async function lineToEnd(page: Page, i: number): Promise<PenPoint[][]> {
  const g = await page.evaluate(walkGeometry);
  const l = g.lines[i]!;
  const size = l.xHeight / BUILTIN_HAND.metrics.xHeight;
  const w = write(l.text, BUILTIN_HAND, { seed: 5, x: 0, y: l.baseline, size, settings: { jitterScale: 0.3 } });
  const right = Math.max(...w.strokes.flatMap((s) => s.samples.map((q) => q.x)));
  const k = ((l.x1 - l.x0) * 0.94) / right;
  return w.strokes.map((s) => s.samples.map((q) => ({ ...onStage(g.m, l.x0 + q.x * k, q.y), pressure: 0.5 })));
}

export async function handTrainSteps(suite: SuiteType, browser: Browser, base: string, shots: string): Promise<void> {
  for (const [name, viewport, colorScheme] of SIZES) {
    const phone = viewport.width < 600;
    const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme });
    const page = await ctx.newPage();
    const watch = watchPage(page);
    const shot = (what: string) => page.screenshot({ path: join(shots, shotName(viewport, colorScheme, "train-" + what)), animations: "disabled" });
    const mid = { x: viewport.width * (phone ? 0.55 : 0.5), y: viewport.height * 0.55 };
    // Each size walks from the start, with no writing kept yet: the walk this page loads has nothing done yet (the server keeps
    // one hand for the whole suite, and earlier sizes moved its walk on).
    await page.route("**/api/hand", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      const res = await route.fetch();
      const body = (await res.json().catch(() => null)) as { progress?: { walk?: Record<string, unknown>; entries?: unknown } } | null;
      if (body?.progress?.walk) body.progress.walk = { ...body.progress.walk, done: [], again: [], zoom: 1, turn: 0 };
      // And no letter holds the most writings it can, so what this size writes is taken in.
      if (body?.progress) body.progress.entries = {};
      await route.fulfill({ response: res, json: body });
    });

    await suite.step("train " + name + ": the lines are a natural size; one finger pans the page and draws nothing; keys pan, zoom and turn", async () => {
      await page.goto(base + "/hand.html#walk");
      await page.locator("#walk:not([hidden])").waitFor();
      await page.keyboard.press("0");
      await eventually("zoom 1", async () => (await viewOf(page))[2] === 1);
      await shot("empty");
      const g = await page.evaluate(walkGeometry);
      const onScreen = g.lines[0]!.xHeight * g.m[3];
      assert(Math.abs(onScreen - 23.4) < 0.5, "the x-height on the screen is " + onScreen + " px, not 4.5 mm");
      const before = await viewOf(page);
      const id = ++pointer;
      await touches(page, [{ id, type: "pointerdown", x: mid.x, y: mid.y }, { id, type: "pointermove", x: mid.x + 30, y: mid.y + 10 }, { id, type: "pointermove", x: mid.x + 80, y: mid.y + 30 }, { id, type: "pointerup", x: mid.x + 80, y: mid.y + 30 }]);
      const after = await viewOf(page);
      assert(Math.abs(before[0] - after[0] - 80) < 0.5 && Math.abs(before[1] - after[1] - 30) < 0.5, "one finger did not pan: " + before + " → " + after);
      assert((await inkCount(page)) === 0, "a finger drew on the page");
      await page.keyboard.press("ArrowRight");
      assert((await viewOf(page))[0] > after[0], "the arrow key did not move the page");
      await page.keyboard.press("+");
      await eventually("+ zooms in", async () => (await viewOf(page))[2] === 1.25);
      await page.keyboard.press("]");
      await eventually("] turns the page", async () => (await page.getAttribute(".walk-handle", "aria-valuenow")) === "5");
      await page.keyboard.press("\\");
      await eventually("\\ stands it upright", async () => (await page.getAttribute(".walk-handle", "aria-valuenow")) === "0");
      await page.keyboard.press("0");
      noErrors(watch, "pan " + name);
    });

    await suite.step("train " + name + ": a pinch zooms; what is written after it is kept at the same size in real units, with its zoom", async () => {
      await page.keyboard.press("0");
      await eventually("zoom 1", async () => (await viewOf(page))[2] === 1);
      // Two fingers apart: from 120 px between them to 300.
      const a = ++pointer;
      const b = ++pointer;
      const y = mid.y;
      await touches(page, [{ id: a, type: "pointerdown", x: mid.x - 60, y }, { id: b, type: "pointerdown", x: mid.x + 60, y }]);
      for (let i = 1; i <= 6; i++) await touches(page, [{ id: a, type: "pointermove", x: mid.x - 60 - 15 * i, y }, { id: b, type: "pointermove", x: mid.x + 60 + 15 * i, y }]);
      await touches(page, [{ id: a, type: "pointerup", x: mid.x - 150, y }, { id: b, type: "pointerup", x: mid.x + 150, y }]);
      const z = (await viewOf(page))[2];
      assert(Math.abs(z - 2.5) < 0.02, "the pinch zoomed to " + z);
      await eventually("the zoom kept with the hand", async () => Math.abs(((await stored(page, base)).progress?.walk?.zoom ?? 0) - 2.5) < 0.02, 10_000);
      const g = await page.evaluate(walkGeometry);
      assert(Math.abs(g.lines[0]!.xHeight * g.m[3] - 23.4 * 2.5) < 1, "the lines did not grow on the screen");
      const text = async (): Promise<string> => ((await page.textContent("#walk-text")) ?? "").replace(/\n/g, " ");
      const zoomed = await text();
      await writeCurrent(page);
      await shot("zoomed");
      await page.click(".walk-next");
      await eventually("taken in", async () => (await text()) !== zoomed);
      // The next prompt at zoom 1, as before the pinch.
      await page.keyboard.press("0");
      await eventually("zoom 1", async () => (await viewOf(page))[2] === 1);
      const plain = await text();
      await writeCurrent(page);
      await page.click(".walk-next");
      await eventually("taken in", async () => (await text()) !== plain);
      const keys = (t: string) => [...new Set([...t].filter((c) => /[a-zA-Z0-9]/.test(c)))];
      type Entries = NonNullable<NonNullable<Awaited<ReturnType<typeof stored>>["progress"]>["entries"]>;
      const kept = (entries: Entries, t: string, scale: number) => keys(t).flatMap((k) => (entries[k]?.samples ?? []).filter((s) => s.scale !== undefined && Math.abs(s.scale - scale) < 0.02).map((s) => ({ k, s })));
      let at2: ReturnType<typeof kept> = [];
      let at1: ReturnType<typeof kept> = [];
      // The hand is saved a moment after Next: wait for both prompts' letters on the server.
      await eventually("letters kept with their zoom", async () => {
        const entries = (await stored(page, base)).progress?.entries ?? {};
        at2 = kept(entries, zoomed, 2.5);
        at1 = kept(entries, plain, 1);
        return at2.length > 0 && at1.length > 0;
      }, 10_000);
      for (const { k, s } of [...at2, ...at1]) {
        assert(Math.abs(s.xHeight - 23.4) < 0.01, k + " was kept at an x-height of " + s.xHeight + " units, not 4.5 mm");
        const ys = s.strokes.flatMap((st) => st.samples.map((q) => q.y));
        const h = (Math.max(...ys) - Math.min(...ys)) / s.xHeight;
        assert(h > 0.4 && h < 2.6, k + " is " + h.toFixed(2) + " x-heights tall: not the size it was written");
      }
      await page.keyboard.press("0");
      noErrors(watch, "pinch " + name);
    });

    await suite.step("train " + name + ": the eraser at two dragged sizes takes the right strokes, and its size is kept for every device", async () => {
      await page.keyboard.press("0");
      const x0 = phone ? 140 : 450;
      const x1 = phone ? 270 : 750;
      const ys = [mid.y - 30, mid.y, mid.y + 30];
      await page.evaluate(playMany, { selector: ".walk-stage", strokes: ys.map((y) => [{ x: x0, y, pressure: 0.5 }, { x: (x0 + x1) / 2, y, pressure: 0.5 }, { x: x1, y, pressure: 0.5 }]), firstPointerId: (pointer += 4) });
      await eventually("three strokes", async () => (await inkCount(page)) === 3);
      const v = await viewOf(page);
      await page.click(".walk-eraser");
      assert((await page.getAttribute(".walk-eraser", "aria-pressed")) === "true", "the eraser is not chosen");
      // Pressed again, the eraser opens its panel (the notebook's own): its size and its way.
      await page.click(".walk-eraser");
      await page.locator(".walk-eraser-size").waitFor();
      // Whole strokes here: a pass takes each stroke it touches (the precise way is the notebook's step "pill").
      await page.click('#walk-eraser-panel [data-eraser-mode="stroke"]');
      await eventually("whole strokes kept for every device", async () => {
        const res = await page.request.get(base + "/api/settings");
        return ((await res.json()) as { writing?: { eraserMode?: string } }).writing?.eraserMode === "stroke";
      }, 10_000);
      const small = await page.evaluate(dragSize, { to: 0.02, id: ++pointer });
      assert(small.ring, "no ring of the real size while dragging");
      const smallPt = Number(await page.getAttribute(".walk-eraser-size", "aria-valuenow"));
      assert(smallPt <= 3, "the small size is " + smallPt + " pt");
      // The eraser's panel opens under the prompt's band, whole on the screen.
      await noOverlap(page, ".walk-top", "#walk-eraser-panel", "the eraser's panel");
      await wholeOnScreen(page, "#walk-eraser-panel", "the eraser's panel");
      await shot("eraser");
      // A press on the page with a panel open only puts the panel away; Escape does it from the keys.
      await page.focus(".walk-eraser-size");
      await page.keyboard.press("Escape");
      await eventually("Escape put the eraser's panel away", async () => await page.locator("#walk-eraser-panel").isHidden());
      const pass = (y0: number, y1: number) => page.evaluate(playStroke, { selector: ".walk-stage", points: [{ x: (x0 + x1) / 2, y: y0, pressure: 0.5 }, { x: (x0 + x1) / 2 + 2, y: y1, pressure: 0.5 }], pointerType: "pen" as const, pointerId: ++pointer });
      assert((await viewOf(page)).join() === v.join(), "the view moved under the strokes");
      await pass(mid.y - 6, mid.y + 6);
      await eventually("the middle stroke erased", async () => (await inkCount(page)) === 2);
      const left = await page.locator(".walk-ink path").evaluateAll((ps) => ps.map((p) => Math.round((p.getBoundingClientRect().top + p.getBoundingClientRect().bottom) / 2)));
      assert(left.length === 2 && left.every((y) => Math.abs(y - mid.y) > 20), "the small eraser took the wrong stroke: " + left.join(", "));
      await page.click(".walk-undo");
      await eventually("undone", async () => (await inkCount(page)) === 3);
      // Pressed again, the eraser's panel opens.
      await page.click(".walk-eraser");
      await page.locator(".walk-eraser-size").waitFor();
      const large = await page.evaluate(dragSize, { to: 1, id: ++pointer });
      // The eraser pressed again puts its panel away too.
      await page.click(".walk-eraser");
      await eventually("the eraser put its panel away", async () => await page.locator("#walk-eraser-panel").isHidden());
      assert(large.ring && parseFloat(large.size) > parseFloat(small.size) * 10, "the ring did not grow: " + small.size + " → " + large.size);
      assert(Number(await page.getAttribute(".walk-eraser-size", "aria-valuenow")) === 72, "the large size is not 72 pt");
      await pass(mid.y - 3, mid.y + 3);
      await eventually("all three erased", async () => (await inkCount(page)) === 0);
      await eventually("the size kept for every device", async () => {
        const res = await page.request.get(base + "/api/settings");
        const w = ((await res.json()) as { writing?: { toolSizes?: { eraser?: number } } }).writing;
        return w?.toolSizes?.eraser === 72;
      }, 10_000);
      await page.click(".walk-undo");
      await eventually("all back", async () => (await inkCount(page)) === 3);
      // Precise, as the notebook's: the same pass cuts each stroke in two where it went; Undo makes them whole again.
      await page.click(".walk-eraser");
      await page.click('#walk-eraser-panel [data-eraser-mode="precise"]');
      // Small, so the pass cuts each line and leaves both ends (a large one on a phone takes the short lines whole).
      await page.focus(".walk-eraser-size");
      await page.keyboard.press("Home");
      await page.click(".walk-eraser");
      await eventually("the panel away before the precise pass", async () => await page.locator("#walk-eraser-panel").isHidden());
      await pass(mid.y - 40, mid.y + 40);
      await eventually("three strokes cut in two", async () => (await inkCount(page)) === 6).catch(async (e: Error) => {
        throw new Error(e.message + ": " + (await inkCount(page)) + " paths, eraser " + (await page.getAttribute(".walk-eraser-size", "aria-valuenow")) + " pt, " + (await page.getAttribute('#walk-eraser-panel [data-eraser-mode="precise"]', "aria-pressed")));
      });
      await page.click(".walk-undo");
      await eventually("whole again", async () => (await inkCount(page)) === 3);
      await page.click(".walk-pen");
      await page.click(".walk-again");
      await eventually("cleared", async () => (await inkCount(page)) === 0);
      noErrors(watch, "eraser " + name);
    });

    await suite.step("train " + name + ": a long line wraps onto ruled lines; after a lift near the edge the view goes to the next line", async () => {
      await page.keyboard.press("0");
      if (!phone) for (let i = 0; i < 5; i++) await page.keyboard.press("+");
      await toALine(page);
      const g = await page.evaluate(walkGeometry);
      assert(g.lines.length >= 2 && g.text.includes("\n"), "the line did not wrap: " + JSON.stringify(g.lines.map((l) => l.text)));
      assert((await page.locator(".walk-line").count()) === g.lines.length, "not one ruled line for each line of the prompt");
      const before = await viewOf(page);
      await page.evaluate(playMany, { selector: ".walk-stage", strokes: await lineToEnd(page, 0), firstPointerId: (pointer += 60) });
      const pitch = g.lines[1]!.baseline - g.lines[0]!.baseline;
      // Wait for the glide's end, not a frame near it (the stage gives the view to a hundredth).
      await eventually("the view went to the next line", async () => Math.abs((await viewOf(page))[1] - before[1] - pitch) < 0.02, 5000);
      const after = await viewOf(page);
      const g2 = await page.evaluate(walkGeometry);
      const start = onStage(g2.m, g2.lines[1]!.x0, g2.lines[1]!.baseline);
      assert(start.x > 0 && start.x < viewport.width * 0.3 && Math.abs(start.y - onStage(g.m, g.lines[0]!.x0, g.lines[0]!.baseline).y) < 1, "the next line is not under the hand: " + JSON.stringify(start) + " view " + after);
      await shot("wrapped");
      await writeCurrent(page, undefined, [1]);
      const prompt = ((await page.textContent("#walk-text")) ?? "").replace(/\n/g, " ");
      await page.click(".walk-next");
      await eventually("taken in", async () => ((await page.textContent("#walk-text")) ?? "").replace(/\n/g, " ") !== prompt);
      const second = [...g.lines[1]!.text].filter((c) => /[a-z]/i.test(c));
      await eventually("a letter of the second line cut on its own line (" + second.join("") + ")", async () => {
        const entries = (await stored(page, base)).progress?.entries ?? {};
        return second.some((c) => entries[c]?.samples?.some((s) => Math.abs(s.baseline - g.lines[1]!.baseline) < 0.01));
      }, 10_000);
      await page.keyboard.press("0");
      noErrors(watch, "wrap " + name);
    });

    await suite.step("train " + name + ": the pen opens its tip, width, steadiness and writing size; every control has a name and 44 px", async () => {
      // The pen is the tool already: pressed again, it opens.
      await page.click(".walk-pen");
      await page.locator("#walk-pen-panel").waitFor();
      assert((await page.getAttribute(".walk-pen", "aria-expanded")) === "true", "the pen did not open");
      const tips = await page.locator(".walk-panel .tip svg.tip-icon").evaluateAll((s) => s.map((x) => x.innerHTML));
      assert(new Set(tips).size === 3, "the walk's tips do not each have an icon of their own");
      await page.focus("#walk-zoom");
      await page.keyboard.press("ArrowRight");
      await eventually("the writing size", async () => (await viewOf(page))[2] > 1);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll("#walk button, #walk input, #walk [role=slider]")]
          .filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && e.closest("[hidden]") === null; })
          .filter((e) => { const r = e.getBoundingClientRect(); return r.height < 44 || r.width < 44; })
          .map((e) => (e.getAttribute("aria-label") ?? e.id ?? e.textContent ?? "").slice(0, 30)),
      );
      assert(small.length === 0, "walk targets under 44 px: " + small.join(", "));
      // The pen's panel never covers the prompt: it opens under the band, whole on the screen, a phone's too.
      await noOverlap(page, ".walk-top", "#walk-pen-panel", "the pen's panel");
      await wholeOnScreen(page, "#walk-pen-panel, #walk-pen-panel button, #walk-pen-panel input, #walk-pen-panel [role=slider]", "the pen's panel");
      // Line thickness and Writing size: two sizes, two plain names; no note under them says what a pinch does.
      assert((await page.textContent("#walk-pen-panel .size-label")) === "Line thickness", "the pen's size reads " + (await page.textContent("#walk-pen-panel .size-label")));
      assert(!/Pinch/.test(await page.locator("#walk-pen-panel").innerText()), "a note in the pen's panel");
      await shot("pen");
      await checkKeyboard(page, "the walk's tools " + name);
      await page.focus("#walk-zoom");
      await page.keyboard.press("Escape");
      await eventually("the pen closed", async () => (await page.getAttribute(".walk-pen", "aria-expanded")) === "false");
      assert(await page.locator("#walk:not([hidden])").isVisible(), "Escape on the open pen left the walk");
      await page.keyboard.press("0");
      noErrors(watch, "walk pen " + name);
    });

    await suite.step("train " + name + ": with a finger drawing, a two-finger tap undoes, a hold undoes again and again, three fingers redo", async () => {
      await page.evaluate(() => localStorage.setItem("lara-finger-draws", "on"));
      await page.reload();
      await page.locator("#walk:not([hidden])").waitFor();
      await page.keyboard.press("0");
      for (let i = 0; i < 5; i++) {
        const y = mid.y - 80 + i * 32;
        await page.evaluate(playStroke, { selector: ".walk-stage", points: [{ x: mid.x - 60, y, pressure: 0.5 }, { x: mid.x, y: y + 2, pressure: 0.5 }, { x: mid.x + 60, y, pressure: 0.5 }], pointerType: "touch" as const, pointerId: ++pointer });
      }
      await eventually("five finger strokes", async () => (await inkCount(page)) === 5);
      const v = await viewOf(page);
      const tap = async (n: number) => {
        const ids = Array.from({ length: n }, () => ++pointer);
        await touches(page, ids.map((id, i) => ({ id, type: "pointerdown" as const, x: mid.x - 40 + i * 40, y: mid.y + 140 })));
        await touches(page, ids.map((id, i) => ({ id, type: "pointerup" as const, x: mid.x - 40 + i * 40, y: mid.y + 140 })));
      };
      await tap(2);
      await eventually("a two-finger tap undid one", async () => (await inkCount(page)) === 4);
      assert((await page.textContent(".walk-toast")) === "Undone", "the word is " + (await page.textContent(".walk-toast")));
      assert((await viewOf(page)).join() === v.join(), "the tap moved the page");
      await tap(3);
      await eventually("a three-finger tap redid it", async () => (await inkCount(page)) === 5);
      const ids = [++pointer, ++pointer];
      await touches(page, ids.map((id, i) => ({ id, type: "pointerdown" as const, x: mid.x - 30 + i * 60, y: mid.y + 140 })));
      await eventually("the hold undid again and again", async () => (await inkCount(page)) <= 2, 5000);
      await touches(page, ids.map((id, i) => ({ id, type: "pointerup" as const, x: mid.x - 30 + i * 60, y: mid.y + 140 })));
      const n = await inkCount(page);
      assert(/^Undone [3-5]$/.test((await page.textContent(".walk-toast")) ?? ""), "the hold's word: " + (await page.textContent(".walk-toast")));
      await page.keyboard.press("Control+Shift+Z");
      await eventually("redo by key", async () => (await inkCount(page)) === n + 1);
      await page.click(".walk-redo");
      await eventually("redo by button", async () => (await inkCount(page)) === n + 2);
      await page.evaluate(() => localStorage.removeItem("lara-finger-draws"));
      await page.click(".walk-again");
      await page.click(".walk-close");
      await page.locator("#walk").waitFor({ state: "hidden" });
      noErrors(watch, "taps " + name);
    });

    await suite.step("train " + name + ": Pen and tip: each tip has its own icon, its name and a line written with it; the width in points with a dot of its size", async () => {
      await page.goto(base + "/hand.html#pen");
      await page.locator("#pen .tip").first().waitFor();
      const cards = await page.locator("#pen .tip").evaluateAll((cs) => cs.map((c) => ({ name: c.querySelector(".tip-name")?.textContent ?? "", icon: [...c.querySelectorAll(".tip-icon path, .tip-icon circle")].map((p) => p.getAttribute("d") ?? p.outerHTML).join("|"), line: c.querySelector(".tip-sample path")?.getAttribute("d") ?? "", shown: (c.querySelector(".tip-name") as HTMLElement).getBoundingClientRect().width > 0 })));
      assert(JSON.stringify(cards.map((c) => c.name)) === JSON.stringify(["Pen", "Pencil", "Fineliner"]), "the tips: " + cards.map((c) => c.name).join(", "));
      assert(new Set(cards.map((c) => c.icon)).size === 3 && cards.every((c) => c.icon !== ""), "two tips share an icon");
      assert(cards.every((c) => c.shown && c.line.length > 20), "a tip shows no name or no sample line");
      assert(new Set(cards.map((c) => c.line)).size === 3, "the samples do not differ by tip");
      const fine = page.locator('#pen .tip[data-tip="fineliner"]');
      await fine.click();
      await eventually("chosen", async () => (await fine.getAttribute("aria-pressed")) === "true");
      assert(await fine.locator("> svg.sm").isVisible(), "the chosen tip has no tick");
      // The width is the one size slider: in points, its line shown for real while it changes.
      const w0 = Number(await page.getAttribute("#pen-width", "aria-valuenow"));
      await page.focus("#pen-width");
      await page.keyboard.press("ArrowUp");
      await eventually("wider by a key", async () => Number(await page.getAttribute("#pen-width", "aria-valuenow")) > w0);
      const w = await page.evaluate(() => ({ text: document.querySelector("#pen .size-value")?.textContent ?? "", said: document.querySelector("#pen-width")?.getAttribute("aria-valuetext") ?? "" }));
      assert(/ pt$/.test(w.text) && / points?$/.test(w.said), "the width: " + JSON.stringify(w));
      // The size shown while a key changes it is a dot in a bubble, never a lone speck in the page.
      await page.keyboard.press("ArrowDown");
      await page.locator(".size-preview").waitFor();
      const bubble = await page.evaluate(() => getComputedStyle(document.querySelector(".size-preview")!).boxShadow);
      assert(/\b2[0-9]px\b/.test(bubble), "the size shown has no bubble: " + bubble);
      await shot("tips");
      await page.locator('#pen .tip[data-tip="pen"]').click();
      noErrors(watch, "tips " + name);
    });
    await ctx.close();
  }
}

if (import.meta.main) {
  const i = process.argv.indexOf("--shots");
  const shots = i >= 0 ? process.argv[i + 1]! : await mkdtemp(join(testTmpBase(), "lara-train-shots-"));
  await mkdir(shots, { recursive: true });
  const server = await startServer();
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await handTrainSteps(suite, browser, server.base, shots);
  } finally {
    await browser.close();
    await server.stop();
  }
  console.log("shots: " + shots);
  console.log(suite.failed.length === 0 ? "all " + suite.outcomes.length + " steps passed" : suite.failed.length + " of " + suite.outcomes.length + " steps failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
