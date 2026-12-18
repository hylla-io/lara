/** Shape records to an SVG string, for stills and server-side use. */
import type { Shape } from "./shapes.ts";
import { shapeToNode } from "./svg-node.ts";

const ESCAPES: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes text for SVG or HTML content and attribute values. */
export function escapeXml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ESCAPES[c] ?? c);
}

/** The elements only, without the outer svg tag. */
export function shapesToSvg(shapes: readonly Shape[]): string {
  let out = "";
  for (const shape of shapes) {
    const node = shapeToNode(shape);
    let attrs = "";
    for (const [name, value] of Object.entries(node.attrs)) attrs += " " + name + '="' + escapeXml(value) + '"';
    out += node.text === null ? "<" + node.tag + attrs + "/>" : "<" + node.tag + attrs + ">" + escapeXml(node.text) + "</" + node.tag + ">";
  }
  return out;
}

export interface SvgDocumentOptions {
  readonly width: number;
  readonly height: number;
  /** Fill for a full-size background rectangle; omit for a transparent still. */
  readonly background?: string;
  /** Accessible name of the picture, written as its title. */
  readonly title?: string;
  /** Longer text alternative, written as its desc. */
  readonly description?: string;
}

/** A standalone svg element around the given shapes. */
export function svgDocument(shapes: readonly Shape[], options: SvgDocumentOptions): string {
  const { width, height } = options;
  const parts: string[] = [];
  parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + width + " " + height + '" role="img"' + (options.title === undefined ? "" : ' aria-label="' + escapeXml(options.title) + '"') + ">");
  if (options.title !== undefined) parts.push("<title>" + escapeXml(options.title) + "</title>");
  if (options.description !== undefined) parts.push("<desc>" + escapeXml(options.description) + "</desc>");
  if (options.background !== undefined) parts.push('<rect width="' + width + '" height="' + height + '" fill="' + escapeXml(options.background) + '"/>');
  parts.push(shapesToSvg(shapes));
  parts.push("</svg>");
  return parts.join("");
}
