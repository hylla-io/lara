/**
 * The walk's writing surface as plain data: real units, the view (pan and zoom) over the turned
 * sheet, and a stroke carried from the screen onto the page. The notebook's turn maths
 * (notebook-turn.ts) is used as it is, so the walk pans, zooms and turns as the notebook does: one
 * finger pans, two pinch and twist, in one gesture.
 *
 * Units. The page is in CSS pixels at zoom 1. An iPad shows 132 CSS pixels to the inch (its
 * screens are 264 dots per inch at two dots per CSS pixel), so at zoom 1 the page is drawn at its
 * real size there: the walk's x-height of 4.5 mm (a natural handwriting size) is 23.4 page units.
 * Zoom is the writer's choice: pinch, or "Writing size". Strokes are kept in page units, so a
 * letter written at any zoom is kept at the same size; the zoom it was written at is kept beside
 * it (the sample's scale), and tells how large it was on the glass.
 */
import type { Sample, Stroke } from "linje";
import { azimuthOnSheet, type Point, type Sheet, type Size, sheetFor, stageToCanvas, stageToSheet, tiltOnSheet, type ViewLike } from "./notebook-turn.ts";

/** CSS pixels per inch on an iPad (264 dots per inch, two dots per CSS pixel). Other screens differ a little. */
export const PX_PER_IN = 132;
export const PX_PER_MM = PX_PER_IN / 25.4;
/** One printer's point (1/72 inch) on the glass, in CSS pixels. */
export const PX_PER_PT = PX_PER_IN / 72;
/** A pen width (CSS pixels) in points on the glass, to one decimal. */
export const penPt = (px: number): number => Math.round((px / PX_PER_PT) * 10) / 10;

/** The pen in one plain line, its width in points on the glass (pen-profile.ts's penWords says pixels). */
export const penWordsPt = (words: string, px: number): string => words.replace(/\d+(\.\d+)? px/, penPt(px) + " pt");

/** A natural x-height (the height of a, e, x) of handwriting on paper. */
export const NATURAL_X_HEIGHT_MM = 4.5;
/** The walk's x-height in page units: 4.5 mm at zoom 1 on an iPad. */
export const WALK_X_HEIGHT = Math.round(NATURAL_X_HEIGHT_MM * PX_PER_MM * 10) / 10;

/** How far the writer may zoom: small letters from about 3.4 mm to 18 mm tall on the glass. */
export const ZOOM = { min: 0.75, max: 4, start: 1 } as const;

export const clampZoom = (z: number): number => (Number.isFinite(z) ? Math.min(ZOOM.max, Math.max(ZOOM.min, z)) : ZOOM.start);

/** A stored zoom; anything else is the start. */
export function parseZoom(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? clampZoom(Math.round(v * 1000) / 1000) : ZOOM.start;
}

/** A length in stroke units, written at `scale` CSS pixels per unit, on the glass in millimetres. */
export const unitsToMm = (units: number, scale = 1): number => (units * scale) / PX_PER_MM;

/** The small letters' height on the glass at a zoom, in millimetres, to one decimal. */
export const xHeightMm = (zoom: number): number => Math.round(unitsToMm(WALK_X_HEIGHT, zoom) * 10) / 10;

/** The writing size in words, for the size control and a screen reader. */
export const sizeWords = (zoom: number): string => "small letters " + xHeightMm(zoom).toFixed(1) + " mm tall";

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type { Point, Sheet, Size, ViewLike };

/** The sheet for the stage at an angle (the notebook's: the stage upright, else the square over its diagonal). */
export const sheetOf = (stage: Size, angle: number): Sheet => sheetFor(stage, angle);

/** The page rect the view shows inside the stage, in page units (a turned sheet: the stage's own box on it, upright). */
export function visiblePage(view: ViewLike, sheet: Sheet, stage: Size): Rect {
  const sx = (sheet.width - stage.width) / 2;
  const sy = (sheet.height - stage.height) / 2;
  return { x: view.x + sx / view.scale, y: view.y + sy / view.scale, w: stage.width / view.scale, h: stage.height / view.scale };
}

/** The SVG viewBox that draws the page on the sheet at this view. */
export function viewBoxOf(view: ViewLike, sheet: Sheet): string {
  const r = (v: number): number => Math.round(v * 1000) / 1000;
  return [view.x, view.y, sheet.width / view.scale, sheet.height / view.scale].map(r).join(" ");
}

/** The view that shows page point `p` at stage point `at`. */
export function viewShowing(p: Point, at: Point, scale: number, sheet: Sheet, stage: Size): ViewLike {
  const q = stageToSheet(at, sheet, stage);
  return { x: p.x - q.x / scale, y: p.y - q.y / scale, scale };
}

/** The view at a new zoom, the page point under `at` (a stage point) staying under it. */
export function zoomAt(view: ViewLike, scale: number, at: Point, sheet: Sheet, stage: Size): ViewLike {
  const c = stageToCanvas(at, view, sheet, stage);
  return viewShowing(c, at, scale, sheet, stage);
}

/** The view moved by a finger's (dx, dy) on the stage: the page follows the finger, turned or not. */
export function panBy(view: ViewLike, dx: number, dy: number, angle: number): ViewLike {
  const c = Math.cos(-angle);
  const s = Math.sin(-angle);
  const sx = dx * c - dy * s;
  const sy = dx * s + dy * c;
  return { x: view.x - sx / view.scale, y: view.y - sy / view.scale, scale: view.scale };
}

/** A stage point (from the stage's top left) on the page. */
export const stageToPage = (p: Point, view: ViewLike, sheet: Sheet, stage: Size): Point => stageToCanvas(p, view, sheet, stage);

/** One pen sample from the stage onto the page: its place, and its lean turned back with the sheet. */
export function sampleToPage(s: Sample, view: ViewLike, sheet: Sheet, stage: Size): Sample {
  const p = stageToCanvas(s, view, sheet, stage);
  const out: { -readonly [K in keyof Sample]: Sample[K] } = { ...s, x: p.x, y: p.y };
  if (s.azimuth !== undefined) out.azimuth = azimuthOnSheet(s.azimuth, sheet.angle);
  if (s.tiltX !== undefined && s.tiltY !== undefined && sheet.angle !== 0) {
    const t = tiltOnSheet(s.tiltX, s.tiltY, sheet.angle);
    out.tiltX = t.tiltX;
    out.tiltY = t.tiltY;
  }
  return out;
}

/** A stroke written on the stage, as kept: on the page, upright, in page units whatever the zoom. */
export function strokeToPage(stroke: Stroke, view: ViewLike, sheet: Sheet, stage: Size): Stroke {
  return { ...stroke, samples: stroke.samples.map((s) => sampleToPage(s, view, sheet, stage)) };
}

export interface Box {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** The box round some strokes' centre lines; null for none. */
export function boxOf(strokes: readonly Stroke[]): Box | null {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const s of strokes)
    for (const q of s.samples) {
      minX = Math.min(minX, q.x);
      maxX = Math.max(maxX, q.x);
      minY = Math.min(minY, q.y);
      maxY = Math.max(maxY, q.y);
    }
  return minX === Infinity ? null : { minX, maxX, minY, maxY };
}

/** A step of a glide from one view to another, t from 0 to 1, easing out. */
export function glideView(from: ViewLike, to: ViewLike, t: number): ViewLike {
  const u = Math.min(1, Math.max(0, t));
  const k = 1 - (1 - u) ** 3;
  return { x: from.x + (to.x - from.x) * k, y: from.y + (to.y - from.y) * k, scale: from.scale + (to.scale - from.scale) * k };
}
