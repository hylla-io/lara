/** Small SVG helpers for "My hand": nodes, never HTML text, and ink drawn the way the pen profile writes. */
import { type Stroke, strokePath } from "linje";
import { pathOptions, type PenProfile, steadySamples } from "./pen-profile.ts";

export const SVG_NS = "http://www.w3.org/2000/svg";

export function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string> = {}): SVGElementTagNameMap[K] {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  return n;
}

/** One stroke's outline as the pen profile draws it: steadied, then linje's width model. */
export function inkD(stroke: Stroke, pen: PenProfile): { d: string; opacity: number } {
  const steady = pen.steady > 0 ? { ...stroke, samples: steadySamples(stroke.samples, pen.steady) } : stroke;
  const p = strokePath(steady, pathOptions(pen));
  return { d: p.d, opacity: p.opacity };
}

/** A path element for a stroke, filled with the text colour. */
export function inkPath(stroke: Stroke, pen: PenProfile, cls = "hand-ink"): SVGPathElement {
  const { d, opacity } = inkD(stroke, pen);
  const el = svgEl("path", { d, class: cls });
  if (opacity < 1) el.setAttribute("fill-opacity", opacity.toFixed(2));
  return el;
}
