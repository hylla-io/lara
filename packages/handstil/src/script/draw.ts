/**
 * What a standalone script does with its hand: write text, in a box or free, to SVG. The library
 * and the exported script run this same code, so they draw the same strokes.
 */
import type { Hand } from "../form.ts";
import { type Align, fitText } from "../layout.ts";
import { strokePath } from "../linje.ts";
import { toSvg } from "../svg.ts";
import { type CharBox, write } from "../write.ts";

export interface ScriptOptions {
  /** Unsigned 32-bit: the same seed writes the same strokes. */
  readonly seed: number;
  /** Units per em; in a box, the largest size tried. Default the hand's. */
  readonly size?: number;
  /** A box width: the text is broken into lines and shrunk until it fits. */
  readonly width?: number;
  /** With width, the box height. */
  readonly height?: number;
  readonly align?: Align;
  /** 0..1: 1 tidy (default), toward 0 as loose as the person's samples. */
  readonly clean?: number;
  /** Title of the SVG for a screen reader; default the text. */
  readonly title?: string;
}

export interface ScriptResult {
  readonly svg: string;
  /** One SVG path "d" per stroke, filled outlines in the hand's tool colour. */
  readonly paths: readonly string[];
  readonly width: number;
  readonly height: number;
  readonly boxes: readonly CharBox[];
  /** In a box: the size chosen, and whether the text fitted at the smallest size. */
  readonly size: number;
  readonly fits: boolean;
}

/** The smallest size the box search goes down to, in units per em. */
const MIN_SIZE = 4;

export function drawText(text: string, hand: Hand, options: ScriptOptions): ScriptResult {
  const size = options.size ?? hand.settings.size;
  const title = options.title ?? text;
  const clean = options.clean !== undefined ? { clean: options.clean } : {};
  if (options.width !== undefined) {
    const f = fitText(text, hand, {
      width: options.width,
      ...(options.height !== undefined ? { height: options.height } : {}),
      ...(options.align !== undefined ? { align: options.align } : {}),
      minSize: Math.min(MIN_SIZE, size),
      maxSize: size,
      seed: options.seed,
      title,
      ...clean,
    });
    return {
      svg: f.svg,
      paths: f.strokes.map((s) => strokePath(s, { profile: f.widthProfile }).d),
      width: f.width,
      height: f.height,
      boxes: f.boxes,
      size: f.size,
      fits: f.fits,
    };
  }
  const w = write(text, hand, { seed: options.seed, size, ...clean });
  const drawn = w.strokes.map((s) => strokePath(s, { profile: w.widthProfile }));
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of drawn) if (p.bounds) {
    minX = Math.min(minX, p.bounds.minX);
    minY = Math.min(minY, p.bounds.minY);
    maxX = Math.max(maxX, p.bounds.maxX);
    maxY = Math.max(maxY, p.bounds.maxY);
  }
  const box = Number.isFinite(minX) ? { x: minX - 4, y: minY - 4, width: maxX - minX + 8, height: maxY - minY + 8 } : { x: 0, y: 0, width: 0, height: 0 };
  return {
    svg: toSvg({ strokes: w.strokes, title, profile: w.widthProfile, box }),
    paths: drawn.map((p) => p.d),
    width: box.width,
    height: box.height,
    boxes: w.boxes,
    size,
    fits: true,
  };
}
