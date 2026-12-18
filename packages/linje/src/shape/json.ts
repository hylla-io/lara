/** Checking and reading a shape that came from outside, and rounding one for the JSON form. */
import { fail } from "../errors.ts";
import type { Point } from "../geometry.ts";
import { POLYLINE_NAMES, type CubicSegment, type PolylineName, type Shape, SHAPE_KINDS } from "./types.ts";

/** Bounds on a shape from outside, so hostile input cannot make unbounded work. */
export const MAX_POLYLINE_POINTS = 256;
export const MAX_CURVE_SEGMENTS = 1024;
const COORD = 1e7;

const KEYS: Record<Shape["kind"], readonly string[]> = {
  line: ["kind", "from", "to"],
  polyline: ["kind", "points", "closed", "name"],
  ellipse: ["kind", "center", "rx", "ry", "rotation", "start", "direction"],
  arc: ["kind", "center", "radius", "start", "sweep"],
  curve: ["kind", "segments"],
};

function obj(value: unknown, path: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(path, "must be an object");
  return value as Record<string, unknown>;
}

function num(value: unknown, path: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) fail(path, "must be a finite number");
  if (value < min || value > max) fail(path, `must be between ${min} and ${max}, got ${value}`);
  return value;
}

function point(value: unknown, path: string): Point {
  const o = obj(value, path);
  for (const k of Object.keys(o)) if (k !== "x" && k !== "y") fail(`${path}.${k}`, "is not a field of a point");
  return { x: num(o.x, `${path}.x`, -COORD, COORD), y: num(o.y, `${path}.y`, -COORD, COORD) };
}

/** Reads a parsed JSON value into a shape; throws StrokeFormatError naming the first bad field. */
export function shapeFromJson(value: unknown, path = "shape"): Shape {
  const o = obj(value, path);
  const kind = o.kind;
  if (typeof kind !== "string" || !(SHAPE_KINDS as readonly string[]).includes(kind)) fail(`${path}.kind`, `must be one of ${SHAPE_KINDS.join(", ")}`);
  const k = kind as Shape["kind"];
  for (const key of Object.keys(o)) if (!KEYS[k].includes(key)) fail(`${path}.${key}`, `is not a field of a ${k}`);
  const at = (f: string): string => `${path}.${f}`;
  switch (k) {
    case "line":
      return { kind: "line", from: point(o.from, at("from")), to: point(o.to, at("to")) };
    case "polyline": {
      if (!Array.isArray(o.points)) fail(at("points"), "must be an array of points");
      if (typeof o.closed !== "boolean") fail(at("closed"), "must be true or false");
      const min = o.closed ? 3 : 2;
      if (o.points.length < min || o.points.length > MAX_POLYLINE_POINTS) fail(at("points"), `must hold ${min} to ${MAX_POLYLINE_POINTS} points`);
      if (typeof o.name !== "string" || !(POLYLINE_NAMES as readonly string[]).includes(o.name)) fail(at("name"), `must be one of ${POLYLINE_NAMES.join(", ")}`);
      return { kind: "polyline", points: o.points.map((p, i) => point(p, `${at("points")}[${i}]`)), closed: o.closed, name: o.name as PolylineName };
    }
    case "ellipse": {
      if (o.direction !== 1 && o.direction !== -1) fail(at("direction"), "must be 1 or -1");
      return {
        kind: "ellipse",
        center: point(o.center, at("center")),
        rx: num(o.rx, at("rx"), 0, COORD),
        ry: num(o.ry, at("ry"), 0, COORD),
        rotation: num(o.rotation, at("rotation"), -2 * Math.PI, 2 * Math.PI),
        start: num(o.start, at("start"), -2 * Math.PI, 2 * Math.PI),
        direction: o.direction,
      };
    }
    case "arc":
      return {
        kind: "arc",
        center: point(o.center, at("center")),
        radius: num(o.radius, at("radius"), 0, COORD),
        start: num(o.start, at("start"), -2 * Math.PI, 2 * Math.PI),
        sweep: num(o.sweep, at("sweep"), -2 * Math.PI, 2 * Math.PI),
      };
    case "curve": {
      if (!Array.isArray(o.segments)) fail(at("segments"), "must be an array of segments");
      if (o.segments.length < 1 || o.segments.length > MAX_CURVE_SEGMENTS) fail(at("segments"), `must hold 1 to ${MAX_CURVE_SEGMENTS} segments`);
      const segments: CubicSegment[] = o.segments.map((s, i) => {
        const sp = `${at("segments")}[${i}]`;
        const so = obj(s, sp);
        for (const key of Object.keys(so)) if (!["p0", "c1", "c2", "p1"].includes(key)) fail(`${sp}.${key}`, "is not a field of a segment");
        return { p0: point(so.p0, `${sp}.p0`), c1: point(so.c1, `${sp}.c1`), c2: point(so.c2, `${sp}.c2`), p1: point(so.p1, `${sp}.p1`) };
      });
      return { kind: "curve", segments };
    }
  }
}

/** Checks a shape held in memory; throws StrokeFormatError on the first fault. */
export function validateShape(shape: Shape, path = "shape"): void {
  shapeFromJson(shape, path);
}

/** Coordinates to hundredths and angles to ten-thousandths, as the stroke's own samples are kept. */
export function roundShape(shape: Shape): Shape {
  const r = (v: number, d: number): number => Math.round(v * 10 ** d) / 10 ** d + 0;
  const p = (q: Point): Point => ({ x: r(q.x, 2), y: r(q.y, 2) });
  // An angle at a range end can round past it; pull it back to the last step inside.
  const a = (v: number, limit: number): number => {
    const inside = Math.floor(limit * 1e4) / 1e4;
    return Math.max(-inside, Math.min(inside, r(v, 4))) + 0;
  };
  switch (shape.kind) {
    case "line":
      return { kind: "line", from: p(shape.from), to: p(shape.to) };
    case "polyline":
      return { kind: "polyline", points: shape.points.map(p), closed: shape.closed, name: shape.name };
    case "ellipse":
      return { kind: "ellipse", center: p(shape.center), rx: r(shape.rx, 2), ry: r(shape.ry, 2), rotation: a(shape.rotation, 2 * Math.PI), start: a(shape.start, 2 * Math.PI), direction: shape.direction };
    case "arc":
      return { kind: "arc", center: p(shape.center), radius: r(shape.radius, 2), start: a(shape.start, 2 * Math.PI), sweep: a(shape.sweep, 2 * Math.PI) };
    case "curve":
      return { kind: "curve", segments: shape.segments.map((s) => ({ p0: p(s.p0), c1: p(s.c1), c2: p(s.c2), p1: p(s.p1) })) };
  }
}
