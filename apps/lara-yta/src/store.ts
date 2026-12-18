/**
 * The strokes on the canvas, in a grid of square tiles so drawing and hit-testing look only at
 * the tiles on screen or under the eraser, however large the canvas grows.
 */
import type { Sample, Stroke } from "linje";
import { grow, overlaps, type Point, type Rect, rectOf, toSegment } from "./geom.ts";

/** Ink can spread past the pen's path: a pencil on its side shades about three widths. */
const INK_REACH = 3;

/** The box a stroke's ink can cover. */
export function strokeBox(stroke: Stroke): Rect {
  const box = rectOf(stroke.samples) ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return grow(box, stroke.meta.baseWidth * INK_REACH);
}

/** A tile grid: each key "i,j" holds the ids whose boxes touch that tile. */
export class TileIndex {
  readonly #tiles = new Map<string, Set<string>>();
  readonly #boxes = new Map<string, Rect>();

  constructor(readonly tileSize = 512) {
    if (!(tileSize > 0)) throw new RangeError("tileSize must be above 0");
  }

  #range(r: Rect): { i0: number; i1: number; j0: number; j1: number } {
    const s = this.tileSize;
    return { i0: Math.floor(r.minX / s), i1: Math.floor(r.maxX / s), j0: Math.floor(r.minY / s), j1: Math.floor(r.maxY / s) };
  }

  insert(id: string, box: Rect): void {
    this.remove(id);
    this.#boxes.set(id, box);
    const { i0, i1, j0, j1 } = this.#range(box);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = i + "," + j;
        let set = this.#tiles.get(key);
        if (!set) this.#tiles.set(key, (set = new Set()));
        set.add(id);
      }
    }
  }

  remove(id: string): void {
    const box = this.#boxes.get(id);
    if (!box) return;
    this.#boxes.delete(id);
    const { i0, i1, j0, j1 } = this.#range(box);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = i + "," + j;
        const set = this.#tiles.get(key);
        set?.delete(id);
        if (set && set.size === 0) this.#tiles.delete(key);
      }
    }
  }

  /** The ids whose boxes overlap the rectangle; only the tiles it covers are read. */
  query(r: Rect): Set<string> {
    const out = new Set<string>();
    const { i0, i1, j0, j1 } = this.#range(r);
    // A far-zoomed-out view could name millions of empty tiles; then walking the filled ones is cheaper.
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > this.#tiles.size * 4) {
      for (const [id, box] of this.#boxes) if (overlaps(box, r)) out.add(id);
      return out;
    }
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        for (const id of this.#tiles.get(i + "," + j) ?? []) if (overlaps(this.#boxes.get(id)!, r)) out.add(id);
      }
    }
    return out;
  }

  /** How many tiles hold anything; for tests and for a sense of spread. */
  get tileCount(): number {
    return this.#tiles.size;
  }
}

export function moveStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  const samples: Sample[] = stroke.samples.map((s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
  return { ...stroke, samples };
}

/** Strokes by id, with the tile index kept in step. Order of adding is drawing order. */
export class StrokeStore {
  readonly #strokes = new Map<string, Stroke>();
  readonly #order = new Map<string, number>();
  #next = 0;
  readonly index: TileIndex;

  constructor(tileSize?: number) {
    this.index = new TileIndex(tileSize);
  }

  get size(): number {
    return this.#strokes.size;
  }

  get(id: string): Stroke | undefined {
    return this.#strokes.get(id);
  }

  has(id: string): boolean {
    return this.#strokes.has(id);
  }

  /** Adds or replaces; a stroke given back by undo keeps its old place in the drawing order when `at` is given. */
  put(stroke: Stroke, at?: number): void {
    const id = stroke.meta.id;
    this.#strokes.set(id, stroke);
    if (at !== undefined) this.#order.set(id, at);
    else if (!this.#order.has(id)) this.#order.set(id, this.#next++);
    if (at !== undefined && at >= this.#next) this.#next = at + 1;
    this.index.insert(id, strokeBox(stroke));
  }

  orderOf(id: string): number | undefined {
    return this.#order.get(id);
  }

  delete(id: string): Stroke | undefined {
    const stroke = this.#strokes.get(id);
    if (!stroke) return undefined;
    this.#strokes.delete(id);
    this.#order.delete(id);
    this.index.remove(id);
    return stroke;
  }

  /** The strokes whose ink may show in the rectangle, in drawing order. */
  inRect(r: Rect): Stroke[] {
    const ids = [...this.index.query(r)];
    ids.sort((a, b) => this.#order.get(a)! - this.#order.get(b)!);
    return ids.map((id) => this.#strokes.get(id)!);
  }

  all(): Stroke[] {
    return [...this.#strokes.keys()].sort((a, b) => this.#order.get(a)! - this.#order.get(b)!).map((id) => this.#strokes.get(id)!);
  }

  /** The ids of strokes whose path passes within radius of the point (plus half the pen's width). */
  hit(point: Point, radius: number): string[] {
    const near = this.index.query({ minX: point.x - radius, minY: point.y - radius, maxX: point.x + radius, maxY: point.y + radius });
    const out: string[] = [];
    for (const id of near) {
      const s = this.#strokes.get(id)!;
      if (strokeNear(s, point, radius + s.meta.baseWidth / 2)) out.push(id);
    }
    return out;
  }
}

export function strokeNear(stroke: Stroke, p: Point, reach: number): boolean {
  const s = stroke.samples;
  if (s.length === 1) return Math.hypot(s[0]!.x - p.x, s[0]!.y - p.y) <= reach;
  for (let i = 1; i < s.length; i++) if (toSegment(p, s[i - 1]!, s[i]!).distance <= reach) return true;
  return false;
}
