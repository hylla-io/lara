/**
 * Math animation in the 3Blue1Brown manner, each a pure function of progress p in 0..1 that returns shape records:
 * writeOn writes a formula, morph turns one formula into another, highlight points at a subterm.
 */
import type { Shape } from "../shapes.ts";
import { easeInOutCubic, easeOutCubic, seg } from "../time.ts";
import type { Vec2 } from "../vec.ts";
import { mixColor } from "./color.ts";
import { colorOf, drawMath, drawsAsStrokes, itemShapes, type MathDrawOptions } from "./draw.ts";
import type { MathItem, MathObject } from "./object.ts";
import { partialLines } from "./strokes.ts";

/** How far below its place an item starts as it is written, in font sizes. */
const RISE = 0.3;

/** The [start, end] window of item i of n: windows overlap so the writing flows, and the last ends at 1. */
export function writeWindow(i: number, n: number): readonly [number, number] {
  if (n <= 1) return [0, 1];
  const d = Math.min(1, Math.max(0.12, 2.5 / n));
  const s = (i / (n - 1)) * (1 - d);
  return [s, s + d];
}

/**
 * Reveals the formula item by item in reading order; each fades in and rises, or is drawn stroke by stroke. With
 * reduced motion the whole formula appears at the midpoint.
 */
export function writeOn(obj: MathObject, p: number, options: MathDrawOptions = {}): Shape[] {
  // Reduced motion has no part-way state: a fade or a half-drawn stroke is motion too.
  if (options.reducedMotion) return p < 0.5 ? [] : drawMath(obj, options);
  const color = colorOf(obj, options);
  const n = obj.items.length;
  return obj.items.flatMap((it) => {
    const [a, b] = writeWindow(it.index, n);
    const q = seg(p, a, b, options.ease ?? easeOutCubic);
    if (drawsAsStrokes(it)) return itemShapes(it, { key: it.key, color, reveal: q, opacity: Math.min(1, q * 4) });
    const dy = options.reducedMotion ? 0 : (1 - q) * RISE * it.size;
    return itemShapes(it, { key: it.key, color, reveal: 1, opacity: q, dy });
  });
}

export interface ItemMatch {
  /** Index into from.items, then into to.items. */
  readonly pairs: readonly (readonly [number, number])[];
  readonly gone: readonly number[];
  readonly come: readonly number[];
}

const sameLook = (a: MathItem, b: MathItem): boolean => a.kind === b.kind && a.symbol === b.symbol;

/**
 * Pairs the items of two formulas. When to was built with idsFrom: from, items of a surviving subterm pair by node
 * id first. Then what is left pairs by kind and symbol, in reading order.
 */
export function matchItems(from: MathObject, to: MathObject): ItemMatch {
  const usedFrom = new Set<number>();
  const pairOf = new Map<number, number>();
  const pick = (t: MathItem, ok: (f: MathItem) => boolean): void => {
    if (pairOf.has(t.index)) return;
    const f = from.items.find((c) => !usedFrom.has(c.index) && ok(c));
    if (f === undefined) return;
    usedFrom.add(f.index);
    pairOf.set(t.index, f.index);
  };
  if (to.source === from) {
    for (const t of to.items) pick(t, (f) => f.nodeId === t.nodeId && sameLook(f, t));
    for (const t of to.items) pick(t, (f) => f.nodeId === t.nodeId && f.kind === t.kind);
  }
  for (const t of to.items) pick(t, (f) => sameLook(f, t));
  return {
    pairs: to.items.flatMap((t) => {
      const f = pairOf.get(t.index);
      return f === undefined ? [] : [[f, t.index] as const];
    }),
    gone: from.items.filter((f) => !usedFrom.has(f.index)).map((f) => f.index),
    come: to.items.filter((t) => !pairOf.has(t.index)).map((t) => t.index),
  };
}

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** An item part way from a to b: its box glides and scales; its look is a's until halfway, then b's. */
export function blendItems(a: MathItem, b: MathItem, t: number): MathItem {
  const base = t < 0.5 ? a : b;
  const x = lerp(a.x, b.x, t);
  const y = lerp(a.y, b.y, t);
  const size = lerp(a.size, b.size, t);
  const k = base.size === 0 ? 1 : size / base.size;
  const strokes = base.strokes === null
    ? null
    : base.strokes.map((line) => line.map((pt): Vec2 => [x + (pt[0] - base.x) * k, y + (pt[1] - base.y) * k]));
  return {
    ...base,
    x,
    y,
    size,
    width: lerp(a.width, b.width, t),
    height: lerp(a.height, b.height, t),
    depth: lerp(a.depth, b.depth, t),
    strokes,
  };
}

/**
 * from becomes to: matched items glide to their new places, the rest fade out early or fade in late. With reduced
 * motion nothing moves or fades: the old formula shows until the midpoint, the new one from it.
 */
export function morph(from: MathObject, to: MathObject, p: number, options: MathDrawOptions = {}): Shape[] {
  const ca = colorOf(from, options);
  const cb = colorOf(to, options);
  const ease = options.ease ?? easeInOutCubic;
  const out = seg(p, 0, 0.4, ease);
  const inn = seg(p, 0.6, 1, ease);
  const glide = seg(p, 0.1, 0.9, ease);
  // Reduced motion: one formula at a time, whole, so two never show on top of each other part-faded.
  if (options.reducedMotion) return p < 0.5 ? drawMath(from, options) : drawMath(to, options);
  const fadeOut = (it: MathItem): Shape[] => itemShapes(it, { key: it.key, color: ca, opacity: 1 - out, reveal: 1 });
  const fadeIn = (it: MathItem): Shape[] => itemShapes(it, { key: it.key + "~in", color: cb, opacity: inn, reveal: 1 });
  const m = matchItems(from, to);
  const shapes: Shape[] = [];
  for (const [fi, ti] of m.pairs) {
    const a = from.items[fi];
    const b = to.items[ti];
    if (a === undefined || b === undefined) continue;
    shapes.push(...itemShapes(blendItems(a, b, glide), { key: a.key, color: mixColor(ca, cb, glide), opacity: 1, reveal: 1 }));
  }
  for (const i of m.gone) {
    const it = from.items[i];
    if (it !== undefined) shapes.push(...fadeOut(it));
  }
  for (const i of m.come) {
    const it = to.items[i];
    if (it !== undefined) shapes.push(...fadeIn(it));
  }
  return shapes;
}

export type HighlightTarget = string | readonly string[] | ((item: MathItem) => boolean);

export interface HighlightOptions extends MathDrawOptions {
  /** The highlight colour; the paper accent by default. */
  readonly color?: string;
  /** pulse tints the subterm; box draws a frame around it. */
  readonly style?: "pulse" | "box";
  /** Space between the subterm and its box, in pixels. */
  readonly padding?: number;
}

const DEFAULT_HIGHLIGHT = "#2b55c9";

/** The items a target names: a node id takes its whole subterm. */
export function selectItems(obj: MathObject, target: HighlightTarget): MathItem[] {
  if (typeof target === "function") return obj.items.filter(target);
  const ids = new Set<string>();
  for (const id of typeof target === "string" ? [target] : target) for (const s of obj.subterms.get(id) ?? []) ids.add(s);
  return obj.items.filter((it) => ids.has(it.nodeId));
}

/** The formula with a subterm pointed at: a colour pulse that rises and falls, or a box that draws and fades. */
export function highlight(obj: MathObject, target: HighlightTarget, p: number, options: HighlightOptions = {}): Shape[] {
  const ink = colorOf(obj, options);
  const hl = options.color ?? DEFAULT_HIGHLIGHT;
  const chosen = selectItems(obj, target);
  if ((options.style ?? "pulse") === "pulse") {
    const amount = Math.sin(Math.PI * Math.max(0, Math.min(1, p)));
    const lit = new Set(chosen.map((it) => it.index));
    return obj.items.flatMap((it) =>
      itemShapes(it, { key: it.key, opacity: 1, reveal: 1, color: lit.has(it.index) ? mixColor(ink, hl, amount) : ink }));
  }
  const shapes = drawMath(obj, options);
  if (chosen.length === 0) return shapes;
  const pad = options.padding ?? 6;
  const left = Math.min(...chosen.map((it) => it.x)) - pad;
  const right = Math.max(...chosen.map((it) => it.x + it.width)) + pad;
  const top = Math.min(...chosen.map((it) => it.y - it.height)) - pad;
  const bottom = Math.max(...chosen.map((it) => it.y + it.depth)) + pad;
  const ring: Vec2[] = [[left, top], [right, top], [right, bottom], [left, bottom], [left, top]];
  const opacity = 1 - seg(p, 0.8, 1);
  const [box] = partialLines([ring], seg(p, 0, 0.35));
  if (box === undefined || !(opacity > 0.001)) return shapes;
  shapes.push({ kind: "path", key: obj.key + ".box", points: box, closed: false, color: hl, width: 2.5, fill: null, fillOpacity: 0, opacity, dashed: false });
  return shapes;
}
