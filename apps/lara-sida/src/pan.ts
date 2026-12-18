/**
 * Two-finger scrolling as data. The writing surface takes every pointer (touch-action: none), so
 * the page scrolls itself: while two or more fingers are down, the move of their midpoint is the
 * scroll. The Pencil never scrolls.
 */

export interface PanInput {
  readonly kind: "down" | "move" | "up" | "cancel";
  readonly pointerId: number;
  readonly pointerType: string;
  readonly x: number;
  readonly y: number;
}

export interface PanRecogniser {
  /** The distance to scroll the page by for this input, or null when it is not a pan. */
  handle(input: PanInput): { readonly dx: number; readonly dy: number } | null;
  /** True while two or more fingers are down. */
  active(): boolean;
}

export function createPanRecogniser(): PanRecogniser {
  const fingers = new Map<number, { x: number; y: number }>();
  const mid = (): { x: number; y: number } => {
    let x = 0;
    let y = 0;
    for (const f of fingers.values()) {
      x += f.x;
      y += f.y;
    }
    return { x: x / fingers.size, y: y / fingers.size };
  };
  return {
    handle(input) {
      if (input.pointerType !== "touch") return null;
      if (input.kind === "down") {
        fingers.set(input.pointerId, { x: input.x, y: input.y });
        return null;
      }
      if (!fingers.has(input.pointerId)) return null;
      if (input.kind !== "move") {
        fingers.delete(input.pointerId);
        return null;
      }
      if (fingers.size < 2) {
        fingers.set(input.pointerId, { x: input.x, y: input.y });
        return null;
      }
      const before = mid();
      fingers.set(input.pointerId, { x: input.x, y: input.y });
      const after = mid();
      // Content follows the fingers: moving them up scrolls the page down.
      return { dx: before.x - after.x, dy: before.y - after.y };
    },
    active: () => fingers.size >= 2,
  };
}
