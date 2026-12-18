/** Strokes as an SVG picture with a name, built as nodes; no text is ever set as HTML. */
import { type Stroke, strokePath, type WidthProfile } from "linje";

const SVG_NS = "http://www.w3.org/2000/svg";

export function strokesSvg(options: { readonly strokes: readonly Stroke[]; readonly profile?: WidthProfile | undefined; readonly label: string; readonly className?: string }): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of options.strokes) {
    const out = strokePath(s, options.profile ? { profile: options.profile } : {});
    if (out.bounds) {
      minX = Math.min(minX, out.bounds.minX);
      minY = Math.min(minY, out.bounds.minY);
      maxX = Math.max(maxX, out.bounds.maxX);
      maxY = Math.max(maxY, out.bounds.maxY);
    }
    const p = document.createElementNS(SVG_NS, "path");
    p.setAttribute("d", out.d);
    p.setAttribute("fill", "currentColor");
    svg.append(p);
  }
  if (!Number.isFinite(minX)) [minX, minY, maxX, maxY] = [0, 0, 1, 1];
  const pad = 4;
  const w = Math.ceil(maxX - minX + 2 * pad);
  const h = Math.ceil(maxY - minY + 2 * pad);
  svg.setAttribute("viewBox", [minX - pad, minY - pad, w, h].map((v) => v.toFixed(1)).join(" "));
  svg.setAttribute("width", String(w));
  svg.setAttribute("height", String(h));
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", options.label);
  if (options.className) svg.setAttribute("class", options.className);
  return svg;
}
