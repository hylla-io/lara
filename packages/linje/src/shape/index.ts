/** Hold-to-clean-up shapes: recognition, the shapes as data, editing them, and the clean stroke. */
export type { ArcShape, CubicSegment, CurveShape, EllipseShape, FitResult, LineShape, PolylineName, PolylineShape, Shape, ShapeKind } from "./types.ts";
export { POLYLINE_NAMES, SHAPE_KINDS } from "./types.ts";
export {
  type Crossing,
  defaultRecogniseOptions,
  type InkTurns,
  inkTurns,
  type Recognition,
  type RecogniseOptions,
  recogniseShape,
  SIMPLE_SHAPE_KINDS,
  type SimpleShapeKind,
} from "./recognise.ts";
export { fitArc, fitCircle, fitCircleShape, fitEllipse, fitLine, type Circle } from "./fit.ts";
export { fitPolyline, regularRectangle } from "./polyline.ts";
export { fitCurve } from "./bezier.ts";
export { findCorners, type Corner } from "./corners.ts";
export { pathGap, resamplePoints, shapePoints } from "./sample.ts";
export { ANGLE_STEP, type AdjustInput, adjustShape } from "./adjust.ts";
export { canKeepWriting, cleanStroke, type CleanOptions } from "./clean.ts";
export { smoothShape, smoothStroke } from "./smooth.ts";
export { roundShape, shapeFromJson, validateShape } from "./json.ts";
