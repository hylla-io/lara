/**
 * "Shift as you go": when the writing nears the right or the bottom edge of what shows and the pen
 * lifts, the view glides to bring the next writing space under the hand, as a page is slid along
 * under the pen. Along the line while the line goes on past the edge; to the start of the next
 * line at the end of a line; up when the line sits low. Never while the pen is down: a pen that
 * comes down again before the short wait is over keeps the view where it is, and a pen landing
 * during a glide stops it where it is. Under reduced motion the view jumps. Plain data, with the
 * wait on a clock that is passed in, so it is tested without a browser.
 */
import type { Box, Rect } from "./hand-surface.ts";
import { lineOf, type RuledLine } from "./hand-walk-layout.ts";

/** The share of what shows, at the right and at the bottom, that counts as near the edge. */
export const EDGE = 0.2;
/** How long after a lift the view waits before it moves: a pen writing on comes down sooner. */
export const SHIFT_WAIT_MS = 450;
/** How long a glide takes. */
export const GLIDE_MS = 280;

export interface ShiftInput {
  /** What shows, in page units. */
  readonly visible: Rect;
  /** The box of the stroke just written, in page units. */
  readonly last: Box;
  readonly lines: readonly RuledLine[];
  /** Page units kept clear before a line's start when the view goes to it. */
  readonly margin: number;
}

/** How far to move what shows, in page units, and why; null to stay. */
export interface Shift {
  readonly dx: number;
  readonly dy: number;
  readonly why: "along" | "next-line" | "up";
}

export function shiftAfterLift(i: ShiftInput): Shift | null {
  const { visible: v, last, lines } = i;
  if (lines.length === 0) return null;
  const at = lineOf({ samples: [{ x: last.minX, y: last.minY, t: 0, pressure: 0.5 }, { x: last.maxX, y: last.maxY, t: 0, pressure: 0.5 }] }, lines);
  const line = lines[at]!;
  const right = v.x + v.w;
  const nearRight = last.maxX > right - v.w * EDGE;
  const nearBottom = last.maxY > v.y + v.h * (1 - EDGE);
  if (nearRight) {
    const room = line.x1 - last.maxX;
    const endShows = line.x1 <= right;
    if (endShows || room < 3 * line.xHeight) {
      const next = lines[at + 1];
      if (!next) return null;
      return { dx: next.x0 - i.margin - v.x, dy: next.baseline - line.baseline, why: "next-line" };
    }
    // Bring the pen's place to a third of the way in, never past the line's end.
    const want = last.maxX - v.w / 3 - v.x;
    const most = line.x1 + i.margin - right;
    const dx = Math.min(want, most);
    return dx > 0.5 ? { dx, dy: 0, why: "along" } : null;
  }
  if (nearBottom) {
    const dy = line.baseline - (v.y + v.h * 0.45);
    return dy > 0.5 ? { dx: 0, dy, why: "up" } : null;
  }
  return null;
}

/** A clock: the page's timers, or a fake in a test. */
export interface Clock {
  set(fn: () => void, ms: number): number;
  clear(id: number): void;
}

export interface LiftShift {
  /** The pen touched down: any wait or glide stops. */
  penDown(): void;
  /** The pen lifted: after the wait, the view moves if it should. */
  penUp(): void;
  /** Stops a wait (a finger took the page, the prompt changed). */
  cancel(): void;
}

export function createLiftShift(o: { readonly clock: Clock; readonly waitMs?: number; decide(): Shift | null; glide(s: Shift): void; stop(): void }): LiftShift {
  let timer: number | null = null;
  const clear = (): void => {
    if (timer !== null) o.clock.clear(timer);
    timer = null;
  };
  return {
    penDown() {
      clear();
      o.stop();
    },
    penUp() {
      clear();
      timer = o.clock.set(() => {
        timer = null;
        const s = o.decide();
        if (s) o.glide(s);
      }, o.waitMs ?? SHIFT_WAIT_MS);
    },
    cancel() {
      clear();
      o.stop();
    },
  };
}
