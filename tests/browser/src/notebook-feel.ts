/**
 * The notebook writes like training, turns, and takes temporary guides; each on its own lara-server
 * in this process (fake models only; nothing leaves the Mac):
 * - perf: a page of 2,000 strokes, then one long stroke written at 120 Hz; every animation frame's
 *   script time and every pointer handler's time are measured in the page (performance.now around
 *   each callback, wrapped before the page loads), and the numbers are printed.
 * - lift: the stroke at the lift is the very ink of the last frame drawn while the pen was down
 *   (the paper and the live layer composed, pixel for pixel).
 * - pen: ≡ › More › Pen is training's "Pen and tip"; a tip chosen there is the tip the next stroke
 *   is stored with, kept for every device, with "Only on this device" and "Use everywhere".
 * - turn: two fingers twist the page (and a plain two-finger pan does not), writing on the turned
 *   page is stored upright, a lasso and a section find that ink, two- and three-finger taps undo
 *   and redo, [ ] and backslash turn it by keys, Upright stands it up.
 * - guides: ≡ › Paper › Guides for a part: a box dragged out shows lines only inside it; the kind,
 *   the spacing and its handles (by keys too); "Keep my lines straight" lays a leaning line on its
 *   guide as one Undo step; Done leaves only the ink.
 * - caps: a section of all-caps ink in two sizes reads "Mixed Case"; shown in my hand, its small
 *   letters are small capitals again.
 * Screenshots at 1180x820 and 390x844, light and dark.
 *
 * Run alone: bun src/notebook-feel.ts [--shots <folder>] [--only perf|lift|pen|turn|guides|caps]
 */
import { tempDir, shotsDir } from "./test-tmp.ts";
import { mkdir, rm } from "node:fs/promises";

import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { startServer as startLara } from "../../../apps/lara-server/src/index.ts";
import type { Model as BlickaModel } from "../../../packages/blicka/src/index.ts";
import { fakeModel } from "../../../packages/uttag/src/index.ts";
import { BUILTIN_HAND, withScript, write } from "../../../packages/handstil/src/index.ts";
import { strokeToJson } from "../../../packages/linje/src/index.ts";
import { checkKeyboard } from "./keyboard.ts";
import { openMenu, chooseTool, chooseTip, closeMenu, openPenRow, PANEL, pressDot } from "./notebook.ts";
import { strokeJson } from "../../../apps/lara-delat/src/agent-fixture.ts";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";

export const feelLog: string[] = [];

export async function feelServer(reader?: BlickaModel) {
  const data = await tempDir("lara-feel-browser-");
  const running = await startLara({
    port: 0, tailscale: false, allowHosts: [], dev: false, dataDir: data, log: () => undefined,
    env: () => undefined,
    fetch: (async () => {
      throw new Error("no network in the browser test");
    }) as unknown as typeof globalThis.fetch,
    ...(reader ? { reader: { ready: true as const, model: reader, modelName: "fake-reader", providers: [] } } : {}),
  });
  return {
    base: "http://127.0.0.1:" + running.port,
    async stop() {
      running.stop();
      await rm(data, { recursive: true, force: true });
    },
  };
}

/** Runs in the page before it loads: times every animation frame callback and every pointer handler on the canvas. */
function timeCallbacks(): void {
  const w = window as unknown as { __feel: { on: boolean; raf: number[]; handler: number[] } };
  w.__feel = { on: false, raf: [], handler: [] };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb: FrameRequestCallback): number =>
    raf((t) => {
      const a = performance.now();
      cb(t);
      if (w.__feel.on) w.__feel.raf.push(performance.now() - a);
    });
  const add = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (this: EventTarget, type: string, fn: EventListenerOrEventListenerObject | null, opts?: boolean | AddEventListenerOptions) {
    if (fn && typeof fn === "function" && (type === "pointermove" || type === "pointerrawupdate") && this instanceof HTMLCanvasElement) {
      const timed = function (this: unknown, e: Event) {
        const a = performance.now();
        fn.call(this, e);
        if (w.__feel.on) w.__feel.handler.push(performance.now() - a);
      };
      return add.call(this, type, timed, opts);
    }
    return add.call(this, type, fn, opts);
  } as typeof EventTarget.prototype.addEventListener;
}

/** Runs in the page: one long spiral written at 120 Hz on the page's clock, the pen lifting at the end. */
async function writeSpiral(args: { cx: number; cy: number; moves: number; stepMs: number; pointerId: number }): Promise<void> {
  const target = document.querySelector("#ink")!;
  const origin = target.getBoundingClientRect();
  const at = (i: number) => {
    const a = i * 0.06;
    const r = 30 + i * 0.6;
    return { x: args.cx + Math.cos(a) * r, y: args.cy + Math.sin(a) * r * 0.6, p: 0.3 + 0.3 * Math.sin(i * 0.05) };
  };
  const fire = (type: string, i: number, buttons: number) => {
    const q = at(i);
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: args.pointerId, pointerType: "pen", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : q.p, width: 1, height: 1, clientX: origin.left + q.x, clientY: origin.top + q.y }));
  };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  fire("pointerdown", 0, 1);
  for (let i = 1; i <= args.moves; i++) {
    await wait(args.stepMs);
    fire("pointermove", i, 1);
  }
  await wait(30);
  fire("pointerup", args.moves, 0);
}

const pct = (xs: readonly number[], q: number): number => {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))]!;
};

/** 2,000 short strokes over the first screen of a page, sent 200 at a time. */
export async function seedStrokes(page: Page, base: string, pageId: string, n = 2000): Promise<void> {
  const all = Array.from({ length: n }, (_, k) => {
    const x = 20 + (k % 50) * 23;
    const y = 20 + Math.floor(k / 50) * 19;
    const pts: [number, number][] = Array.from({ length: 14 }, (_, i) => [x + i * 1.4, y + Math.sin(i * 0.9 + k) * 5]);
    return { op: "add", stroke: strokeJson("s" + k, pts) };
  });
  for (let i = 0; i < all.length; i += 200) {
    const res = await page.request.post(base + "/api/ops", { data: { page: pageId, ops: all.slice(i, i + 200) } });
    assert(res.ok(), "POST /api/ops answered " + res.status());
  }
}

export async function perfSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    await suite.step("pen feel: frame and handler time while writing on a 2,000-stroke page (iPad)", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.addInitScript(timeCallbacks);
      await page.goto(s.base + "/?page=p1");
      await seedStrokes(page, s.base, "pf");
      await page.goto(s.base + "/?page=pf");
      await eventually("2,000 strokes on the page", async () => ((await page.getAttribute("#ink", "aria-label")) ?? "").includes("2000 strokes"), 20_000);
      await page.waitForTimeout(400);
      const runs: { raf: number[]; handler: number[] }[] = [];
      for (let k = 0; k < 3; k++) {
        await page.evaluate(() => {
          const w = window as unknown as { __feel: { on: boolean; raf: number[]; handler: number[] } };
          w.__feel.raf = [];
          w.__feel.handler = [];
          w.__feel.on = true;
        });
        await page.evaluate(writeSpiral, { cx: 590, cy: 420, moves: 240, stepMs: 8, pointerId: 900 + k });
        const got = await page.evaluate(() => {
          const w = window as unknown as { __feel: { on: boolean; raf: number[]; handler: number[] } };
          w.__feel.on = false;
          return { raf: w.__feel.raf, handler: w.__feel.handler };
        });
        runs.push(got);
      }
      const raf = runs.flatMap((r) => r.raf);
      const handler = runs.flatMap((r) => r.handler);
      const mean = (xs: readonly number[]): number => (xs.length === 0 ? NaN : xs.reduce((a, b) => a + b, 0) / xs.length);
      // WebKit's clock here ticks in whole milliseconds: the mean over many frames is the honest number, the percentiles are coarse.
      const line = "pen feel on 2,000 strokes: " + raf.length + " frames, script per frame mean " + mean(raf).toFixed(3) + " ms, frames of 1 ms or more " + raf.filter((v) => v >= 1).length + ", p50 " + pct(raf, 0.5).toFixed(2) + " ms, p95 " + pct(raf, 0.95).toFixed(2) + " ms, max " + Math.max(...raf).toFixed(2) + " ms; pointer handler p50 " + pct(handler, 0.5).toFixed(3) + " ms, p95 " + pct(handler, 0.95).toFixed(3) + " ms, mean " + mean(handler).toFixed(3) + " ms (" + handler.length + " moves)";
      feelLog.push(line);
      console.log("measured " + line);
      await page.screenshot({ path: join(shots, "feel-2000-strokes.png") });
      if (process.env.FEEL_BUDGET === "1") assert(mean(raf) <= 4 && pct(raf, 0.95) <= 4, "a frame's script took more than 4 ms at p95: " + line);
      noErrors(watch, "pen feel perf");
      await ctx.close();
    });
  } finally {
    await s.stop();
  }
}

// ---- shared: pointers on the stage, as the glass gives them -------------------------------------

interface Touch {
  readonly id: number;
  readonly type: "pen" | "touch";
  readonly points: readonly { readonly x: number; readonly y: number; readonly p?: number }[];
}

/**
 * Runs in the page: pointers on #ink at stage points (from #main's top left, upright on the
 * screen, whatever the page's turn). All pointers go down, move step by step together (a frame
 * between steps when `frames`), then lift: one pen stroke, or fingers twisting.
 */
async function onStage(args: { readonly touches: readonly Touch[]; readonly frames?: boolean; readonly lift?: boolean }): Promise<void> {
  const stage = document.querySelector("#main")!.getBoundingClientRect();
  const frame = () => new Promise((r) => requestAnimationFrame(() => r(undefined)));
  // Each pointer goes to what is under its first point, and stays with it (as a captured pointer does).
  const targets = new Map(args.touches.map((t) => [t, document.elementFromPoint(stage.left + t.points[0]!.x, stage.top + t.points[0]!.y) ?? document.querySelector("#ink")!]));
  const fire = (type: string, t: Touch, i: number, buttons: number) => {
    const q = t.points[Math.min(i, t.points.length - 1)]!;
    targets.get(t)!.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: t.id, pointerType: t.type, isPrimary: t === args.touches[0], button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : (q.p ?? 0.5), width: t.type === "touch" ? 8 : 1, height: t.type === "touch" ? 8 : 1, clientX: stage.left + q.x, clientY: stage.top + q.y }));
  };
  for (const t of args.touches) fire("pointerdown", t, 0, 1);
  const n = Math.max(...args.touches.map((t) => t.points.length));
  for (let i = 1; i < n; i++) {
    for (const t of args.touches) fire("pointermove", t, i, 1);
    if (args.frames) await frame();
  }
  if (args.frames) {
    await frame();
    await frame();
  }
  if (args.lift !== false) for (const t of args.touches) fire("pointerup", t, n - 1, 0);
}

let nextId = 3000;
const penAlong = (from: readonly [number, number], to: readonly [number, number], n = 16) => Array.from({ length: n + 1 }, (_, i) => ({ x: from[0] + ((to[0] - from[0]) * i) / n, y: from[1] + ((to[1] - from[1]) * i) / n, p: 0.3 + 0.4 * Math.sin((Math.PI * i) / n) }));
const loopPoints = (loop: readonly (readonly [number, number])[]) => loop.flatMap((p, i) => (i === 0 ? [{ x: p[0], y: p[1], p: 0.5 }] : penAlong(loop[i - 1]!, p, 6).slice(1)));
const pen = async (page: Page, from: readonly [number, number], to: readonly [number, number], frames = false) => page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: penAlong(from, to) }], frames });

/** Two fingers about a middle, `half` apart, turning from `a0` to `a1` degrees and moving by (dx, dy), in `steps` steps. */
function twist(mx: number, my: number, half: number, a0: number, a1: number, steps: number, dx = 0, dy = 0): Touch[] {
  const at = (k: number, sign: number) => {
    const t = k / steps;
    const a = ((a0 + (a1 - a0) * t) * Math.PI) / 180;
    return { x: mx + dx * t + sign * Math.cos(a) * half, y: my + dy * t + sign * Math.sin(a) * half };
  };
  const ids = [nextId++, nextId++];
  return [{ id: ids[0]!, type: "touch", points: Array.from({ length: steps + 1 }, (_, k) => at(k, -1)) }, { id: ids[1]!, type: "touch", points: Array.from({ length: steps + 1 }, (_, k) => at(k, 1)) }];
}

/** A hand landing within half a second of the Pencil is a palm (canvas-palm.ts): a deliberate touch comes after that. */
async function palmPassed(page: Page): Promise<void> {
  const lifted = await page.evaluate(() => performance.now());
  await eventually("the palm window has passed", async () => page.evaluate((t) => performance.now() - t > 700, lifted), 3000);
}

const turnOf = async (page: Page): Promise<number> => Number((await page.getAttribute("#sheet", "data-turn")) ?? "0");
const strokeCount = async (page: Page): Promise<number> => Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);

interface StoredStroke {
  readonly id: string;
  readonly tool: string;
  readonly baseWidth: number;
  readonly xy: readonly number[];
}
async function stored(page: Page, base: string, pageId: string): Promise<StoredStroke[]> {
  return ((await (await page.request.get(base + "/api/strokes?page=" + pageId)).json()) as { strokes: StoredStroke[] }).strokes;
}

/** Every visible button and handle in a part is at least 44 by 44. */
async function targets44(page: Page, selector: string, what: string): Promise<void> {
  const small = await page.evaluate((sel) => [...document.querySelectorAll<HTMLElement>(sel)].filter((b) => b.offsetParent !== null).map((b) => ({ name: b.getAttribute("aria-label") ?? b.textContent ?? b.className, r: b.getBoundingClientRect() })).filter((b) => b.r.width < 43.5 || b.r.height < 43.5).map((b) => b.name + " " + Math.round(b.r.width) + "x" + Math.round(b.r.height)), selector);
  assert(small.length === 0, what + ": targets under 44 px: " + small.join(", "));
}

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;

// ---- the lift changes no pixel --------------------------------------------------------------------

/**
 * Runs in the page: the paper and the live layer, composed, as RGBA. Called with "keep", it keeps the picture in the
 * page; called with "compare", it compares the picture now with the one kept, pixel by pixel, in the page (millions of
 * numbers never cross to the test), and gives back the inked pixels of the kept one, how many differ by more than 1 in
 * any channel, and where the first twelve are.
 */
function composed(mode: "keep" | "compare"): { inked: number; differ: number; where: string[] } {
  const paper = document.querySelector<HTMLCanvasElement>("#ink-paper")!;
  const live = document.querySelector<HTMLCanvasElement>("#ink-live")!;
  const c = document.createElement("canvas");
  c.width = paper.width;
  c.height = paper.height;
  const x = c.getContext("2d")!;
  x.drawImage(paper, 0, 0);
  x.drawImage(live, 0, 0);
  const now = x.getImageData(0, 0, c.width, c.height).data;
  const w = window as unknown as { __liftKept?: Uint8ClampedArray };
  if (mode === "keep") {
    w.__liftKept = now;
    return { inked: 0, differ: 0, where: [] };
  }
  const last = w.__liftKept!;
  const after = now;
  const width = paper.width;
  let differ = 0;
  let inked = 0;
  const where: string[] = [];
  for (let i = 0; i < last.length; i += 4) {
    if (last[i + 3]! > 0) inked++;
    if (Math.abs(last[i]! - after[i]!) > 1 || Math.abs(last[i + 1]! - after[i + 1]!) > 1 || Math.abs(last[i + 2]! - after[i + 2]!) > 1 || Math.abs(last[i + 3]! - after[i + 3]!) > 1) {
      differ++;
      if (where.length < 12) where.push(((i / 4) % width) + "," + Math.floor(i / 4 / width) + " " + [...last.slice(i, i + 4)].join("/") + "→" + [...after.slice(i, i + 4)].join("/"));
    }
  }
  return { inked, differ, where };
}

export async function liftSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    await suite.step("pen feel: the stroke at the lift is the last frame's ink, pixel for pixel (the pen, with its pen tip and its pencil tip)", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(s.base + "/?page=lift");
      await page.locator("#ink").waitFor();
      for (const tool of ["pen", "pencil"]) {
        if (tool === "pencil") await chooseTip(page, "pencil");
        const before = await strokeCount(page);
        const pts = Array.from({ length: 40 }, (_, i) => ({ x: 200 + i * 9, y: 300 + Math.sin(i / 4) * 40 + (tool === "pencil" ? 200 : 0), p: 0.2 + 0.5 * Math.abs(Math.sin(i / 6)) }));
        const id = nextId++;
        // Down and every move, a frame after each; the pen stays down.
        await page.evaluate(onStage, { touches: [{ id, type: "pen" as const, points: pts }], frames: true, lift: false });
        await page.evaluate(composed, "keep" as const);
        await page.evaluate((a) => {
          const stage = document.querySelector("#main")!.getBoundingClientRect();
          document.querySelector("#ink")!.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: a.id, pointerType: "pen", isPrimary: true, button: 0, buttons: 0, pressure: 0, clientX: stage.left + a.x, clientY: stage.top + a.y }));
        }, { id, x: pts[pts.length - 1]!.x, y: pts[pts.length - 1]!.y });
        await eventually("the stroke kept", async () => (await strokeCount(page)) === before + 1);
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined)))));
        const { inked, differ, where } = await page.evaluate(composed, "compare" as const);
        if (differ > 0) console.log("lift differs at " + where.join("; "));
        assert(inked > 200, tool + ": the last frame drew no ink (" + inked + " pixels)");
        feelLog.push("lift (" + tool + "): " + differ + " of " + inked + " inked pixels changed at the lift");
        console.log("measured lift (" + tool + "): " + differ + " of " + inked + " inked pixels changed at the lift");
        assert(differ === 0, tool + ": " + differ + " pixels changed at the lift");
      }
      await page.screenshot({ path: join(shots, "feel-lift.png") });
      noErrors(watch, "lift");
      await ctx.close();
    });
  } finally {
    await s.stop();
  }
}

// ---- ≡ › More › Pen ---------------------------------------------------------------------------------

export async function penSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        await suite.step("pen feel " + name + " " + scheme + ": ≡ › More › Pen is training's Pen and tip; the tip is the next stroke's, kept for every device, or only here", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          const pg = "pen-" + name + "-" + scheme;
          await page.goto(s.base + "/?page=" + pg);
          await page.locator("#ink").waitFor();
          await openPenRow(page);
          await page.locator("#nb-pen .pen-pad").waitFor();
          const sharedBefore = ((await (await page.request.get(s.base + "/api/settings")).json()) as { writing?: unknown }).writing;
          await page.locator("#nb-pen").getByRole("button", { name: "Fineliner", exact: true }).click();
          await eventually("Fineliner pressed", async () => (await page.locator("#nb-pen").getByRole("button", { name: "Fineliner", exact: true }).getAttribute("aria-pressed")) === "true");
          await eventually("kept for every device", async () => ((await page.textContent("#nb-pen .writing-said p")) ?? "").startsWith("Saved for all your devices."));
          const shared = (await (await page.request.get(s.base + "/api/settings")).json()) as { writing?: { pen?: { tip?: string } } };
          assert(shared.writing?.pen?.tip === "fineliner", "the Mac does not keep the pen: " + JSON.stringify(shared.writing));
          // The try pad writes with it.
          await page.locator("#nb-pen .pen-pad").scrollIntoViewIfNeeded();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-notebook-pen.png") });
          await targets44(page, "#nb-pen button, #nb-pen input", "the pen");
          if (name === "phone") await checkKeyboard(page, "the notebook's pen " + name);
          await closeMenu(page);
          const before = (await stored(page, s.base, pg)).length;
          await pen(page, [80, 300], [300, 320]);
          await eventually("the stroke stored", async () => (await stored(page, s.base, pg)).length === before + 1, 8000);
          const st = (await stored(page, s.base, pg)).at(-1)!;
          assert(st.tool === "marker" && Math.abs(st.baseWidth - 3) < 1e-6, "the stroke is not the fineliner's: " + st.tool + " " + st.baseWidth);
          // Only on this device: the Mac goes back to what it had before; this device keeps the fineliner.
          await openPenRow(page);
          await page.locator(PANEL).getByRole("button", { name: "Only on this device" }).click();
          await eventually("kept here only", async () => ((await page.textContent("#nb-pen .writing-said p")) ?? "").startsWith("Kept on this device only."));
          const after = (await (await page.request.get(s.base + "/api/settings")).json()) as { writing?: unknown };
          assert(JSON.stringify(after.writing) === JSON.stringify(sharedBefore), "the other devices did not get the pen before back: " + JSON.stringify(after.writing) + ", before " + JSON.stringify(sharedBefore));
          assert((await page.evaluate(() => localStorage.getItem("lara.writing.thisDevice"))) !== null, "this device keeps no pen of its own");
          await page.locator(PANEL).getByRole("button", { name: "Use everywhere" }).click();
          await eventually("shared again", async () => ((await page.textContent("#nb-pen .writing-said p")) ?? "").startsWith("Saved for all your devices."));
          // Steady the line (by keys) and Draw a little ahead: each kept for every device, then put back.
          const penNow = async (): Promise<{ steady?: number; predict?: boolean }> => ((await (await page.request.get(s.base + "/api/settings")).json()) as { writing?: { pen?: { steady?: number; predict?: boolean } } }).writing?.pen ?? {};
          const steadyBefore = (await penNow()).steady;
          await page.focus("#nb-pen #pen-steady");
          await page.keyboard.press("ArrowRight");
          await eventually("Steady the line kept", async () => (await penNow()).steady !== steadyBefore);
          await page.keyboard.press("ArrowLeft");
          await eventually("Steady the line put back", async () => (await penNow()).steady === steadyBefore);
          await page.click("#nb-pen #pen-ahead");
          await eventually("Draw a little ahead kept", async () => (await penNow()).predict === true && (await page.getAttribute("#nb-pen #pen-ahead", "aria-checked")) === "true");
          await page.click("#nb-pen #pen-ahead");
          await eventually("Draw a little ahead off again", async () => (await penNow()).predict !== true);
          // Back to the plain pen for the next size.
          await page.locator("#nb-pen").getByRole("button", { name: "Pen", exact: true }).click();
          await eventually("Pen pressed", async () => (await page.locator("#nb-pen").getByRole("button", { name: "Pen", exact: true }).getAttribute("aria-pressed")) === "true");
          await closeMenu(page);
          noErrors(watch, "pen " + name + " " + scheme);
          await ctx.close();
        });
      }
    }
  } finally {
    await s.stop();
  }
}

// ---- turning the page -------------------------------------------------------------------------------

export async function turnSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    await suite.step("turn (iPad): a plain two-finger pan does not turn; a twist turns, writing on it is stored upright, a lasso and a section find it, taps undo and redo, keys turn, Upright stands it up", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(s.base + "/?page=turn");
      await page.locator("#ink").waitFor();
      // A pen seen once: fingers then only move the page.
      await pen(page, [100, 100], [140, 100]);
      await eventually("one stroke", async () => (await strokeCount(page)) === 1);
      await palmPassed(page);
      // A pan with fingers that wobble 5°: no turn.
      await page.evaluate(onStage, { touches: twist(600, 400, 100, 0, 5, 12, 80, 0) });
      assert((await turnOf(page)) === 0, "a plain pan turned the page: " + (await turnOf(page)));
      assert(await page.locator("#upright").isHidden(), "Upright shows on an upright page");
      // A twist of 30°: the page turns by what passed the 8° dead zone.
      await page.evaluate(onStage, { touches: twist(600, 400, 120, 0, 30, 15) });
      const a = await turnOf(page);
      assert(Math.abs(a - (22 * Math.PI) / 180) < 0.02, "the twist turned the page by " + ((a * 180) / Math.PI).toFixed(1) + "°, not 22°");
      await page.locator("#upright").waitFor();
      await page.screenshot({ path: join(shots, "ipad-light-turned.png") });
      // Written level on the screen, stored turned back: upright on the page.
      const firstIds = new Set((await stored(page, s.base, "turn")).map((x) => x.id));
      await pen(page, [450, 500], [750, 500]);
      await eventually("two strokes", async () => (await strokeCount(page)) === 2);
      await eventually("the new stroke stored", async () => (await stored(page, s.base, "turn")).some((x) => !firstIds.has(x.id)), 8000);
      const st = (await stored(page, s.base, "turn")).find((x) => !firstIds.has(x.id))!;
      const dir = Math.atan2(st.xy[st.xy.length - 1]! - st.xy[1]!, st.xy[st.xy.length - 2]! - st.xy[0]!);
      assert(Math.abs(dir + a) < 0.03, "the stroke is not stored upright on the page: its direction " + dir.toFixed(3) + ", the turn " + a.toFixed(3));
      await palmPassed(page);
      // Two fingers tap: undo; three: redo; the page does not move or turn.
      const tap = async (n: number) => page.evaluate(onStage, { touches: Array.from({ length: n }, (_, k) => ({ id: nextId++, type: "touch" as const, points: [{ x: 300 + k * 90, y: 300 }, { x: 300 + k * 90, y: 300 }] })) });
      await tap(2);
      await eventually("undone", async () => (await strokeCount(page)) === 1);
      await tap(3);
      await eventually("redone", async () => (await strokeCount(page)) === 2);
      assert(Math.abs((await turnOf(page)) - a) < 1e-6, "a tap turned the page");
      // A lasso round the stroke, on the turned page, holds it.
      await chooseTool(page, "select");
      const loop = [[420, 460], [780, 460], [780, 540], [420, 540], [420, 460]] as const;
      await page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: loopPoints(loop) }] });
      await eventually("the lasso holds the stroke", async () => /1 stroke/.test((await page.textContent("#select-count")) ?? ""));
      await page.keyboard.press("Escape");
      // A section drawn round it on the turned page holds it.
      await chooseTool(page, "section");
      await page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: loopPoints(loop) }] });
      await eventually("a section holds the stroke", async () => {
        const c = (await (await page.request.get(s.base + "/api/canvas?page=turn")).json()) as { regions: { strokeIds: string[] }[] };
        return c.regions.some((r) => r.strokeIds.includes(st.id));
      }, 8000);
      await page.locator("#overlay .handle").first().waitFor();
      await page.screenshot({ path: join(shots, "ipad-light-turned-section.png") });
      await chooseTool(page, "pen");
      // Keys: ] turns 5° more, backslash stands it upright.
      await page.focus("#ink");
      await page.keyboard.press("]");
      assert(Math.abs((await turnOf(page)) - (a + (5 * Math.PI) / 180)) < 1e-3, "] did not turn the page 5°");
      await page.keyboard.press("\\");
      assert((await turnOf(page)) === 0, "backslash did not stand the page upright");
      assert(await page.locator("#upright").isHidden(), "Upright still shows");
      // The Upright chip: turned again by keys, then pressed.
      await page.keyboard.press("Shift+[");
      await page.locator("#upright").waitFor();
      await targets44(page, "#upright", "Upright");
      await page.click("#upright");
      assert((await turnOf(page)) === 0, "Upright did not stand the page upright");
      // The turn is this device's, kept per page: a reload keeps it.
      await page.keyboard.press("]");
      await page.reload();
      await page.locator("#ink").waitFor();
      assert(Math.abs((await turnOf(page)) - (5 * Math.PI) / 180) < 1e-3, "the turn was not kept on this device");
      const settings = JSON.stringify(await (await page.request.get(s.base + "/api/settings")).json());
      assert(!settings.includes("turn"), "the turn reached the Mac: " + settings);
      noErrors(watch, "turn");
      await ctx.close();
    });
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        if (name === "ipad" && scheme === "light") continue;
        await suite.step("turn " + name + " " + scheme + ": a turned page with a section and its card, looked at", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.addInitScript(() => localStorage.setItem("lara-turn:turn", String((15 * Math.PI) / 180)));
          await page.goto(s.base + "/?page=turn&at=600,500,1");
          await page.locator("#upright").waitFor();
          await page.locator("#overlay .handle").first().waitFor();
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-turned.png") });
          await pressDot(page, "#overlay .handle");
          await page.locator("#region-menu").waitFor();
          // The convert sheet stays upright on the screen.
          assert((await page.locator("#overlay-top #region-menu").count()) === 1, "the convert sheet turned with the page");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-turned-sheet.png") });
          await page.keyboard.press("Escape");
          noErrors(watch, "turn " + name + " " + scheme);
          await ctx.close();
        });
      }
    }
  } finally {
    await s.stop();
  }
}

// ---- temporary guides ---------------------------------------------------------------------------------

/** Runs in the page: how many marks-layer pixels inside a stage box have ink (alpha). */
function marksIn(r: { x: number; y: number; w: number; h: number }): number {
  const c = document.querySelector<HTMLCanvasElement>("#ink-marks")!;
  const k = c.width / c.getBoundingClientRect().width;
  const d = c.getContext("2d")!.getImageData(Math.round(r.x * k), Math.round(r.y * k), Math.max(1, Math.round(r.w * k)), Math.max(1, Math.round(r.h * k))).data;
  let n = 0;
  for (let i = 3; i < d.length; i += 4) if (d[i]! > 0) n++;
  return n;
}

export async function guideSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const s = await feelServer();
  try {
    await suite.step("guides (iPad): a box of lines only inside it; kind, spacing and handles; Keep my lines straight settles a leaning line as one Undo; Done leaves the ink", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      await page.goto(s.base + "/?page=guides");
      await page.locator("#ink").waitFor();
      await openMenu(page);
      await page.click("#paper > summary");
      await page.click("#guides-ask");
      await page.locator(PANEL).waitFor({ state: "hidden" });
      await page.locator(".guides-capture").waitFor();
      await page.locator(".guides-hint").waitFor();
      const under = await page.evaluate(() => {
        const m = document.querySelector("#main")!.getBoundingClientRect();
        const e = document.elementFromPoint(m.left + 200, m.top + 260);
        return e ? e.tagName + "." + e.className + "#" + e.id : "nothing";
      });
      assert(under.includes("guides-capture"), "the drag lands on " + under + ", not the layer that takes it");
      // The box: dragged out with the pen.
      await pen(page, [200, 260], [900, 560]);
      await page.locator(".guide-box").waitFor();
      // The guides are drawn at the next frame.
      await eventually("the guides drawn", async () => (await page.evaluate(marksIn, { x: 300, y: 300, w: 500, h: 200 })) > 500);
      const inside = await page.evaluate(marksIn, { x: 300, y: 300, w: 500, h: 200 });
      const outside = await page.evaluate(marksIn, { x: 200, y: 600, w: 700, h: 150 });
      assert(inside > 500 && outside === 0, "the guides are not only inside the box: " + inside + " inside, " + outside + " outside");
      await page.screenshot({ path: join(shots, "ipad-light-guides.png") });
      await targets44(page, ".guide-box button, .guide-bar button", "the guides");
      // Grid and dots, then lines again; Wider and Closer.
      for (const k of ["Grid", "Dots", "Lines"]) {
        await page.locator(".guide-bar").getByRole("button", { name: k, exact: true }).click();
        assert((await page.locator(".guide-bar").getByRole("button", { name: k, exact: true }).getAttribute("aria-pressed")) === "true", k + " not pressed");
      }
      const p0 = await page.textContent(".guide-pitch");
      await page.click('[data-guide="wider"]');
      assert((await page.textContent(".guide-pitch")) !== p0, "Wider changed nothing");
      await page.click('[data-guide="closer"]');
      assert((await page.textContent(".guide-pitch")) === p0, "Closer did not come back");
      // The turn handle by keys: 1° a press.
      await page.focus(".guide-turn");
      await page.keyboard.press("ArrowRight");
      assert((await page.getAttribute(".guide-turn", "aria-valuenow")) === "1", "the turn handle's key did nothing");
      await page.keyboard.press("Home");
      // The move handle by keys.
      const t0 = await page.getAttribute(".guide-box", "style");
      await page.focus(".guide-move");
      await page.keyboard.press("ArrowDown");
      assert((await page.getAttribute(".guide-box", "style")) !== t0, "the move handle's key did nothing");
      await page.keyboard.press("ArrowUp");
      // Keep my lines straight: a line of letters leaning 4° and off its guide settles on it.
      await page.click("#guides-straight");
      assert((await page.getAttribute("#guides-straight", "aria-checked")) === "true", "the switch is off");
      const lean = Math.tan((4 * Math.PI) / 180);
      for (let k = 0; k < 10; k++) {
        const x = 260 + k * 40;
        const foot = 352 + lean * (x - 260);
        await page.evaluate(onStage, { touches: [{ id: nextId++, type: "pen" as const, points: penAlong([x, foot - 14], [x + 6, foot], 6) }] });
      }
      // How far the line leans, from each stroke's foot (stored on the Mac), left to right.
      const leanOf = async (): Promise<number | null> => {
        const all = await stored(page, s.base, "guides");
        if (all.length !== 10) return null;
        const feet = all.map((x) => ({ x: x.xy[x.xy.length - 2]!, y: x.xy[x.xy.length - 1]! })).sort((a, b) => a.x - b.x);
        return (feet.at(-1)!.y - feet[0]!.y) / (feet.at(-1)!.x - feet[0]!.x);
      };
      // Settled after a pause: the ten strokes lie level on the guide.
      await eventually("the line settled", async () => {
        const l = await leanOf();
        return l !== null && Math.abs(l) < 0.01;
      }, 8000);
      await page.screenshot({ path: join(shots, "ipad-light-guides-settled.png") });
      // One Undo gives back the line as written.
      await page.focus("#ink");
      await page.keyboard.press("Control+z");
      await eventually("the line as written", async () => {
        const l = await leanOf();
        return l !== null && Math.abs(l - lean) < 0.01;
      }, 8000);
      // Done: the guides go, the ink stays, nothing else is kept.
      await page.click("#guides-done");
      await page.locator(".guide-box").waitFor({ state: "hidden" });
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined)))));
      assert((await page.evaluate(marksIn, { x: 300, y: 380, w: 500, h: 150 })) === 0, "guides are left on the page");
      const canvas = JSON.stringify(await (await page.request.get(s.base + "/api/canvas?page=guides")).json());
      const settings = JSON.stringify(await (await page.request.get(s.base + "/api/settings")).json());
      // (The page is named "guides"; a box would carry its pitch, its kind and its straightening.)
      assert(!/pitch|straighten|xRatio|"kind":"(lines|grid|dots)"/.test(canvas + settings), "the guides reached the Mac: " + (canvas + settings).slice(0, 400));
      // By keyboard: the button placed with Enter puts a box at the middle of the view, the focus on its bar.
      await openMenu(page);
      if (!(await page.locator("#paper").evaluate((d: HTMLDetailsElement) => d.open))) await page.click("#paper > summary");
      await page.focus("#guides-ask");
      await page.keyboard.press("Enter");
      await page.locator(".guide-box").waitFor();
      assert(await page.evaluate(() => document.activeElement?.closest(".guide-bar") !== null), "the focus is not on the guides' bar");
      await page.keyboard.press("Escape");
      await page.locator(".guide-box").waitFor({ state: "hidden" });
      noErrors(watch, "guides");
      await ctx.close();
    });
    for (const [name, viewport] of SIZES) {
      for (const scheme of ["light", "dark"] as const) {
        if (name === "ipad" && scheme === "light") continue;
        await suite.step("guides " + name + " " + scheme + ": a box of guides with its bar, looked at", async () => {
          const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 2, hasTouch: true });
          const page = await ctx.newPage();
          const watch = watchPage(page);
          await page.goto(s.base + "/?page=guides-" + name + scheme);
          await page.locator("#ink").waitFor();
          await openMenu(page);
          await page.click("#paper > summary");
          await page.click("#guides-ask");
          await page.locator(PANEL).waitFor({ state: "hidden" });
          await page.locator(".guides-capture").waitFor();
      await page.locator(PANEL).waitFor({ state: "hidden" });
      await page.locator(".guides-capture").waitFor();
          const w = viewport.width;
          await pen(page, [30, 220], [w - 30, 460]);
          await page.locator(".guide-box").waitFor();
          await page.locator(".guide-bar").getByRole("button", { name: "Grid", exact: true }).click();
          await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined)))));
          // The bar is on the screen whole, and clear of the ≡ button.
          const bar = (await page.locator(".guide-bar").boundingBox())!;
          const menu = (await page.locator(".menu-btn").boundingBox())!;
          assert(bar.x >= 0 && bar.x + bar.width <= viewport.width && bar.y >= 0 && bar.y + bar.height <= viewport.height, "the guides' bar runs off the screen: " + JSON.stringify(bar));
          assert(bar.x + bar.width <= menu.x || bar.y >= menu.y + menu.height || bar.y + bar.height <= menu.y, "the guides' bar lies under the ≡ button");
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-guides.png") });
          await targets44(page, ".guide-box button, .guide-bar button", "the guides " + name);
          await page.click("#guides-done");
          noErrors(watch, "guides " + name + " " + scheme);
          await ctx.close();
        });
      }
    }
  } finally {
    await s.stop();
  }
}

// ---- all caps -------------------------------------------------------------------------------------------

export async function capsSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const empty = { text: "", latex: "", lean: "", nodes: [], edges: [], note: "", doubts: [] };
  const reading = { ...empty, kind: "text", text: "MIXED CASE" };
  const reader = fakeModel(Array.from({ length: 4 }, () => ({ text: JSON.stringify(reading), json: reading })));
  const s = await feelServer(reader as unknown as BlickaModel);
  try {
    await suite.step("all caps: ink in large and small capitals reads Mixed Case; in my hand, the small letters are small capitals again", async () => {
      const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 2, hasTouch: true });
      const page = await ctx.newPage();
      const watch = watchPage(page);
      // The person writes in all caps (a setting for every device), and their hand is the caps hand.
      const caps = withScript(BUILTIN_HAND, { allCaps: true, own: [] });
      const put = await page.request.put(s.base + "/api/settings", { data: { patch: { writing: { allCaps: true } } }, headers: { origin: s.base } });
      assert(put.ok(), "PUT /api/settings answered " + put.status());
      const handPut = await page.request.put(s.base + "/api/hand", { data: { hand: caps }, headers: { origin: s.base } });
      assert(handPut.ok(), "PUT /api/hand answered " + handPut.status());
      const ink = write("Mixed Case", caps, { seed: 4, x: 120, y: 300, size: 90, settings: { jitterScale: 0.3 } }).strokes.map((st, i) => strokeToJson({ ...st, meta: { ...st.meta, id: "caps-" + i, device: "pencil" } }));
      const ops = await page.request.post(s.base + "/api/ops", { data: { page: "caps", ops: ink.map((stroke) => ({ op: "add", stroke })) }, headers: { origin: s.base } });
      assert(ops.ok(), "POST /api/ops answered " + ops.status());
      const region = await page.request.put(s.base + "/api/canvas/region", { data: { page: "caps", region: { id: "rc", rect: { x: 90, y: 180, w: 760, h: 180 }, strokeIds: ink.map((x) => (x as { id: string }).id) } }, headers: { origin: s.base } });
      assert(region.ok(), "PUT region answered " + region.status());
      await page.goto(s.base + "/?page=caps");
      await pressDot(page, "#overlay .handle");
      await page.locator('#region-menu [data-want="text"]').click();
      await page.locator('#region-menu [data-act="convert"]').click();
      await eventually("read as Mixed Case", async () => {
        const c = (await (await page.request.get(s.base + "/api/canvas?page=caps")).json()) as { regions: { state: string; result?: { text?: string } }[] };
        return c.regions[0]?.state === "converted" && c.regions[0]?.result?.text === "Mixed Case";
      }, 10_000);
      // In my hand: written back with the caps hand, a capital large, a small letter a small capital.
      await page.evaluate(() => localStorage.setItem("lara-canvas-show", JSON.stringify({ rc: "hand" })));
      await page.reload();
      await page.locator(".hand-picture svg").waitFor({ timeout: 10_000 });
      const paths = await page.locator(".hand-picture svg path").count();
      const capsCount = write("Mixed Case", caps, { seed: 1, x: 0, y: 28, size: 28 }).strokes.length;
      const plainCount = write("Mixed Case", BUILTIN_HAND, { seed: 1, x: 0, y: 28, size: 28 }).strokes.length;
      assert(capsCount !== plainCount && paths === capsCount, "in my hand drew " + paths + " strokes; small capitals draw " + capsCount + ", small letters " + plainCount);
      await page.screenshot({ path: join(shots, "ipad-light-caps.png") });
      noErrors(watch, "caps");
      await ctx.close();
    });
  } finally {
    await s.stop();
  }
}

/** Every step of this file, each on its own server. */
export async function feelSteps(suite: Suite, browser: Browser, shots: string, only: string | null = null): Promise<void> {
  if (only === null || only === "perf") await perfSteps(suite, browser, shots);
  if (only === null || only === "lift") await liftSteps(suite, browser, shots);
  if (only === null || only === "pen") await penSteps(suite, browser, shots);
  if (only === null || only === "turn") await turnSteps(suite, browser, shots);
  if (only === null || only === "guides") await guideSteps(suite, browser, shots);
  if (only === null || only === "caps") await capsSteps(suite, browser, shots);
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--shots");
  const shots = i >= 0 ? argv[i + 1]! : await shotsDir("lara-feel-shots-");
  await mkdir(shots, { recursive: true });
  const only = argv.indexOf("--only") >= 0 ? argv[argv.indexOf("--only") + 1] : null;
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await feelSteps(suite, browser, shots, only ?? null);
  } finally {
    await browser.close();
  }
  console.log("screenshots: " + shots);
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
