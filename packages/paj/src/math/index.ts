/**
 * paj/math: formulas in scenes. kvot lays a formula out; these functions turn it into shape records and animate it
 * as a pure function of time. A separate entry, so a user without math loads no kvot.
 */
export { math, findSubterms, itemsOf, DEFAULT_MATH_SIZE } from "./object.ts";
export type { MathAlign, MathItem, MathObject, MathOptions } from "./object.ts";
export { drawMath, itemShapes, drawsAsStrokes, DEFAULT_INK } from "./draw.ts";
export type { ItemLook, MathDrawOptions } from "./draw.ts";
export { writeOn, writeWindow, morph, matchItems, blendItems, highlight, selectItems } from "./animate.ts";
export type { HighlightOptions, HighlightTarget, ItemMatch } from "./animate.ts";
export { carryIds, withIds, subtreeIds } from "./ids.ts";
export { canvasGlyphs, roughGlyphs } from "./glyphs.ts";
export type { CanvasGlyphsOptions, TextMeasurer } from "./glyphs.ts";
export { flattenPathData, partialLines } from "./strokes.ts";
export type { StrokeGlyph, StrokeGlyphs } from "./strokes.ts";
export { mixColor } from "./color.ts";
export { completingSquareScene } from "../demo/completing-square.ts";
// The explainer kit is reached through this entry until the package's exports map names "./explain"; that needs a
// package.json change, which is not this kit's to make.
export * from "../explain/index.ts";
