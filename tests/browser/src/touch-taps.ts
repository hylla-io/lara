/**
 * Touch on the notebook as the owner met it on a real iPad, fresh storage, in the host's web view:
 * - With no stored choice a finger never draws, on an iPad or a phone: it moves the page. The mouse
 *   and the Pencil always draw. "Draw with a finger" (≡ → More) is off unless chosen.
 * - A one-finger tap with no pen yet shows one calm line, once per device: the Pencil line on an
 *   iPad, "Fingers move the page" on a phone.
 * - Two fingers tapped undo, three redo, silently when nothing changed; when something did, a small
 *   status word ("Undone", "Redone") that takes no press: a press where it shows leaves no mark,
 *   with "Draw with a finger" on too.
 * - Two or three fingers held still undo or redo again and again, faster, until a finger lifts
 *   ("Undid 8 steps"); the hold never moves, zooms or turns the page. A two-finger drag pans, a pinch
 *   zooms, a twist past 8° turns: each told apart, none undoes, none leaves a mark.
 * - A press that begins on a host control over the page (appletHost.overlays, host-overlays.ts), on
 *   the status word or on a guide box's frame never draws, with "Draw with a finger" on.
 * - Training (the walk on "My hand"): the first Pencil stroke of a first walk, written at a real
 *   pace, is kept; a finger draws there only when chosen; a press on the prompt's words never draws.
 * - A finger stroke that is cancelled (a second finger, even 100 ms late, or pointercancel) is dropped.
 * - A press on the paper that puts a menu away does only that: no dot, pen or finger.
 * Fresh browser context (fresh storage) for each case; its own lara-server on a free port.
 */
import { join } from "node:path";
import { type Browser, type Page, webkit } from "playwright";
import { assert, eventually, noErrors, Suite, watchPage } from "./harness.ts";
import { chooseTool, closeMenu, draw, openRow } from "./notebook.ts";
import { startServer } from "./server.ts";
import { penLine } from "./strokes.ts";

const SIZES = [["ipad", { width: 1180, height: 820 }], ["phone", { width: 390, height: 844 }]] as const;
const HINT = "Write with Apple Pencil. Fingers move the page.";
const HINT_PHONE = "Fingers move the page.";

/** The strokes the canvas names in its label, read after two frames: the page writes the label in its next frame. */
const count = async (page: Page): Promise<number> => {
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
  return Number(/Canvas, (\d+) stroke/.exec((await page.getAttribute("#ink", "aria-label")) ?? "")?.[1] ?? -1);
};
const viewOf = async (page: Page): Promise<string> => (await page.getAttribute("#ink", "data-view")) ?? "";

interface Ev {
  readonly type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel";
  readonly id: number;
  readonly kind: "touch" | "pen" | "mouse";
  readonly x: number;
  readonly y: number;
  /** Milliseconds on the page's clock before this event, for a finger that lands late. */
  readonly after?: number;
  /** Fire at whatever element is at the point (as a real touch would land), not at #ink. */
  readonly atPoint?: boolean;
}

/** Runs in the page: the events in order, in #ink's coordinates. Kept free of outside names. */
async function fire(evs: readonly Ev[]): Promise<void> {
  const ink = document.querySelector("#ink")!;
  const o = ink.getBoundingClientRect();
  for (const e of evs) {
    if (e.after) await new Promise((r) => setTimeout(r, e.after));
    const down = e.type === "pointerdown" || e.type === "pointermove";
    const x = o.left + e.x;
    const y = o.top + e.y;
    const target = e.atPoint ? (document.elementFromPoint(x, y) ?? ink) : ink;
    target.dispatchEvent(new PointerEvent(e.type, { bubbles: true, cancelable: true, composed: true, pointerId: e.id, pointerType: e.kind, isPrimary: true, button: e.type === "pointermove" ? -1 : 0, buttons: down ? 1 : 0, pressure: down ? 0.5 : 0, width: 12, height: 12, clientX: x, clientY: y }));
  }
}

let ids = 20_000;
/** Fingers that land together and lift together where they landed. */
function tapEvents(points: readonly (readonly [number, number])[]): Ev[] {
  const base = (ids += 10);
  return [
    ...points.map(([x, y], i): Ev => ({ type: "pointerdown", id: base + i, kind: "touch", x, y })),
    ...points.map(([x, y], i): Ev => ({ type: "pointerup", id: base + i, kind: "touch", x, y })),
  ];
}
/** One pointer down, moved, and lifted (or cancelled). */
function strokeEvents(kind: Ev["kind"], from: readonly [number, number], to: readonly [number, number], end: "pointerup" | "pointercancel" = "pointerup"): Ev[] {
  const id = (ids += 10);
  const out: Ev[] = [{ type: "pointerdown", id, kind, x: from[0], y: from[1] }];
  for (let k = 1; k <= 8; k++) out.push({ type: "pointermove", id, kind, x: from[0] + ((to[0] - from[0]) * k) / 8, y: from[1] + ((to[1] - from[1]) * k) / 8 });
  out.push({ type: end, id, kind, x: to[0], y: to[1] });
  return out;
}

async function freshPage(browser: Browser, base: string, viewport: { width: number; height: number }, pg: string, opts: { scheme?: "light" | "dark"; fingerDraws?: boolean; reduced?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: opts.scheme ?? "light", ...(opts.reduced === true ? { reducedMotion: "reduce" as const } : {}) });
  if (opts.fingerDraws) await ctx.addInitScript(() => localStorage.setItem("lara-finger-draws", "on"));
  const page = await ctx.newPage();
  const watch = watchPage(page);
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
  await eventually("the canvas says its strokes", async () => (await count(page)) >= 0);
  return { page, watch, close: () => ctx.close() };
}

/** Opens "My hand" fresh and starts the walk. */
async function openWalk(page: Page, base: string): Promise<void> {
  await page.goto(base + "/hand.html");
  await page.waitForLoadState("networkidle");
  await page.click("#start-train");
  await page.locator("#walk:not([hidden])").waitFor();
  await page.locator("#walk .walk-base").waitFor({ state: "attached" });
  await eventually("the first prompt", async () => ((await page.textContent("#walk-text")) ?? "") !== "");
}

interface Paced {
  readonly type: Ev["type"];
  readonly id: number;
  readonly kind: Ev["kind"];
  /** Fractions of the element's box. */
  readonly fx: number;
  readonly fy: number;
  readonly after: number;
}
/** One stroke as a hand writes it: a move each frame (16 ms on the page's clock), not all in one task. */
function pacedStroke(kind: Ev["kind"], from: readonly [number, number], to: readonly [number, number], end: "pointerup" | "pointercancel" = "pointerup"): Paced[] {
  const id = (ids += 10);
  const out: Paced[] = [{ type: "pointerdown", id, kind, fx: from[0], fy: from[1], after: 0 }];
  for (let k = 1; k <= 12; k++) out.push({ type: "pointermove", id, kind, fx: from[0] + ((to[0] - from[0]) * k) / 12, fy: from[1] + ((to[1] - from[1]) * k) / 12, after: 16 });
  out.push({ type: end, id, kind, fx: to[0], fy: to[1], after: 16 });
  return out;
}
/** Runs in the page: paced events at whatever element is at each point, as a real touch lands. Kept free of outside names. */
async function fireOn(args: { sel: string; evs: readonly Paced[] }): Promise<void> {
  const host = document.querySelector(args.sel)!;
  const o = host.getBoundingClientRect();
  let target: Element | null = null;
  for (const e of args.evs) {
    if (e.after) await new Promise((r) => setTimeout(r, e.after));
    const x = o.left + o.width * e.fx;
    const y = o.top + o.height * e.fy;
    // The down lands where it lands; the rest of the stroke goes to the same element, as with capture.
    if (e.type === "pointerdown" || target === null) target = document.elementFromPoint(x, y) ?? host;
    const down = e.type === "pointerdown" || e.type === "pointermove";
    target.dispatchEvent(new PointerEvent(e.type, { bubbles: true, cancelable: true, composed: true, pointerId: e.id, pointerType: e.kind, isPrimary: true, button: e.type === "pointermove" ? -1 : 0, buttons: down ? 1 : 0, pressure: down ? 0.5 : 0, width: e.kind === "pen" ? 1 : 12, height: e.kind === "pen" ? 1 : 12, clientX: x, clientY: y }));
  }
}

/** The palm guard's half second after the Pencil (and the tap's own pen grace) has passed, read on the page's clock. */
async function pastPalmWindow(page: Page): Promise<void> {
  const lifted = await page.evaluate(() => performance.now());
  await eventually("the palm window has passed", async () => page.evaluate((t) => performance.now() - t > 700, lifted), 3000);
}

const toastShown = async (page: Page): Promise<boolean> => page.locator("#tap-toast").isVisible();
const turnOf = async (page: Page): Promise<number> => Number((await page.getAttribute("#sheet", "data-turn")) ?? "0");
const scaleOf = async (page: Page): Promise<number> => Number((await viewOf(page)).split(",")[2] ?? "1");

/** Fingers landing together (no lift). */
function downEvents(points: readonly (readonly [number, number])[], base: number): Ev[] {
  return points.map(([x, y], i): Ev => ({ type: "pointerdown", id: base + i, kind: "touch", x, y }));
}
function upEvents(points: readonly (readonly [number, number])[], base: number): Ev[] {
  return points.map(([x, y], i): Ev => ({ type: "pointerup", id: base + i, kind: "touch", x, y }));
}
/** Two fingers from a0, b0 to a1, b1 in ten steps, each a frame apart (16 ms on the page's clock), then lifted. */
function twoFingerMove(a0: readonly [number, number], b0: readonly [number, number], a1: readonly [number, number], b1: readonly [number, number]): Ev[] {
  const id = (ids += 10);
  const out: Ev[] = [{ type: "pointerdown", id, kind: "touch", x: a0[0], y: a0[1] }, { type: "pointerdown", id: id + 1, kind: "touch", x: b0[0], y: b0[1] }];
  for (let k = 1; k <= 10; k++) {
    const t = k / 10;
    out.push({ type: "pointermove", id, kind: "touch", x: a0[0] + (a1[0] - a0[0]) * t, y: a0[1] + (a1[1] - a0[1]) * t, after: 16 });
    out.push({ type: "pointermove", id: id + 1, kind: "touch", x: b0[0] + (b1[0] - b0[0]) * t, y: b0[1] + (b1[1] - b0[1]) * t });
  }
  out.push({ type: "pointerup", id, kind: "touch", x: a1[0], y: a1[1] }, { type: "pointerup", id: id + 1, kind: "touch", x: b1[0], y: b1[1] });
  return out;
}
/** Two fingers turned together about a centre by `deg` degrees, `r` from it, in ten frames. */
function twistEvents(c: readonly [number, number], r: number, deg: number): Ev[] {
  const id = (ids += 10);
  const at = (t: number, s: number): [number, number] => {
    const a = (deg * t * Math.PI) / 180;
    return [c[0] + s * r * Math.cos(a), c[1] + s * r * Math.sin(a)];
  };
  const out: Ev[] = [
    { type: "pointerdown", id, kind: "touch", x: at(0, -1)[0], y: at(0, -1)[1] },
    { type: "pointerdown", id: id + 1, kind: "touch", x: at(0, 1)[0], y: at(0, 1)[1] },
  ];
  for (let k = 1; k <= 10; k++) {
    const [ax, ay] = at(k / 10, -1);
    const [bx, by] = at(k / 10, 1);
    out.push({ type: "pointermove", id, kind: "touch", x: ax, y: ay, after: 16 }, { type: "pointermove", id: id + 1, kind: "touch", x: bx, y: by });
  }
  const [ax, ay] = at(1, -1);
  const [bx, by] = at(1, 1);
  out.push({ type: "pointerup", id, kind: "touch", x: ax, y: ay }, { type: "pointerup", id: id + 1, kind: "touch", x: bx, y: by });
  return out;
}
/** Waits on the page's own clock: what a still hand does in that time is the state under test. */
async function pageClockPast(page: Page, ms: number): Promise<void> {
  const from = await page.evaluate(() => performance.now());
  await eventually("the page clock passed " + ms + " ms", async () => page.evaluate(([t, d]) => performance.now() - t! > d!, [from, ms]), ms + 3000);
}

export async function touchTapSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      const phone = name === "phone";
      const x0 = phone ? 40 : 200;

      await suite.step("touch (" + name + "): fresh storage, no pen: one finger moves the page and draws nothing; a tap shows the " + (phone ? "fingers" : "Pencil") + " line once", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t1-" + name);
        const v0 = await viewOf(page);
        await page.evaluate(fire, strokeEvents("touch", [x0, 300], [x0 + 140, 380]));
        assert((await count(page)) === 0, "a finger drew with no choice made");
        await eventually("the finger moved the page", async () => (await viewOf(page)) !== v0);
        assert((await count(page)) === 0, "a finger drew with no choice made");
        await page.evaluate(fire, tapEvents([[x0 + 60, 520]]));
        assert((await count(page)) === 0, "a finger tap drew a dot");
        const words = phone ? HINT_PHONE : HINT;
        await eventually("the one calm line", async () => ((await page.textContent("#finger-hint-words")) ?? "") === words && (await page.locator("#finger-hint").isVisible()));
        const hint = page.locator("#finger-hint");
        assert((await page.getAttribute("#finger-hint-words", "aria-live")) === "polite", "the line is not polite to a screen reader");
        // Its two answers, one tap each: turn finger drawing on here, or put the line away.
        const acts = await hint.locator("button").allInnerTexts();
        assert(acts.join("|") === "Draw with a finger|Got it", "the line offers: " + acts.join("|"));
        await eventually("the line fully in", async () => (await hint.evaluate((e) => getComputedStyle(e).opacity)) === "1");
        await page.screenshot({ path: join(shots, name + "-touch-hint.png") });
        // Got it puts it away; once per device: after a reload, a tap shows nothing.
        await hint.locator('[data-act="finger-got-it"]').click();
        await hint.waitFor({ state: "hidden" });
        await page.reload();
        await page.locator("#ink").waitFor();
        await page.evaluate(fire, tapEvents([[x0 + 60, 520]]));
        assert(!(await page.locator("#finger-hint").isVisible()), "the line showed a second time on this device");
        // The switch shows the default: off, on every device.
        await openRow(page, "settings");
        assert((await page.getAttribute("#finger-draws", "aria-checked")) === "false", "Draw with a finger is not off by default");
        await closeMenu(page);
        noErrors(watch, "t1 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): fresh page, a Pencil stroke, then two fingers tap: the stroke is undone and nothing is added", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t2-" + name);
        await draw(page, penLine([x0, 200], [x0 + 200, 210]));
        await eventually("one stroke", async () => (await count(page)) === 1);
        await pastPalmWindow(page);
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        await eventually("the tap undid the stroke", async () => (await count(page)) === 0);
        assert((await page.textContent("#tap-toast")) === "Undone" && (await toastShown(page)), "no small Undone word");
        noErrors(watch, "t2 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): Draw with a finger on: two fingers tap undo the stroke before, and leave no dot of their own", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t3-" + name, { fingerDraws: true });
        await draw(page, penLine([x0, 200], [x0 + 200, 210]));
        await draw(page, penLine([x0, 260], [x0 + 200, 270]));
        await eventually("two strokes", async () => (await count(page)) === 2);
        await pastPalmWindow(page);
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        assert((await count(page)) === 1, "the tap did not take back exactly the stroke before: " + (await count(page)));
        // A double tap is two undos.
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        assert((await count(page)) === 0, "a second tap did not undo again: " + (await count(page)));
        // Three fingers redo.
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 100, 510], [x0 + 160, 505]]));
        assert((await count(page)) === 1, "three fingers did not redo: " + (await count(page)));
        assert((await page.textContent("#tap-toast")) === "Redone" && (await toastShown(page)), "no small Redone word");
        noErrors(watch, "t3 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): two fingers on an empty page: nothing shows", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t4-" + name);
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        assert(!(await toastShown(page)), "a word showed when nothing was undone");
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 100, 510], [x0 + 160, 505]]));
        assert(!(await toastShown(page)), "a word showed when nothing was redone");
        assert((await count(page)) === 0, "the taps drew");
        noErrors(watch, "t4 " + name);
        await close();
      });

      for (const fingerOn of [false, true]) await suite.step("touch (" + name + "): a press where the Undone word shows leaves no mark" + (fingerOn ? ", with Draw with a finger on, finger or Pencil" : ""), async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t5-" + name + (fingerOn ? "-on" : ""), { fingerDraws: fingerOn });
        // A mouse stroke: no pen is seen, so the fingers keep this device's default.
        await page.evaluate(fire, strokeEvents("mouse", [x0, 200], [x0 + 200, 220]));
        await page.evaluate(fire, strokeEvents("mouse", [x0, 260], [x0 + 200, 280]));
        await eventually("two strokes", async () => (await count(page)) === 2);
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        assert((await count(page)) === 1, "the tap did not undo exactly one stroke: " + (await count(page)));
        assert(await toastShown(page), "no word after an undo");
        const box = (await page.locator("#tap-toast").boundingBox())!;
        const ink = (await page.locator("#ink").boundingBox())!;
        if (!fingerOn) await page.screenshot({ path: join(shots, name + "-touch-undone.png") });
        const cx = box.x + box.width / 2 - ink.x;
        const cy = box.y + box.height / 2 - ink.y;
        // The word takes no press: what is under it is the paper.
        assert(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.id === "ink", [box.x + box.width / 2, box.y + box.height / 2]), "the word takes presses");
        // A press there while it shows leaves no mark, a finger's even where a finger draws, and the
        // Pencil's: each right after a tap brings the word back (one undo), in the same task.
        for (const kind of fingerOn ? (["touch", "pen"] as const) : (["touch"] as const)) {
          await page.evaluate(fire, strokeEvents("mouse", [x0, 320], [x0 + 200, 330]));
          const before = await count(page);
          const id = (ids += 10);
          await page.evaluate(fire, [
            ...tapEvents([[x0 + 40, 500], [x0 + 120, 510]]),
            { type: "pointerdown", id, kind, x: cx, y: cy, atPoint: true },
            { type: "pointermove", id, kind, x: cx + 30, y: cy + 40, atPoint: true },
            { type: "pointerup", id, kind, x: cx + 30, y: cy + 40, atPoint: true },
          ] as Ev[]);
          assert((await count(page)) === before - 1, "a " + kind + " press on the word left a mark (or the tap did not undo): " + (await count(page)) + " of " + before);
          if (kind === "pen") await pastPalmWindow(page);
        }
        noErrors(watch, "t5 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): a finger's stroke dropped by a second finger 100 ms late, or by the browser, leaves nothing", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t6-" + name, { fingerDraws: true });
        const a = (ids += 10);
        await page.evaluate(fire, [
          { type: "pointerdown", id: a, kind: "touch", x: x0 + 40, y: 400 },
          { type: "pointermove", id: a, kind: "touch", x: x0 + 42, y: 401 },
          { type: "pointerdown", id: a + 1, kind: "touch", x: x0 + 140, y: 410, after: 100 },
          { type: "pointermove", id: a, kind: "touch", x: x0 + 80, y: 460 },
          { type: "pointermove", id: a + 1, kind: "touch", x: x0 + 180, y: 470 },
          { type: "pointerup", id: a, kind: "touch", x: x0 + 80, y: 460 },
          { type: "pointerup", id: a + 1, kind: "touch", x: x0 + 180, y: 470 },
        ] as Ev[]);
        assert((await count(page)) === 0, "the first finger's dot stayed: " + (await count(page)));
        await page.evaluate(fire, strokeEvents("touch", [x0, 300], [x0 + 140, 360], "pointercancel"));
        assert((await count(page)) === 0, "a finger stroke the browser cancelled was kept");
        // The Pencil keeps what it wrote when the browser cancels it.
        await page.evaluate(fire, strokeEvents("pen", [x0, 300], [x0 + 140, 360], "pointercancel"));
        await eventually("the Pencil's cancelled stroke is kept", async () => (await count(page)) === 1);
        noErrors(watch, "t6 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): a press on the paper that closes a section's menu leaves no dot, pen or finger", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t7-" + name, { fingerDraws: true });
        const w = phone ? 300 : 420;
        for (const [k, kind] of (["pen", "touch"] as const).entries()) {
          await chooseTool(page, "section");
          await draw(page, penLine([x0, 160 + k * 220], [x0 + w, 320 + k * 220], 16));
          await page.locator("#region-menu").waitFor();
          await chooseTool(page, "pen");
          assert(await page.locator("#region-menu").isVisible(), "choosing the pen closed the section's menu");
          const before = await count(page);
          await pastPalmWindow(page);
          const id = (ids += 10);
          await page.evaluate(fire, [{ type: "pointerdown", id, kind, x: x0 + 20, y: 640 }, { type: "pointermove", id, kind, x: x0 + 24, y: 642 }, { type: "pointerup", id, kind, x: x0 + 24, y: 642 }] as Ev[]);
          await page.locator("#region-menu").waitFor({ state: "detached" });
          assert((await count(page)) === before, "the " + kind + " press that closed the menu left a mark");
        }
        noErrors(watch, "t7 " + name);
        await close();
      });

      for (const [scheme, reduced] of [["light", false], ["dark", false], ["light", true]] as const) {
        const tag = scheme + (reduced ? ", reduced motion" : "");
        await suite.step("touch (" + name + ", " + tag + "): the Undone word is a quiet chip at the top, readable, gone after a second and a half", async () => {
          const { page, watch, close } = await freshPage(browser, base, viewport, "t8-" + name + "-" + scheme + (reduced ? "-still" : ""), { scheme, reduced });
          await draw(page, penLine([x0, 200], [x0 + 200, 210]));
          await eventually("one stroke", async () => (await count(page)) === 1);
          await pastPalmWindow(page);
          await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
          const shownAt = Date.now();
          const box = (await page.locator("#tap-toast").boundingBox())!;
          assert(box.y < 80 && box.height <= 36, "the word is not small at the top: " + JSON.stringify(box));
          assert(Math.abs(box.x + box.width / 2 - viewport.width / 2) < 4, "the word is not centred: " + JSON.stringify(box));
          // Readable: 13 points or more, 4.5:1 against its own ground; a status word, never a button, hidden from a screen reader (announce says it).
          const look = await page.locator("#tap-toast").evaluate((e) => {
            const s = getComputedStyle(e);
            const rgb = (c: string): number[] => (c.match(/[\d.]+/g) ?? []).map(Number);
            const lum = (c: number[]): number => {
              const [r, g, b] = c.slice(0, 3).map((v) => {
                const x = v / 255;
                return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
              }) as [number, number, number];
              return 0.2126 * r + 0.7152 * g + 0.0722 * b;
            };
            const fg = lum(rgb(s.color));
            const bg = lum(rgb(s.backgroundColor));
            return { px: parseFloat(s.fontSize), ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05), alpha: rgb(s.backgroundColor)[3] ?? 1, tag: e.tagName, role: e.getAttribute("role"), hidden: e.getAttribute("aria-hidden"), animation: s.animationName };
          });
          assert(look.px >= 13, "the word is under 13 points: " + JSON.stringify(look));
          assert(look.alpha === 1 && look.ratio >= 4.5, "the word is under 4.5:1 on its own ground: " + JSON.stringify(look));
          assert(look.tag === "P" && look.role === null && look.hidden === "true", "the word is not a quiet status word: " + JSON.stringify(look));
          assert(reduced ? look.animation === "none" : look.animation !== "none", "the fade " + (reduced ? "runs with reduced motion" : "is missing") + ": " + look.animation);
          await eventually("the word fully in", async () => (await page.locator("#tap-toast").evaluate((e) => getComputedStyle(e).opacity)) === "1", 2000);
          await page.screenshot({ path: join(shots, name + "-" + scheme + (reduced ? "-still" : "") + "-touch-undone-word.png") });
          await page.locator("#tap-toast").waitFor({ state: "hidden", timeout: 3000 });
          const gone = Date.now() - shownAt;
          assert(gone >= 1300 && gone <= 2600, "the word did not stay a second and a half: " + gone + " ms");
          noErrors(watch, "t8 " + name);
          await close();
        });
      }

      await suite.step("touch (" + name + "): two fingers held undo eight strokes, faster and faster, until they lift; three held redo them; the page never moves", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t9-" + name);
        for (let k = 0; k < 8; k++) await page.evaluate(fire, strokeEvents("mouse", [x0, 140 + k * 40], [x0 + 200, 150 + k * 40]));
        await eventually("eight strokes", async () => (await count(page)) === 8);
        const v0 = await viewOf(page);
        const pair: [number, number][] = [[x0 + 40, 600], [x0 + 140, 610]];
        let id = (ids += 10);
        await page.evaluate(fire, downEvents(pair, id));
        await eventually("the hold undid all eight", async () => (await count(page)) === 0, 8000);
        assert((await page.textContent("#tap-toast")) === "Undid 8 steps", "the word is not Undid 8 steps: " + (await page.textContent("#tap-toast")));
        // Fingers that drift during the hold move nothing.
        await page.evaluate(fire, [{ type: "pointermove", id, kind: "touch", x: x0 + 120, y: 700 }, { type: "pointermove", id: id + 1, kind: "touch", x: x0 + 220, y: 710 }] as Ev[]);
        await page.evaluate(fire, upEvents(pair, id));
        assert((await viewOf(page)) === v0 && (await turnOf(page)) === 0, "the hold moved the page: " + (await viewOf(page)) + " turn " + (await turnOf(page)));
        await eventually("a screen reader hears the count once", async () => ((await page.textContent("#announce")) ?? "") === "Undid 8 steps.");
        const trio: [number, number][] = [[x0 + 40, 600], [x0 + 100, 610], [x0 + 160, 605]];
        id = (ids += 10);
        await page.evaluate(fire, downEvents(trio, id));
        await eventually("the hold redid all eight", async () => (await count(page)) === 8, 8000);
        assert((await page.textContent("#tap-toast")) === "Redid 8 steps", "the word is not Redid 8 steps: " + (await page.textContent("#tap-toast")));
        await page.screenshot({ path: join(shots, name + "-touch-hold-redone.png") });
        await page.evaluate(fire, upEvents(trio, id));
        assert((await count(page)) === 8 && (await viewOf(page)) === v0, "the hold left a mark or moved the page");
        noErrors(watch, "t9 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): Draw with a finger on: a two-finger drag pans, a pinch zooms, a twist past 8° turns, a small twist does not, a still pair after a move does nothing; none undoes or draws", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t10-" + name, { fingerDraws: true });
        for (let k = 0; k < 3; k++) await page.evaluate(fire, strokeEvents("mouse", [x0, 140 + k * 40], [x0 + 200, 150 + k * 40]));
        await eventually("three strokes", async () => (await count(page)) === 3);
        const cx = viewport.width / 2;
        const cy = phone ? 460 : 420;
        const same = async (what: string): Promise<void> => {
          assert((await count(page)) === 3, what + " changed the strokes: " + (await count(page)));
          assert(!(await toastShown(page)), what + " undid or redid");
        };
        // A drag pans.
        let v = await viewOf(page);
        await page.evaluate(fire, twoFingerMove([cx - 60, cy], [cx + 60, cy], [cx + 20, cy + 70], [cx + 140, cy + 70]));
        assert((await viewOf(page)) !== v && (await turnOf(page)) === 0, "the drag did not pan, or it turned the page");
        assert(Math.abs((await scaleOf(page)) - 1) < 0.01, "the drag zoomed: " + (await scaleOf(page)));
        await same("the drag");
        // A pinch zooms.
        const s0 = await scaleOf(page);
        await page.evaluate(fire, twoFingerMove([cx - 50, cy], [cx + 50, cy], [cx - 130, cy], [cx + 130, cy]));
        assert((await scaleOf(page)) > s0 * 1.5 && (await turnOf(page)) === 0, "the pinch did not zoom in, or turned: " + (await scaleOf(page)) + " turn " + (await turnOf(page)));
        await same("the pinch");
        // A twist inside the dead zone (6°) moves the fingers past the tap's limit but never turns.
        v = await viewOf(page);
        await page.evaluate(fire, twistEvents([cx, cy], phone ? 150 : 200, 6));
        assert((await turnOf(page)) === 0, "a 6° twist turned the page: " + (await turnOf(page)));
        await same("the small twist");
        // A twist of 30° turns the page by what lies past the dead zone.
        await page.evaluate(fire, twistEvents([cx, cy], 90, 30));
        const turned = ((await turnOf(page)) * 180) / Math.PI;
        assert(turned > 15 && turned < 30, "a 30° twist turned the page by " + turned.toFixed(1) + "°");
        await same("the twist");
        // Two fingers moved past the tap's limit, then held still: a pan that stopped, not a hold.
        const id = (ids += 10);
        const pair: [number, number][] = [[cx - 60, cy], [cx + 60, cy]];
        await page.evaluate(fire, [...downEvents(pair, id), { type: "pointermove", id, kind: "touch", x: cx - 60, y: cy + 40, after: 16 }, { type: "pointermove", id: id + 1, kind: "touch", x: cx + 60, y: cy + 40 }] as Ev[]);
        await pageClockPast(page, 900);
        await page.evaluate(fire, upEvents([[cx - 60, cy + 40], [cx + 60, cy + 40]], id));
        await same("a pan held still");
        await page.screenshot({ path: join(shots, name + "-touch-turned.png") });
        // And a tap still undoes once, three fingers redo once.
        await page.evaluate(fire, tapEvents([[cx - 60, cy], [cx + 60, cy]]));
        assert((await count(page)) === 2, "the two-finger tap did not undo once: " + (await count(page)));
        await page.evaluate(fire, tapEvents([[cx - 60, cy], [cx, cy], [cx + 60, cy]]));
        assert((await count(page)) === 3, "the three-finger tap did not redo once: " + (await count(page)));
        noErrors(watch, "t10 " + name);
        await close();
      });

      await suite.step("touch (" + name + "): Draw with a finger on: a press that begins on a host control over the page, or on a guide box's frame, never draws; the paper beside it does", async () => {
        const ctxOpts = { viewport, hasTouch: true, deviceScaleFactor: 2 };
        const ctx = await browser.newContext(ctxOpts);
        // A host that says where its floating button is (no host does yet: host-overlays.ts), and moves it on overlayschange.
        await ctx.addInitScript(() => {
          localStorage.setItem("lara-finger-draws", "on");
          const w = window as unknown as { appletHost: unknown; overlaysAsked: number };
          w.overlaysAsked = 0;
          w.appletHost = {
            overlays: () => {
              w.overlaysAsked++;
              return Promise.resolve([{ x: innerWidth - 90, y: innerHeight - 150, w: 60, h: 60 }]);
            },
          };
        });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await page.goto(base + "/?page=t11-" + name);
        await page.waitForLoadState("networkidle");
        await page.locator("#ink").waitFor();
        await eventually("the page asked the host", async () => page.evaluate(() => (window as unknown as { overlaysAsked: number }).overlaysAsked > 0));
        const ink = (await page.locator("#ink").boundingBox())!;
        const bx = viewport.width - 90 + 30 - ink.x;
        const by = viewport.height - 150 + 30 - ink.y;
        const press = async (kind: Ev["kind"], x: number, y: number): Promise<void> => {
          const id = (ids += 10);
          await page.evaluate(fire, [{ type: "pointerdown", id, kind, x, y, atPoint: true }, { type: "pointermove", id, kind, x: x - 40, y: y - 30, atPoint: true }, { type: "pointerup", id, kind, x: x - 40, y: y - 30, atPoint: true }] as Ev[]);
        };
        await press("touch", bx, by);
        assert((await count(page)) === 0, "a finger on the host's button drew");
        await press("pen", bx, by);
        assert((await count(page)) === 0, "the Pencil on the host's button drew");
        await pastPalmWindow(page);
        await press("touch", bx - 50, by);
        await eventually("the paper beside the button takes a finger's stroke", async () => (await count(page)) === 1);
        // The host moves its button: the old place is paper again, the new one is kept out.
        await page.evaluate(() => dispatchEvent(new CustomEvent("overlayschange", { detail: [{ x: 10, y: innerHeight - 150, w: 60, h: 60 }] })));
        await press("touch", bx, by);
        await eventually("the old place draws", async () => (await count(page)) === 2);
        await press("touch", 40 - ink.x, viewport.height - 120 - ink.y);
        assert((await count(page)) === 2, "a finger on the moved button drew");
        // A guide box, by keys: Enter in Select puts a box at the middle of the view; its bar's Guides lays them there.
        await chooseTool(page, "select");
        await page.focus("#ink");
        await page.keyboard.press("Enter");
        await page.locator("#select-guides").waitFor({ state: "visible" });
        await page.focus("#select-guides");
        await page.keyboard.press("Enter");
        await page.locator(".guide-move").waitFor({ state: "visible" });
        const corner = (await page.locator(".guide-move").boundingBox())!;
        const size = (await page.locator(".guide-size").boundingBox())!;
        const tl = { x: corner.x + corner.width / 2, y: corner.y + corner.height / 2 };
        const br = { x: size.x + size.width / 2, y: size.y + size.height / 2 };
        // A point on the frame where nothing but the paper is under it: along the left, then the bottom edge.
        const onFrame = await page.evaluate(([a, b]) => {
          const tries: [number, number][] = [];
          for (let t = 0.3; t <= 0.7; t += 0.1) tries.push([a!.x, a!.y + (b!.y - a!.y) * t], [a!.x + (b!.x - a!.x) * t, b!.y]);
          return tries.find(([x, y]) => document.elementFromPoint(x, y)?.id === "ink") ?? null;
        }, [tl, br] as const);
        assert(onFrame !== null, "no bare point on the guide box's frame");
        const before = await count(page);
        for (const kind of ["touch", "pen"] as const) {
          const id = (ids += 10);
          const fx = onFrame![0] - ink.x;
          const fy = onFrame![1] - ink.y;
          await page.evaluate(fire, [{ type: "pointerdown", id, kind, x: fx, y: fy, atPoint: true }, { type: "pointermove", id, kind, x: fx + 30, y: fy - 30, atPoint: true }, { type: "pointerup", id, kind, x: fx + 30, y: fy - 30, atPoint: true }] as Ev[]);
          assert((await count(page)) === before, "a " + kind + " press on the guide box's frame drew");
        }
        await pastPalmWindow(page);
        // Inside the box, clear of its frame, a finger writes.
        const inside = { x: (tl.x + br.x) / 2 - ink.x, y: (tl.y + br.y) / 2 - ink.y };
        await page.evaluate(fire, strokeEvents("touch", [inside.x - 30, inside.y], [inside.x + 30, inside.y + 10]));
        await eventually("inside the box a finger writes", async () => (await count(page)) === before + 1);
        noErrors(watch, "t11 " + name);
        await ctx.close();
      });

      await suite.step("training (" + name + "): the first Pencil stroke of a first walk, written at a real pace, is kept; a finger does not draw unless chosen", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await openWalk(page, base);
        await page.evaluate(fireOn, { sel: ".walk-stage", evs: pacedStroke("pen", [0.35, 0.55], [0.6, 0.6]) });
        await eventually("the first stroke is drawn", async () => (await page.locator(".walk-ink path").count()) === 1);
        await page.locator(".walk-again:visible").waitFor();
        await page.evaluate(fireOn, { sel: ".walk-stage", evs: pacedStroke("touch", [0.35, 0.7], [0.6, 0.72]) });
        assert((await page.locator(".walk-ink path").count()) === 1, "a finger drew in the walk with no choice made");
        noErrors(watch, "walk " + name);
        await ctx.close();
      });

      await suite.step("training (" + name + "): Draw with a finger on: a finger writes, a cancelled finger stroke is dropped, a press on the prompt's words never draws", async () => {
        const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2 });
        await ctx.addInitScript(() => localStorage.setItem("lara-finger-draws", "on"));
        const page = await ctx.newPage();
        const watch = watchPage(page);
        await openWalk(page, base);
        await page.evaluate(fireOn, { sel: ".walk-stage", evs: pacedStroke("touch", [0.35, 0.55], [0.6, 0.6]) });
        await eventually("the finger wrote", async () => (await page.locator(".walk-ink path").count()) === 1);
        await page.evaluate(fireOn, { sel: ".walk-stage", evs: pacedStroke("touch", [0.35, 0.7], [0.6, 0.72], "pointercancel") });
        assert((await page.locator(".walk-ink path").count()) === 1, "a cancelled finger stroke was kept in the walk");
        // The prompt's words: a press that starts on them, pen or finger, leaves no mark.
        const words = await page.evaluate(() => {
          const r = document.createRange();
          r.selectNodeContents(document.querySelector("#walk-text")!);
          const b = r.getBoundingClientRect();
          const s = document.querySelector(".walk-stage")!.getBoundingClientRect();
          return { x: (b.left + b.width / 2 - s.left) / s.width, y: (b.top + b.height / 2 - s.top) / s.height };
        });
        for (const kind of ["touch", "pen"] as const) {
          await page.evaluate(fireOn, { sel: ".walk-stage", evs: pacedStroke(kind, [words.x, words.y], [words.x + 0.1, words.y + 0.2]) });
          assert((await page.locator(".walk-ink path").count()) === 1, "a " + kind + " press on the prompt's words drew");
        }
        await page.screenshot({ path: join(shots, name + "-walk-finger.png") });
        noErrors(watch, "walk finger " + name);
        await ctx.close();
      });
    }
  } finally {
    await server.stop();
  }
}

if (import.meta.main) {
  const shots = process.argv[2] ?? "/tmp/lara-touch-shots";
  const browser = await webkit.launch({ headless: true });
  const suite = new Suite();
  try {
    await touchTapSteps(suite, browser, shots);
  } finally {
    await browser.close();
  }
  console.log(suite.outcomes.length - suite.failed.length + " passed, " + suite.failed.length + " failed");
  process.exit(suite.failed.length === 0 ? 0 : 1);
}
