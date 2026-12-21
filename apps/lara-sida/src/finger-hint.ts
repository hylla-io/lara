/**
 * The one hint where a finger does not draw. The first time a finger taps or slides on the paper and draws nothing,
 * before any pen this session, it says so once per device, with the one switch it is about at hand: "Draw with a
 * finger" turns fingers to drawing at once (the default stays off), and "Got it" puts the hint away. On a
 * phone-sized screen it speaks of fingers only; on a larger one of the Apple Pencil too.
 * It never shows while a sheet, a section's card, the menu or a toast claims the screen (overlay-rules.ts): it waits,
 * and shows when they are gone. A screen reader hears it once (a polite live region). The pen drawing, or either
 * button, ends it. It listens on the canvas itself, so the page's own handlers stay as they are; a press the page
 * consumed (one that put a menu away) shows nothing.
 */
import type { DeviceKeep } from "./device-keep.ts";
import { defaultTapRule } from "./gestures.ts";
import { createOneFingerTap, FINGER_HINT_KEY, showsFingerHint } from "./touch-rules.ts";

/** The hint's words: on a phone, fingers; on a larger screen, the Pencil first. Its one switch says the rest. */
export const FINGER_HINT_WORDS = "Fingers move the page.";
export const FINGER_HINT_WORDS_PENCIL = "Write with Apple Pencil. Fingers move the page.";

export interface FingerHintDeps {
  readonly canvas: HTMLElement;
  readonly host: HTMLElement;
  readonly fingerDraws: () => boolean;
  /** Turns "Draw with a finger" on, as its switch does. */
  readonly drawWithFinger: () => void;
  /** Whether something else claims the screen now (a sheet, a card, the menu, a toast). */
  readonly blocked: () => boolean;
  /** A phone-sized touch screen: the line speaks of fingers, not the Pencil. */
  readonly phone: boolean;
  readonly keep: Pick<DeviceKeep, "get" | "set">;
}

export interface FingerHint {
  readonly el: HTMLElement;
  /** Whether it is on the screen now. */
  readonly showing: () => boolean;
  /** Hidden while something else claims the screen; back when it is gone. */
  readonly refresh: () => void;
}

/** A finger slid this far or more has moved the page: it meant something, and drew nothing. */
const SLIDE_PX = 24;
/** How long the offer stands, from when it was asked for: long enough to read and answer, then it goes by itself. */
export const FINGER_HINT_STANDS_MS = 12_000;

export function installFingerHint(deps: FingerHintDeps): FingerHint {
  const words = document.createElement("p");
  words.id = "finger-hint-words";
  words.setAttribute("role", "status");
  words.setAttribute("aria-live", "polite");
  const on = document.createElement("button");
  on.type = "button";
  on.className = "btn primary";
  on.dataset.act = "finger-on";
  on.textContent = "Draw with a finger";
  const got = document.createElement("button");
  got.type = "button";
  got.className = "btn quiet";
  got.dataset.act = "finger-got-it";
  got.textContent = "Got it";
  const row = document.createElement("div");
  row.className = "btns";
  row.append(on, got);
  const el = document.createElement("div");
  el.id = "finger-hint";
  el.className = "finger-hint";
  el.setAttribute("role", "group");
  el.setAttribute("aria-labelledby", "finger-hint-words");
  el.append(words, row);
  el.hidden = true;
  deps.host.append(el);
  const tap = createOneFingerTap(defaultTapRule);
  let penThisSession = false;
  let down: PointerEvent | null = null;
  let slide: { id: number; x: number; y: number; far: boolean; others: boolean } | null = null;
  /** Asked for and not yet answered: shown when nothing else claims the screen. */
  let wanted = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const refresh = (): void => {
    const show = wanted && !deps.blocked();
    if (el.hidden === !show) return;
    el.hidden = !show;
    // Said once, the first time it is seen.
    if (show && words.textContent === "") words.textContent = deps.phone ? FINGER_HINT_WORDS : FINGER_HINT_WORDS_PENCIL;
  };
  const done = (): void => {
    wanted = false;
    el.hidden = true;
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const ask = (): void => {
    wanted = true;
    void deps.keep.set(FINGER_HINT_KEY, "1");
    timer = setTimeout(done, FINGER_HINT_STANDS_MS);
    refresh();
  };
  on.addEventListener("click", () => {
    done();
    if (!deps.fingerDraws()) deps.drawWithFinger();
    deps.canvas.focus({ preventScroll: true });
  });
  got.addEventListener("click", () => {
    done();
    deps.canvas.focus({ preventScroll: true });
  });

  const may = (consumed: boolean): boolean => showsFingerHint({ fingerDraws: deps.fingerDraws(), penThisSession, shown: deps.keep.get(FINGER_HINT_KEY) === "1", consumed });
  const feed = (e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): void => {
    if (e.pointerType === "pen") {
      if (kind === "down" || e.buttons !== 0) penThisSession = true;
      // The pen is writing: the hint has nothing more to say.
      if (wanted) done();
      return;
    }
    if (e.pointerType !== "touch") return;
    if (kind === "down") {
      down = e;
      if (slide === null) slide = { id: e.pointerId, x: e.clientX, y: e.clientY, far: false, others: false };
      else slide.others = true;
    }
    if (slide !== null && e.pointerId === slide.id && kind === "move" && Math.hypot(e.clientX - slide.x, e.clientY - slide.y) >= SLIDE_PX) slide.far = true;
    const tapped = tap.handle({ kind, pointerId: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp });
    let slid = false;
    if ((kind === "up" || kind === "cancel") && slide !== null && e.pointerId === slide.id) {
      slid = kind === "up" && slide.far && !slide.others;
      slide = null;
    }
    if (!tapped && !slid) return;
    // The page's own handler ran after this one on the down: a press that closed something was consumed there.
    const consumed = tapped && down?.pointerId === e.pointerId && down.defaultPrevented;
    down = null;
    if (may(consumed)) ask();
  };
  deps.canvas.addEventListener("pointerdown", (e) => feed(e, "down"));
  deps.canvas.addEventListener("pointermove", (e) => feed(e, "move"));
  deps.canvas.addEventListener("pointerup", (e) => feed(e, "up"));
  deps.canvas.addEventListener("pointercancel", (e) => feed(e, "cancel"));
  return { el, showing: () => !el.hidden, refresh };
}
