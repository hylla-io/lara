/** Clean shapes as plain data: what hold-to-clean-up turns a stroke into, and what later code edits. */
import type { Point } from "../geometry.ts";

/** A straight line from where the pen started to where it held. */
export interface LineShape {
  readonly kind: "line";
  readonly from: Point;
  readonly to: Point;
}

/** What a polyline is, for the person and for editing; a rectangle keeps right angles when edited. */
export const POLYLINE_NAMES = ["open", "triangle", "rectangle", "polygon"] as const;
export type PolylineName = (typeof POLYLINE_NAMES)[number];

/** Straight sides with sharp corners. A closed one repeats no point: the last side runs back to the first. */
export interface PolylineShape {
  readonly kind: "polyline";
  readonly points: readonly Point[];
  readonly closed: boolean;
  readonly name: PolylineName;
}

/** A whole ellipse; a circle has rx equal to ry. */
export interface EllipseShape {
  readonly kind: "ellipse";
  readonly center: Point;
  readonly rx: number;
  readonly ry: number;
  /** Radians: the turn of the rx axis from the x axis. */
  readonly rotation: number;
  /** Radians: the ellipse parameter where the pen started, so the clean ink starts there too. */
  readonly start: number;
  /** 1 when the pen went the way of rising angle (clockwise on a y-down screen), else -1. */
  readonly direction: 1 | -1;
}

/** Part of a circle. */
export interface ArcShape {
  readonly kind: "arc";
  readonly center: Point;
  readonly radius: number;
  /** Radians: the angle of the arc's first point. */
  readonly start: number;
  /** Radians, signed: how far the arc turns from start. */
  readonly sweep: number;
}

export interface CubicSegment {
  readonly p0: Point;
  readonly c1: Point;
  readonly c2: Point;
  readonly p1: Point;
}

/** A smooth curve: a chain of cubic Bezier segments, each starting where the last ended. */
export interface CurveShape {
  readonly kind: "curve";
  readonly segments: readonly CubicSegment[];
}

export type Shape = LineShape | PolylineShape | EllipseShape | ArcShape | CurveShape;
export type ShapeKind = Shape["kind"];
export const SHAPE_KINDS: readonly ShapeKind[] = ["line", "polyline", "ellipse", "arc", "curve"];

/** One candidate shape and how well it matches the stroke. */
export interface FitResult {
  readonly shape: Shape;
  /** Root mean square distance between stroke and shape, both ways, in stroke units. */
  readonly error: number;
  /** The largest such distance. */
  readonly maxError: number;
  /** 0..1: 1 when the error is nothing, 0 at the tolerance and beyond. */
  readonly confidence: number;
  /** Free parameters of the shape; the recogniser prefers fewer. */
  readonly complexity: number;
}
