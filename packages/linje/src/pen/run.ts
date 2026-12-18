/**
 * Whether a stroke is part of a run of writing, from the strokes just before it. Size alone cannot
 * tell a big written "o" from a circle drawn on purpose; what came just before can: letters follow
 * one another quickly, close together and at about the same size, while a mark a person means as
 * a shape stands apart in time, in place or in size.
 */
import { type Bounds, bounds } from "../geometry.ts";
import type { Stroke } from "../stroke.ts";

/** One finished stroke as the run check sees it: its box in stroke units, and when it ended. */
export interface RecentStroke {
  readonly box: Bounds;
  /** On the same clock as the pointer records' timeStamp. */
  readonly endedAt: number;
}

/** What the caller tells the capture core about the strokes before the one being drawn. */
export interface WritingContext {
  /** Read when a hold comes due, so it sees every stroke the caller has noted until then. */
  recent(): readonly RecentStroke[];
}

/** The run rule as tunable data. */
export interface RunOptions {
  /** A stroke that starts more than this long after every recent stroke ended stands alone. */
  readonly runMs: number;
  /** How near, in units of the larger stroke's size, a recent stroke's box must come to count. */
  readonly runGap: number;
  /** How much larger one stroke's size may be than the other's and still count as the same writing. */
  readonly runSizeRatio: number;
}

export const defaultRunOptions: RunOptions = { runMs: 1500, runGap: 1, runSizeRatio: 2.5 };

/**
 * A stroke's size for the run check: its height, or its width when that is larger, so a dash or a
 * crossbar in a word measures like the letters around it.
 */
export function strokeSize(box: Bounds): number {
  return Math.max(box.maxY - box.minY, box.maxX - box.minX);
}

/** The straight distance between two boxes; 0 when they touch or overlap. */
export function boxGap(a: Bounds, b: Bounds): number {
  const dx = Math.max(0, a.minX - b.maxX, b.minX - a.maxX);
  const dy = Math.max(0, a.minY - b.maxY, b.minY - a.maxY);
  return Math.hypot(dx, dy);
}

/**
 * True when the stroke being drawn (its box so far, and when it started) follows a recent stroke
 * closely enough in time, place and size to be writing.
 */
export function inWritingRun(
  current: { readonly box: Bounds; readonly startedAt: number },
  recent: readonly RecentStroke[],
  options: Partial<RunOptions> = {},
): boolean {
  const o: RunOptions = { ...defaultRunOptions, ...options };
  const size = strokeSize(current.box);
  return recent.some((r) => {
    const wait = current.startedAt - r.endedAt;
    if (!Number.isFinite(wait) || wait > o.runMs) return false;
    const other = strokeSize(r.box);
    const small = Math.min(size, other);
    const large = Math.max(size, other);
    if (!(small > 0) || large / small > o.runSizeRatio) return false;
    return boxGap(current.box, r.box) <= o.runGap * large;
  });
}

/** A small store of recent strokes for a page to fill from its stroke ends and hand to the core. */
export interface RecentStrokes extends WritingContext {
  /** Notes a finished stroke; `endedAt` on the same clock as the pointer records. */
  note(stroke: Stroke, endedAt: number): void;
  /** Forgets a stroke, as after undo or erase. */
  forget(id: string): void;
  clear(): void;
}

/** Keeps the last `keep` strokes (default 8): only the latest few can be inside a run's time. */
export function createRecentStrokes(keep = 8): RecentStrokes {
  const held: { readonly id: string; readonly stroke: RecentStroke }[] = [];
  return {
    recent: () => held.map((h) => h.stroke),
    note(stroke, endedAt) {
      const box = bounds(stroke.samples);
      if (!box || !Number.isFinite(endedAt)) return;
      held.push({ id: stroke.meta.id, stroke: { box, endedAt } });
      while (held.length > Math.max(1, keep)) held.shift();
    },
    forget(id) {
      for (let i = held.length - 1; i >= 0; i--) if (held[i]!.id === id) held.splice(i, 1);
    },
    clear() {
      held.length = 0;
    },
  };
}
