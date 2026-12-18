import { expect, test } from "bun:test";
import { centroid, dist, inverseMapper, lerp, mapper, mid, polar, wrapAngle } from "./vec.ts";

test("lerp, mid, dist and centroid", () => {
  expect(lerp([0, 0], [4, 2], 0.25)).toEqual([1, 0.5]);
  expect(mid([0, 0], [6, 0])).toEqual([3, 0]);
  expect(dist([0, 0], [3, 4])).toBe(5);
  expect(centroid([[0, 0], [6, 0], [3, 3]])).toEqual([3, 1]);
  expect(centroid([])).toEqual([0, 0]);
});

test("the mapper flips y and its inverse undoes it", () => {
  const view = { origin: [70, 470] as const, scale: 75 };
  const m = mapper(view);
  expect(m([0, 0])).toEqual([70, 470]);
  expect(m([1, 2])).toEqual([145, 320]);
  const back = inverseMapper(view)(m([1.5, -0.25]));
  expect(back[0]).toBeCloseTo(1.5, 12);
  expect(back[1]).toBeCloseTo(-0.25, 12);
});

test("polar and wrapAngle", () => {
  const p = polar([1, 1], 2, Math.PI / 2);
  expect(p[0]).toBeCloseTo(1, 12);
  expect(p[1]).toBeCloseTo(3, 12);
  const cases: Array<[number, number]> = [
    [0, 0],
    [Math.PI, Math.PI],
    [-Math.PI, Math.PI],
    [3 * Math.PI, Math.PI],
    [1.5 * Math.PI, -0.5 * Math.PI],
    [-1.5 * Math.PI, 0.5 * Math.PI],
  ];
  for (const [a, want] of cases) {
    const got = wrapAngle(a);
    expect(Math.abs(got - want) < 1e-9 ? "ok" : "wrapAngle(" + a + ") = " + got).toBe("ok");
  }
});
