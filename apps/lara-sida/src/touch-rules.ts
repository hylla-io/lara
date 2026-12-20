/**
 * Who may draw with a finger, as plain data, and the small rules round it:
 * - A finger moves the page and never draws, on every device (a phone too), unless "Draw with a
 *   finger" (≡ → More) is on (canvas-prefs.ts). A mouse and the Pencil always draw.
 * - A finger's stroke that is cancelled (a second finger lands, or the browser cancels it) is
 *   dropped; the Pencil's is kept as written.
 * - Where a finger does not draw, one finger tapped on the paper before any pen this session
 *   shows one calm line, once per device (finger-hint.ts): on a phone-sized screen how fingers
 *   work, on a larger one that the Pencil writes.
 * - A press that begins on something that is not the paper never draws (keep-out): a status word
 *   or a hint drawn over the paper that takes no press, the frame of a guide box, or a control the
 *   host app draws over the page (host-overlays.ts). Pen, finger or mouse alike; it may still move
 *   the page.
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

/** A touch device with a short side under 600 CSS pixels: only the hint's words depend on it. */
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
/** The line on an iPad or a larger touch screen, where a Pencil is likely. */
export const FINGER_HINT = "Write with Apple Pencil. To draw with a finger: ≡ → More.";
/** The line on a phone-sized screen, where there is no Pencil. */
export const FINGER_HINT_PHONE = "Fingers move the page. To draw with a finger: ≡ → More.";

export function fingerHintWords(phone: boolean): string {
  return phone ? FINGER_HINT_PHONE : FINGER_HINT;
}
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

/** A screen rect in CSS pixels of the page's viewport (clientX, clientY). */
export interface KeepOutRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** Whether a screen point lies in any of the rects (edges included). */
export function insideAny(x: number, y: number, rects: readonly KeepOutRect[]): boolean {
  return rects.some((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
}

/** How close, in screen pixels, a press must land to a guide box's frame to count as on it. */
export const FRAME_BAND_PX = 6;

/** Whether a point lies within `band` of the closed outline through `corners` (any units, the same for both). */
export function nearOutline(p: { readonly x: number; readonly y: number }, corners: readonly { readonly x: number; readonly y: number }[], band: number): boolean {
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]!;
    const b = corners[(i + 1) % corners.length]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    if (Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= band) return true;
  }
  return false;
}
