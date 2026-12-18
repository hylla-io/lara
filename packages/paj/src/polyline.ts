/** Lengths and partial drawing of polylines, shared by plotted curves and written strokes. */
import type { Vec2 } from "./vec.ts";

/** The length of one polyline. */
export function polylineLength(line: readonly Vec2[]): number {
  let n = 0;
  for (let k = 1; k < line.length; k += 1) {
    const a = line[k - 1] as Vec2, b = line[k] as Vec2;
    n += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return n;
}

/** The first fraction of the lines' total length, in order: how a pen writes them. */
export function partialLines(lines: readonly (readonly Vec2[])[], fraction: number): Vec2[][] {
  const total = lines.reduce((n, l) => n + polylineLength(l), 0);
  let left = Math.max(0, Math.min(1, fraction)) * total;
  const out: Vec2[][] = [];
  for (const line of lines) {
    if (left <= 0) break;
    const part: Vec2[] = [];
    for (let k = 0; k < line.length; k += 1) {
      const b = line[k] as Vec2;
      if (k === 0) {
        part.push(b);
        continue;
      }
      const a = line[k - 1] as Vec2;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= left) {
        part.push(b);
        left -= d;
      } else {
        const t = d === 0 ? 0 : left / d;
        part.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        left = 0;
        break;
      }
    }
    if (part.length > 1) out.push(part);
  }
  return out;
}
