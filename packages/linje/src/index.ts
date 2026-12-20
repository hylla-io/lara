/** linje: what a pen stroke is. The stroke form, geometry, seeded noise, width and path output. */
export {
  DEVICES,
  type Device,
  isDevice,
  isTool,
  MAX_SAMPLES,
  MAX_WRITTEN_SAMPLES,
  SAMPLE_RANGES,
  type Sample,
  type Stroke,
  StrokeFormatError,
  type StrokeMeta,
  type Tool,
  TOOLS,
  validateMeta,
  restoreOriginal,
  validateStroke,
  type WrittenInk,
} from "./stroke.ts";
export {
  decodeStroke,
  encodeStroke,
  STROKE_FORMAT_VERSION,
  strokeFromJson,
  type StrokeJson,
  type StrokeJsonV1,
  type StrokeJsonVersion1,
  type StrokeJsonVersion2,
  type WrittenJson,
  strokeToJson,
} from "./codec.ts";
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
export {
  defaultDevicePressure,
  defaultProfiles,
  type DevicePressure,
  devicePressure,
  linearDevicePressure,
  sampleAltitude,
  type SampleWidth,
  sampleWidthFor,
  strokeWidths,
  type StrokeWidths,
  type StrokeWidthsOptions,
  tiltShade,
  type WidthProfile,
} from "./width.ts";
export { centerlinePath, type OutlineInput, outlineCommands, outlinePath, outlinePolygon, polygonChange, polygonToPath } from "./outline.ts";
export { strokePath, type StrokePath, type StrokePathOptions } from "./render.ts";
export { createLiveOutline, type LiveBounds, type LiveDisc, type LiveOutline, type LiveOutlineStyle, type LivePiece, livePiecePath, type LiveShape } from "./live.ts";
export * from "./shape/index.ts";
