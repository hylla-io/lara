/**
 * The seam for handwritten math. A caller passes any StrokeGlyphs (such as handstil's glyph source); paj imports no
 * handwriting package. Stroke paths are SVG path data, flattened here into polylines that can be drawn part way.
 */
import type { Vec2 } from "../vec.ts";

export interface StrokeGlyph {
  /** SVG path data in pixels at the asked size: origin at the glyph's baseline left, y down. One entry per stroke, in writing order. */
  readonly paths: readonly string[];
  readonly width: number;
  readonly height: number;
  readonly depth: number;
}

export interface StrokeGlyphs {
  has(symbol: string): boolean;
  /** size is the font size in pixels; seed varies the hand so two copies of a letter differ, and the same seed draws the same. */
  draw(symbol: string, options: { readonly size: number; readonly seed: number }): StrokeGlyph;
}

const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
const CURVE_STEPS = 8;

/** Path data to polylines, one per subpath. Curves are sampled; an arc becomes a straight line to its end point. */
export function flattenPathData(d: string): Vec2[][] {
  const tokens = d.match(TOKEN) ?? [];
  const out: Vec2[][] = [];
  let current: Vec2[] = [];
  let cmd = "";
  let pos: Vec2 = [0, 0];
  let start: Vec2 = [0, 0];
  let lastCtrl: Vec2 | null = null;
  let lastQuad: Vec2 | null = null;
  let i = 0;
  const num = (): number => {
    const v = Number(tokens[i]);
    i += 1;
    return v;
  };
  const isNum = (): boolean => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i] ?? "");
  const flush = (): void => {
    if (current.length > 1) out.push(current);
    current = [];
  };
  const lineTo = (p: Vec2): void => {
    if (current.length === 0) current.push(pos);
    current.push(p);
    pos = p;
  };
  const cubic = (c1: Vec2, c2: Vec2, end: Vec2): void => {
    const p0 = pos;
    for (let k = 1; k <= CURVE_STEPS; k += 1) {
      const t = k / CURVE_STEPS;
      const u = 1 - t;
      const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
      lineTo([a * p0[0] + b * c1[0] + c * c2[0] + e * end[0], a * p0[1] + b * c1[1] + c * c2[1] + e * end[1]]);
    }
  };
  const quad = (c: Vec2, end: Vec2): void => {
    const p0 = pos;
    for (let k = 1; k <= CURVE_STEPS; k += 1) {
      const t = k / CURVE_STEPS;
      const u = 1 - t;
      lineTo([u * u * p0[0] + 2 * u * t * c[0] + t * t * end[0], u * u * p0[1] + 2 * u * t * c[1] + t * t * end[1]]);
    }
  };
  while (i < tokens.length) {
    if (!isNum()) {
      cmd = tokens[i] ?? "";
      i += 1;
    } else if (cmd === "") {
      i += 1;
      continue;
    }
    const rel = cmd === cmd.toLowerCase();
    const at = (x: number, y: number): Vec2 => (rel ? [pos[0] + x, pos[1] + y] : [x, y]);
    const C = cmd.toUpperCase();
    let ctrl: Vec2 | null = null;
    let qctrl: Vec2 | null = null;
    if (C === "Z") {
      if (current.length > 0) lineTo(start);
      flush();
      pos = start;
      cmd = "";
    } else if (C === "M") {
      flush();
      pos = at(num(), num());
      start = pos;
      current = [pos];
      cmd = rel ? "l" : "L";
    } else if (C === "L") lineTo(at(num(), num()));
    else if (C === "H") lineTo([rel ? pos[0] + num() : num(), pos[1]]);
    else if (C === "V") lineTo([pos[0], rel ? pos[1] + num() : num()]);
    else if (C === "C") {
      const c1 = at(num(), num()), c2 = at(num(), num()), end = at(num(), num());
      cubic(c1, c2, end);
      ctrl = c2;
    } else if (C === "S") {
      const c1: Vec2 = lastCtrl ? [2 * pos[0] - lastCtrl[0], 2 * pos[1] - lastCtrl[1]] : pos;
      const c2 = at(num(), num()), end = at(num(), num());
      cubic(c1, c2, end);
      ctrl = c2;
    } else if (C === "Q") {
      const c = at(num(), num()), end = at(num(), num());
      quad(c, end);
      qctrl = c;
    } else if (C === "T") {
      const c: Vec2 = lastQuad ? [2 * pos[0] - lastQuad[0], 2 * pos[1] - lastQuad[1]] : pos;
      quad(c, at(num(), num()));
      qctrl = c;
    } else if (C === "A") {
      i += 5;
      lineTo(at(num(), num()));
    } else i += 1;
    lastCtrl = ctrl;
    lastQuad = qctrl;
    if (tokens.length > 0 && i > tokens.length) break;
  }
  flush();
  return out.filter((line) => line.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])));
}

const length = (line: readonly Vec2[]): number => {
  let n = 0;
  for (let k = 1; k < line.length; k += 1) {
    const a = line[k - 1] as Vec2, b = line[k] as Vec2;
    n += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return n;
};

/** The first fraction of the lines' total length, in order: how a pen writes them. */
export function partialLines(lines: readonly (readonly Vec2[])[], fraction: number): Vec2[][] {
  const total = lines.reduce((n, l) => n + length(l), 0);
  let left = Math.max(0, Math.min(1, fraction)) * total;
  const out: Vec2[][] = [];
  for (const line of lines) {
    if (left <= 0) break;
    const part: Vec2[] = [];
    for (let k = 0; k < line.length; k += 1) {
      const b = line[k] as Vec2;
      if (k === 0) {
        part.push(b);
        continue;
      }
      const a = line[k - 1] as Vec2;
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= left) {
        part.push(b);
        left -= d;
      } else {
        const t = d === 0 ? 0 : left / d;
        part.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
        left = 0;
        break;
      }
    }
    if (part.length > 1) out.push(part);
  }
  return out;
}
