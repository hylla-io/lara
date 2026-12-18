/**
 * When hold-to-clean-up may act on the notebook. linje keeps it off unless asked, because a slow
 * letter or a pause would otherwise be redrawn as a shape. The notebook asks for it only for the
 * pen and the pencil, never for the eraser or a lasso drawn with the select tool, and the person
 * can switch it off. The handwriting trainer never asks: its samples must stay as written.
 */
import type { InkTool } from "./tools.ts";

export const SNAP_KEY = "lara-snap";

/** Where a pen is attached: the notebook's paper or the handwriting trainer. */
export type PenPlace = "notebook" | "trainer";

/** The ruling's line pitch, in surface points (style.css draws a line every 32 px). */
export const LINE_PITCH = 32;

/**
 * The smallest ink, as a bounding-box diagonal, a hold may clean up: two and a half lines. A
 * letter with an ascender and a descender spans about two lines, so writing never reaches it.
 */
export const SNAP_MIN_SIZE = LINE_PITCH * 2.5;

/** linje's setting for the notebook's pen: on, with the notebook's writing size; each stroke's style still decides. */
export const NOTEBOOK_SNAP = { enabled: true, minSize: SNAP_MIN_SIZE } as const;

/**
 * linje's setting for the endless canvas: the notebook's rule, with the canvas's zoom. linje reads
 * the size, the hold radius and the approach in screen points and divides by the zoom, so a
 * letter written at any zoom is the same size under the hand and never snaps, while a line drawn
 * across the screen does.
 */
export function canvasSnap(zoom: () => number): { readonly enabled: true; readonly minSize: number; readonly zoom: () => number; readonly progressFrom: "rest" } {
  // The ring shows from the start of every rest that would snap, so no snap comes unseen and
  // lifting or moving the pen stops it.
  return { ...NOTEBOOK_SNAP, zoom, progressFrom: "rest" };
}

/** The stored switch: on unless the person turned it off. */
export function parseSnapSetting(value: string | null): boolean {
  return value !== "off";
}

export const snapSettingText = (on: boolean): string => (on ? "on" : "off");

/** Whether a stroke started now may snap. */
export function snapFor(options: { readonly place: PenPlace; readonly tool: InkTool; readonly on: boolean }): boolean {
  return options.place === "notebook" && options.on && (options.tool === "pen" || options.tool === "pencil");
}

/** What a snap says, once: the shape and how to undo it. */
export function snapWords(kind: string): string {
  const name = kind === "line" ? "a straight line" : kind === "ellipse" ? "an ellipse" : kind === "arc" ? "an arc" : kind === "polyline" ? "a clean outline" : "a smooth curve";
  return "Cleaned up into " + name + ". Keep holding to adjust it; Undo brings back your ink as written.";
}
