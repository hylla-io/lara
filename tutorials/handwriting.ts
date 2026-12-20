/**
 * Handwriting for tutorials: a formula written in Lära's built-in hand (handstil, laid out by kvot), as pen strokes in
 * screen points ready to play. The same latex and seed always give the same strokes.
 */
import { BUILTIN_HAND, write } from "../packages/handstil/src/index.ts";
import { mathInHand } from "../apps/lara-sida/src/hand-math.ts";

export interface PenPoint {
  readonly x: number;
  readonly y: number;
  readonly pressure: number;
}

/** The formula's strokes with its top-left at (x, y), em points to the em. */
export function handwritten(latex: string, at: { readonly x: number; readonly y: number }, em = 44, seed = 11): { strokes: PenPoint[][]; width: number; height: number } {
  const m = mathInHand({ latex, hand: BUILTIN_HAND, seed, em, pad: 0 });
  if (m.missing.length > 0) throw new Error("tutorials: the built-in hand has no " + m.missing.join(", "));
  const strokes = m.strokes.map((s) => s.samples.map((p) => ({ x: at.x + p.x, y: at.y + p.y, pressure: Math.min(0.9, Math.max(0.2, p.pressure ?? 0.5)) })));
  return { strokes: strokes.filter((s) => s.length > 0), width: m.width, height: m.height };
}

/** Words in Lära's built-in hand, the first line's baseline at (x, baseline), letters xHeight points tall. */
export function handwrittenText(text: string, at: { readonly x: number; readonly baseline: number }, xHeight = 18, seed = 5): { strokes: PenPoint[][]; width: number } {
  const w = write(text, BUILTIN_HAND, { seed, x: at.x, y: at.baseline, size: xHeight / BUILTIN_HAND.metrics.xHeight, settings: { jitterScale: 0.4 } });
  if (w.missing.length > 0) throw new Error("tutorials: the built-in hand has no " + w.missing.join(", "));
  const strokes = w.strokes.map((s) => s.samples.map((p) => ({ x: p.x, y: p.y, pressure: Math.min(0.9, Math.max(0.2, p.pressure ?? 0.5)) }))).filter((s) => s.length > 0);
  const xs = strokes.flat().map((p) => p.x);
  return { strokes, width: xs.length === 0 ? 0 : Math.max(...xs) - at.x };
}

/** A straight line in n steps, pressure rising then falling. */
export function line(from: readonly [number, number], to: readonly [number, number], n = 14): PenPoint[] {
  const out: PenPoint[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push({ x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, pressure: 0.25 + 0.5 * Math.sin(Math.PI * t) });
  }
  return out;
}

/** A rough closed triangle, as a hand draws one. */
/** A loop round a box, as a lasso is drawn with Select: along the top, down, back along the bottom, and up to close. */
export function loop(x: number, y: number, w: number, h: number): PenPoint[] {
  const sides = [line([x, y], [x + w, y], 10), line([x + w, y], [x + w, y + h], 8), line([x + w, y + h], [x, y + h], 10), line([x, y + h], [x, y + 4], 8)];
  return sides.flatMap((s, i) => (i === 0 ? s : s.slice(1)));
}

export function roughTriangle(x: number, y: number, size = 120): PenPoint[] {
  const a: [number, number] = [x, y + size * 0.9];
  const b: [number, number] = [x + size * 0.52, y + 4];
  const c: [number, number] = [x + size * 1.04, y + size * 0.86];
  const wob = (p: PenPoint, i: number) => ({ ...p, x: p.x + Math.sin(i * 1.7) * 2.5, y: p.y + Math.cos(i * 1.3) * 2.5 });
  return [...line(a, b, 12), ...line(b, c, 12).slice(1), ...line(c, [a[0] + 3, a[1] - 2], 12).slice(1)].map(wob);
}

/** Resampled so points are about gap points apart: a stroke played at a fixed step then moves at an even speed. */
export function evenly(points: readonly PenPoint[], gap = 7): PenPoint[] {
  const first = points[0];
  if (first === undefined) return [];
  const out: PenPoint[] = [first];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.round(d / gap));
    for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n, pressure: a.pressure + ((b.pressure - a.pressure) * k) / n });
  }
  return out;
}
