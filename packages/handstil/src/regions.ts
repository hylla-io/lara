/**
 * Parts of a glyph by name, and small shape edits on them, so an agent can turn a person's words
 * ("make the top curve a bit to the left") into a change: a region picks control points with a
 * smooth falloff, an operation moves them. Pure data in, data out.
 */
import { type Glyph, type GlyphPath, type GlyphPoint, HandError, type HandMetrics } from "./form.ts";

type Xy = { readonly x: number; readonly y: number };

export const REGION_NAMES = ["whole", "top", "bottom", "left", "right", "start", "end", "ascender", "descender", "bowl"] as const;
export type RegionName = (typeof REGION_NAMES)[number];

/** Which part of a glyph: a name, optionally one stroke, and for a bowl a point it lies nearest. */
export interface Region {
  readonly name: RegionName;
  /** Index of one stroke (path); start and end default to the first and last stroke. */
  readonly stroke?: number;
  /** For "bowl": the loop whose middle is nearest this point, in em; default the largest. */
  readonly near?: Xy;
}

export const SHAPE_OPERATIONS = ["shift", "bend", "terminal", "loop", "lean"] as const;
export type ShapeOperation = (typeof SHAPE_OPERATIONS)[number];

export const DIRECTIONS = ["left", "right", "up", "down"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export interface RegionSpec {
  readonly name: RegionName;
  readonly description: string;
}

/** Every region name with one plain line, for an agent. */
export const GLYPH_REGIONS: readonly RegionSpec[] = [
  { name: "whole", description: "The whole letter." },
  { name: "top", description: "The highest part of the letter, fading out downward over about two fifths of its height." },
  { name: "bottom", description: "The lowest part of the letter, fading out upward." },
  { name: "left", description: "The leftmost part of the letter, fading out to the right." },
  { name: "right", description: "The rightmost part of the letter, fading out to the left." },
  { name: "start", description: "Where the pen first touches down: the first stroke's opening third; give stroke to pick another stroke." },
  { name: "end", description: "Where the pen lifts: the last stroke's closing third; give stroke to pick another stroke." },
  { name: "ascender", description: "The part that rises above the x-height, as in b, d, h, k, l; absent on short letters." },
  { name: "descender", description: "The part below the baseline, as in g, j, p, q, y; absent on letters that sit on the line." },
  { name: "bowl", description: "A closed or nearly closed loop, as in a, b, d, e, o; give near (x, y in em) to pick the loop nearest that point." },
];

export interface OperationSpec {
  readonly name: ShapeOperation;
  readonly description: string;
  readonly unit: string;
  /** The amount one edit may carry, both ends included. */
  readonly amount: { readonly min: number; readonly max: number };
  /** Regions the operation accepts; absent means every region. */
  readonly regions?: readonly RegionName[];
  readonly needsDirection?: true;
}

/** Every shape operation with its range, as data an agent and a server can read. */
export const SHAPE_EDITS: readonly OperationSpec[] = [
  {
    name: "shift",
    description: "Move the region left, right, up or down (direction) by amount times the x-height; the move fades out at the region's edge.",
    unit: "x-heights",
    amount: { min: 0, max: 0.5 },
    needsDirection: true,
  },
  {
    name: "bend",
    description: "Bend the region's curve more (positive) or flatten it toward a straight line (negative); -1 is straight.",
    unit: "share of its bow",
    amount: { min: -1, max: 1 },
  },
  {
    name: "terminal",
    description: "Lengthen (positive) or shorten (negative) a stroke's start or end along its own direction, by amount times the x-height.",
    unit: "x-heights",
    amount: { min: -0.5, max: 0.5 },
    regions: ["start", "end"],
  },
  {
    name: "loop",
    description: "Open (positive) or close (negative) a bowl: its closing end moves away from or toward where the loop began, by amount times the x-height.",
    unit: "x-heights",
    amount: { min: -0.5, max: 0.5 },
    regions: ["bowl"],
  },
  {
    name: "lean",
    description: "Slant the region forward (positive) or back, in degrees; on the whole letter it slants this letter only.",
    unit: "degrees",
    amount: { min: -15, max: 15 },
  },
];

/** One shape edit on one variant of a glyph. */
export interface ShapeEditSpec {
  readonly region: Region;
  readonly operation: ShapeOperation;
  readonly amount: number;
  readonly direction?: Direction;
}

const smoothstep = (t: number): number => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

function arcs(path: readonly Xy[]): number[] {
  const out = [0];
  for (let i = 1; i < path.length; i++) out.push(out[i - 1]! + Math.hypot(path[i]!.x - path[i - 1]!.x, path[i]!.y - path[i - 1]!.y));
  return out;
}

/** A loop in one path: points first..last, with its middle and enclosed area. */
export interface Loop {
  readonly stroke: number;
  readonly first: number;
  readonly last: number;
  readonly centre: Xy;
  readonly area: number;
}

function areaOf(points: readonly Xy[]): number {
  let a = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

function crosses(a: Xy, b: Xy, c: Xy, d: Xy): boolean {
  const o = (p: Xy, q: Xy, r: Xy): number => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}

/** How near, in em, a path's end must come back to an earlier point to count as closing a loop. */
const CLOSE = 0.12;

/** Where a path closes on itself or crosses itself around some area, largest first. */
export function findLoops(glyph: Glyph): Loop[] {
  const found: Loop[] = [];
  glyph.paths.forEach((path, stroke) => {
    const n = path.length;
    const len = arcs(path);
    const candidates: Loop[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 3; j < n; j++) {
        const close = Math.hypot(path[i]!.x - path[j]!.x, path[i]!.y - path[j]!.y) < CLOSE;
        const cross = j + 1 < n && i + 1 < j && crosses(path[i]!, path[i + 1]!, path[j]!, path[j + 1]!);
        if (!close && !cross) continue;
        const first = cross ? i + 1 : i;
        const pts = path.slice(first, j + 1);
        const area = areaOf(pts);
        if (area < 0.006 || len[j]! - len[first]! < 0.25) continue;
        const centre = { x: pts.reduce((s, q) => s + q.x, 0) / pts.length, y: pts.reduce((s, q) => s + q.y, 0) / pts.length };
        candidates.push({ stroke, first, last: j, centre, area });
      }
    }
    // Keep the largest loops that do not overlap one another.
    candidates.sort((a, b) => b.area - a.area || a.first - b.first);
    const kept: Loop[] = [];
    for (const c of candidates) if (!kept.some((k) => c.first <= k.last && k.first <= c.last)) kept.push(c);
    found.push(...kept);
  });
  return found.sort((a, b) => b.area - a.area || a.stroke - b.stroke || a.first - b.first);
}

function regionError(region: Region, problem: string): HandError {
  return new HandError({ path: `region.${String(region.name).slice(0, 32)}`, problem });
}

/**
 * How strongly each point of the glyph belongs to the region, 0..1 with a smooth falloff, path
 * by path. Throws HandError when the glyph has no such part.
 */
export function regionWeights(glyph: Glyph, region: Region, metrics: HandMetrics): number[][] {
  if (!REGION_NAMES.includes(region.name)) throw new HandError({ path: "region", problem: `no region named "${String(region.name).slice(0, 32)}"` });
  const paths = glyph.paths;
  if (region.stroke !== undefined && !(Number.isInteger(region.stroke) && region.stroke >= 0 && region.stroke < paths.length)) {
    throw regionError(region, `stroke must be a whole number from 0 to ${paths.length - 1}`);
  }
  const only = (i: number): boolean => region.stroke === undefined || region.stroke === i;
  const zero = (): number[][] => paths.map((p) => p.map(() => 0));
  const pts = paths.flatMap((p, i) => (only(i) ? p : []));
  const xs = pts.map((q) => q.x);
  const ys = pts.map((q) => q.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const h = Math.max(maxY - minY, 1e-6);
  const w = Math.max(maxX - minX, 1e-6);
  const by = (f: (q: GlyphPoint) => number): number[][] => paths.map((p, i) => p.map((q) => (only(i) ? f(q) : 0)));
  switch (region.name) {
    case "whole":
      return by(() => 1);
    case "top":
      return by((q) => smoothstep(1 - (q.y - minY) / (0.4 * h)));
    case "bottom":
      return by((q) => smoothstep(1 - (maxY - q.y) / (0.4 * h)));
    case "left":
      return by((q) => smoothstep(1 - (q.x - minX) / (0.4 * w)));
    case "right":
      return by((q) => smoothstep(1 - (maxX - q.x) / (0.4 * w)));
    case "start":
    case "end": {
      const at = region.stroke ?? (region.name === "start" ? 0 : paths.length - 1);
      const out = zero();
      const path = paths[at]!;
      const len = arcs(path);
      const total = len[len.length - 1]!;
      const reach = Math.max(total / 3, 1e-6);
      out[at] = path.map((_, j) => smoothstep(1 - (region.name === "start" ? len[j]! : total - len[j]!) / reach));
      return out;
    }
    case "ascender": {
      const line = -metrics.xHeight;
      if (!(minY < line - 0.08)) throw regionError(region, "this letter does not rise above the x-height");
      return by((q) => smoothstep((line - q.y) / 0.15));
    }
    case "descender": {
      if (!(maxY > 0.08)) throw regionError(region, "this letter does not reach below the baseline");
      return by((q) => smoothstep(q.y / 0.12));
    }
    case "bowl": {
      const loops = findLoops(glyph).filter((l) => only(l.stroke));
      if (loops.length === 0) throw regionError(region, "this letter has no closed or nearly closed loop");
      const near = region.near;
      if (near !== undefined && !(Number.isFinite(near.x) && Number.isFinite(near.y))) throw regionError(region, "near must hold finite x and y");
      const loop = near === undefined ? loops[0]! : [...loops].sort((a, b) => Math.hypot(a.centre.x - near.x, a.centre.y - near.y) - Math.hypot(b.centre.x - near.x, b.centre.y - near.y))[0]!;
      const out = zero();
      const path = paths[loop.stroke]!;
      const len = arcs(path);
      // The loop itself fully, its neighbours fading over a tenth of an em of stroke.
      out[loop.stroke] = path.map((_, j) => {
        if (j >= loop.first && j <= loop.last) return 1;
        const d = j < loop.first ? len[loop.first]! - len[j]! : len[j]! - len[loop.last]!;
        return smoothstep(1 - d / 0.1);
      });
      return out;
    }
  }
}

const VECTORS: Readonly<Record<Direction, Xy>> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

function unit(x: number, y: number): Xy {
  const l = Math.hypot(x, y);
  return l === 0 ? { x: 0, y: 0 } : { x: x / l, y: y / l };
}

/** Throws HandError unless the edit names a known operation with a direction and amount it allows. */
export function checkShapeEdit(edit: ShapeEditSpec): OperationSpec {
  const spec = SHAPE_EDITS.find((s) => s.name === edit.operation);
  if (!spec) throw new HandError({ path: "operation", problem: `no shape operation named "${String(edit.operation).slice(0, 32)}"` });
  if (typeof edit.region !== "object" || edit.region === null) throw new HandError({ path: "region", problem: "needs a region with a name" });
  if (typeof edit.amount !== "number" || !Number.isFinite(edit.amount) || edit.amount < spec.amount.min || edit.amount > spec.amount.max) {
    throw new HandError({ path: spec.name, problem: `amount must be from ${spec.amount.min} to ${spec.amount.max} (${spec.unit})` });
  }
  if (spec.regions && !spec.regions.includes(edit.region.name)) {
    throw new HandError({ path: spec.name, problem: `works only on ${spec.regions.join(" or ")}` });
  }
  if (spec.needsDirection && !DIRECTIONS.includes(edit.direction as Direction)) {
    throw new HandError({ path: spec.name, problem: `needs a direction: ${DIRECTIONS.join(", ")}` });
  }
  if (!spec.needsDirection && edit.direction !== undefined) throw new HandError({ path: spec.name, problem: "takes no direction" });
  return spec;
}

/**
 * One variant edited. Each point moves by its region weight times the operation's step; the
 * entry and exit follow the first and last points when they sat there. Coordinates are kept to
 * four decimals, as fitted glyphs are.
 */
export function editGlyph(glyph: Glyph, edit: ShapeEditSpec, metrics: HandMetrics): Glyph {
  checkShapeEdit(edit);
  const weights = regionWeights(glyph, edit.region, metrics);
  const xh = metrics.xHeight;
  const a = edit.amount;
  const moves: (readonly Xy[])[] = glyph.paths.map((path, i) => {
    const w = weights[i]!;
    switch (edit.operation) {
      case "shift": {
        const v = VECTORS[edit.direction!];
        return path.map((_, j) => ({ x: v.x * a * xh * w[j]!, y: v.y * a * xh * w[j]! }));
      }
      case "lean": {
        const t = Math.tan((a * Math.PI) / 180);
        // Leans about the region's lowest weighted point, so a part stays attached at its foot.
        let foot = -Infinity;
        path.forEach((q, j) => {
          if (w[j]! > 0) foot = Math.max(foot, q.y);
        });
        return path.map((q, j) => ({ x: -(q.y - foot) * t * w[j]!, y: 0 }));
      }
      case "bend": {
        const inside = path.map((_, j) => j).filter((j) => w[j]! > 0);
        if (inside.length < 3) return path.map(() => ({ x: 0, y: 0 }));
        const f = inside[0]!;
        const l = inside[inside.length - 1]!;
        const p0 = path[f]!;
        const p1 = path[l]!;
        const len = arcs(path);
        const span = Math.max(len[l]! - len[f]!, 1e-9);
        const closed = Math.hypot(p1.x - p0.x, p1.y - p0.y) < CLOSE;
        const cx = inside.reduce((s, j) => s + path[j]!.x, 0) / inside.length;
        const cy = inside.reduce((s, j) => s + path[j]!.y, 0) / inside.length;
        return path.map((q, j) => {
          if (w[j] === 0 || j < f || j > l) return { x: 0, y: 0 };
          // A closed part bends about its middle; an open one about the chord between its ends.
          const t = (len[j]! - len[f]!) / span;
          const bx = closed ? cx : p0.x + (p1.x - p0.x) * t;
          const by = closed ? cy : p0.y + (p1.y - p0.y) * t;
          return { x: a * w[j]! * (q.x - bx), y: a * w[j]! * (q.y - by) };
        });
      }
      case "terminal": {
        if (!w.some((v) => v > 0) || path.length < 2) return path.map(() => ({ x: 0, y: 0 }));
        const start = edit.region.name === "start";
        const tip = start ? path[0]! : path[path.length - 1]!;
        const back = start ? path[Math.min(path.length - 1, 2)]! : path[Math.max(0, path.length - 3)]!;
        const d = unit(tip.x - back.x, tip.y - back.y);
        return path.map((_, j) => ({ x: d.x * a * xh * w[j]!, y: d.y * a * xh * w[j]! }));
      }
      case "loop": {
        const loop = loopOf(glyph, edit.region, i);
        if (!loop) return path.map(() => ({ x: 0, y: 0 }));
        const begin = path[loop.first]!;
        const close = path[loop.last]!;
        let d = unit(close.x - begin.x, close.y - begin.y);
        // A loop closed exactly opens by drawing its end back along the stroke.
        if (d.x === 0 && d.y === 0) {
          const before = path[Math.max(loop.first, loop.last - 1)]!;
          d = unit(before.x - close.x, before.y - close.y);
        }
        const len = arcs(path);
        const reach = Math.max(0.35 * (len[loop.last]! - len[loop.first]!), 1e-6);
        return path.map((_, j) => {
          if (j < loop.first) return { x: 0, y: 0 };
          const u = j > loop.last ? 1 : smoothstep(1 - (len[loop.last]! - len[j]!) / reach);
          return { x: d.x * a * xh * u, y: d.y * a * xh * u };
        });
      }
    }
  });
  const paths: GlyphPath[] = glyph.paths.map((path, i) =>
    path.map((q, j) => {
      const m = moves[i]![j]!;
      return m.x === 0 && m.y === 0 ? q : { ...q, x: round(q.x + m.x), y: round(q.y + m.y) };
    }),
  );
  const firstOld = glyph.paths[0]?.[0];
  const lastPathOld = glyph.paths[glyph.paths.length - 1];
  const lastOld = lastPathOld?.[lastPathOld.length - 1];
  const first = paths[0]?.[0];
  const lastPath = paths[paths.length - 1];
  const last = lastPath?.[lastPath.length - 1];
  const same = (p: Xy | undefined, q: Xy | undefined): boolean => p !== undefined && q !== undefined && Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9;
  return {
    ...glyph,
    paths,
    ...(glyph.entry && same(glyph.entry, firstOld) && first ? { entry: { x: first.x, y: first.y } } : {}),
    ...(glyph.exit && same(glyph.exit, lastOld) && last ? { exit: { x: last.x, y: last.y } } : {}),
  };
}

/** The loop a bowl region resolves to, if it lies in path `stroke`. */
function loopOf(glyph: Glyph, region: Region, stroke: number): Loop | undefined {
  const loops = findLoops(glyph).filter((l) => region.stroke === undefined || l.stroke === region.stroke);
  const near = region.near;
  const loop = near === undefined ? loops[0] : [...loops].sort((a, b) => Math.hypot(a.centre.x - near.x, a.centre.y - near.y) - Math.hypot(b.centre.x - near.x, b.centre.y - near.y))[0];
  return loop && loop.stroke === stroke ? loop : undefined;
}

/** One named part of a glyph and where it lies, so an agent can point at it. */
export interface GlyphPart {
  readonly name: RegionName;
  readonly stroke?: number;
  /** The weighted middle of the part, in em. */
  readonly at: Xy;
}

const r3 = (v: number): number => Math.round(v * 1000) / 1000 + 0;

/** The parts a region may name on this glyph: the whole, its sides, each stroke's start and end when it has several, any ascender or descender, and each loop. */
export function glyphParts(glyph: Glyph, metrics: HandMetrics): GlyphPart[] {
  const out: GlyphPart[] = [];
  const add = (region: Region): void => {
    let w: number[][];
    try {
      w = regionWeights(glyph, region, metrics);
    } catch (e) {
      if (e instanceof HandError) return;
      throw e;
    }
    let sx = 0;
    let sy = 0;
    let sw = 0;
    glyph.paths.forEach((p, i) => p.forEach((q, j) => {
      const v = w[i]![j]!;
      sx += v * q.x;
      sy += v * q.y;
      sw += v;
    }));
    if (sw === 0) return;
    out.push({ name: region.name, ...(region.stroke !== undefined ? { stroke: region.stroke } : {}), at: { x: r3(sx / sw), y: r3(sy / sw) } });
  };
  if (glyph.paths.length === 0) return out;
  for (const name of ["whole", "top", "bottom", "left", "right", "ascender", "descender"] as const) add({ name });
  if (glyph.paths.length === 1) {
    add({ name: "start" });
    add({ name: "end" });
  } else glyph.paths.forEach((_, stroke) => {
    add({ name: "start", stroke });
    add({ name: "end", stroke });
  });
  for (const loop of findLoops(glyph)) out.push({ name: "bowl", stroke: loop.stroke, at: { x: r3(loop.centre.x), y: r3(loop.centre.y) } });
  return out;
}
