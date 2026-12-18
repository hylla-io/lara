/** linje: what a pen stroke is. The stroke form, geometry, seeded noise, width and path output. */
export {
  DEVICES,
  type Device,
  isDevice,
  isTool,
  MAX_SAMPLES,
  SAMPLE_RANGES,
  type Sample,
  type Stroke,
  StrokeFormatError,
  type StrokeMeta,
  type Tool,
  TOOLS,
  validateMeta,
  validateStroke,
} from "./stroke.ts";
export { decodeStroke, encodeStroke, STROKE_FORMAT_VERSION, strokeFromJson, type StrokeJsonV1, strokeToJson } from "./codec.ts";
export {
  type Bounds,
  bounds,
  dedupe,
  distance,
  lerpSample,
  pathLength,
  type Point,
  resample,
  simplify,
  smooth,
} from "./geometry.ts";
export { createNoise, createRandom, hashSeed, type Noise, type Random } from "./slump.ts";
export { defaultProfiles, sampleAltitude, strokeWidths, type StrokeWidths, type WidthProfile } from "./width.ts";
export { centerlinePath, type OutlineInput, outlinePath, outlinePolygon, polygonToPath } from "./outline.ts";
export { strokePath, type StrokePath, type StrokePathOptions } from "./render.ts";
