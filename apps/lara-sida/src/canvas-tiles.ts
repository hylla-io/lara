/**
 * The parts of the paper to draw again, as a small set of tiles in canvas units. A stroke rubbed
 * out, put back or moved marks the tiles its box touches; the next frame draws only those tiles
 * again, from the Board's tile index, instead of the whole paper. Plain data, tested as such.
 */
import type { Rect } from "lara-yta";

/** The side of one tile, in canvas units. */
export const TILE = 256;

/** More dirty tiles than this and the whole paper is drawn again: it is cheaper than many clips. */
export const MAX_TILES = 48;

export class DirtyTiles {
  readonly #tiles = new Set<string>();
  #all = false;

  /** Marks every tile a box touches; a box that is not finite marks the whole paper. */
  add(r: Rect): void {
    if (this.#all) return;
    if (![r.minX, r.minY, r.maxX, r.maxY].every(Number.isFinite)) {
      this.#all = true;
      return;
    }
    const x0 = Math.floor(r.minX / TILE);
    const y0 = Math.floor(r.minY / TILE);
    const x1 = Math.floor(r.maxX / TILE);
    const y1 = Math.floor(r.maxY / TILE);
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_TILES) {
      this.#all = true;
      return;
    }
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.#tiles.add(x + "," + y);
    if (this.#tiles.size > MAX_TILES) this.#all = true;
  }

  /** The whole paper must be drawn again. */
  all(): void {
    this.#all = true;
  }

  get empty(): boolean {
    return !this.#all && this.#tiles.size === 0;
  }

  /** The tiles to draw, cleared; "all" when the whole paper must be drawn. */
  take(): Rect[] | "all" {
    const all = this.#all;
    const out = all ? "all" : [...this.#tiles].map((k): Rect => {
      const [x, y] = k.split(",").map(Number) as [number, number];
      return { minX: x * TILE, minY: y * TILE, maxX: (x + 1) * TILE, maxY: (y + 1) * TILE };
    });
    this.#all = false;
    this.#tiles.clear();
    return out;
  }
}
