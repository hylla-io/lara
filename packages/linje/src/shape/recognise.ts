/**
 * Hold-to-clean-up recognition. It answers only when a simple shape explains the ink well: a line,
 * an arc, a circle or ellipse, or a closed polygon with few corners, each within a tight error
 * bound tied to the stroke's size. Among those that fit it picks the simplest (fewest free
 * parameters), the nearest on a tie: the rule of thumb behind sketch recognisers such as
 * PaleoSketch (B. Paulson, T. Hammond, IUI 2008). Anything else is "no shape": handwriting must
 * never be redrawn, so ink with the complexity of a letter (turns that go back on themselves, a
 * cusp, a self-crossing the shape does not explain, many corners) is refused before any fit is
 * offered. A smooth curve is never an answer here; "smooth this stroke" is `smoothStroke`.
 */
import { bounds, distance, pathLength, type Point } from "../geometry.ts";
import { findCorners } from "./corners.ts";
import { fitArc, fitCircleShape, fitEllipse, fitLine, isClosed, sweepAround } from "./fit.ts";
import { fitPolyline } from "./polyline.ts";
import { pathGap, resamplePoints, shapePoints } from "./sample.ts";
import type { FitResult, Shape, ShapeKind } from "./types.ts";

/** The kinds hold-to-clean-up may offer: never "curve", which would fit any ink. */
export type SimpleShapeKind = Exclude<ShapeKind, "curve">;
export const SIMPLE_SHAPE_KINDS: readonly SimpleShapeKind[] = ["line", "polyline", "ellipse", "arc"];

export interface RecogniseOptions {
  /** Allowed root mean square error, as a share of the stroke's bounding-box diagonal. */
  readonly tolerance: number;
  /** The tolerance never goes below this, in stroke units, so a tiny stroke is not held to a hair. */
  readonly minTolerance: number;
  /** The largest single miss allowed, as a multiple of the tolerance. */
  readonly maxErrorFactor: number;
  /** Ends this close, as a share of the diagonal, make a closed shape. */
  readonly closeGap: number;
  /** Radians: a turn this sharp is a corner, so the stroke is no smooth shape. */
  readonly cornerTurn: number;
  /** A closed polygon has at most this many corners; more is the complexity of writing. */
  readonly maxCorners: number;
  /**
   * Radians: the most the ink may turn back against the way it was turning. A circle, an arc and
   * a convex polygon turn one way only; an s, a 2 or an integral sign turn one way and then back.
   */
  readonly maxTurnBack: number;
  /** The kinds to consider; leave one out to never snap to it. */
  readonly kinds: readonly SimpleShapeKind[];
}

export const defaultRecogniseOptions: RecogniseOptions = {
  tolerance: 0.03,
  minTolerance: 1,
  maxErrorFactor: 3,
  closeGap: 0.2,
  cornerTurn: (40 * Math.PI) / 180,
  maxCorners: 5,
  maxTurnBack: (60 * Math.PI) / 180,
  kinds: SIMPLE_SHAPE_KINDS,
};

export interface Recognition {
  /** The shape chosen. */
  readonly best: FitResult;
  /** Every simple shape that was fitted, chosen or not, simplest first. */
  readonly candidates: readonly FitResult[];
  /** The tolerance used, in stroke units. */
  readonly tolerance: number;
}

/** How the ink turns, read on a coarse even resample so pen jitter does not count as turning. */
export interface InkTurns {
  /** Radians, signed: the total turn from the first direction to the last. */
  readonly net: number;
  /** Radians: the largest amount the running turn went back from its furthest point. */
  readonly turnBack: number;
  /** Radians: the sharpest single turn. Near PI is a cusp, where the pen went back on its path. */
  readonly sharpest: number;
  /** Crossings of the path with itself. */
  readonly crossings: readonly Crossing[];
}

/** Where the path crosses itself: the two places along it, each 0..1 of its length. */
export interface Crossing {
  readonly a: number;
  readonly b: number;
}

/** Coarse steps per stroke for reading turns: about the size of the pen's writing strokes, not its tremor. */
const TURN_STEPS = 24;
/** A single turn sharper than this is a cusp: the pen doubled back, as in the stem of an a. */
const CUSP_TURN = (150 * Math.PI) / 180;
/** A closed shape may cross itself only where its two ends overlap: within this share of each end. */
const END_OVERLAP = 0.2;

function complexity(shape: Shape): number {
  switch (shape.kind) {
    case "line":
      return 4;
    case "ellipse":
      return shape.rx === shape.ry ? 3 : 5;
    case "arc":
      return 5;
    case "polyline":
      return shape.name === "rectangle" ? 5 : 2 * shape.points.length;
    case "curve":
      return 6 * shape.segments.length + 2;
  }
}

/** A [1, 2, 1] average over neighbours, each end kept where the pen put it. */
function settle(points: readonly Point[]): Point[] {
  return points.map((p, i) => {
    if (i === 0 || i === points.length - 1) return p;
    const a = points[i - 1]!;
    const b = points[i + 1]!;
    return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
  });
}

function crossesAt(p1: Point, p2: Point, p3: Point, p4: Point): boolean {
  const d = (a: Point, b: Point, c: Point): number => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
  const d1 = d(p3, p4, p1);
  const d2 = d(p3, p4, p2);
  const d3 = d(p1, p2, p3);
  const d4 = d(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** How the ink turns and where it crosses itself; see InkTurns. */
export function inkTurns(points: readonly Point[]): InkTurns {
  const coarse = resamplePoints(points, TURN_STEPS + 1);
  const headings: number[] = [];
  for (let i = 1; i < coarse.length; i++) {
    const a = coarse[i - 1]!;
    const b = coarse[i]!;
    if (distance(a, b) > 0) headings.push(Math.atan2(b.y - a.y, b.x - a.x));
  }
  let net = 0;
  let high = 0;
  let low = 0;
  let turnBack = 0;
  let sharpest = 0;
  for (let i = 1; i < headings.length; i++) {
    let d = headings[i]! - headings[i - 1]!;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    net += d;
    sharpest = Math.max(sharpest, Math.abs(d));
    high = Math.max(high, net);
    low = Math.min(low, net);
    // The main sense is the way the turn has gone furthest so far; going back from there is turning back.
    turnBack = Math.max(turnBack, high >= -low ? high - net : net - low);
  }
  const crossings: Crossing[] = [];
  const n = coarse.length - 1;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (crossesAt(coarse[i]!, coarse[i + 1]!, coarse[j]!, coarse[j + 1]!)) crossings.push({ a: (i + 0.5) / n, b: (j + 0.5) / n });
    }
  }
  return { net, turnBack, sharpest, crossings };
}

/** A crossing a closed shape explains: the pen ran on past where it began. */
const atTheEnds = (c: Crossing): boolean => c.a <= END_OVERLAP && c.b >= 1 - END_OVERLAP;

/**
 * The simple shape that explains the stroke's points well, or undefined: too little ink, ink with
 * the complexity of writing, or no simple shape within the tolerance.
 */
export function recogniseShape(points: readonly Point[], options: Partial<RecogniseOptions> = {}): Recognition | undefined {
  const o: RecogniseOptions = { ...defaultRecogniseOptions, ...options };
  const box = bounds(points);
  if (!box) return undefined;
  const size = Math.hypot(box.maxX - box.minX, box.maxY - box.minY);
  const length = pathLength(points);
  if (size <= 0 || length <= 0) return undefined;
  // Plain points, so a sample's other channels never ride into a shape's data.
  points = points.map((p) => ({ x: p.x, y: p.y }));
  // ShortStraw's spacing: a fortieth of the diagonal, so corners are found the same at any size.
  // Jitter would read as corners and lengthen the path, so smooth a little first; the ends stay put.
  const calm = settle(settle(points));
  const count = Math.max(16, Math.min(400, Math.round(pathLength(calm) / (size / 40)) + 1));
  const even = resamplePoints(calm, count);
  const tolerance = Math.max(o.minTolerance, o.tolerance * size);
  const corners = findCorners(even, { minTurn: o.cornerTurn });
  const sharp = corners.length > 0;
  const first = even[0]!;
  const last = even[even.length - 1]!;
  const closed = isClosed(even, size, o.closeGap);
  const turns = inkTurns(calm);
  // Writing is refused before any fit: these are what a letter has and a simple shape has not.
  if (turns.sharpest >= CUSP_TURN) return undefined;
  if (turns.crossings.some((c) => !(closed && atTheEnds(c)))) return undefined;
  if (corners.length > o.maxCorners) return undefined;
  const oneWay = turns.turnBack <= o.maxTurnBack;
  const want = new Set(o.kinds);
  const shapes: Shape[] = [];
  const push = (s: Shape | undefined): void => {
    if (s) shapes.push(s);
  };
  if (want.has("line") && distance(first, last) > 0) push(fitLine(even));
  if (!sharp && oneWay) {
    if (want.has("ellipse")) {
      const circle = fitCircleShape(even);
      const turned = circle ? Math.abs(sweepAround(even, circle.center).sweep) : 0;
      // Once round and a little more, as a hand closes a circle; not a coil.
      if ((closed || turned >= 1.8 * Math.PI) && turned <= 2.5 * Math.PI) {
        push(circle);
        push(fitEllipse(even));
      }
    }
    if (want.has("arc") && !closed && turns.crossings.length === 0) {
      const arc = fitArc(even);
      if (arc && Math.abs(arc.sweep) >= 0.3 && Math.abs(arc.sweep) <= 1.9 * Math.PI) push(arc);
    }
  }
  // Only a closed polygon: an open run of sides (a tick, a z, a w) is how letters are written.
  if (want.has("polyline") && sharp && closed && oneWay) {
    const poly = fitPolyline(even, { minTurn: o.cornerTurn, closed: true });
    if (poly && poly.points.length <= o.maxCorners) push(poly);
  }
  const spacing = size / 150;
  const results: FitResult[] = shapes.map((shape) => {
    const gap = pathGap(even, shapePoints(shape, { spacing }));
    return {
      shape,
      error: gap.rms,
      maxError: gap.max,
      confidence: Math.max(0, Math.min(1, 1 - gap.rms / tolerance)),
      complexity: complexity(shape),
    };
  });
  results.sort((a, b) => a.complexity - b.complexity || a.error - b.error);
  const fits = (r: FitResult): boolean => r.error <= tolerance && r.maxError <= o.maxErrorFactor * tolerance;
  const best = results.find(fits);
  if (!best) return undefined;
  return { best, candidates: results, tolerance };
}
