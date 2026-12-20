/**
 * Where Duplicate puts a copy: clear of the original, never on it. Below it by its own height and a gap, else to
 * its right, else above, else to its left: the first place wholly in view. When none is, the place that shows the
 * most of the copy (below on a tie). Pure: page units in, the move out.
 */

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** The part of a box in view, as an area. */
const shownArea = (b: Box, view: Box): number => {
  const w = Math.min(b.x + b.w, view.x + view.w) - Math.max(b.x, view.x);
  const h = Math.min(b.y + b.h, view.y + view.h) - Math.max(b.y, view.y);
  return w > 0 && h > 0 ? w * h : 0;
};

/** The move that places a copy of what (the selection's box) clear of it, by gap, in view where it can be. */
export function duplicateMove(what: Box, view: Box, gap: number): { readonly dx: number; readonly dy: number } {
  const round = (n: number): number => Math.round(n * 100) / 100;
  const tries = [
    { dx: 0, dy: what.h + gap },
    { dx: what.w + gap, dy: 0 },
    { dx: 0, dy: -(what.h + gap) },
    { dx: -(what.w + gap), dy: 0 },
  ];
  const at = (t: { dx: number; dy: number }): Box => ({ x: what.x + t.dx, y: what.y + t.dy, w: what.w, h: what.h });
  const whole = what.w * what.h;
  let best = tries[0]!;
  let bestShown = -1;
  for (const t of tries) {
    const shown = shownArea(at(t), view);
    if (shown >= whole - 1e-6) return { dx: round(t.dx), dy: round(t.dy) };
    if (shown > bestShown) (best = t), (bestShown = shown);
  }
  return { dx: round(best.dx), dy: round(best.dy) };
}

/** The box round some boxes; null for none. */
export function boxAround(boxes: readonly Box[]): Box | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}
