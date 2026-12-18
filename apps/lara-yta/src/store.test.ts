import { describe, expect, test } from "bun:test";
import { moveStroke, StrokeStore, TileIndex } from "./store.ts";
import { line, strokeOf } from "./test-support.ts";

describe("tile index", () => {
  test("a query reads only overlapping boxes", () => {
    const t = new TileIndex(100);
    t.insert("a", { minX: 0, minY: 0, maxX: 10, maxY: 10 });
    t.insert("b", { minX: 1000, minY: 1000, maxX: 1010, maxY: 1010 });
    t.insert("c", { minX: 50, minY: 50, maxX: 250, maxY: 60 });
    expect([...t.query({ minX: 0, minY: 0, maxX: 60, maxY: 60 })].sort()).toEqual(["a", "c"]);
    expect([...t.query({ minX: 990, minY: 990, maxX: 2000, maxY: 2000 })]).toEqual(["b"]);
    expect([...t.query({ minX: 120, minY: 0, maxX: 130, maxY: 40 })]).toEqual([]);
  });
  test("remove and re-insert clear the old tiles", () => {
    const t = new TileIndex(100);
    t.insert("a", { minX: 0, minY: 0, maxX: 250, maxY: 10 });
    expect(t.tileCount).toBe(3);
    t.insert("a", { minX: 500, minY: 500, maxX: 510, maxY: 510 });
    expect(t.tileCount).toBe(1);
    expect([...t.query({ minX: 0, minY: 0, maxX: 10, maxY: 10 })]).toEqual([]);
    t.remove("a");
    expect(t.tileCount).toBe(0);
  });
  test("a huge zoomed-out query still finds what is there", () => {
    const t = new TileIndex(10);
    t.insert("a", { minX: 0, minY: 0, maxX: 1, maxY: 1 });
    expect([...t.query({ minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 })]).toEqual(["a"]);
  });
  test("negative coordinates work", () => {
    const t = new TileIndex(100);
    t.insert("n", { minX: -150, minY: -150, maxX: -140, maxY: -140 });
    expect([...t.query({ minX: -160, minY: -160, maxX: -100, maxY: -100 })]).toEqual(["n"]);
  });
});

describe("stroke store", () => {
  test("inRect gives drawing order; hit finds strokes near a point", () => {
    const s = new StrokeStore(64);
    s.put(strokeOf("b", line([0, 0], [100, 0], 20)));
    s.put(strokeOf("a", line([0, 50], [100, 50], 20)));
    expect(s.inRect({ minX: 0, minY: -10, maxX: 100, maxY: 60 }).map((x) => x.meta.id)).toEqual(["b", "a"]);
    expect(s.hit({ x: 50, y: 2 }, 1)).toEqual(["b"]);
    expect(s.hit({ x: 50, y: 25 }, 1)).toEqual([]);
  });
  test("put with an order puts a stroke back beneath later ones", () => {
    const s = new StrokeStore();
    s.put(strokeOf("a", line([0, 0], [10, 0], 3)));
    s.put(strokeOf("b", line([0, 0], [10, 0], 3)));
    const at = s.orderOf("a")!;
    const a = s.delete("a")!;
    s.put(a, at);
    expect(s.all().map((x) => x.meta.id)).toEqual(["a", "b"]);
  });
  test("moving a stroke shifts every sample", () => {
    const m = moveStroke(strokeOf("a", [[1, 2], [3, 4]]), 10, -1);
    expect(m.samples.map((p) => [p.x, p.y])).toEqual([[11, 1], [13, 3]]);
  });
});
