/**
 * Sections: a part of the canvas the person marks to have it converted. A section knows its
 * region, which strokes it holds, what it is to become, and where its conversion stands. The PNG
 * of its ink is what goes to an agent; the result comes back as plain data.
 */
import { type Stroke, strokePath } from "linje";
import { grow, inPolygon, inRect, type Point, type Rect, rectOf } from "./geom.ts";

export const CONVERT_KINDS = ["text", "latex", "lean", "graph", "image"] as const;
export type ConvertKind = (typeof CONVERT_KINDS)[number];

export type Region =
  | { readonly kind: "rect"; readonly rect: Rect }
  | { readonly kind: "lasso"; readonly points: readonly Point[] }
  /** "Start a section here": every stroke drawn while it is open joins it; closing it makes it a rect. */
  | { readonly kind: "open"; readonly anchor: Point };

export interface GraphResult {
  readonly nodes: readonly { readonly id: string; readonly label: string }[];
  readonly edges: readonly { readonly from: string; readonly to: string; readonly label?: string }[];
}

/** What a conversion gave back. Text is held as text and is never inserted as HTML. */
export type ConvertResult =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "latex"; readonly latex: string }
  | { readonly kind: "lean"; readonly lean: string }
  | { readonly kind: "graph"; readonly graph: GraphResult }
  | { readonly kind: "image"; readonly alt: string };

export type SectionState =
  | { readonly state: "ink" }
  | { readonly state: "converting"; readonly to: ConvertKind; readonly pngKey: string }
  | { readonly state: "converted"; readonly result: ConvertResult; readonly pngKey: string }
  | { readonly state: "failed"; readonly to: ConvertKind; readonly reason: string; readonly pngKey: string };

export interface Section {
  readonly id: string;
  readonly region: Region;
  /** Ids of the strokes it holds, in drawing order. */
  readonly strokeIds: readonly string[];
  /** What the person wants it to become; null until chosen. */
  readonly kind: ConvertKind | null;
  readonly status: SectionState;
}

export function newSection(id: string, region: Region, strokeIds: readonly string[] = []): Section {
  return { id, region, strokeIds, kind: null, status: { state: "ink" } };
}

/** The share of a stroke's samples that must lie inside a region for the stroke to belong to it. */
export const MEMBERSHIP_SHARE = 0.5;

export function insideRegion(region: Region, p: Point): boolean {
  switch (region.kind) {
    case "rect":
      return inRect(p, region.rect);
    case "lasso":
      return region.points.length >= 3 && inPolygon(p, region.points);
    case "open":
      return false;
  }
}

/**
 * The overlap rule: a stroke belongs to a region when at least half of its samples lie inside
 * it. A stroke that only grazes the edge stays out, and a word whose tail crosses the line
 * comes in whole. Samples are evenly spaced in time, so this weighs where the pen spent its time.
 */
export function strokeInRegion(region: Region, stroke: Stroke): boolean {
  const n = stroke.samples.length;
  if (n === 0) return false;
  let inside = 0;
  for (const s of stroke.samples) if (insideRegion(region, s)) inside++;
  return inside / n >= MEMBERSHIP_SHARE;
}

export function membersOf(region: Region, strokes: Iterable<Stroke>): string[] {
  const out: string[] = [];
  for (const s of strokes) if (strokeInRegion(region, s)) out.push(s.meta.id);
  return out;
}

/** The box a region covers; an open region covers its anchor until strokes join it. */
export function regionRect(region: Region): Rect {
  switch (region.kind) {
    case "rect":
      return region.rect;
    case "lasso":
      return rectOf(region.points) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    case "open":
      return { minX: region.anchor.x, minY: region.anchor.y, maxX: region.anchor.x, maxY: region.anchor.y };
  }
}

/** The box around the section's region and its strokes' ink. */
export function sectionRect(section: Section, strokeOf: (id: string) => Stroke | undefined): Rect {
  let r = regionRect(section.region);
  for (const id of section.strokeIds) {
    const s = strokeOf(id);
    if (!s) continue;
    const b = rectOf(s.samples);
    if (!b) continue;
    const g = grow(b, s.meta.baseWidth);
    r = { minX: Math.min(r.minX, g.minX), minY: Math.min(r.minY, g.minY), maxX: Math.max(r.maxX, g.maxX), maxY: Math.max(r.maxY, g.maxY) };
  }
  return r;
}

export class SectionStateError extends Error {
  override readonly name = "SectionStateError";
}

/** An open section takes a stroke the person just drew. */
export function joinOpen(section: Section, strokeId: string): Section {
  if (section.region.kind !== "open") throw new SectionStateError("only an open section takes new strokes");
  if (section.strokeIds.includes(strokeId)) return section;
  return { ...section, strokeIds: [...section.strokeIds, strokeId] };
}

/** Closes an open section as the rectangle around its ink. */
export function closeOpen(section: Section, strokeOf: (id: string) => Stroke | undefined): Section {
  if (section.region.kind !== "open") return section;
  return { ...section, region: { kind: "rect", rect: sectionRect(section, strokeOf) } };
}

export function chooseKind(section: Section, kind: ConvertKind): Section {
  return { ...section, kind };
}

/** The PNG is made and stored under pngKey; the section waits for its result. */
export function startConverting(section: Section, pngKey: string): Section {
  if (section.kind === null) throw new SectionStateError("choose what the section becomes first");
  if (section.status.state === "converting") throw new SectionStateError("the section is already converting");
  if (section.region.kind === "open") throw new SectionStateError("close the section first");
  return { ...section, status: { state: "converting", to: section.kind, pngKey } };
}

export function finishConverting(section: Section, result: ConvertResult): Section {
  const s = section.status;
  if (s.state !== "converting") throw new SectionStateError("the section is not converting");
  if (result.kind !== s.to) throw new SectionStateError(`asked for ${s.to}, got ${result.kind}`);
  return { ...section, status: { state: "converted", result, pngKey: s.pngKey } };
}

export function failConverting(section: Section, reason: string): Section {
  const s = section.status;
  if (s.state !== "converting") throw new SectionStateError("the section is not converting");
  return { ...section, status: { state: "failed", to: s.to, reason: reason.slice(0, 500), pngKey: s.pngKey } };
}

/** Back to plain ink, as when the person writes in it again; the result is let go. */
export function backToInk(section: Section): Section {
  return { ...section, status: { state: "ink" } };
}

// ---------------------------------------------------------------- rasterising

/** The few 2D-canvas calls rasterising needs; a fake in tests, OffscreenCanvas or canvas in the page. */
export interface Surface2D {
  fillStyle: string;
  globalAlpha: number;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  /** Fills an SVG path string with the nonzero rule. */
  fillPath(d: string): void;
}

export interface RasterTarget {
  readonly context: Surface2D;
  png(): Promise<Uint8Array>;
}

export type MakeSurface = (width: number, height: number) => RasterTarget;

export interface RasteriseOptions {
  /** Pixels per canvas unit, before the cap. */
  readonly scale: number;
  /** A CSS colour, or null for a clear ground. */
  readonly background: string | null;
  /** Canvas units of room around the ink. Default 8. */
  readonly padding?: number;
  /** Longest side in pixels. Default 2048: enough for a model to read writing, small to send. */
  readonly maxSide?: number;
  /** Most pixels in all. Default 4 million. */
  readonly maxPixels?: number;
  /** Maps a stroke colour to the colour drawn, so dark-mode ink can be drawn dark on white. */
  readonly ink?: (color: string) => string;
  /**
   * The part of the page the picture shows, in canvas units: the whole of it, ink that crosses its
   * edge cut at the edge, whatever the strokes' own box is (a section kept as a picture shows
   * everything inside its marked box). Absent: the box around the strokes.
   */
  readonly area?: Rect;
}

export interface Raster {
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** The scale used, which the cap may have lowered. */
  readonly scale: number;
}

export class RasterError extends Error {
  override readonly name = "RasterError";
}

/** Draws the section's strokes, in order, to a PNG of at most the capped size. */
export async function rasterise(
  section: Section,
  strokeOf: (id: string) => Stroke | undefined,
  options: RasteriseOptions,
  make: MakeSurface,
): Promise<Raster> {
  const strokes = section.strokeIds.map(strokeOf).filter((s): s is Stroke => s !== undefined);
  const area = options.area;
  const hasArea = area !== undefined && area.maxX > area.minX && area.maxY > area.minY;
  if (strokes.length === 0 && !hasArea) throw new RasterError("the section holds no strokes");
  if (!(options.scale > 0) || !Number.isFinite(options.scale)) throw new RasterError("scale must be above 0");
  const pad = options.padding ?? 8;
  const maxSide = options.maxSide ?? 2048;
  const maxPixels = options.maxPixels ?? 4_000_000;
  let box: Rect | null = null;
  const paths = strokes.map((s) => {
    const p = strokePath(s);
    if (p.bounds) box = box ? { minX: Math.min(box.minX, p.bounds.minX), minY: Math.min(box.minY, p.bounds.minY), maxX: Math.max(box.maxX, p.bounds.maxX), maxY: Math.max(box.maxY, p.bounds.maxY) } : p.bounds;
    return { d: p.d, opacity: p.opacity, color: s.meta.color };
  });
  const b: Rect = grow(hasArea ? area : (box ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }), pad);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  let scale = options.scale;
  scale = Math.min(scale, maxSide / w, maxSide / h, Math.sqrt(maxPixels / (w * h)));
  const width = Math.max(1, Math.floor(w * scale));
  const height = Math.max(1, Math.floor(h * scale));
  const target = make(width, height);
  const ctx = target.context;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  if (options.background !== null) {
    ctx.globalAlpha = 1;
    ctx.fillStyle = options.background;
    ctx.fillRect(0, 0, width, height);
  }
  ctx.setTransform(scale, 0, 0, scale, -b.minX * scale, -b.minY * scale);
  for (const p of paths) {
    ctx.globalAlpha = p.opacity;
    ctx.fillStyle = options.ink ? options.ink(p.color) : p.color;
    ctx.fillPath(p.d);
  }
  ctx.globalAlpha = 1;
  return { png: await target.png(), width, height, scale };
}
