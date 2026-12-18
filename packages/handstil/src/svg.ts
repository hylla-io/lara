/** One SVG string from written strokes, through linje's outlines, for stills and tests. */
import { type Stroke, strokePath, type WidthProfile } from "./linje.ts";

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function fmt(v: number): string {
  return String(Math.round(v * 100) / 100 + 0);
}

/**
 * The strokes as filled outlines in one <svg>. `title` names the picture for a screen reader,
 * usually the text that was written. The picture does not move, so it needs no motion setting.
 */
export function toSvg(options: {
  strokes: readonly Stroke[];
  title: string;
  profile?: WidthProfile;
  padding?: number;
  background?: string;
  /** A fixed picture area in output units, in place of the ink's bounds plus padding. */
  box?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}): string {
  const padding = options.padding ?? 4;
  const parts: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const stroke of options.strokes) {
    const path = strokePath(stroke, options.profile ? { profile: options.profile } : {});
    if (path.bounds) {
      minX = Math.min(minX, path.bounds.minX);
      minY = Math.min(minY, path.bounds.minY);
      maxX = Math.max(maxX, path.bounds.maxX);
      maxY = Math.max(maxY, path.bounds.maxY);
    }
    const opacity = path.opacity < 1 ? ` fill-opacity="${fmt(path.opacity)}"` : "";
    parts.push(`<path d="${path.d}" fill="${escapeXml(stroke.meta.color)}"${opacity}/>`);
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    maxX = 0;
    maxY = 0;
  }
  const x = options.box ? options.box.x : minX - padding;
  const y = options.box ? options.box.y : minY - padding;
  const w = options.box ? options.box.width : maxX - minX + 2 * padding;
  const h = options.box ? options.box.height : maxY - minY + 2 * padding;
  const bg = options.background
    ? `<rect x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" fill="${escapeXml(options.background)}"/>`
    : "";
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)}" ` +
    `width="${fmt(w)}" height="${fmt(h)}" role="img" aria-labelledby="handstil-title">` +
    `<title id="handstil-title">${escapeXml(options.title)}</title>${bg}<g>${parts.join("")}</g></svg>`
  );
}
