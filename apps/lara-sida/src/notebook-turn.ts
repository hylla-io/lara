/**
 * Turning the notebook's page to suit the writing hand: the page view turns (its ink, ruling,
 * sections, cards and text boxes with it, as a sheet of paper turns), while strokes stay stored
 * upright in page units. Plain data and pure maths; ink-page.ts sets the sheet's CSS from
 * sheetCss, passes every pointer through stageToSheet, and lets pinchStep move the view while two
 * fingers are down: one gesture pans, zooms and turns, with a dead zone so a plain pan never turns,
 * and a snap to upright near 0°.
 *
 * The stage is the notebook's box on the screen; the sheet is the element that carries the
 * canvases and the overlay. Upright, the sheet is the stage. Turned, it is a square as wide as the
 * stage's diagonal, centred on it, so no corner of the stage is ever left without paper.
 */
import { normalAngle, snapUpright } from "./surface-rotate.ts";

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** The page view: lara-yta's View (canvas units at the sheet's top left, and the zoom). */
export interface ViewLike {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface Sheet {
  /** Radians, clockwise. */
  readonly angle: number;
  readonly width: number;
  readonly height: number;
}

const DEG = Math.PI / 180;
/** A two-finger gesture turns the page only once the fingers have turned this far together. */
export const TURN_DEAD_ZONE = 8 * DEG;
/** Let go within this of upright, the page stands upright. */
export const UPRIGHT_SNAP = 4 * DEG;
/** One key press turns this far; with Shift, three times as far. */
export const TURN_KEY_STEP = 5 * DEG;

/** The sheet for a stage at an angle: the stage itself upright, else the square over its diagonal. */
export function sheetFor(stage: Size, angle: number): Sheet {
  const a = normalAngle(angle);
  if (a === 0) return { angle: 0, width: stage.width, height: stage.height };
  const side = Math.ceil(Math.hypot(stage.width, stage.height));
  return { angle: a, width: side, height: side };
}

/** The sheet's CSS on the stage: centred on it and turned about its centre. */
export function sheetCss(stage: Size, s: Sheet): { readonly left: string; readonly top: string; readonly width: string; readonly height: string; readonly transform: string } {
  const px = (v: number): string => Math.round(v * 100) / 100 + "px";
  if (s.angle === 0) return { left: "0px", top: "0px", width: px(stage.width), height: px(stage.height), transform: "" };
  return {
    left: px((stage.width - s.width) / 2),
    top: px((stage.height - s.height) / 2),
    width: px(s.width),
    height: px(s.height),
    transform: "rotate(" + Math.round((s.angle / DEG) * 1000) / 1000 + "deg)",
  };
}

/** A stage point (from the stage's top left, as a pointer reads it) on the sheet. */
export function stageToSheet(p: Point, s: Sheet, stage: Size): Point {
  const dx = p.x - stage.width / 2;
  const dy = p.y - stage.height / 2;
  if (s.angle === 0) return { x: dx + s.width / 2, y: dy + s.height / 2 };
  const c = Math.cos(-s.angle);
  const n = Math.sin(-s.angle);
  return { x: dx * c - dy * n + s.width / 2, y: dx * n + dy * c + s.height / 2 };
}

/** A sheet point where it shows on the stage. */
export function sheetToStage(p: Point, s: Sheet, stage: Size): Point {
  const dx = p.x - s.width / 2;
  const dy = p.y - s.height / 2;
  if (s.angle === 0) return { x: dx + stage.width / 2, y: dy + stage.height / 2 };
  const c = Math.cos(s.angle);
  const n = Math.sin(s.angle);
  return { x: dx * c - dy * n + stage.width / 2, y: dx * n + dy * c + stage.height / 2 };
}

const toCanvas = (v: ViewLike, p: Point): Point => ({ x: v.x + p.x / v.scale, y: v.y + p.y / v.scale });

/** A stage point in page units. */
export function stageToCanvas(p: Point, view: ViewLike, s: Sheet, stage: Size): Point {
  return toCanvas(view, stageToSheet(p, s, stage));
}

/**
 * The view after the sheet changes (a turn, a new size), keeping the page point under a stage
 * point (by default the stage's centre) where it was.
 */
export function viewKeeping(view: ViewLike, from: Sheet, to: Sheet, stage: Size, at: Point = { x: stage.width / 2, y: stage.height / 2 }): ViewLike {
  const c = stageToCanvas(at, view, from, stage);
  const q = stageToSheet(at, to, stage);
  return { x: c.x - q.x / view.scale, y: c.y - q.y / view.scale, scale: view.scale };
}

/** Where two fingers began: on the stage, the page points under them, and the turn then. */
export interface Pinch {
  readonly a: Point;
  readonly b: Point;
  readonly angle: number;
  readonly scale: number;
  /** The page point under the fingers' middle, and the page length between them. */
  readonly mid: Point;
  readonly span: number;
  /** Set once the fingers have turned past the dead zone: the turn they had then, kept off the page's. */
  readonly engaged: number | null;
}

export function startPinch(a: Point, b: Point, view: ViewLike, s: Sheet, stage: Size): Pinch {
  const ca = stageToCanvas(a, view, s, stage);
  const cb = stageToCanvas(b, view, s, stage);
  return { a, b, angle: s.angle, scale: view.scale, mid: { x: (ca.x + cb.x) / 2, y: (ca.y + cb.y) / 2 }, span: Math.hypot(cb.x - ca.x, cb.y - ca.y), engaged: null };
}

export interface PinchStep {
  readonly view: ViewLike;
  readonly angle: number;
  /** The gesture as it now stands, for the next step. */
  readonly pinch: Pinch;
}

/**
 * Two fingers now at a and b: the zoom follows the distance between them, the page point that was
 * under their middle stays under it, and the page turns with them once they have turned past the
 * dead zone (by how far they turned beyond it, so the page never jumps). `clampScale` keeps the
 * zoom in the canvas's range.
 */
export function pinchStep(p: Pinch, a: Point, b: Point, stage: Size, clampScale: (s: number) => number = (s) => s, deadZone = TURN_DEAD_ZONE): PinchStep {
  const twist = normalAngle(Math.atan2(b.y - a.y, b.x - a.x) - Math.atan2(p.b.y - p.a.y, p.b.x - p.a.x));
  const engaged = p.engaged !== null ? p.engaged : Math.abs(twist) > deadZone ? Math.sign(twist) * deadZone : null;
  const angle = engaged === null ? p.angle : normalAngle(p.angle + twist - engaged);
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const scale = clampScale(p.span > 0 && len > 0 ? len / p.span : p.scale);
  const s = sheetFor(stage, angle);
  const q = stageToSheet({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, s, stage);
  return { view: { x: p.mid.x - q.x / scale, y: p.mid.y - q.y / scale, scale }, angle, pinch: { ...p, engaged } };
}

/** The angle a gesture leaves: upright when it is near upright. */
export const settleAngle = (a: number): number => snapUpright(a, UPRIGHT_SNAP);

/** The turn for a key on the page: [ turns left, ] turns right (Shift: further), \\ stands it upright; null for any other key. */
export function turnKey(key: string, angle: number, shift: boolean): number | null {
  const step = shift ? TURN_KEY_STEP * 3 : TURN_KEY_STEP;
  if (key === "]" || key === "}") return settleAngle(normalAngle(angle + step));
  if (key === "[" || key === "{") return settleAngle(normalAngle(angle - step));
  if (key === "\\" || key === "|") return 0;
  return null;
}

/** Each page's turn is kept on this device only (a view, like the zoom): never synced. */
export const turnStoreKey = (page: string): string => "lara-turn:" + page;

export function parseTurn(text: string | null): number {
  if (text === null) return 0;
  const v = Number(text);
  return Number.isFinite(v) ? normalAngle(v) : 0;
}

export const turnText = (a: number): string | null => (normalAngle(a) === 0 ? null : String(Math.round(normalAngle(a) * 1e6) / 1e6));

/** A pen reading's lean on the sheet: tilt turns back with the sheet as a vector does. */
export function tiltOnSheet(tiltX: number, tiltY: number, angle: number): { tiltX: number; tiltY: number } {
  if (angle === 0) return { tiltX, tiltY };
  const tx = Math.tan(tiltX * DEG);
  const ty = Math.tan(tiltY * DEG);
  const c = Math.cos(-angle);
  const n = Math.sin(-angle);
  return { tiltX: Math.atan(tx * c - ty * n) / DEG, tiltY: Math.atan(tx * n + ty * c) / DEG };
}

/** The azimuth on the sheet, 0..2π. */
export function azimuthOnSheet(azimuth: number, angle: number): number {
  const t = Math.PI * 2;
  return (((azimuth - angle) % t) + t) % t;
}
