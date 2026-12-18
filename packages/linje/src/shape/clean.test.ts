import { describe, expect, test } from "bun:test";
import { decodeStroke, encodeStroke } from "../codec.ts";
import { distance } from "../geometry.ts";
import { MAX_WRITTEN_SAMPLES, restoreOriginal, type Sample, validateStroke } from "../stroke.ts";
import { stroke } from "../test-fixtures.ts";
import { fitCurve } from "./bezier.ts";
import { cleanStroke } from "./clean.ts";
import { shapeFromJson } from "./json.ts";
import { smoothStroke } from "./smooth.ts";
import { recogniseShape } from "./recognise.ts";
import { pathGap, shapePoints } from "./sample.ts";
import { ellipseAt, handDrawn } from "./test-shapes.ts";
import type { EllipseShape, LineShape, Shape } from "./types.ts";

/** A wobbly circle with pressure that jumps about and a tilt, held at the end for five samples. */
function written(): Sample[] {
  const pts = handDrawn(ellipseAt(100, 100, 50, 50, 0), { jitter: 1, count: 80 });
  const drawn = pts.map((p, i) => ({ x: p.x, y: p.y, t: i * 4, pressure: i % 2 === 0 ? 0.2 : 0.5, altitude: 0.9, azimuth: 1 }));
  const last = drawn[drawn.length - 1]!;
  return [...drawn, ...Array.from({ length: 5 }, (_, k) => ({ ...last, x: last.x + 0.3, t: last.t + 150 * (k + 1) }))];
}

describe("the clean stroke", () => {
  const samples = written();
  const original = stroke(samples, { tool: "pencil", color: "#123456", seed: 99 });
  const shape = recogniseShape(samples.slice(0, 80))!.best.shape;
  const clean = cleanStroke(original, shape, { id: "c1", drawn: 80 });

  test("is a valid stroke with the same tool, colour and seed under its own id, and carries the shape", () => {
    expect(() => validateStroke(clean)).not.toThrow();
    expect(clean.meta).toEqual({ ...original.meta, id: "c1" });
    expect(clean.shape).toEqual(shape);
  });

  test("keeps the writing beside the clean ink, so restoreOriginal gives back exactly what was written", () => {
    expect(clean.written).toEqual({ id: original.meta.id, samples: original.samples });
    expect(restoreOriginal(clean)).toEqual(original);
  });

  test("the writing survives the JSON form: encode, decode, restore is the original's own JSON", () => {
    const back = decodeStroke(encodeStroke(clean));
    expect(back.meta.id).toBe("c1");
    expect(back.written?.id).toBe(original.meta.id);
    expect(encodeStroke(restoreOriginal(back))).toBe(encodeStroke(original));
    expect(restoreOriginal(back).samples).toEqual(decodeStroke(encodeStroke(original)).samples);
    expect(restoreOriginal(back).shape).toBeUndefined();
  });

  test("cleaning a clean stroke again keeps the first writing", () => {
    const again = cleanStroke(clean, shape, { id: "c2" });
    expect(restoreOriginal(again)).toEqual(original);
  });

  test("refuses to reuse the original's id, and writing too long to keep", () => {
    expect(() => cleanStroke(original, shape, { id: original.meta.id })).toThrow("written.id");
    const long = stroke(Array.from({ length: MAX_WRITTEN_SAMPLES + 1 }, (_, i) => ({ x: i / 100, y: 0, t: i, pressure: 0.5 })));
    expect(() => cleanStroke(long, shape, { id: "c3" })).toThrow("written.samples");
  });

  test("smoothing is its own choice, under a new id, and keeps the writing too", () => {
    const smooth = smoothStroke(original, { id: "c4" });
    expect(smooth.shape?.kind).toBe("curve");
    expect(smooth.meta.id).toBe("c4");
    expect(restoreOriginal(smooth)).toEqual(original);
  });

  test("lies along the shape", () => {
    const gap = pathGap(clean.samples, shapePoints(shape, { spacing: 1 }));
    expect(gap.max).toBeLessThan(0.5);
  });

  test("spreads time over the drawing, not the hold", () => {
    const ts = clean.samples.map((s) => s.t);
    expect(ts.every((t, i) => i === 0 || t >= ts[i - 1]!)).toBe(true);
    expect(ts[ts.length - 1]).toBe(samples[79]!.t);
  });

  test("smooths the pressure so it draws like steady ink", () => {
    const ps = clean.samples.map((s) => s.pressure);
    const jumps = ps.slice(1).map((p, i) => Math.abs(p - ps[i]!));
    expect(Math.max(...jumps)).toBeLessThan(0.02);
    expect(Math.abs(ps[Math.floor(ps.length / 2)]! - 0.35)).toBeLessThan(0.05);
  });

  test("keeps the pen's tilt channels", () => {
    expect(clean.samples.every((s) => s.altitude === 0.9)).toBe(true);
  });

  test("goes through the JSON form, shape and all", () => {
    const back = decodeStroke(encodeStroke(clean));
    expect(back.shape?.kind).toBe("ellipse");
    expect(back.samples.length).toBe(clean.samples.length);
    expect(encodeStroke(back)).toBe(encodeStroke(clean));
  });

  test("a line of one sample still gives a valid stroke", () => {
    const line: LineShape = { kind: "line", from: { x: 0, y: 0 }, to: { x: 10, y: 0 } };
    const one = cleanStroke(stroke([{ x: 0, y: 0, t: 0, pressure: 0.4 }]), line, { id: "c5" });
    expect(() => validateStroke(one)).not.toThrow();
    expect(distance(one.samples[one.samples.length - 1]!, line.to)).toBe(0);
  });
});

describe("Schneider curve fitting", () => {
  test("fits a sine within the tolerance with few segments", () => {
    const pts = Array.from({ length: 100 }, (_, i) => ({ x: i * 2, y: 40 * Math.sin((i / 99) * 2 * Math.PI) }));
    const c = fitCurve(pts, { tolerance: 1 })!;
    expect(c.segments.length).toBeLessThanOrEqual(4);
    expect(pathGap(pts, shapePoints(c, { spacing: 0.5 })).max).toBeLessThan(1.5);
    c.segments.forEach((s, i) => {
      if (i > 0) expect(s.p0).toEqual(c.segments[i - 1]!.p1);
    });
  });
});

describe("shape data from outside", () => {
  const ok: EllipseShape = { kind: "ellipse", center: { x: 1, y: 2 }, rx: 3, ry: 4, rotation: 0, start: 0, direction: 1 };
  const cases: { name: string; value: unknown; path: string }[] = [
    { name: "not an object", value: 3, path: "shape" },
    { name: "an unknown kind", value: { kind: "star" }, path: "shape.kind" },
    { name: "a field of another kind", value: { ...ok, radius: 3 }, path: "shape.radius" },
    { name: "a negative radius", value: { ...ok, rx: -1 }, path: "shape.rx" },
    { name: "a bad direction", value: { ...ok, direction: 0 }, path: "shape.direction" },
    { name: "a closed polyline of two points", value: { kind: "polyline", closed: true, name: "polygon", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, path: "shape.points" },
    { name: "an unknown polyline name", value: { kind: "polyline", closed: false, name: "star", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }] }, path: "shape.name" },
    { name: "a curve with no segments", value: { kind: "curve", segments: [] }, path: "shape.segments" },
    { name: "a point with a string", value: { kind: "line", from: { x: "1", y: 0 }, to: { x: 0, y: 0 } }, path: "shape.from.x" },
  ];
  for (const c of cases) {
    test(`refuses ${c.name}`, () => {
      let caught: unknown;
      try {
        shapeFromJson(c.value);
      } catch (error) {
        caught = error;
      }
      expect((caught as { path?: string } | undefined)?.path).toBe(c.path);
    });
  }

  test("reads every shape it writes", () => {
    const shapes: Shape[] = [
      ok,
      { kind: "line", from: { x: 0, y: 0 }, to: { x: 1, y: 1 } },
      { kind: "arc", center: { x: 0, y: 0 }, radius: 5, start: -3, sweep: 2 * Math.PI },
      { kind: "polyline", closed: true, name: "triangle", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] },
      { kind: "curve", segments: [{ p0: { x: 0, y: 0 }, c1: { x: 1, y: 0 }, c2: { x: 2, y: 1 }, p1: { x: 3, y: 1 } }] },
    ];
    for (const s of shapes) expect(shapeFromJson(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});
