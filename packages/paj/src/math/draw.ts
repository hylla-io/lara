/** One math item to shape records, in a given look; every animation is a choice of looks over time. */
import type { PathShape, Shape } from "../shapes.ts";
import type { Ease } from "../time.ts";
import type { Vec2 } from "../vec.ts";
import type { MathItem, MathObject } from "./object.ts";
import { partialLines } from "./strokes.ts";

/** Ink for formulas built without a colour, when the caller gives none. */
export const DEFAULT_INK = "#1b1a18";

export interface MathDrawOptions {
  /** The colour of formulas that have none; a scene passes pen.palette.ink. */
  readonly ink?: string;
  /** No movement and no part-way fades: an animation shows its start, then its end. A scene passes pen.reducedMotion. */
  readonly reducedMotion?: boolean;
  /**
   * How each item moves: its rise in writeOn and its glide in morph. A scene passes pen.ease so motion starts at
   * once and settles, and then passes its own progress through unchanged, so the motion is eased only once.
   * Defaults to the ease-in-out each function had before.
   */
  readonly ease?: Ease;
}

export interface ItemLook {
  readonly key: string;
  readonly opacity: number;
  readonly color: string;
  /** How much of a drawn stroke (a rule, a radical, a handwritten glyph) is written, 0..1. */
  readonly reveal: number;
  readonly dx?: number;
  readonly dy?: number;
}

/** Where dominant-baseline: middle puts the text, measured up from the baseline, in font sizes. */
const MIDDLE = 0.25;
const strokeWidth = (size: number): number => Math.max(1.2, size * 0.055);

export const colorOf = (obj: MathObject, options: MathDrawOptions): string => obj.color ?? options.ink ?? DEFAULT_INK;

const path = (key: string, points: readonly Vec2[], look: ItemLook, width: number): PathShape => ({
  kind: "path",
  key,
  points,
  closed: false,
  color: look.color,
  width,
  fill: null,
  fillOpacity: 0,
  opacity: look.opacity,
  dashed: false,
});

/** The outline of a stretched delimiter in its box, or null to draw it as text: kvot's own when it gives one. */
function delimiterLines(item: MathItem): (readonly (readonly Vec2[])[]) | null {
  if (item.outline !== undefined && item.outline !== null && item.outline.length > 0) return item.outline;
  const { x, width: w } = item;
  const top = item.y - item.height;
  const bottom = item.y + item.depth;
  const h = bottom - top;
  if (h <= item.size * 1.25) return null;
  const midY = (top + bottom) / 2;
  const curve = (sign: 1 | -1): Vec2[] =>
    Array.from({ length: 17 }, (_, k): Vec2 => {
      const t = k / 16;
      const cx = x + w / 2 + sign * w * 0.22;
      return [cx - sign * w * 0.4 * Math.sin(Math.PI * t), top + h * t];
    });
  const l = x + w * 0.3, r = x + w * 0.7, c = x + w / 2;
  switch (item.symbol) {
    case "(": return [curve(1)];
    case ")": return [curve(-1)];
    case "[": return [[[r, top], [l, top], [l, bottom], [r, bottom]]];
    case "]": return [[[l, top], [r, top], [r, bottom], [l, bottom]]];
    case "|": return [[[c, top], [c, bottom]]];
    case "‖": return [[[l, top], [l, bottom]], [[r, top], [r, bottom]]];
    case "⟨": return [[[r, top], [l, midY], [r, bottom]]];
    case "⟩": return [[[l, top], [r, midY], [l, bottom]]];
    case "{": return [[[r, top], [c, top + h * 0.1], [c, midY - h * 0.05], [l, midY], [c, midY + h * 0.05], [c, bottom - h * 0.1], [r, bottom]]];
    case "}": return [[[l, top], [c, top + h * 0.1], [c, midY - h * 0.05], [r, midY], [c, midY + h * 0.05], [c, bottom - h * 0.1], [l, bottom]]];
    default: return null;
  }
}

function radicalLine(item: MathItem): Vec2[] {
  const { x, width: w } = item;
  const top = item.y - item.height;
  const bottom = item.y + item.depth;
  const knee = item.y - item.size * 0.3;
  return [[x, knee], [x + w * 0.25, knee - item.size * 0.05], [x + w * 0.55, bottom], [x + w, top]];
}

const moved = (lines: readonly (readonly Vec2[])[], dx: number, dy: number): Vec2[][] =>
  lines.map((l) => l.map((p): Vec2 => [p[0] + dx, p[1] + dy]));

/** True when the item is drawn as lines that a pen writes, rather than as text that fades in. */
export function drawsAsStrokes(item: MathItem): boolean {
  return item.kind === "rule" || item.kind === "radical" || item.strokes !== null || (item.kind !== "glyph" && delimiterLines(item) !== null);
}

export function itemShapes(item: MathItem, look: ItemLook): Shape[] {
  const dx = look.dx ?? 0;
  const dy = look.dy ?? 0;
  if (!(look.opacity > 0.001)) return [];
  const lines = (all: readonly (readonly Vec2[])[], width: number): Shape[] =>
    partialLines(moved(all, dx, dy), look.reveal).map((pts, k) => path(look.key + ".s" + k, pts, look, width));
  if (item.kind === "rule") {
    if (!(look.reveal > 0.001)) return [];
    return [{
      kind: "line",
      key: look.key,
      from: [item.x + dx, item.y + dy],
      to: [item.x + item.width + dx, item.y + dy],
      fraction: Math.min(1, look.reveal),
      color: look.color,
      width: Math.max(1, item.height + item.depth),
      opacity: look.opacity,
      dashed: false,
    }];
  }
  if (item.kind === "radical") return lines([radicalLine(item)], strokeWidth(item.size));
  if (item.strokes !== null) return lines(item.strokes, strokeWidth(item.size));
  const stretched = item.kind !== "glyph" ? delimiterLines(item) : null;
  if (stretched !== null) return lines(stretched, strokeWidth(item.size));
  return [{
    kind: "text",
    key: look.key,
    role: "math",
    at: [item.x + item.width / 2 + dx, item.y - MIDDLE * item.size + dy],
    text: item.symbol ?? "",
    tex: null,
    color: look.color,
    opacity: Math.min(1, look.opacity),
    size: item.size,
    anchor: "middle",
    fontStyle: item.italic ? "italic" : "normal",
  }];
}

/** The whole formula, still. */
export function drawMath(obj: MathObject, options: MathDrawOptions = {}): Shape[] {
  const color = colorOf(obj, options);
  return obj.items.flatMap((it) => itemShapes(it, { key: it.key, opacity: 1, color, reveal: 1 }));
}
