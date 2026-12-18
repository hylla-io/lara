import { describe, expect, test } from "bun:test";
import { render } from "../scene.ts";
import { mapper } from "../vec.ts";
import { deltaFor } from "./calculus.ts";
import { badString, checked, ExplainError, issuesOf, S } from "./check.ts";
import { groupOf } from "./group.ts";
import { clipLine, clipSegment, fitView, fmt, niceStep, plane, sampleRuns } from "./kit.ts";
import { eigen2 } from "./linear.ts";
import { intervalTex } from "./line.ts";
import { solve } from "./ode.ts";
import { sequence } from "./sequence.ts";
import { makeUnitCircle } from "./trig.ts";
import { makeVectors } from "./linear.ts";

test("strings with control characters or a doubled backslash are refused; one backslash is fine", () => {
  expect(badString("\\frac{1}{2}")).toBeNull();
  expect(badString("\\\\frac")).toContain("doubled backslash");
  expect(badString("a" + String.fromCharCode(0) + "b")).toContain("control");
  expect(badString("a" + String.fromCharCode(0x2028))).toContain("control");
  expect(badString("tab\tin")).toContain("control");
});

test("schemas report every issue at its path", () => {
  const schema = S.obj({ a: S.int(0, 3), b: S.list(S.str(4), 2), c: S.maybeNull(S.num()) }, ["c"]);
  expect(issuesOf(schema, { a: 1.5, b: ["ok", "toolong"], d: 1 }, "data").map((i) => i.path)).toEqual(["data.d", "data.a", "data.b[1]"]);
  expect(issuesOf(schema, { a: 1, b: [], c: null }, "data")).toEqual([]);
  expect(() => checked(schema, { b: [] })).toThrow(ExplainError);
  expect(issuesOf(S.num(), Number.NaN, "x")[0]?.message).toContain("finite");
});

test("numbers and ticks read well", () => {
  expect([fmt(1.23456), fmt(-0.0001), fmt(2), fmt(Number.NaN)]).toEqual(["1.23", "0", "2", "?"]);
  expect([niceStep(8), niceStep(1), niceStep(100)]).toEqual([1, 0.1, 10]);
});

test("views and planes fit their ranges into the box", () => {
  const v = fitView([-2, 2], [-1, 1], { left: 0, top: 0, width: 400, height: 200 });
  const m = mapper(v);
  expect(m([-2, 1])).toEqual([0, 0]);
  expect(m([2, -1])).toEqual([400, 200]);
  const g = plane([0, 1], [0, 10], { left: 0, top: 0, width: 400, height: 400 });
  expect(g.sy).toBeCloseTo(0.1, 9);
  expect(g.to(1, 10)[1]).toBeCloseTo(1, 9);
  // A stretch is never more than fifty times either way.
  expect(plane([0, 1], [0, 1000], { left: 0, top: 0, width: 400, height: 400 }).sy).toBe(1 / 50);
});

test("lines are clipped to the box", () => {
  expect(clipLine([0, 0], [1, 1], [-1, 1], [-2, 2])).toEqual([[-1, -1], [1, 1]]);
  expect(clipLine([5, 5], [1, 0], [-1, 1], [-1, 1])).toBeNull();
  expect(clipSegment([0, 0], [4, 0], [-1, 1], [-1, 1])).toEqual([[0, 0], [1, 0]]);
});

test("eigenvectors of a 2x2 matrix: real, repeated, complex, scalar", () => {
  const e = eigen2([[2, 1], [1, 2]]);
  expect(e.map((x) => x.value)).toEqual([3, 1]);
  for (const { value, vector } of e) {
    const Av = [2 * vector[0] + vector[1], vector[0] + 2 * vector[1]];
    expect(Av[0]).toBeCloseTo(value * vector[0], 9);
    expect(Av[1]).toBeCloseTo(value * vector[1], 9);
  }
  expect(eigen2([[1, 1], [0, 1]]).map((x) => x.value)).toEqual([1]);
  expect(eigen2([[0, -1], [1, 0]])).toEqual([]);
  expect(eigen2([[2, 0], [0, 2]])).toEqual([]);
});

test("delta for epsilon keeps the function inside the band", () => {
  const f = (x: number): number => 2 * x;
  const d = deltaFor(f, 1, 2, 0.5, 1);
  expect(d).not.toBeNull();
  expect(Math.abs(f(1 + (d ?? 0)) - 2)).toBeLessThan(0.5);
  expect(deltaFor(f, 1, 7, 0.5, 1)).toBeNull();
});

test("named groups are groups, and a table that is not one is refused", () => {
  expect(groupOf({ group: "dihedral", n: 4 }).elements).toEqual(["e", "r", "r^{2}", "r^{3}", "s", "rs", "r^{2}s", "r^{3}s"]);
  expect(groupOf({ group: "klein" }).identity).toBe(0);
  expect(groupOf({ group: "custom", elements: ["a", "e"], table: [[1, 0], [0, 1]] }).identity).toBe(1);
  expect(() => groupOf({ group: "custom", elements: ["e", "a", "b"], table: [[0, 1, 2], [1, 0, 0], [2, 0, 1]] })).toThrow(ExplainError);
  expect(() => groupOf({ group: "custom", elements: ["e", "a"] })).toThrow("needs elements and table");
});

test("a solution of y' = y through (0, 1) is e^x", () => {
  const pts = solve((_x, y) => y, [0, 1], [-1, 1], [-10, 10]);
  const last = pts[pts.length - 1] ?? [0, 0];
  expect(last[0]).toBeCloseTo(1, 6);
  expect(last[1]).toBeCloseTo(Math.E, 6);
  expect(pts[0]?.[1]).toBeCloseTo(1 / Math.E, 6);
});

test("interval notation", () => {
  expect(intervalTex({ from: 1, to: 3, right: "open" })).toBe("[1, 3)");
  expect(intervalTex({ from: null, to: 2 })).toBe("(-\\infty, 2]");
});

test("a sequence plays each part while its sentences are spoken, and fades between them", () => {
  const a = makeUnitCircle({}, { id: "one" });
  const b = makeVectors({ a: [1, 0], b: [0, 1] }, { id: "two" });
  const s = sequence([a, b]);
  expect(s.firsts).toEqual([0, a.slots.length, a.slots.length + b.slots.length]);
  const keys = (p: number, reducedMotion = false): string[] => render(s, p, { reducedMotion }).map((x) => x.key);
  expect(keys(0.2).every((k) => k.startsWith("s0:"))).toBe(true);
  expect(keys(1).every((k) => k.startsWith("s1:"))).toBe(true);
  // At the hand-over both parts show for a moment; with a cut, or under reduced motion, never.
  let both = false;
  for (let i = 0; i <= 1000; i += 1) {
    const k = keys(i / 1000);
    if (k.some((x) => x.startsWith("s0:")) && k.some((x) => x.startsWith("s1:"))) both = true;
    const r = keys(i / 1000, true);
    expect(r.some((x) => x.startsWith("s0:")) && r.some((x) => x.startsWith("s1:"))).toBe(false);
  }
  expect(both).toBe(true);
  const cut = sequence([a, b], { transitions: "cut" });
  for (let i = 0; i <= 1000; i += 1) {
    const k = render(cut, i / 1000).map((x) => x.key);
    expect(k.some((x) => x.startsWith("s0:")) && k.some((x) => x.startsWith("s1:"))).toBe(false);
  }
  expect(() => sequence([])).toThrow(ExplainError);
});

describe("plotted curves stay inside the axes", () => {
  const within = (runs: readonly (readonly (readonly [number, number])[])[], x: readonly [number, number], y: readonly [number, number]): boolean =>
    runs.every((r) => r.every((p) => p[0] >= x[0] - 1e-9 && p[0] <= x[1] + 1e-9 && p[1] >= y[0] - 1e-9 && p[1] <= y[1] + 1e-9));
  const straddles = (runs: readonly (readonly (readonly [number, number])[])[], at: number): boolean =>
    runs.some((r) => r.some((p) => p[0] < at) && r.some((p) => p[0] > at));

  test("tan is clipped and never drawn across its asymptotes", () => {
    const x = [-3, 3] as const;
    const y = [-4, 4] as const;
    const runs = sampleRuns(Math.tan, x, y);
    expect(within(runs, x, y)).toBe(true);
    expect(straddles(runs, Math.PI / 2)).toBe(false);
    expect(straddles(runs, -Math.PI / 2)).toBe(false);
    expect(runs.length).toBe(3);
  });

  test("tan with a wide y range still breaks at the asymptote", () => {
    const runs = sampleRuns(Math.tan, [-3, 3], [-100, 100], 60);
    expect(straddles(runs, Math.PI / 2)).toBe(false);
  });

  test("1/x is split at zero and clipped", () => {
    const x = [-2, 2] as const;
    const y = [-3, 3] as const;
    const runs = sampleRuns((t) => 1 / t, x, y);
    expect(within(runs, x, y)).toBe(true);
    expect(straddles(runs, 0)).toBe(false);
    expect(runs.length).toBe(2);
  });

  test("e^x ends on the top edge instead of leaving the frame", () => {
    const x = [-1, 5] as const;
    const y = [-1, 10] as const;
    const runs = sampleRuns(Math.exp, x, y);
    expect(runs.length).toBe(1);
    expect(within(runs, x, y)).toBe(true);
    const last = runs[0]![runs[0]!.length - 1]!;
    expect(last[1]).toBeCloseTo(10, 9);
  });

  test("a steep continuous curve is not cut", () => {
    expect(sampleRuns((t) => t * t * t, [-3, 3], [-30, 30], 12).length).toBe(1);
  });
});

test("format and bidirectional control characters are refused in every string", () => {
  for (const cp of [0x202e, 0x202a, 0x2066, 0x2067, 0x2068, 0x2069, 0x200b, 0x200c, 0x200d, 0x200e, 0x200f, 0xfeff]) {
    const s = "abc" + String.fromCodePoint(cp) + "def";
    expect(badString(s)).toContain("U+" + cp.toString(16).toUpperCase());
    expect(issuesOf(S.str(40), s, "data.label")).toEqual([{ path: "data.label", message: badString(s)! }]);
  }
  expect(badString("plain words, π and ∫")).toBeNull();
});
