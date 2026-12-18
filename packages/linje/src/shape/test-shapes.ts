/** Hand-drawn-looking test strokes: exact paths with seeded wobble, so every run sees the same ink. */
import type { Point } from "../geometry.ts";
import { createRandom } from "../slump.ts";

/** Points along f(u), u in 0..1, `count` of them, each nudged by up to `jitter` and a slow wave of `wave`. */
export function handDrawn(f: (u: number) => Point, options: { count?: number; jitter?: number; wave?: number; seed?: number } = {}): Point[] {
  const count = options.count ?? 120;
  const r = createRandom(options.seed ?? 7);
  const jitter = options.jitter ?? 0;
  const wave = options.wave ?? 0;
  const phase = r.range(0, 2 * Math.PI);
  return Array.from({ length: count }, (_, i) => {
    const u = i / (count - 1);
    const p = f(u);
    const w = wave * Math.sin(phase + u * 2 * Math.PI * 1.5);
    return { x: p.x + r.range(-jitter, jitter) + w, y: p.y + r.range(-jitter, jitter) - w };
  });
}

/** Along the corners in order, evenly by length. */
export function through(corners: readonly Point[]): (u: number) => Point {
  const lens: number[] = [0];
  for (let i = 1; i < corners.length; i++) lens.push(lens[i - 1]! + Math.hypot(corners[i]!.x - corners[i - 1]!.x, corners[i]!.y - corners[i - 1]!.y));
  const total = lens[lens.length - 1]!;
  return (u) => {
    const target = u * total;
    let i = 1;
    while (i < corners.length - 1 && lens[i]! < target) i++;
    const a = corners[i - 1]!;
    const b = corners[i]!;
    const span = lens[i]! - lens[i - 1]! || 1;
    const k = Math.max(0, Math.min(1, (target - lens[i - 1]!) / span));
    return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
  };
}

export function ellipseAt(cx: number, cy: number, rx: number, ry: number, rotation: number, from = 0, turn = 2 * Math.PI): (u: number) => Point {
  const c = Math.cos(rotation);
  const s = Math.sin(rotation);
  return (u) => {
    const t = from + turn * u;
    const x = rx * Math.cos(t);
    const y = ry * Math.sin(t);
    return { x: cx + x * c - y * s, y: cy + x * s + y * c };
  };
}
