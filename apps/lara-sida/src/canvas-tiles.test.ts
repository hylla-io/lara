import { expect, test } from "bun:test";
import { DirtyTiles, MAX_TILES, TILE } from "./canvas-tiles.ts";

test("a small change marks only the tiles its box touches", () => {
  const d = new DirtyTiles();
  expect(d.empty).toBe(true);
  d.add({ minX: 10, minY: 10, maxX: 20, maxY: 20 });
  d.add({ minX: 12, minY: 12, maxX: 30, maxY: 30 });
  d.add({ minX: TILE - 5, minY: 0, maxX: TILE + 5, maxY: 5 });
  const t = d.take();
  expect(t).toEqual([
    { minX: 0, minY: 0, maxX: TILE, maxY: TILE },
    { minX: TILE, minY: 0, maxX: 2 * TILE, maxY: TILE },
  ]);
  expect(d.empty).toBe(true);
});

test("a change too big for tiles, or not finite, draws the whole paper", () => {
  const d = new DirtyTiles();
  d.add({ minX: 0, minY: 0, maxX: TILE * (MAX_TILES + 2), maxY: 1 });
  expect(d.take()).toBe("all");
  d.add({ minX: 0, minY: 0, maxX: Number.POSITIVE_INFINITY, maxY: 1 });
  expect(d.take()).toBe("all");
  expect(d.take()).toEqual([]);
});

test("negative places fall in their own tiles", () => {
  const d = new DirtyTiles();
  d.add({ minX: -3, minY: -3, maxX: -1, maxY: -1 });
  expect(d.take()).toEqual([{ minX: -TILE, minY: -TILE, maxX: 0, maxY: 0 }]);
});
