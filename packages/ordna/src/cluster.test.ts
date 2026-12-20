import { describe, expect, test } from "bun:test";
import { cluster, groupId, inkGroups, joinGap } from "./cluster.ts";
import { letterPoints, linePoints, page, region, stroke } from "./test-fixture.ts";

/** A word: n letters, each 20 high, 4 apart. */
const word = (prefix: string, x: number, y: number, n: number) => Array.from({ length: n }, (_, i) => stroke(prefix + i, letterPoints(x + i * 24, y, 20, i + 1)));

describe("clustering loose ink", () => {
  test("letters of a word join; two words far apart stay two groups", () => {
    const groups = cluster([...word("a", 0, 0, 4), ...word("b", 400, 0, 3)]);
    expect(groups.map((g) => g.strokeIds.length)).toEqual([4, 3]);
    expect(groups[0]!.strokeIds).toEqual(["a0", "a1", "a2", "a3"]);
  });

  test("two lines of writing a line apart are two groups; written close they are one", () => {
    expect(cluster([...word("a", 0, 0, 3), ...word("b", 0, 120, 3)]).length).toBe(2);
    expect(cluster([...word("a", 0, 0, 3), ...word("b", 0, 30, 3)]).length).toBe(1);
  });

  test("a chain joins end to end (single linkage)", () => {
    const chain = Array.from({ length: 6 }, (_, i) => stroke("c" + i, linePoints([i * 30, 0], [i * 30 + 25, 0], 5)));
    expect(cluster(chain).length).toBe(1);
  });

  test("the gap grows with the writing and stays inside its floor and ceiling", () => {
    expect(joinGap([{ x: 0, y: 0, w: 20, h: 20 }])).toBe(16);
    expect(joinGap([{ x: 0, y: 0, w: 1, h: 1 }])).toBe(6);
    expect(joinGap([{ x: 0, y: 0, w: 500, h: 500 }])).toBe(60);
    expect(joinGap([{ x: 0, y: 0, w: 20, h: 20 }], { factor: 2 })).toBe(40);
  });

  test("ids come from the strokes: the same ink in any order gives the same ids", () => {
    const ink = [...word("a", 0, 0, 3), ...word("b", 500, 0, 2)];
    const one = cluster(ink).map((g) => g.id);
    const two = cluster([...ink].reverse()).map((g) => g.id);
    expect(two).toEqual(one);
    expect(one[0]).toBe(groupId(["a2", "a0", "a1"]));
    expect(one[0]).toMatch(/^g[0-9a-z]+$/);
  });

  test("strokes a section holds are not loose; a group a neat layer covers names it", () => {
    const ink = [...word("a", 0, 0, 2), ...word("b", 500, 0, 2)];
    const view = page({
      strokes: ink,
      regions: [region("r1", { x: 0, y: 0, w: 60, h: 30 }, ["a0", "a1"])],
      neat: [{ id: "n1", rect: { x: 500, y: 0, w: 50, h: 30 }, cover: { strokeIds: ["b0", "b1"] }, shapes: [], labels: [], show: "neat", by: "rule" }],
    });
    const groups = inkGroups(view);
    expect(groups.map((g) => g.strokeIds)).toEqual([["b0", "b1"]]);
    expect(groups[0]!.neat).toBe("n1");
  });

  test("a stroke with no points is left out; none gives none", () => {
    expect(cluster([stroke("e", [])])).toEqual([]);
    expect(cluster([])).toEqual([]);
  });

  test("a thousand strokes cluster quickly (the x sweep)", () => {
    const many = Array.from({ length: 1000 }, (_, i) => stroke("m" + i, letterPoints((i % 50) * 24, Math.floor(i / 50) * 100, 20, i)));
    const t0 = performance.now();
    const groups = cluster(many);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(groups.length).toBe(20);
  });
});
