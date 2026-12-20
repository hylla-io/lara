/**
 * Where a small floating thing goes, as plain data: a tool's panel beside the pill, the selection's
 * bar beside the selection. Always whole inside the area, with a margin.
 */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}
export interface Size {
  readonly w: number;
  readonly h: number;
}

const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v));

/** Kept inside the area; a thing larger than the area keeps its top left at the margin. */
export function inside(at: { x: number; y: number }, size: Size, area: Box, margin = 8): { x: number; y: number } {
  return {
    x: clamp(at.x, area.x + margin, Math.max(area.x + margin, area.x + area.w - margin - size.w)),
    y: clamp(at.y, area.y + margin, Math.max(area.y + margin, area.y + area.h - margin - size.h)),
  };
}

/**
 * A panel beside its button on the pill: to the side of a pill standing up (away from the nearer
 * edge), above or below a pill lying down (toward the middle), lined up with the button.
 */
export function besidePill(size: Size, button: Box, pill: Box, area: Box, gap = 8): { x: number; y: number } {
  const standing = pill.h > pill.w;
  if (standing) {
    const right = pill.x + pill.w / 2 < area.x + area.w / 2;
    const x = right ? pill.x + pill.w + gap : pill.x - gap - size.w;
    return inside({ x, y: button.y + button.h / 2 - size.h / 2 }, size, area);
  }
  const above = pill.y + pill.h / 2 > area.y + area.h / 2;
  const y = above ? pill.y - gap - size.h : pill.y + pill.h + gap;
  return inside({ x: button.x + button.w / 2 - size.w / 2, y }, size, area);
}

/** The selection's bar: centred under the selection, else over it, else at the bottom of what shows of it. */
export function besideSelection(size: Size, sel: Box, area: Box, gap = 12, margin = 8): { x: number; y: number } {
  const x = sel.x + sel.w / 2 - size.w / 2;
  const below = sel.y + sel.h + gap;
  if (below + size.h <= area.y + area.h - margin) return inside({ x, y: below }, size, area, margin);
  const above = sel.y - gap - size.h;
  if (above >= area.y + margin) return inside({ x, y: above }, size, area, margin);
  return inside({ x, y: Math.min(sel.y + sel.h, area.y + area.h) - margin - size.h }, size, area, margin);
}
