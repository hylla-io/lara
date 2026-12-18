import { describe, expect, test } from "bun:test";
import type { Point } from "../geometry.ts";
import { inkTurns, recogniseShape } from "./recognise.ts";
import { smoothShape } from "./smooth.ts";
import { WRITING, written } from "./test-letters.ts";
import { ellipseAt, handDrawn, through } from "./test-shapes.ts";
import { pathGap, shapePoints } from "./sample.ts";
import type { Shape } from "./types.ts";

const rect = (cx: number, cy: number, w: number, h: number, a: number): Point[] => {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [[-w, -h], [w, -h], [w, h], [-w, h], [-w, -h]].map(([x, y]) => ({ x: cx + (x! / 2) * c - (y! / 2) * s, y: cy + (x! / 2) * s + (y! / 2) * c }));
};

const name = (s: Shape): string => (s.kind === "polyline" ? `polyline:${s.name}:${s.points.length}` : s.kind === "ellipse" ? (s.rx === s.ry ? "circle" : "ellipse") : s.kind);

describe("recogniseShape picks the simplest shape that explains the ink", () => {
  const cases: { name: string; points: Point[]; want: string }[] = [
    { name: "a wobbly straight line", points: handDrawn(through([{ x: 10, y: 10 }, { x: 210, y: 90 }]), { jitter: 1.5, wave: 2 }), want: "line" },
    { name: "a short steep line", points: handDrawn(through([{ x: 0, y: 0 }, { x: 3, y: 40 }]), { jitter: 0.4, count: 30 }), want: "line" },
    { name: "a circle", points: handDrawn(ellipseAt(100, 100, 60, 60, 0, 0.3), { jitter: 1.5, wave: 1.5 }), want: "circle" },
    { name: "a circle drawn past its start", points: handDrawn(ellipseAt(100, 100, 60, 60, 0, 1, 2.15 * Math.PI), { jitter: 1 }), want: "circle" },
    { name: "a flat ellipse turned 30 degrees", points: handDrawn(ellipseAt(0, 0, 120, 50, Math.PI / 6), { jitter: 1.5 }), want: "ellipse" },
    { name: "a quarter arc", points: handDrawn(ellipseAt(0, 0, 100, 100, 0, 0, Math.PI / 2), { jitter: 1 }), want: "arc" },
    { name: "a half circle, anticlockwise", points: handDrawn(ellipseAt(0, 0, 80, 80, 0, Math.PI, -Math.PI), { jitter: 1 }), want: "arc" },
    { name: "a triangle", points: handDrawn(through([{ x: 0, y: 100 }, { x: 60, y: 0 }, { x: 120, y: 100 }, { x: 0, y: 100 }]), { jitter: 1.2, count: 150 }), want: "polyline:triangle:3" },
    { name: "a rectangle", points: handDrawn(through(rect(100, 100, 160, 90, 0)), { jitter: 1.2, count: 200 }), want: "polyline:rectangle:4" },
    { name: "a rectangle turned 20 degrees", points: handDrawn(through(rect(100, 100, 160, 90, 0.35)), { jitter: 1.2, count: 200 }), want: "polyline:rectangle:4" },
    {
      name: "a rectangle started mid-side",
      points: handDrawn(through([{ x: 50, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }, { x: 0, y: 0 }, { x: 50, y: 0 }]), { jitter: 1, count: 200 }),
      want: "polyline:rectangle:4",
    },
    {
      name: "a pentagon",
      points: handDrawn(through(Array.from({ length: 6 }, (_, i) => ({ x: 100 + 80 * Math.cos(-Math.PI / 2 + (i * 2 * Math.PI) / 5), y: 100 + 80 * Math.sin(-Math.PI / 2 + (i * 2 * Math.PI) / 5) }))), { jitter: 1, count: 220 }),
      want: "polyline:polygon:5",
    },
    // An open run of sides is how a z or a w is written, and a free curve fits any ink: neither is offered.
    { name: "an open zigzag", points: handDrawn(through([{ x: 0, y: 0 }, { x: 50, y: 80 }, { x: 100, y: 0 }, { x: 150, y: 80 }]), { jitter: 1, count: 160 }), want: "none" },
    { name: "an S curve", points: handDrawn((u) => ({ x: u * 200, y: 50 * Math.sin(u * 2 * Math.PI) }), { jitter: 1 }), want: "none" },
  ];
  for (const c of cases) {
    test(c.name, () => {
      const r = recogniseShape(c.points);
      expect(r ? name(r.best.shape) : "none").toBe(c.want);
      if (!r) return;
      expect(r.best.error).toBeLessThanOrEqual(r.tolerance);
      expect(r.best.confidence).toBeGreaterThan(0);
      expect(r.candidates.every((x) => x.shape.kind !== "curve")).toBe(true);
    });
  }

  test("smoothing, asked for on its own, fits an S curve with few segments", () => {
    const pts = handDrawn((u) => ({ x: u * 200, y: 50 * Math.sin(u * 2 * Math.PI) }), { jitter: 1 });
    const curve = smoothShape(pts)!;
    expect(curve.kind).toBe("curve");
    expect(curve.segments.length).toBeLessThanOrEqual(4);
    expect(pathGap(pts, shapePoints(curve, { spacing: 1 })).rms).toBeLessThan(6);
  });

  test("a line keeps the pen's direction: from where it started to where it held", () => {
    const r = recogniseShape(handDrawn(through([{ x: 200, y: 50 }, { x: 0, y: 50 }]), { jitter: 0.5 }))!;
    const s = r.best.shape;
    expect(s.kind).toBe("line");
    if (s.kind === "line") {
      expect(s.from.x).toBeGreaterThan(195);
      expect(s.to.x).toBeLessThan(5);
    }
  });

  test("the recovered circle and rectangle sit where they were drawn", () => {
    const circle = recogniseShape(handDrawn(ellipseAt(100, 80, 60, 60, 0), { jitter: 1 }))!.best.shape;
    if (circle.kind !== "ellipse") throw new Error("not an ellipse");
    expect(Math.abs(circle.center.x - 100)).toBeLessThan(2);
    expect(Math.abs(circle.center.y - 80)).toBeLessThan(2);
    expect(Math.abs(circle.rx - 60)).toBeLessThan(2);
    const box = recogniseShape(handDrawn(through(rect(100, 100, 160, 90, 0)), { jitter: 1, count: 200 }))!.best.shape;
    if (box.kind !== "polyline") throw new Error("not a polyline");
    const xs = box.points.map((p) => p.x).sort((a, b) => a - b);
    expect(Math.abs(xs[0]! - 20)).toBeLessThan(3);
    expect(Math.abs(xs[3]! - 180)).toBeLessThan(3);
  });

  test("every kind holds up across ten seeds of shaky, wavering ink", () => {
    const kinds: { want: string; f: (u: number) => Point; count: number }[] = [
      { want: "line", f: through([{ x: 0, y: 0 }, { x: 200, y: 60 }]), count: 100 },
      { want: "circle", f: ellipseAt(0, 0, 60, 60, 0), count: 120 },
      { want: "ellipse", f: ellipseAt(0, 0, 110, 55, 0.5), count: 150 },
      { want: "arc", f: ellipseAt(0, 0, 90, 90, 0, 0, 2), count: 100 },
      { want: "polyline:triangle:3", f: through([{ x: 0, y: 100 }, { x: 60, y: 0 }, { x: 120, y: 100 }, { x: 0, y: 100 }]), count: 150 },
      { want: "polyline:rectangle:4", f: through(rect(0, 0, 100, 100, 0)), count: 200 },
      { want: "none", f: (u) => ({ x: u * 200, y: 50 * Math.sin(u * 2 * Math.PI) }), count: 120 },
    ];
    for (const k of kinds) {
      const got = Array.from({ length: 10 }, (_, i) => {
        const r = recogniseShape(handDrawn(k.f, { jitter: 2, wave: 3, seed: i + 1, count: k.count }));
        return r ? name(r.best.shape) : "none";
      });
      expect({ want: k.want, got }).toEqual({ want: k.want, got: got.map(() => k.want) });
    }
  });

  test("kinds can be left out, and then the ink is no shape", () => {
    const pts = handDrawn(ellipseAt(100, 100, 60, 60, 0), { jitter: 1 });
    expect(recogniseShape(pts, { kinds: ["line", "arc"] })).toBeUndefined();
    expect(recogniseShape(pts, { kinds: ["ellipse"] })?.best.shape.kind).toBe("ellipse");
  });

  test("nothing to read in a dot or no points", () => {
    expect(recogniseShape([])).toBeUndefined();
    expect(recogniseShape([{ x: 1, y: 1 }, { x: 1, y: 1 }])).toBeUndefined();
  });

  test("no letter, digit or mark of writing is a shape, at any size, across six seeds of tremor", () => {
    // o and c are a circle and an arc in any hand: only the caller's minSize keeps them as written.
    const letters = Object.keys(WRITING).filter((k) => k !== "o" && k !== "c");
    expect(letters.length).toBeGreaterThanOrEqual(15);
    const snapped: string[] = [];
    for (const k of letters) {
      for (const size of [30, 200]) {
        for (let seed = 1; seed <= 6; seed++) {
          const r = recogniseShape(handDrawn(written(k, size), { count: 160, jitter: size * 0.01, wave: size * 0.01, seed }));
          if (r) snapped.push(`${k} at ${size}, seed ${seed}: ${name(r.best.shape)}`);
        }
      }
    }
    expect(snapped).toEqual([]);
  });

  test("a line with a small loop in it fits a line within the error bound, but the crossing makes it writing", () => {
    // The loop of a cursive e or l joining two words: 5 units round on a line 240 long.
    const pts = handDrawn((u) => {
      const a = ((u - 0.47) / 0.06) * 2 * Math.PI;
      return u > 0.47 && u < 0.53 ? { x: 120 + 5 * Math.sin(a), y: -5 + 5 * Math.cos(a) } : { x: u * 240, y: 0 };
    }, { count: 240, jitter: 0.3 });
    expect(recogniseShape(pts)).toBeUndefined();
    expect(inkTurns(pts).crossings.length).toBeGreaterThan(0);
  });

  test("inkTurns reads how writing turns: an s turns back, a circle never, an 8 crosses itself", () => {
    const s = inkTurns(handDrawn(written("s", 100), { count: 160, jitter: 1 }));
    expect(s.turnBack).toBeGreaterThan(2);
    const circle = inkTurns(handDrawn(ellipseAt(0, 0, 60, 60, 0), { count: 160, jitter: 1 }));
    expect(circle.turnBack).toBeLessThan(0.5);
    expect(Math.abs(circle.net)).toBeGreaterThan(5.5);
    expect(inkTurns(handDrawn(written("8", 100), { count: 160, jitter: 1 })).crossings.length).toBeGreaterThan(0);
  });

  test("the same ink gives the same answer every time", () => {
    const pts = handDrawn(ellipseAt(0, 0, 90, 40, 1), { jitter: 2, seed: 3 });
    expect(recogniseShape(pts)).toEqual(recogniseShape(pts));
  });
});
