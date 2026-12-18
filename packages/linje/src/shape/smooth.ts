/** "Smooth this stroke": the explicit choice that fits a smooth curve; never offered on its own. */
import { bounds, pathLength, type Point } from "../geometry.ts";
import type { Stroke } from "../stroke.ts";
import { fitCurve } from "./bezier.ts";
import { cleanStroke } from "./clean.ts";
import { findCorners } from "./corners.ts";
import { resamplePoints } from "./sample.ts";
import type { CurveShape } from "./types.ts";

/** Allowed root mean square error of the curve, as a share of the stroke's bounding-box diagonal. */
const SMOOTH_TOLERANCE = 0.02;
/** Radians: a turn this sharp stays a corner of the curve. */
const CORNER_TURN = (40 * Math.PI) / 180;

/**
 * A chain of cubic Bezier segments through the points, corners kept, or undefined when there is
 * too little ink. Unlike `recogniseShape`, this always answers: call it only when the person asked.
 */
export function smoothShape(points: readonly Point[]): CurveShape | undefined {
  const box = bounds(points);
  if (!box) return undefined;
  const size = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
  const length = pathLength(points);
  if (size <= 0 || length <= 0) return undefined;
  const count = Math.max(16, Math.min(400, Math.round(length / (size / 40)) + 1));
  // Plain points: a sample's other channels must not ride into the shape's data.
  const even = resamplePoints(points.map((p) => ({ x: p.x, y: p.y })), count);
  const corners = findCorners(even, { minTurn: CORNER_TURN });
  return fitCurve(even, { tolerance: Math.max(0.5, SMOOTH_TOLERANCE * size), breaks: corners.map((c) => c.index) });
}

/**
 * The stroke redrawn along a smooth curve, under the new `id`, with the writing kept beside it;
 * the stroke itself when there is nothing to smooth.
 */
export function smoothStroke(stroke: Stroke, options: { readonly id: string }): Stroke {
  const shape = smoothShape(stroke.samples);
  if (!shape) return stroke;
  return cleanStroke(stroke, shape, { id: options.id });
}
