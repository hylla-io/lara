import { describe, expect, test } from "bun:test";
import { apply } from "./apply.ts";
import { inkGroups } from "./cluster.ts";
import { projectView } from "./entries.ts";
import type { Pt } from "./geometry.ts";
import { boxPoints, ellipsePoints, letterPoints, linePoints, page, seeded, stroke } from "./test-fixture.ts";
import { recognise, simplify, tidyByRule, tidyStrokes } from "./tidy.ts";

const flat = (pts: readonly Pt[]) => pts.flatMap((p) => [p[0], p[1]]);

describe("lines", () => {
  const rows: [string, Pt, Pt, number][] = [
    ["level, clean", [0, 0], [200, 0], 0],
    ["level, noisy", [0, 0], [200, 3], 2],
    ["upright, noisy", [50, 0], [52, 150], 2],
    ["diagonal, noisy", [0, 0], [120, 90], 1.5],
    ["short, clean", [0, 0], [12, 9], 0],
  ];
  for (const [name, a, b, noise] of rows) {
    test(name + " is a line from end to end", () => {
      for (let seed = 1; seed <= 5; seed++) {
        const s = recognise(flat(linePoints(a, b, 30, noise, seed)));
        expect(s?.k, "seed " + seed).toBe("line");
        if (s?.k !== "line") continue;
        expect(Math.hypot(s.a[0] - a[0], s.a[1] - a[1])).toBeLessThan(noise * 2 + 3);
        expect(Math.hypot(s.b[0] - b[0], s.b[1] - b[1])).toBeLessThan(noise * 2 + 3);
      }
    });
  }
  test("a nearly level line is snapped level, a nearly upright one upright; a slope is kept", () => {
    const level = recognise(flat(linePoints([0, 0], [200, 8], 20)));
    expect(level?.k === "line" && level.a[1] === level.b[1]).toBe(true);
    const upright = recognise(flat(linePoints([0, 0], [10, 200], 20)));
    expect(upright?.k === "line" && upright.a[0] === upright.b[0]).toBe(true);
    const slope = recognise(flat(linePoints([0, 0], [100, 60], 20)));
    expect(slope).toEqual({ k: "line", a: [0, 0], b: [100, 60] });
  });
});

describe("closed shapes", () => {
  test("a noisy circle is a circle, wherever the pen began", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const s = recognise(flat(ellipsePoints(100, 100, 50, 50, 60, 2, seed, seed)));
      expect(s?.k, "seed " + seed).toBe("ellipse");
      if (s?.k !== "ellipse") continue;
      expect(s.rx).toBe(s.ry);
      expect(Math.abs(s.cx - 100)).toBeLessThan(4);
      expect(Math.abs(s.rx - 50)).toBeLessThan(5);
    }
  });
  test("a wide ellipse keeps its two radii", () => {
    const s = recognise(flat(ellipsePoints(0, 0, 90, 40, 60, 1.5, 3)));
    expect(s?.k === "ellipse" && Math.abs(s.rx - 90) < 5 && Math.abs(s.ry - 40) < 4).toBe(true);
  });
  test("a noisy box is a rectangle, not an ellipse", () => {
    for (let seed = 1; seed <= 6; seed++) {
      const s = recognise(flat(boxPoints(10, 20, 160, 90, 15, 1.2, seed)));
      expect(s?.k, "seed " + seed).toBe("rect");
      if (s?.k === "rect") expect(Math.abs(s.w - 160)).toBeLessThan(5);
    }
  });
  test("a triangle is a closed polyline of three corners", () => {
    const tri: Pt[] = [...linePoints([0, 100], [60, 0], 15, 0.8, 1), ...linePoints([60, 0], [120, 100], 15, 0.8, 2).slice(1), ...linePoints([120, 100], [2, 99], 15, 0.8, 3).slice(1)];
    const s = recognise(flat(tri));
    expect(s?.k).toBe("polyline");
    expect(s?.k === "polyline" && s.closed && s.points.length).toBe(3);
  });
});

describe("open shapes", () => {
  test("a quarter circle is an arc with its sweep", () => {
    const pts: Pt[] = Array.from({ length: 30 }, (_, i) => {
      const t = (i / 29) * (Math.PI / 2);
      return [100 * Math.cos(t), 100 * Math.sin(t)] as const;
    });
    const s = recognise(flat(pts));
    expect(s?.k).toBe("arc");
    if (s?.k === "arc") {
      expect(Math.abs(s.r - 100)).toBeLessThan(1);
      expect(Math.abs(s.sweep - Math.PI / 2)).toBeLessThan(0.05);
    }
  });
  test("a zigzag of three runs is an open polyline", () => {
    const z: Pt[] = [...linePoints([0, 0], [50, 40], 10), ...linePoints([50, 40], [100, 0], 10).slice(1), ...linePoints([100, 0], [150, 40], 10).slice(1)];
    const s = recognise(flat(z));
    expect(s?.k === "polyline" && !s.closed && s.points.length).toBe(4);
  });
  test("writing, a dot and one point are not shapes", () => {
    for (let seed = 1; seed <= 5; seed++) expect(recognise(flat(letterPoints(0, 0, 20, seed))), "seed " + seed).toBeNull();
    expect(recognise([5, 5, 5.5, 5.2])).toBeNull();
    expect(recognise([1, 1])).toBeNull();
  });
  test("simplify keeps the corners of a path", () => {
    expect(simplify([[0, 0], [5, 0.2], [10, 0], [10, 10]], 1)).toEqual([[0, 0], [10, 0], [10, 10]]);
  });
});

describe("arrows", () => {
  const shaft = stroke("shaft", linePoints([0, 0], [200, 0], 30, 1, 9));
  test("a shaft with a V at its end is an arrow pointing there", () => {
    const v = stroke("v", [[185, -12], [192, -6], [200, 0], [192, 6], [185, 12]]);
    const t = tidyStrokes([shaft, v]);
    expect(t.shapes.length).toBe(1);
    expect(t.shapes[0]).toMatchObject({ k: "arrow", heads: "end" });
    const a = t.shapes[0]!;
    expect(a.k === "arrow" && a.b[0]).toBeGreaterThan(190);
    expect([...t.covered].sort()).toEqual(["shaft", "v"]);
  });
  test("two barbs at the start make it point the other way; heads at both ends make both", () => {
    const b1 = stroke("b1", linePoints([0, 0], [12, -10], 6));
    const b2 = stroke("b2", linePoints([0, 0], [12, 10], 6));
    const back = tidyStrokes([shaft, b1, b2]);
    expect(back.shapes).toEqual([expect.objectContaining({ k: "arrow", heads: "end" })]);
    const a = back.shapes[0]!;
    expect(a.k === "arrow" && a.b[0]).toBeLessThan(10);
    const v = stroke("v", [[185, -12], [192, -6], [200, 0], [192, 6], [185, 12]]);
    expect(tidyStrokes([shaft, b1, b2, v]).shapes).toEqual([expect.objectContaining({ k: "arrow", heads: "both" })]);
  });
  test("a short line far from the shaft's ends is not a barb; one at a wrong angle neither", () => {
    const away = stroke("away", linePoints([100, 40], [110, 50], 5));
    const inline = stroke("inline", linePoints([200, 0], [220, 0], 5));
    const t = tidyStrokes([shaft, away, inline]);
    expect(t.shapes.map((s) => s.k)).toEqual(["line", "line", "line"]);
  });
  test("noisy hand-drawn arrows are found over many seeds", () => {
    let found = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const r = seeded(seed);
      const len = 80 + r() * 150;
      const s = stroke("s", linePoints([0, 0], [len, 0], 30, 1.2, seed));
      const h = 8 + r() * 6;
      const v = stroke("v", [[len - h, -h * 0.8 + r()], [len - h / 2, -h * 0.4], [len + r(), r()], [len - h / 2, h * 0.4], [len - h, h * 0.8 + r()]]);
      if (tidyStrokes([s, v]).shapes[0]?.k === "arrow") found += 1;
    }
    expect(found).toBe(20);
  });
});

describe("tidy by rule on a page", () => {
  test("makes a tidy action for an ink group that applies like a model's, and leaves writing as ink", () => {
    const strokes = [
      stroke("box", boxPoints(0, 0, 120, 80, 12, 1, 4)),
      stroke("ring", ellipsePoints(60, 40, 25, 25, 40, 1, 5)),
      stroke("word", letterPoints(40, 30, 20, 6)),
    ];
    const view = page({ strokes });
    const group = inkGroups(view)[0]!;
    const made = tidyByRule(view, "group:" + group.id);
    expect(made).not.toBeNull();
    expect(made!.tidy.left).toEqual(["word"]);
    expect(made!.action.shapes.map((s) => s.k).sort()).toEqual(["ellipse", "rect"]);
    const res = apply({ id: "rule-1", page: "p1", actions: [made!.action, { do: "say", text: "Tidied by rule." }], model: "rule" }, view);
    expect(res.problems).toEqual([]);
    const after = projectView(view, res.entries);
    expect(after.neat![0]).toMatchObject({ by: "rule", show: "neat" });
    expect(after.neat![0]!.model).toBeUndefined();
  });
  test("nothing to tidy, or a ref that is not ink, gives null", () => {
    const view = page({ strokes: [stroke("w", letterPoints(0, 0, 20, 1))] });
    expect(tidyByRule(view, "group:" + inkGroups(view)[0]!.id)).toBeNull();
    expect(tidyByRule(view, "portal:p1")).toBeNull();
    expect(tidyByRule(view, "nonsense")).toBeNull();
  });
});
