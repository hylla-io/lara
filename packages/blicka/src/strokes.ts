/** Pen strokes drawn as an SVG page, so a model can look at them like a photo. */
// Relative path until the workspace links "linje" into this package; then import from "linje".
import { type Stroke, strokePath } from "linje";

export interface StrokesInput {
  readonly kind: "strokes";
  readonly strokes: readonly Stroke[];
  /** The page size, in the strokes' own units. */
  readonly width: number;
  readonly height: number;
}

const escapeAttr = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * The strokes as a standalone SVG document on a white page, ink in each stroke's colour.
 * Eraser strokes paint the page colour, in drawing order, so they hide what lies under them.
 */
export function strokesToSvg(options: { strokes: readonly Stroke[]; width: number; height: number; background?: string }): string {
  const { width, height } = options;
  if (!(width > 0 && height > 0 && Number.isFinite(width) && Number.isFinite(height))) {
    throw new RangeError("blicka strokesToSvg: width and height must be positive numbers");
  }
  const page = escapeAttr(options.background ?? "#ffffff");
  const paths = options.strokes.map((stroke) => {
    const p = strokePath(stroke);
    const fill = stroke.meta.tool === "eraser" ? page : escapeAttr(stroke.meta.color);
    const opacity = stroke.meta.tool === "eraser" ? 1 : Math.round(p.opacity * 1000) / 1000;
    return `<path d="${p.d}" fill="${fill}" fill-opacity="${opacity}" fill-rule="nonzero"/>`;
  });
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<rect width="100%" height="100%" fill="${page}"/>`,
    ...paths,
    "</svg>",
  ].join("\n");
}
