/**
 * The canvas's input rules as plain data: who draws and who moves the canvas, pointer readings
 * turned into canvas units, the stroke style of each tool at the current zoom, the keys, and the
 * shape a section drag makes. The page wires these to Pointer Events; tests read them directly.
 */
import type { PalmRule, PointerPoint, PointerRecord, StrokeStyle } from "linje/pen";
import { fitRect, panBy, type Rect, toCanvas, type View, zoomAbout } from "lara-yta";
import { snapFor } from "./snap-policy.ts";
import { styleFor } from "./tools.ts";

export const CANVAS_TOOLS = ["pen", "pencil", "eraser", "select", "section", "portal", "text"] as const;
export type CanvasTool = (typeof CANVAS_TOOLS)[number];

export function isCanvasTool(v: unknown): v is CanvasTool {
  return (CANVAS_TOOLS as readonly unknown[]).includes(v);
}

export interface RouteInput {
  readonly pointerType: string;
  /** A pen has been seen on this device: from then on a finger only moves the canvas. */
  readonly penSeen: boolean;
  /** Space is held, or the middle button pressed: a mouse moves the canvas. */
  readonly panKey: boolean;
  /** A pen or mouse stroke is in progress. */
  readonly drawing: boolean;
  /** Fingers already on the glass, this one not counted. */
  readonly fingers: number;
}

/**
 * Who does what. The Pencil always works the current tool, and while it is down a finger is a
 * palm, or a finger shaping a snapped line ("constrain"). With a pen about, one finger pans and
 * two pinch. On a device that has shown no pen, one finger works the tool and a second finger
 * turns the touch into a pan and pinch. A mouse works the tool; with Space or the middle button
 * it pans.
 */
export function routePointer(o: RouteInput): "draw" | "pan" | "constrain" | "ignore" {
  if (o.pointerType === "pen") return "draw";
  if (o.pointerType === "touch") {
    if (o.drawing) return o.penSeen ? "constrain" : "pan";
    if (!o.penSeen && o.fingers === 0) return "draw";
    return "pan";
  }
  if (o.pointerType === "mouse") return o.panKey ? "pan" : "draw";
  return "ignore";
}

/**
 * The capture core's own palm rule on this page: none. The page routes a finger to the core only
 * to draw (no pen seen, or "finger draws" chosen) or to shape a snapped line, after its own palm
 * guard (canvas-palm.ts) has judged it; a second grace in the core would drop, unseen, a finger
 * the person chose to draw with for a second and a half after every pen reading.
 */
export const CANVAS_PALM: Partial<PalmRule> = { touch: "draw", mouse: "draw", penGraceMs: 0 };

/** A screen reading, in the canvas element's own pixels, moved into canvas units. */
export function canvasPoint(view: View, p: PointerPoint): PointerPoint {
  const c = toCanvas(view, p);
  return { ...p, x: c.x, y: c.y };
}

/** A whole pointer record in canvas units, coalesced and predicted readings too. */
export function canvasRecord(view: View, r: PointerRecord): PointerRecord {
  const c = toCanvas(view, r);
  return {
    ...r,
    x: c.x,
    y: c.y,
    ...(r.coalesced ? { coalesced: r.coalesced.map((p) => canvasPoint(view, p)) } : {}),
    ...(r.predicted ? { predicted: r.predicted.map((p) => canvasPoint(view, p)) } : {}),
  };
}

/** The ink colour and width the person picked in the menu, for the pen and the pencil. */
export interface InkPick {
  /** What the stroke stores: "currentColor" or a lara.css token (canvas-look.ts INK_CHOICES). */
  readonly color: string;
  /** Times the tool's own width. */
  readonly widthFactor: number;
}

/** The thin line a marking tool (select, section, portal) is captured with; it is never stored. */
const MARK_WIDTH = 1.2;

/**
 * The style a stroke starts with. Widths are screen pixels at the zoom the stroke is drawn at, so
 * the pen feels the same at every zoom, as in Procreate and GoodNotes; linje takes a width above 0
 * and at most 1000.
 */
export function canvasStyle(tool: CanvasTool, scale: number, snapOn: boolean, ink?: InkPick): StrokeStyle {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const width = (w: number): number => Math.min(1000, Math.max(0.01, w / k));
  if (tool === "pen" || tool === "pencil") {
    const s = styleFor(tool);
    const factor = ink && Number.isFinite(ink.widthFactor) && ink.widthFactor > 0 ? ink.widthFactor : 1;
    return { ...s, ...(ink ? { color: ink.color } : {}), baseWidth: width(s.baseWidth * factor), snap: snapFor({ place: "notebook", tool, on: snapOn }) };
  }
  if (tool === "eraser") {
    const s = styleFor(tool);
    return { ...s, baseWidth: width(s.baseWidth), snap: snapFor({ place: "notebook", tool, on: snapOn }) };
  }
  // A lasso, section or portal drag the browser cancels is dropped, not taken as a finished mark.
  return { tool: "pen", color: "currentColor", baseWidth: width(MARK_WIDTH), snap: false, cancel: "discard" };
}

// ---- keys ----------------------------------------------------------------------------------

export type KeyAction =
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number }
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "fit" }
  | { readonly kind: "undo" }
  | { readonly kind: "redo" };

export interface KeyLike {
  readonly key: string;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

/** Screen pixels one arrow press moves the canvas; Shift moves four times as far. */
export const PAN_STEP = 80;
export const ZOOM_STEP = 1.25;

export function keyAction(e: KeyLike): KeyAction | null {
  const command = e.metaKey || e.ctrlKey;
  if (command && !e.altKey) {
    const k = e.key.toLowerCase();
    if (k === "z") return e.shiftKey ? { kind: "redo" } : { kind: "undo" };
    if (k === "y" && !e.shiftKey) return { kind: "redo" };
    return null;
  }
  if (command || e.altKey) return null;
  const step = e.shiftKey ? PAN_STEP * 4 : PAN_STEP;
  switch (e.key) {
    case "ArrowLeft":
      return { kind: "pan", dx: step, dy: 0 };
    case "ArrowRight":
      return { kind: "pan", dx: -step, dy: 0 };
    case "ArrowUp":
      return { kind: "pan", dx: 0, dy: step };
    case "ArrowDown":
      return { kind: "pan", dx: 0, dy: -step };
    case "+":
    case "=":
      return { kind: "zoom", factor: ZOOM_STEP };
    case "-":
    case "_":
      return { kind: "zoom", factor: 1 / ZOOM_STEP };
    case "0":
      return { kind: "fit" };
    default:
      return null;
  }
}

/**
 * The view after a key. An arrow shows what lies that way (the canvas moves the other way, as
 * a hand would drag it); zoom keeps the screen's centre still; 0 fits everything, or goes home
 * when the canvas is empty.
 */
export function viewAfterKey(view: View, action: KeyAction, size: { readonly width: number; readonly height: number }, everything: Rect | null): View {
  switch (action.kind) {
    case "pan":
      return panBy(view, action.dx, action.dy);
    case "zoom":
      return zoomAbout(view, { x: size.width / 2, y: size.height / 2 }, action.factor);
    case "fit":
      return everything ? fitRect(everything, size) : { x: 0, y: 0, scale: 1 };
    default:
      return view;
  }
}

/**
 * What a pointer on the glass is doing, once routed. "held": one finger while the pen is in use,
 * which waits and moves nothing until a second finger joins it.
 */
export type PointerRoute = "core" | "finger" | "mouse-pan" | "palm" | "held";

/**
 * When the Pencil goes down, fingers already on the glass stop moving the canvas: they are the
 * hand resting to write. A resting palm that kept panning would shift the canvas under a Pencil
 * held still, and the hold that cleans a line up would never finish. Each stays a palm until it
 * lifts.
 */
export function routesOnPenDown(routes: ReadonlyMap<number, PointerRoute>): Map<number, PointerRoute> {
  const out = new Map(routes);
  for (const [id, r] of out) if (r === "finger" || r === "held") out.set(id, "palm");
  return out;
}

// ---- Escape and the menu button -------------------------------------------------------------

export type EscapeTarget = "chrome" | "region-menu" | "card" | "key-rect" | "portal" | "selection" | null;

/**
 * What one Escape closes: the panel when the focus is in it or on the menu button, else the
 * section menu, else a section's open card, else the panel, then a section being marked by keyboard, then a portal being
 * made, then the selection. Only one at a time.
 */
export function escapeTarget(o: {
  readonly chromeOpen: boolean;
  readonly focusInChrome: boolean;
  readonly regionMenuOpen: boolean;
  /** A converted section's card, opened by its dot. */
  readonly cardOpen?: boolean;
  /** A section being marked by keyboard. */
  readonly keyRect?: boolean;
  readonly portalPending: boolean;
  readonly selection: boolean;
}): EscapeTarget {
  if (o.chromeOpen && (o.focusInChrome || !(o.regionMenuOpen || o.cardOpen))) return "chrome";
  if (o.regionMenuOpen) return "region-menu";
  if (o.cardOpen) return "card";
  if (o.keyRect) return "key-rect";
  if (o.portalPending) return "portal";
  if (o.selection) return "selection";
  return null;
}

// ---- marking by keyboard --------------------------------------------------------------------

/** A section being marked by keyboard: a box round a centre, in canvas units. */
export interface KeyRect {
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
}

/** The box a keyboard section starts as: 240 by 160 screen pixels, at the centre of the view. */
export function keyRectStart(view: View, size: { readonly width: number; readonly height: number }): KeyRect {
  const c = toCanvas(view, { x: size.width / 2, y: size.height / 2 });
  return { cx: c.x, cy: c.y, w: 240 / view.scale, h: 160 / view.scale };
}

/**
 * An arrow on a keyboard section: Right and Left widen and narrow it, Down and Up make it taller
 * and shorter, 16 screen pixels a press, 64 with Shift; it never shrinks below 12 pixels a side.
 * Null for any other key.
 */
export function keyRectStep(r: KeyRect, key: string, shift: boolean, scale: number): KeyRect | null {
  const k = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const step = (shift ? 64 : 16) / k;
  const min = 12 / k;
  switch (key) {
    case "ArrowRight":
      return { ...r, w: r.w + step };
    case "ArrowLeft":
      return { ...r, w: Math.max(min, r.w - step) };
    case "ArrowDown":
      return { ...r, h: r.h + step };
    case "ArrowUp":
      return { ...r, h: Math.max(min, r.h - step) };
    default:
      return null;
  }
}

/** The section a keyboard box makes. */
export function keyRectShape(r: KeyRect): SectionShape {
  return { rect: { x: r.cx - r.w / 2, y: r.cy - r.h / 2, w: r.w, h: r.h } };
}

/** Where a keyboard portal end goes: the centre of the view. */
export function viewCentre(view: View, size: { readonly width: number; readonly height: number }): { x: number; y: number } {
  return toCanvas(view, { x: size.width / 2, y: size.height / 2 });
}

// ---- the section tool -----------------------------------------------------------------------

export interface SectionShape {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly lasso?: readonly (readonly [number, number])[];
}

/**
 * What a section drag means: a path that comes back near its start, and encloses a fair share of
 * its box, is a lasso; any other drag is the rectangle between its first and last points. Null
 * when the drag is too small to hold writing (a tap).
 */
export function sectionShape(points: readonly { readonly x: number; readonly y: number }[], minSide: number): SectionShape | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);
  const closed = Math.hypot(last.x - first.x, last.y - first.y) < diag * 0.25;
  if (closed && points.length >= 8 && w >= minSide && h >= minSide) {
    let area = 0;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) area += (points[j]!.x + points[i]!.x) * (points[j]!.y - points[i]!.y);
    if (Math.abs(area) / 2 >= w * h * 0.3) {
      // Every few points is plenty for a hand-drawn outline; the contract allows 5000.
      const every = Math.max(1, Math.ceil(points.length / 500));
      const lasso = points.filter((_, i) => i % every === 0).map((p) => [p.x, p.y] as const);
      return { rect: { x: minX, y: minY, w, h }, lasso };
    }
  }
  const rect = { x: Math.min(first.x, last.x), y: Math.min(first.y, last.y), w: Math.abs(last.x - first.x), h: Math.abs(last.y - first.y) };
  if (rect.w < minSide || rect.h < minSide) return null;
  return { rect };
}
