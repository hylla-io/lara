/**
 * Touch on the notebook as the owner met it on a real iPad, fresh storage, in the host's web view:
 * - With no stored choice a finger does not draw on an iPad-sized touch screen (it moves the page),
 *   and does draw on a phone-sized one; the mouse and the Pencil always draw.
 * - A one-finger tap on an iPad with no pen yet shows one calm line, once per device.
 * - Two fingers tapped undo, three redo, silently when nothing changed; when something did, a small
 *   status word ("Undone", "Redone") that takes no press: a press where it shows leaves no mark.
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
const HINT = "Write with Apple Pencil. To draw with a finger: ≡ → More.";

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

async function freshPage(browser: Browser, base: string, viewport: { width: number; height: number }, pg: string, opts: { scheme?: "light" | "dark"; fingerDraws?: boolean } = {}) {
  const ctx = await browser.newContext({ viewport, hasTouch: true, deviceScaleFactor: 2, colorScheme: opts.scheme ?? "light" });
  if (opts.fingerDraws) await ctx.addInitScript(() => localStorage.setItem("lara-finger-draws", "on"));
  const page = await ctx.newPage();
  const watch = watchPage(page);
  await page.goto(base + "/?page=" + pg);
  await page.waitForLoadState("networkidle");
  await page.locator("#ink").waitFor();
  await eventually("the canvas says its strokes", async () => (await count(page)) >= 0);
  return { page, watch, close: () => ctx.close() };
}

/** The palm guard's half second after the Pencil (and the tap's own pen grace) has passed, read on the page's clock. */
async function pastPalmWindow(page: Page): Promise<void> {
  const lifted = await page.evaluate(() => performance.now());
  await eventually("the palm window has passed", async () => page.evaluate((t) => performance.now() - t > 700, lifted), 3000);
}

const toastShown = async (page: Page): Promise<boolean> => page.locator("#tap-toast").isVisible();

export async function touchTapSteps(suite: Suite, browser: Browser, shots: string): Promise<void> {
  const server = await startServer();
  const base = server.base;
  try {
    for (const [name, viewport] of SIZES) {
      const phone = name === "phone";
      const x0 = phone ? 40 : 200;

      await suite.step("touch (" + name + "): fresh storage, no pen: one finger " + (phone ? "draws (a phone has no Pencil)" : "moves the page and draws nothing; a tap shows the Pencil line once"), async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t1-" + name);
        const v0 = await viewOf(page);
        await page.evaluate(fire, strokeEvents("touch", [x0, 300], [x0 + 140, 380]));
        if (phone) {
          await eventually("the finger drew", async () => (await count(page)) === 1);
          assert((await viewOf(page)) === v0, "the finger's stroke moved the page");
          await page.evaluate(fire, tapEvents([[x0 + 60, 520]]));
          assert(!(await page.locator("#finger-hint").isVisible().catch(() => false)), "the Pencil line shows on a phone");
        } else {
          assert((await count(page)) === 0, "a finger drew on an iPad with no choice made");
          await eventually("the finger moved the page", async () => (await viewOf(page)) !== v0);
          assert((await count(page)) === 0, "a finger drew on an iPad with no choice made");
          await page.evaluate(fire, tapEvents([[x0 + 60, 520]]));
          assert((await count(page)) === 0, "a finger tap drew a dot on an iPad");
          await eventually("the one calm line", async () => ((await page.textContent("#finger-hint")) ?? "") === HINT && (await page.locator("#finger-hint").isVisible()));
          const hint = page.locator("#finger-hint");
          assert((await hint.getAttribute("aria-live")) === "polite", "the line is not polite to a screen reader");
          assert((await hint.evaluate((e) => getComputedStyle(e).pointerEvents)) === "none", "the line takes presses");
          assert((await hint.locator("button, a").count()) === 0, "the line holds a control");
          await eventually("the line fully in", async () => (await hint.evaluate((e) => getComputedStyle(e).opacity)) === "1");
          await page.screenshot({ path: join(shots, name + "-touch-hint.png") });
          // Once per device: after a reload, a tap shows nothing.
          await eventually("the line goes", async () => !(await hint.isVisible()), 8000);
          await page.reload();
          await page.locator("#ink").waitFor();
          await page.evaluate(fire, tapEvents([[x0 + 60, 520]]));
          assert(!(await page.locator("#finger-hint").isVisible()), "the Pencil line showed a second time on this device");
        }
        // The switch shows the default as it is on this device.
        await openRow(page, "settings");
        assert((await page.getAttribute("#finger-draws", "aria-checked")) === String(phone), "Draw with a finger does not show this device's default");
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

      await suite.step("touch (" + name + "): a press where the Undone word shows leaves no mark", async () => {
        const { page, watch, close } = await freshPage(browser, base, viewport, "t5-" + name);
        // A mouse stroke: no pen is seen, so the fingers keep this device's default.
        await page.evaluate(fire, strokeEvents("mouse", [x0, 200], [x0 + 200, 220]));
        await page.evaluate(fire, strokeEvents("mouse", [x0, 260], [x0 + 200, 280]));
        await eventually("two strokes", async () => (await count(page)) === 2);
        await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
        assert((await count(page)) === 1, "the tap did not undo exactly one stroke: " + (await count(page)));
        assert(await toastShown(page), "no word after an undo");
        const box = (await page.locator("#tap-toast").boundingBox())!;
        const ink = (await page.locator("#ink").boundingBox())!;
        await page.screenshot({ path: join(shots, name + "-touch-undone.png") });
        const cx = box.x + box.width / 2 - ink.x;
        const cy = box.y + box.height / 2 - ink.y;
        // The word takes no press: what is under it is the paper.
        assert(await page.evaluate(([x, y]) => document.elementFromPoint(x!, y!)?.id === "ink", [box.x + box.width / 2, box.y + box.height / 2]), "the word takes presses");
        if (!phone) {
          // Where a finger does not draw, a press there leaves no mark (on a phone a finger draws there as anywhere on the paper).
          const before = await count(page);
          const id = (ids += 10);
          await page.evaluate(fire, [{ type: "pointerdown", id, kind: "touch", x: cx, y: cy, atPoint: true }, { type: "pointerup", id, kind: "touch", x: cx, y: cy, atPoint: true }] as Ev[]);
          assert((await count(page)) === before, "a press on the word left a mark");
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

      for (const scheme of ["light", "dark"] as const) {
        await suite.step("touch (" + name + ", " + scheme + "): the Undone word is small, at the top, and the Pencil line calm", async () => {
          const { page, watch, close } = await freshPage(browser, base, viewport, "t8-" + name + "-" + scheme, { scheme });
          await draw(page, penLine([x0, 200], [x0 + 200, 210]));
          await eventually("one stroke", async () => (await count(page)) === 1);
          await pastPalmWindow(page);
          await page.evaluate(fire, tapEvents([[x0 + 40, 500], [x0 + 120, 510]]));
          const box = (await page.locator("#tap-toast").boundingBox())!;
          assert(box.y < 80 && box.height <= 32, "the word is not small at the top: " + JSON.stringify(box));
          assert(Math.abs(box.x + box.width / 2 - viewport.width / 2) < 4, "the word is not centred: " + JSON.stringify(box));
          await eventually("the word fully in", async () => (await page.locator("#tap-toast").evaluate((e) => getComputedStyle(e).opacity)) === "1", 2000);
          await page.screenshot({ path: join(shots, name + "-" + scheme + "-touch-undone-word.png") });
          noErrors(watch, "t8 " + name);
          await close();
        });
      }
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
