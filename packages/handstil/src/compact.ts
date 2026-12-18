/**
 * Compact path data for hand-written glyph tables. Coordinates are hundredths of an em, y down,
 * baseline at 0. Paths are split by "|", points by spaces, a point is "x,y" or "x,y,p" with p a
 * pressure in hundredths, and a trailing "!" marks a sharp corner. Example: "6,-50 24,0! 42,-50".
 */
import { type Glyph, type GlyphPath, type GlyphPoint, HandError } from "./form.ts";

export function parseCompactPaths(data: string): GlyphPath[] {
  return data
    .split("|")
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .map((part, i) =>
      part.split(/\s+/).map((token, j): GlyphPoint => {
        const corner = token.endsWith("!");
        const nums = (corner ? token.slice(0, -1) : token).split(",").map(Number);
        if ((nums.length !== 2 && nums.length !== 3) || nums.some((n) => !Number.isFinite(n))) {
          throw new HandError({ path: `compact path ${i} point ${j}`, problem: `cannot read "${token}"` });
        }
        const [x, y, p] = nums as [number, number, number | undefined];
        return {
          x: x / 100,
          y: y / 100,
          ...(p !== undefined ? { p: p / 100 } : {}),
          ...(corner ? { c: true as const } : {}),
        };
      }),
    );
}

function isDot(path: GlyphPath): boolean {
  const xs = path.map((q) => q.x);
  const ys = path.map((q) => q.y);
  return Math.max(...xs) - Math.min(...xs) < 0.03 && Math.max(...ys) - Math.min(...ys) < 0.03;
}

/**
 * A glyph from compact data and an advance in hundredths of an em. With `joins`, the first
 * point is the entry and the last point the exit, each only on a stroke that is not a dot, and
 * the exit only when it lies near the baseline.
 */
export function compactGlyph(options: {
  data: string;
  advance: number;
  joins?: boolean;
  stretchy?: boolean;
}): Glyph {
  const paths = parseCompactPaths(options.data);
  const firstPath = paths[0];
  const lastPath = paths[paths.length - 1];
  // A join arrives at, and leaves from, a real stroke; a dot is not one. It leaves only near the baseline.
  const first = firstPath && !isDot(firstPath) ? firstPath[0] : undefined;
  const last = lastPath && !isDot(lastPath) ? lastPath[lastPath.length - 1] : undefined;
  const exits = last !== undefined && last.y >= -0.1;
  return {
    paths,
    advance: options.advance / 100,
    ...(options.joins && first ? { entry: { x: first.x, y: first.y } } : {}),
    ...(options.joins && last && exits ? { exit: { x: last.x, y: last.y } } : {}),
    ...(options.stretchy ? { stretchy: true as const } : {}),
  };
}

/**
 * Points along an ellipse as compact tokens. Angles are degrees on screen (y down): 0 is right,
 * 90 is down, so a falling angle runs counter-clockwise as the eye sees it.
 */
export function arc(cx: number, cy: number, rx: number, ry: number, from: number, to: number): string {
  const steps = Math.max(4, Math.round(Math.abs(to - from) / 30));
  const out: string[] = [];
  for (let k = 0; k <= steps; k++) {
    const a = ((from + ((to - from) * k) / steps) * Math.PI) / 180;
    out.push(`${Math.round((cx + rx * Math.cos(a)) * 10) / 10},${Math.round((cy + ry * Math.sin(a)) * 10) / 10}`);
  }
  return out.join(" ");
}
