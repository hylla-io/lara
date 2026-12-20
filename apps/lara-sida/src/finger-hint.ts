/**
 * The one calm line where a finger does not draw: one finger tapped on the paper, before any pen
 * this session, says once per device how fingers work and how to draw with one (on a phone-sized
 * screen "Fingers move the page", on a larger one the Apple Pencil line).
 * Not a control: it takes no press (pointer-events none), fades (only appears and goes with
 * reduced motion: canvas.css), and a screen reader hears it once (a polite live region).
 * It listens on the canvas itself, so the page's own handlers stay as they are; a press the page
 * consumed (one that put a menu away) shows nothing.
 */
import type { DeviceKeep } from "./device-keep.ts";
import { defaultTapRule } from "./gestures.ts";
import { createOneFingerTap, FINGER_HINT_KEY, FINGER_HINT_MS, fingerHintWords, showsFingerHint } from "./touch-rules.ts";

export interface FingerHintDeps {
  readonly canvas: HTMLElement;
  readonly host: HTMLElement;
  readonly fingerDraws: () => boolean;
  /** A phone-sized touch screen: the line speaks of fingers, not the Pencil. */
  readonly phone: boolean;
  readonly keep: Pick<DeviceKeep, "get" | "set">;
}

export function installFingerHint(deps: FingerHintDeps): { readonly el: HTMLElement; readonly showing: () => boolean } {
  const el = document.createElement("p");
  el.id = "finger-hint";
  el.className = "finger-hint";
  el.setAttribute("role", "status");
  el.setAttribute("aria-live", "polite");
  deps.host.append(el);
  const tap = createOneFingerTap(defaultTapRule);
  let penThisSession = false;
  let down: PointerEvent | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const show = (): void => {
    el.textContent = fingerHintWords(deps.phone);
    el.classList.add("show");
    void deps.keep.set(FINGER_HINT_KEY, "1");
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      el.classList.remove("show");
      el.textContent = "";
      timer = null;
    }, FINGER_HINT_MS);
  };

  const feed = (e: PointerEvent, kind: "down" | "move" | "up" | "cancel"): void => {
    if (e.pointerType === "pen") {
      if (kind === "down" || e.buttons !== 0) penThisSession = true;
      return;
    }
    if (e.pointerType !== "touch") return;
    if (kind === "down") down = e;
    const tapped = tap.handle({ kind, pointerId: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp });
    if (!tapped) return;
    // The page's own handler ran after this one on the down: a press that closed something was consumed there.
    const consumed = down?.pointerId === e.pointerId && down.defaultPrevented;
    down = null;
    if (showsFingerHint({ fingerDraws: deps.fingerDraws(), penThisSession, shown: deps.keep.get(FINGER_HINT_KEY) === "1", consumed })) show();
  };
  deps.canvas.addEventListener("pointerdown", (e) => feed(e, "down"));
  deps.canvas.addEventListener("pointermove", (e) => feed(e, "move"));
  deps.canvas.addEventListener("pointerup", (e) => feed(e, "up"));
  deps.canvas.addEventListener("pointercancel", (e) => feed(e, "cancel"));
  return { el, showing: () => timer !== null };
}
