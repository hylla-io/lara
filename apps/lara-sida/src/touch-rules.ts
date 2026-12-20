/**
 * Who may draw with a finger, as plain data, and the small rules round it:
 * - With no stored choice a finger draws only on a phone-sized touch screen (a phone has no
 *   Pencil); on an iPad, a tablet or a desktop touch screen it moves the page. A mouse and the
 *   Pencil always draw. "Draw with a finger" (≡ → More) overrides either way (canvas-prefs.ts).
 * - A finger's stroke that is cancelled (a second finger lands, or the browser cancels it) is
 *   dropped; the Pencil's is kept as written.
 * - On a device where a finger does not draw, one finger tapped on the paper before any pen this
 *   session shows one calm line, once per device (finger-hint.ts).
 */
import type { StrokeStyle } from "linje/pen";

/** A touch screen whose short side is under this, in CSS pixels, is a phone. */
export const PHONE_SHORT_SIDE = 600;

export interface TouchEnv {
  /** The main pointer is coarse (a finger), from the "(pointer: coarse)" media query. */
  readonly coarse: boolean;
  /** navigator.maxTouchPoints. */
  readonly touchPoints: number;
  /** The screen's sides in CSS pixels (the screen, not the window: an iPad in a narrow split is still an iPad). */
  readonly width: number;
  readonly height: number;
}

/** A touch device with a short side under 600 CSS pixels. */
export function isPhoneSized(env: TouchEnv): boolean {
  const touch = env.coarse || env.touchPoints > 0;
  const short = Math.min(env.width, env.height);
  return touch && Number.isFinite(short) && short > 0 && short < PHONE_SHORT_SIDE;
}

/** Reads the environment from a window-like scope; anything missing reads as "not a phone". */
export function touchEnvOf(scope: unknown): TouchEnv {
  const w = scope as {
    matchMedia?: (q: string) => { matches: boolean };
    navigator?: { maxTouchPoints?: number };
    screen?: { width?: number; height?: number };
  } | null;
  let coarse = false;
  try {
    coarse = w?.matchMedia?.("(pointer: coarse)").matches ?? false;
  } catch {
    coarse = false;
  }
  return { coarse, touchPoints: w?.navigator?.maxTouchPoints ?? 0, width: w?.screen?.width ?? 0, height: w?.screen?.height ?? 0 };
}

/** A finger's stroke is dropped when it is cancelled; any other keeps its own rule. */
export function fingerStyle(style: StrokeStyle, finger: boolean): StrokeStyle {
  return finger ? { ...style, cancel: "discard" } : style;
}

/** Kept on this device once the line has been shown ("1"). */
export const FINGER_HINT_KEY = "lara-finger-hint";
export const FINGER_HINT = "Write with Apple Pencil. To draw with a finger: ≡ → More.";
/** How long the line stays, in milliseconds. */
export const FINGER_HINT_MS = 4000;

/** Whether a one-finger tap on the paper shows the line now. */
export function showsFingerHint(o: { readonly fingerDraws: boolean; readonly penThisSession: boolean; readonly shown: boolean; readonly consumed: boolean }): boolean {
  return !o.fingerDraws && !o.penThisSession && !o.shown && !o.consumed;
}

/** One finger down and up, close to where it landed and soon, with no other finger on the glass meanwhile. */
export interface OneFingerTap {
  handle(input: { readonly kind: "down" | "move" | "up" | "cancel"; readonly pointerId: number; readonly x: number; readonly y: number; readonly time: number }): boolean;
}

export function createOneFingerTap(limits: { readonly maxDurationMs: number; readonly maxMovePx: number }): OneFingerTap {
  let one: { id: number; x: number; y: number; start: number; void: boolean } | null = null;
  const others = new Set<number>();
  return {
    handle(input) {
      if (input.kind === "down") {
        if (one === null && others.size === 0) {
          one = { id: input.pointerId, x: input.x, y: input.y, start: input.time, void: false };
          return false;
        }
        if (one !== null) one.void = true;
        others.add(input.pointerId);
        return false;
      }
      if (one === null || input.pointerId !== one.id) {
        if (input.kind !== "move") others.delete(input.pointerId);
        return false;
      }
      if (input.kind === "cancel" || Math.hypot(input.x - one.x, input.y - one.y) > limits.maxMovePx) one.void = true;
      if (input.kind === "move") return false;
      const done = one;
      one = null;
      return !done.void && input.time - done.start <= limits.maxDurationMs;
    },
  };
}
