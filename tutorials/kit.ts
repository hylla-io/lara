/**
 * The kit a tutorial's steps act through. Recording (paced), it makes each action visible: a pointer dot that moves to
 * a control before a tap and a ring round it, a pen dot that writes at a hand's speed, finger dots for a tap of two
 * or three fingers, and a short label for a key. In the browser suite (not paced) the same calls act at once with no
 * drawing, and every wait is for a state, never for time.
 */
import type { Locator, Page } from "./pw.ts";
import { type Device, VIEWPORTS } from "./format.ts";
import { evenly, type PenPoint } from "./handwriting.ts";

export type Target = string | Locator;

export interface Kit {
  readonly page: Page;
  /** The fixture server's address, such as http://127.0.0.1:52011. */
  readonly base: string;
  readonly device: Device;
  /** True while recording: actions are shown and take a person's time. */
  readonly paced: boolean;
  /** Opens a path on the fixture server and waits until the page has settled. */
  go(path: string): Promise<void>;
  /** Moves the pointer dot to the target, rings it, then presses it. */
  tap(target: Target): Promise<void>;
  /** Taps a field, then types into it at a person's speed. */
  type(target: Target, text: string): Promise<void>;
  /** Presses a key, with a label naming it (Escape, Enter, ⌘Z). */
  key(key: string, label?: string): Promise<void>;
  /**
   * Pen strokes on the canvas (or on another surface: on), in points from its top-left, written at a hand's speed; pace
   * above 1 plays the writing that many times faster (a long line written while nothing is said).
   */
  write(strokes: readonly (readonly PenPoint[])[], options?: { readonly on?: string; readonly pace?: number }): Promise<void>;
  /**
   * Fingers that land together and lift together, or move first: all by move (a drag), or each by its own moves[i]
   * (one still and one going round it: a twist). On the canvas, or on another surface: on.
   */
  fingers(points: readonly (readonly [number, number])[], options?: { readonly move?: readonly [number, number]; readonly moves?: readonly (readonly [number, number])[]; readonly label?: string; readonly on?: string }): Promise<void>;
  /**
   * Fingers that land together and stay still on the glass until a state comes (a hold), then lift together. On the
   * canvas, or on another surface: on.
   */
  hold(points: readonly (readonly [number, number])[], what: string, done: () => Promise<boolean>, options?: { readonly label?: string; readonly on?: string }): Promise<void>;
  /**
   * A resting hand: a broad touch lands at a point on the canvas (or on another surface: on) and stays while during
   * runs (the Pencil writing), then lifts. Recording, it shows as a broad mark with a label.
   */
  palm(at: readonly [number, number], during: () => Promise<void>, options?: { readonly label?: string; readonly on?: string }): Promise<void>;
  /**
   * A finger presses a control and drags it by some points (dx, dy) from its middle, as a size is dragged or the tools
   * are moved by their grip. Recording, it rests at the end before it lifts, so what the drag shows (a size) is seen.
   */
  drag(target: Target, by: readonly [number, number], options?: { readonly label?: string }): Promise<void>;
  /** Drags a slider's thumb to a fraction of its width from the left (0 to 1), as a finger does. */
  slide(target: Target, fraction: number): Promise<void>;
  /**
   * Opens a converted section's card as a person does: a finger taps the section (just inside its top-right corner,
   * where its handle sits), the frame and its one handle appear, then the handle is tapped.
   */
  openHandle(handle: string): Promise<void>;
  /** The first half of openHandle: a finger taps the section, and its frame and handle appear. */
  showHandle(handle: string): Promise<void>;
  /** Waits until the target shows (and holds the text), then rings it so the eye goes there. */
  see(target: Target, text?: string | RegExp): Promise<void>;
  /** Waits for a state; fails with the words given when it does not come. */
  until(what: string, test: () => Promise<boolean>, ms?: number): Promise<void>;
  /** A short label at the bottom of the screen, for a gesture or a key that cannot be seen. */
  label(text: string): Promise<void>;
  /** The ≡ menu, opened by a tap. */
  menu(): Promise<void>;
  /** Fails the step with words when a condition is false. */
  check(cond: unknown, message: string): void;
  /** Recording: the ring, the dot and the label go, as a new sentence starts or a still is taken. */
  rest(): Promise<void>;
  /** Recording: the sync mark takes the colour of beat n (counted over the whole tutorial). */
  mark(n: number): Promise<void>;
}

/** The two colours of the sync mark, by beat: the recorder finds each beat's start in the video by its change. */
export const SYNC_COLOURS = ["rgb(230, 20, 20)", "rgb(20, 20, 230)"] as const;

/**
 * Runs in the page: puts the drawing layer in once per document; nothing in it takes a touch. The sync mark shows the
 * beat's colour. It also keeps the ring on what it marks (__tutTrack): the ring follows its control as it moves, and goes
 * at once when the control goes (hidden, faded out, taken off the page), so it never rings an empty place.
 */
function ensureLayer(sync: string | null): void {
  const w = window as unknown as { __tutTrack?: (e: Element | null) => void };
  if (w.__tutTrack === undefined) {
    let target: Element | null = null;
    let raf = 0;
    const step = (): void => {
      raf = 0;
      const ring = document.getElementById("tut-ring");
      if (target === null || ring === null) return;
      const r = target.getBoundingClientRect();
      let opacity = 1;
      for (let n: Element | null = target; n !== null; n = n.parentElement) opacity *= Number(getComputedStyle(n).opacity);
      const shown = target.isConnected && r.width > 0 && r.height > 0 && opacity > 0.35 && getComputedStyle(target).visibility !== "hidden";
      if (!shown) {
        ring.style.transition = "none";
        ring.style.opacity = "0";
        target = null;
        return;
      }
      Object.assign(ring.style, { left: r.left - 5 + "px", top: r.top - 5 + "px", width: r.width + 4 + "px", height: r.height + 4 + "px" });
      raf = requestAnimationFrame(step);
    };
    w.__tutTrack = (e) => {
      target = e;
      if (raf !== 0) cancelAnimationFrame(raf);
      raf = e === null ? 0 : requestAnimationFrame(step);
    };
  }
  const old = document.getElementById("tut-sync");
  if (old) {
    old.style.background = sync ?? "transparent";
    return;
  }
  if (document.getElementById("tut-layer")) return;
  const layer = document.createElement("div");
  layer.id = "tut-layer";
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, { position: "fixed", inset: "0", pointerEvents: "none", zIndex: "2147483647", overflow: "hidden" });
  const dot = document.createElement("div");
  dot.id = "tut-dot";
  Object.assign(dot.style, { position: "absolute", left: "0", top: "0", width: "30px", height: "30px", margin: "-15px 0 0 -15px", borderRadius: "50%", background: "rgba(24,24,27,.32)", border: "2px solid rgba(255,255,255,.95)", boxShadow: "0 1px 6px rgba(0,0,0,.35)", opacity: "0", transition: "left .45s ease, top .45s ease, opacity .2s, transform .12s" });
  const ring = document.createElement("div");
  ring.id = "tut-ring";
  Object.assign(ring.style, { position: "absolute", border: "3px solid #e8890c", borderRadius: "12px", opacity: "0", transition: "opacity .2s", boxShadow: "0 0 0 3px rgba(232,137,12,.25)" });
  const chip = document.createElement("div");
  chip.id = "tut-chip";
  Object.assign(chip.style, { position: "absolute", left: "50%", bottom: "28px", transform: "translateX(-50%)", padding: "9px 16px", borderRadius: "20px", background: "rgba(17,17,19,.86)", color: "#fff", font: "600 17px/1.2 -apple-system, system-ui, sans-serif", opacity: "0", transition: "opacity .2s", whiteSpace: "nowrap" });
  // The sync mark: a small square in the top-left corner, one colour a beat, painted out of the made video (scripts/tutorials.ts).
  const mark = document.createElement("div");
  mark.id = "tut-sync";
  Object.assign(mark.style, { position: "absolute", left: "2px", top: "2px", width: "8px", height: "8px", background: sync ?? "transparent" });
  layer.append(ring, dot, chip, mark);
  document.body.append(layer);
}

/** Runs in the page: the dot to a point (shown), or hidden. */
function moveDot(a: { x: number; y: number; size: number; show: boolean; jump: boolean }): void {
  const dot = document.getElementById("tut-dot");
  if (!dot) return;
  if (a.jump) dot.style.transition = "opacity .2s, transform .12s";
  dot.style.width = dot.style.height = a.size + "px";
  dot.style.margin = -a.size / 2 + "px 0 0 " + -a.size / 2 + "px";
  dot.style.left = a.x + "px";
  dot.style.top = a.y + "px";
  dot.style.background = "rgba(24,24,27,.32)";
  dot.style.opacity = a.show ? "1" : "0";
  if (a.jump) {
    void dot.offsetWidth;
    dot.style.transition = "left .45s ease, top .45s ease, opacity .2s, transform .12s";
  }
}

/** Runs in the page: the dot goes at once, without its fade (the control it pressed has gone, and so has the place). */
function dropDot(): void {
  const dot = document.getElementById("tut-dot");
  if (!dot) return;
  dot.style.transition = "none";
  dot.style.opacity = "0";
  dot.style.transform = "scale(1)";
  void dot.offsetWidth;
  dot.style.transition = "left .45s ease, top .45s ease, opacity .2s, transform .12s";
}

function pressDot(down: boolean): void {
  const dot = document.getElementById("tut-dot");
  if (dot) dot.style.transform = down ? "scale(.7)" : "scale(1)";
}

/**
 * Runs in the page: the ring round a box, or no ring. It goes at once, never with a fade: a tap that moves the page or
 * closes a menu would leave a fading ring on an empty place.
 */
function showRing(r: { x: number; y: number; w: number; h: number } | null): void {
  const ring = document.getElementById("tut-ring");
  if (!ring) return;
  (window as unknown as { __tutTrack?: (e: Element | null) => void }).__tutTrack?.(null);
  if (r === null) {
    ring.style.transition = "none";
    ring.style.opacity = "0";
    return;
  }
  ring.style.transition = "opacity .2s";
  Object.assign(ring.style, { left: r.x - 5 + "px", top: r.y - 5 + "px", width: r.w + 4 + "px", height: r.h + 4 + "px", opacity: "1" });
}

/** Runs in the page: brings a control wholly into view (centred) when part of it is outside; one in view stays put. */
function wholeInView(e: Element): void {
  // First into sight within any box that scrolls (a menu, a sheet), as the browser's own if-needed scroll does.
  (e as Element & { scrollIntoViewIfNeeded?: (center?: boolean) => void }).scrollIntoViewIfNeeded?.(false);
  const r = e.getBoundingClientRect();
  if (r.height >= innerHeight || r.width >= innerWidth) {
    if (r.bottom <= 0 || r.top >= innerHeight) e.scrollIntoView({ block: "start", inline: "nearest", behavior: "instant" as ScrollBehavior });
    return;
  }
  if (r.top < 0 || r.left < 0 || r.bottom > innerHeight || r.right > innerWidth) e.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" as ScrollBehavior });
}

function showChip(text: string | null): void {
  const chip = document.getElementById("tut-chip");
  if (!chip) return;
  if (text !== null) chip.textContent = text;
  chip.style.opacity = text === null ? "0" : "1";
}

/** Runs in the page: one pen stroke as Pointer Events on #ink, on the page's clock when stepMs is above 0; the pen dot follows. */
async function playPen(a: { points: PenPoint[]; stepMs: number; pointerId: number; dot: boolean; on: string }): Promise<void> {
  const target = document.querySelector(a.on);
  if (!target) throw new Error("no " + a.on + " on this page");
  const o = target.getBoundingClientRect();
  const dot = document.getElementById("tut-dot");
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const fire = (type: string, p: PenPoint, buttons: number) => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true, cancelable: true, composed: true, pointerId: a.pointerId, pointerType: "pen", isPrimary: true,
        button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons === 0 ? 0 : p.pressure, tiltX: 20, tiltY: -10, width: 1, height: 1,
        clientX: o.left + p.x, clientY: o.top + p.y,
      }),
    );
    if (a.dot && dot) {
      dot.style.left = o.left + p.x + "px";
      dot.style.top = o.top + p.y + "px";
    }
  };
  const [first, ...rest] = a.points;
  if (!first) return;
  if (a.dot && dot) {
    dot.style.transition = "opacity .15s";
    Object.assign(dot.style, { width: "12px", height: "12px", margin: "-6px 0 0 -6px", background: "rgba(24,24,27,.75)", opacity: "1" });
  }
  fire("pointerdown", first, 1);
  for (const p of rest) {
    if (a.stepMs > 0) await wait(a.stepMs);
    fire("pointermove", p, 1);
  }
  fire("pointerup", rest[rest.length - 1] ?? first, 0);
  (window as unknown as { __tutPenUp: number }).__tutPenUp = performance.now();
}

/** Runs in the page: touches on a surface that land together and lift together, or move first (each by its own amount). */
async function playFingers(a: { points: [number, number][]; moves: [number, number][] | null; ids: number; stepMs: number; show: boolean; on: string }): Promise<void> {
  const target = document.querySelector(a.on);
  if (!target) throw new Error("no " + a.on + " on this page");
  const o = target.getBoundingClientRect();
  const layer = document.getElementById("tut-layer");
  const marks: HTMLElement[] = [];
  if (a.show && layer) {
    for (const [x, y] of a.points) {
      const m = document.createElement("div");
      Object.assign(m.style, { position: "absolute", left: o.left + x - 22 + "px", top: o.top + y - 22 + "px", width: "44px", height: "44px", borderRadius: "50%", background: "rgba(24,24,27,.28)", border: "2px solid rgba(255,255,255,.95)", transition: "left .05s linear, top .05s linear" });
      layer.append(m);
      marks.push(m);
    }
  }
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const fire = (type: string, id: number, x: number, y: number, buttons: number) =>
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: id, pointerType: "touch", isPrimary: id === a.ids, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y }));
  if (a.stepMs > 0) await wait(250);
  a.points.forEach(([x, y], i) => fire("pointerdown", a.ids + i, x, y, 1));
const by = (i: number): [number, number] => a.moves?.[i] ?? [0, 0];
  if (a.moves) {
    for (let k = 1; k <= 8; k++) {
      if (a.stepMs > 0) await wait(a.stepMs);
      a.points.forEach(([x, y], i) => {
        const [mx, my] = by(i);
        if (mx === 0 && my === 0) return;
        fire("pointermove", a.ids + i, x + (mx * k) / 8, y + (my * k) / 8, 1);
        const m = marks[i];
        if (m) {
          m.style.left = o.left + x + (mx * k) / 8 - 22 + "px";
          m.style.top = o.top + y + (my * k) / 8 - 22 + "px";
        }
      });
    }
  }
  if (a.moves && a.stepMs > 0) {
    // The fingers come to rest before they lift, as a person's do: a drag that lifts while moving would fling the page on.
    await wait(260);
    a.points.forEach(([x, y], i) => fire("pointermove", a.ids + i, x + by(i)[0], y + by(i)[1], 1));
    await wait(40);
  }
  a.points.forEach(([x, y], i) => fire("pointerup", a.ids + i, x + by(i)[0], y + by(i)[1], 0));
  if (a.stepMs > 0) await wait(350);
  for (const m of marks) m.remove();
}

/** Runs in the page: one finger on an element, from its middle by (dx, dy), then a rest, then the lift; the dot follows. */
async function playDrag(e: Element, a: { by: [number, number]; id: number; stepMs: number; restMs: number; show: boolean }): Promise<void> {
  const r = e.getBoundingClientRect();
  const x0 = r.left + r.width / 2;
  const y0 = r.top + r.height / 2;
  const dot = document.getElementById("tut-dot");
  const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
  const fire = (type: string, x: number, y: number, buttons: number) =>
    e.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: a.id, pointerType: "touch", isPrimary: true, button: type === "pointermove" ? -1 : 0, buttons, pressure: buttons ? 0.5 : 0, width: 12, height: 12, clientX: x, clientY: y }));
  const show = (x: number, y: number) => {
    if (!a.show || !dot) return;
    dot.style.transition = "opacity .15s";
    Object.assign(dot.style, { left: x + "px", top: y + "px", width: "44px", height: "44px", margin: "-22px 0 0 -22px", opacity: "1" });
  };
  show(x0, y0);
  fire("pointerdown", x0, y0, 1);
  const steps = 12;
  for (let k = 1; k <= steps; k++) {
    if (a.stepMs > 0) await wait(a.stepMs);
    const x = x0 + (a.by[0] * k) / steps;
    const y = y0 + (a.by[1] * k) / steps;
    fire("pointermove", x, y, 1);
    show(x, y);
  }
  if (a.restMs > 0) await wait(a.restMs);
  fire("pointerup", x0 + a.by[0], y0 + a.by[1], 0);
  if (a.show && dot) dot.style.opacity = "0";
}

/** Runs in the page: touches that land on a surface and stay; their marks are kept until liftHeld. */
function downHeld(a: { points: [number, number][]; ids: number; show: boolean; on: string; size?: number }): void {
  const target = document.querySelector(a.on);
  if (!target) throw new Error("no " + a.on + " on this page");
  const o = target.getBoundingClientRect();
  const layer = document.getElementById("tut-layer");
  if (a.show && layer) {
    for (const [x, y] of a.points) {
      const m = document.createElement("div");
      m.className = "tut-held";
      const s = a.size ?? 44;
      Object.assign(m.style, { position: "absolute", left: o.left + x - s / 2 + "px", top: o.top + y - (s * 0.7) / 2 + "px", width: s + "px", height: (a.size === undefined ? s : s * 0.7) + "px", borderRadius: "50%", background: "rgba(24,24,27,.28)", border: "2px solid rgba(255,255,255,.95)" });
      layer.append(m);
    }
  }
  const w = a.size === undefined ? 12 : a.size / 2;
  a.points.forEach(([x, y], i) =>
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, pointerId: a.ids + i, pointerType: "touch", isPrimary: i === 0, button: 0, buttons: 1, pressure: 0.5, width: w, height: w, clientX: o.left + x, clientY: o.top + y })),
  );
}

/** Runs in the page: the held touches lift where they landed, and their marks go. */
function liftHeld(a: { points: [number, number][]; ids: number; on: string }): void {
  const target = document.querySelector(a.on);
  if (!target) throw new Error("no " + a.on + " on this page");
  const o = target.getBoundingClientRect();
  a.points.forEach(([x, y], i) =>
    target.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, composed: true, pointerId: a.ids + i, pointerType: "touch", isPrimary: i === 0, button: 0, buttons: 0, pressure: 0, width: 12, height: 12, clientX: o.left + x, clientY: o.top + y })),
  );
  for (const m of document.querySelectorAll(".tut-held")) m.remove();
}

export interface KitOptions {
  readonly base: string;
  readonly device: Device;
  readonly paced: boolean;
}

const SPEED = { penStepMs: 11, typeMs: 55, moveMs: 380, ringMs: 650, labelMs: 1300 };

export function createKit(page: Page, options: KitOptions): Kit {
  const { base, device, paced } = options;
  let pointer = 3000;
  let fingerIds = 90_000;
  let at = { x: VIEWPORTS[device].width / 2, y: VIEWPORTS[device].height * 0.7 };
  const loc = (t: Target): Locator => (typeof t === "string" ? page.locator(t).first() : t);
  /** The sync mark's colour now: kept here, so a new document shows it too. */
  let sync: string | null = null;
  const layer = async () => {
    if (paced) await page.evaluate(ensureLayer, sync);
  };
  const until = async (what: string, test: () => Promise<boolean>, ms = 15_000): Promise<void> => {
    const end = Date.now() + ms;
    for (;;) {
      if (await test()) return;
      if (Date.now() > end) throw new Error("timed out waiting: " + what);
      await Bun.sleep(50);
    }
  };
  /** The dot glides to the middle of the target and the ring shows round it. */
  const point = async (l: Locator): Promise<void> => {
    if (!paced) return;
    // One step in the page (a control that is drawn anew meanwhile is found again by the locator, not lost mid-scroll).
    await l.evaluate(wholeInView);
    const box = await l.boundingBox();
    if (box === null) return;
    await layer();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    // The dot comes in from close by: a glide from the far side of the screen would cross other controls, and read as
    // if one of them were chosen.
    if (Math.hypot(at.x - x, at.y - y) > 60) at = { x: Math.min(VIEWPORTS[device].width - 20, x + 26), y: Math.min(VIEWPORTS[device].height - 20, y + 34) };
    await page.evaluate(moveDot, { x: at.x, y: at.y, size: 30, show: true, jump: true });
    await page.evaluate(moveDot, { x, y, size: 30, show: true, jump: false });
    at = { x, y };
    await page.waitForTimeout(SPEED.moveMs);
    await page.evaluate(showRing, { x: box.x, y: box.y, w: box.width, h: box.height });
    await page.waitForTimeout(220);
    await page.evaluate(pressDot, true);
    await page.waitForTimeout(120);
    // The ring goes at the press: a tap that closes a menu or moves the page would leave it round nothing.
    await page.evaluate(showRing, null);
  };
  /** The dot lifts where it pressed, and fades; when the control has gone (the page moved on), it goes at once. */
  const release = async (gone = false): Promise<void> => {
    if (!paced) return;
    if (gone) {
      await page.evaluate(dropDot).catch(() => undefined);
      return;
    }
    await page.evaluate(pressDot, false).catch(() => undefined);
    // A short lift, then the dot goes at once: a fade would leave it over whatever the tap brought (a bar that moved).
    await page.waitForTimeout(100);
    await page.evaluate(dropDot).catch(() => undefined);
  };
  const kit: Kit = {
    page,
    base,
    device,
    paced,
    async go(path) {
      await page.goto(base + path);
      await page.waitForLoadState("networkidle");
      await layer();
    },
    async tap(target) {
      const l = loc(target);
      await l.waitFor({ state: "visible" });
      await point(l);
      // Held as it is now: a locator would wait for a control that the tap takes away.
      const held = paced ? await l.elementHandle().catch(() => null) : null;
      await l.click();
      // Gone: the control is taken off the page, or something else now lies where it was pressed (a view opened over it).
      const p = at;
      const gone = held !== null && !(await held.evaluate((e, q) => {
        const top = document.elementFromPoint(q.x, q.y);
        return e.isConnected && top !== null && (top === e || e.contains(top) || top.contains(e));
      }, p).catch(() => false));
      await held?.dispose().catch(() => undefined);
      await release(gone);
    },
    async type(target, text) {
      const l = loc(target);
      await kit.tap(l);
      // What a field holds already (a page's old name) is cleared first, as a person selects it and types over it.
      if (paced) {
        await l.fill("");
        await l.pressSequentially(text, { delay: SPEED.typeMs });
      }
      else await l.fill(text);
    },
    async key(key, label) {
      if (paced) {
        await layer();
        await page.evaluate(showChip, label ?? key);
        await page.waitForTimeout(450);
      }
      await page.keyboard.press(key);
      if (paced) {
        await page.waitForTimeout(SPEED.labelMs - 450);
        await page.evaluate(showChip, null).catch(() => undefined);
      }
    },
    async write(strokes, options = {}) {
      await layer();
      const pace = Math.max(1, options.pace ?? 1);
      for (const s of strokes) {
        const points = paced ? evenly(s) : [...s];
        await page.evaluate(playPen, { points, stepMs: paced ? SPEED.penStepMs / pace : 0, pointerId: pointer++, dot: paced, on: options.on ?? "#ink" });
        if (paced) await page.waitForTimeout(Math.round(70 / pace));
      }
      if (paced) await page.evaluate(moveDot, { x: at.x, y: at.y, size: 30, show: false, jump: true });
    },
    async fingers(points, options = {}) {
      // A hand that lands within half a second of the Pencil is a palm: a deliberate tap comes after that.
      await until("the palm window to pass", () => page.evaluate(() => performance.now() - ((window as unknown as { __tutPenUp?: number }).__tutPenUp ?? -1e9) > 700), 3000);
      await layer();
      if (paced && options.label !== undefined) await page.evaluate(showChip, options.label);
      const moves = options.moves ?? (options.move ? points.map(() => options.move!) : null);
      const arg: Parameters<typeof playFingers>[0] = { points: points.map(([x, y]) => [x, y] as [number, number]), moves: moves === null ? null : moves.map(([x, y]) => [x, y] as [number, number]), ids: (fingerIds += 10), stepMs: paced ? 30 : 0, show: paced, on: options.on ?? "#ink" };
      await page.evaluate(playFingers, arg);
      if (paced && options.label !== undefined) {
        await page.waitForTimeout(700);
        await page.evaluate(showChip, null);
      }
    },
    async openHandle(handle) {
      await kit.showHandle(handle);
      await kit.tap(page.locator(handle).first());
    },
    async showHandle(handle) {
      const h = page.locator(handle).first();
      await h.waitFor({ state: "attached" });
      if (await h.evaluate((e) => e.classList.contains("rest"))) {
        const at0 = await h.evaluate((e) => {
          const r = e.getBoundingClientRect();
          const o = document.querySelector("#ink")!.getBoundingClientRect();
          return [r.left + r.width / 2 - 12 - o.left, r.top + r.height / 2 + 12 - o.top] as [number, number];
        });
        await kit.fingers([at0]);
        await until("the section's handle to appear", () => h.evaluate((e) => !e.classList.contains("rest")), 3000);
      }
    },
    async hold(points, what, done, options = {}) {
      await until("the palm window to pass", () => page.evaluate(() => performance.now() - ((window as unknown as { __tutPenUp?: number }).__tutPenUp ?? -1e9) > 700), 3000);
      await layer();
      if (paced && options.label !== undefined) await page.evaluate(showChip, options.label);
      const arg = { points: points.map(([x, y]) => [x, y] as [number, number]), ids: (fingerIds += 10), show: paced, on: options.on ?? "#ink" };
      await page.evaluate(downHeld, arg);
      try {
        await until(what, done);
      } finally {
        // A breath with the fingers still down, so the count can be read before they lift.
        if (paced) await page.waitForTimeout(500);
        await page.evaluate(liftHeld, arg);
      }
      if (paced && options.label !== undefined) {
        await page.waitForTimeout(400);
        await page.evaluate(showChip, null);
      }
    },
    async palm(at0, during, options = {}) {
      await layer();
      if (paced && options.label !== undefined) await page.evaluate(showChip, options.label);
      const arg = { points: [[at0[0], at0[1]] as [number, number]], ids: (fingerIds += 10), show: paced, on: options.on ?? "#ink", size: 110 };
      await page.evaluate(downHeld, arg);
      // Paced, the hand is seen resting before the pen comes, and stays a moment after it lifts.
      if (paced) await page.waitForTimeout(500);
      try {
        await during();
      } finally {
        if (paced) await page.waitForTimeout(1200);
        await page.evaluate(liftHeld, arg);
      }
      if (paced && options.label !== undefined) await page.evaluate(showChip, null);
    },
    async drag(target, by, options = {}) {
      const l = loc(target);
      await l.waitFor({ state: "visible" });
      await until("the palm window to pass", () => page.evaluate(() => performance.now() - ((window as unknown as { __tutPenUp?: number }).__tutPenUp ?? -1e9) > 700), 3000);
      await point(l);
      if (paced && options.label !== undefined) await page.evaluate(showChip, options.label);
      await l.evaluate(playDrag, { by: [by[0], by[1]] as [number, number], id: (fingerIds += 10), stepMs: paced ? 45 : 0, restMs: paced ? 700 : 0, show: paced });
      if (paced && options.label !== undefined) await page.evaluate(showChip, null);
      await release();
    },
    async slide(target, fraction) {
      const l = loc(target);
      await l.waitFor({ state: "visible" });
      await l.scrollIntoViewIfNeeded();
      const box = await l.boundingBox();
      if (box === null) throw new Error("the slider has no box");
      const x = box.x + box.width * Math.min(1, Math.max(0, fraction));
      const y = box.y + box.height / 2;
      // Where the thumb is now: a tap on the track alone is not taken by every browser as a change.
      const from = await l.evaluate((e) => {
        const i = e as HTMLInputElement;
        const lo = Number(i.min || 0);
        const hi = Number(i.max || 100);
        return hi > lo ? (Number(i.value) - lo) / (hi - lo) : 0.5;
      });
      const x0 = box.x + box.width * from;
      if (paced) {
        await layer();
        await page.evaluate(moveDot, { x: at.x, y: at.y, size: 30, show: true, jump: true });
        await page.evaluate(moveDot, { x: x0, y, size: 30, show: true, jump: false });
        await page.waitForTimeout(SPEED.moveMs);
        await page.evaluate(showRing, { x: box.x, y: box.y, w: box.width, h: box.height });
        await page.waitForTimeout(260);
        await page.evaluate(pressDot, true);
        await page.waitForTimeout(140);
        await page.evaluate(showRing, null);
      }
      // The thumb is moved in steps, an input event each, then one change when it is let go, as a drag gives. (WebKit
      // headless does not keep a mouse drag on a range: the change it fires carries the old value.)
      const steps = 10;
      for (let k = 1; k <= steps; k++) {
        const xi = x0 + ((x - x0) * k) / steps;
        await l.evaluate((e, f) => {
          const i = e as HTMLInputElement;
          const lo = Number(i.min || 0);
          const hi = Number(i.max || 100);
          i.value = String(lo + (hi - lo) * f);
          i.dispatchEvent(new Event("input", { bubbles: true }));
        }, (xi - box.x) / box.width);
        if (paced) {
          await page.evaluate(moveDot, { x: xi, y, size: 30, show: true, jump: true });
          await page.waitForTimeout(40);
        }
      }
      await l.evaluate((e) => e.dispatchEvent(new Event("change", { bubbles: true })));
      at = { x, y };
      await release();
    },
    async see(target, text) {
      const l = loc(target);
      await l.waitFor({ state: "visible" });
      if (text !== undefined) {
        const wants = (s: string) => (typeof text === "string" ? s.includes(text) : text.test(s));
        await until("the words " + String(text) + " in " + String(typeof target === "string" ? target : "the target"), async () => wants((await l.textContent().catch(() => "")) ?? ""));
      }
      if (paced) {
        await l.evaluate(wholeInView);
        const box = await l.boundingBox();
        if (box !== null) {
          await layer();
          await page.evaluate(showRing, { x: box.x, y: box.y, w: box.width, h: box.height });
          // The ring keeps to what it marks: it follows it, and goes when it goes.
          await l.evaluate((e) => (window as unknown as { __tutTrack?: (e: Element | null) => void }).__tutTrack?.(e)).catch(() => undefined);
          // The ring stays while its sentence is said: the next beat, or the next action, takes it away.
          await page.waitForTimeout(SPEED.ringMs);
        }
      }
    },
    until,
    async label(text) {
      if (!paced) return;
      await layer();
      await page.evaluate(showChip, text);
      await page.waitForTimeout(SPEED.labelMs);
      await page.evaluate(showChip, null);
    },
    async menu() {
      if ((await page.getAttribute(".menu-btn", "aria-expanded")) !== "true") await kit.tap(".menu-btn");
      await page.locator("#shell-menu").waitFor({ state: "visible" });
    },
    check(cond, message) {
      if (!cond) throw new Error(message);
    },
    async mark(n) {
      if (!paced) return;
      sync = SYNC_COLOURS[n % 2]!;
      await page.evaluate(ensureLayer, sync).catch(() => undefined);
    },
    async rest() {
      if (!paced) return;
      await page.evaluate(() => {
        (window as unknown as { __tutTrack?: (e: Element | null) => void }).__tutTrack?.(null);
        for (const id of ["tut-ring", "tut-dot", "tut-chip"]) {
          const e = document.getElementById(id);
          if (e) e.style.opacity = "0";
        }
      }).catch(() => undefined);
    },
  };
  return kit;
}
