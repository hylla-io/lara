/**
 * Panning the concept map by drag, as data. A mouse or a Pencil that moves past a small threshold
 * pans the map; one that does not is a click on what is under it. A finger scrolls the map
 * natively, so touch is not handled here.
 */

export interface DragInput {
  readonly kind: "down" | "move" | "up" | "cancel";
  readonly pointerId: number;
  readonly pointerType: string;
  readonly x: number;
  readonly y: number;
}

export interface DragPan {
  /** The scroll to apply for this input (content follows the pointer), or null. */
  handle(input: DragInput): { readonly dx: number; readonly dy: number } | null;
  /** True when the last gesture was a drag, so the click it ends with is not a press. */
  dragged(): boolean;
}

export const DRAG_THRESHOLD = 6;

export function createDragPan(threshold = DRAG_THRESHOLD): DragPan {
  let active: { id: number; startX: number; startY: number; x: number; y: number; moving: boolean } | null = null;
  let wasDrag = false;
  return {
    handle(input) {
      if (input.pointerType === "touch") return null;
      if (input.kind === "down") {
        active = { id: input.pointerId, startX: input.x, startY: input.y, x: input.x, y: input.y, moving: false };
        wasDrag = false;
        return null;
      }
      if (!active || input.pointerId !== active.id) return null;
      if (input.kind !== "move") {
        wasDrag = active.moving;
        active = null;
        return null;
      }
      if (!active.moving && Math.hypot(input.x - active.startX, input.y - active.startY) < threshold) return null;
      active.moving = true;
      const out = { dx: active.x - input.x, dy: active.y - input.y };
      active.x = input.x;
      active.y = input.y;
      return out;
    },
    dragged: () => wasDrag,
  };
}
