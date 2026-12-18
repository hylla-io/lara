import { expect, test } from "bun:test";
import { axes, drawFraction, graph, markAlong, plot, pointAlong, tickLabel, ticks } from "./graph.ts";
import { paper } from "./palette.ts";
import { createPen } from "./pen.ts";
import type { Shape } from "./shapes.ts";
import { mapper } from "./vec.ts";

const pen = () => createPen({ map: mapper({ origin: [100, 100], scale: 10 }), palette: paper });
const byKey = (s: readonly Shape[], k: string) => s.find((x) => x.key === k);

test("graph samples evenly over the domain, ends included", () => {
  const c = graph((x) => 2 * x, { domain: [0, 3], samples: 4 });
  expect(c.runs).toEqual([[[0, 0], [1, 2], [2, 4], [3, 6]]]);
  expect(c.length).toBeCloseTo(3 * Math.sqrt(5), 9);
  expect(graph((x) => x, { domain: [0, 1] }).runs[0]?.length).toBe(200);
  expect(graph((x) => x, { domain: [0, 1], samples: 1 }).runs[0]).toEqual([[0, 0], [1, 1]]);
});

test("a non-finite or out-of-range value breaks the curve into runs", () => {
  const c = graph((x) => 1 / x, { domain: [-2, 2], samples: 5 });
  expect(c.runs).toEqual([[[-2, -0.5], [-1, -1]], [[1, 1], [2, 0.5]]]);
  const clipped = graph((x) => x * x, { domain: [-3, 3], samples: 7, range: [0, 4] });
  expect(clipped.runs).toEqual([[[-2, 4], [-1, 1], [0, 0], [1, 1], [2, 4]]]);
  expect(graph(() => Number.NaN, { domain: [0, 1] })).toEqual({ runs: [], length: 0 });
});

test("drawFraction draws the curve on by length, across its gaps", () => {
  const c = graph((x) => (x === 0 ? Number.NaN : 0), { domain: [-2, 2], samples: 5 });
  expect(drawFraction(c, 0)).toEqual([]);
  expect(drawFraction(c, 0.25)).toEqual([[[-2, 0], [-1.5, 0]]]);
  expect(drawFraction(c, 0.75)).toEqual([[[-2, 0], [-1, 0]], [[1, 0], [1.5, 0]]]);
  expect(drawFraction(c, 1)).toEqual(c.runs.map((r) => [...r]));
});

test("pointAlong finds the point by length, with its direction", () => {
  const c = graph((x) => x, { domain: [0, 2], samples: 3 });
  const mid = pointAlong(c, 0.5);
  expect(mid?.at[0]).toBeCloseTo(1, 9);
  expect(mid?.tangent[0]).toBeCloseTo(Math.SQRT1_2, 9);
  expect(pointAlong(c, 0)?.at).toEqual([0, 0]);
  expect(pointAlong(c, 2)?.at).toEqual([2, 2]);
  expect(pointAlong(c, Number.NaN)?.at).toEqual([0, 0]);
  expect(pointAlong({ runs: [], length: 0 }, 0.5)).toBeNull();
});

test("ticks fall on multiples of the step, and labels read cleanly", () => {
  expect(ticks(-1.2, 2, 0.5)).toEqual([-1, -0.5, 0, 0.5, 1, 1.5, 2]);
  expect(ticks(0.1, 0.35, 0.1)).toEqual([0.1, 0.2, 0.3]);
  expect(ticks(0, 1, 0)).toEqual([]);
  expect(ticks(2, 1, 1)).toEqual([]);
  expect(ticks(0, 1e9, 1)).toEqual([]);
  expect([tickLabel(-2), tickLabel(0.30000000000000004), tickLabel(3)]).toEqual(["−2", "0.3", "3"]);
});

test("axes draw both lines, a tick per step and labels, leaving out 0 where they cross", () => {
  const p = pen();
  axes(p, { x: [-2, 2], y: [-1, 1], xName: "x", yName: "y" });
  const s = p.shapes();
  expect(byKey(s, "axes.x")).toMatchObject({ from: [80, 100], to: [120, 100] });
  expect(byKey(s, "axes.y")).toMatchObject({ from: [100, 110], to: [100, 90] });
  const xt = s.filter((x) => x.key.startsWith("axes.xt")).length;
  expect(xt).toBe(5);
  const labels = s.flatMap((x) => (x.kind === "text" ? [x.text] : []));
  expect(labels).toEqual(["−2", "−1", "1", "2", "−1", "1", "x", "y"]);
  // A tick is 8 px long whatever the scale.
  const t = byKey(s, "axes.xt1");
  expect(t?.kind === "line" ? Math.abs(t.to[1] - t.from[1]) : 0).toBeCloseTo(8, 9);
});

test("axes drawn part way show only the ticks the line has reached, with stable keys", () => {
  const p = pen();
  axes(p, { x: [0, 4], y: [0, 4], fraction: 0.5, labels: false });
  const keys = p.shapes().map((x) => x.key);
  expect(keys).toContain("axes.xt2");
  expect(keys).not.toContain("axes.xt3");
  expect(byKey(p.shapes(), "axes.x")).toMatchObject({ fraction: 0.5 });
});

test("plot gives each run its own key, so a frame updates in place", () => {
  const c = graph((x) => (x === 0 ? Number.NaN : x), { domain: [-2, 2], samples: 5 });
  const at = (f: number) => {
    const p = pen();
    plot(p, c, { fraction: f, key: "f", color: "#123456" });
    return p.shapes();
  };
  expect(at(0.25).map((s) => s.key)).toEqual(["f.0"]);
  expect(at(1).map((s) => s.key)).toEqual(["f.0", "f.1"]);
  expect(at(1)[1]).toMatchObject({ kind: "path", color: "#123456", points: [[110, 90], [120, 80]] });
});

test("a traveller marks the point along the curve and labels it", () => {
  const c = graph((x) => x, { domain: [0, 2], samples: 3 });
  const p = pen();
  const here = markAlong(p, c, 0.5, { label: (at) => "(" + at[0].toFixed(0) + ", " + at[1].toFixed(0) + ")" });
  expect(here?.at[0]).toBeCloseTo(1, 9);
  const dot = byKey(p.shapes(), "traveller.dot");
  expect(dot?.kind === "dot" ? dot.at.map((v) => Math.round(v)) : null).toEqual([110, 90]);
  expect(dot?.kind === "dot" ? dot.color : null).toBe(paper.accent);
  expect(byKey(p.shapes(), "traveller.label")).toMatchObject({ text: "(1, 1)" });
  const none = pen();
  expect(markAlong(none, { runs: [], length: 0 }, 0.5, { label: "x" })).toBeNull();
  expect(none.shapes()).toEqual([]);
});
