/**
 * Writing along a curve, as on a bottle's label: the text is written on a straight baseline,
 * then each letter is carried to its place on the path and turned to the path's direction there.
 */
import { HandError, type Hand, type ToolProfile } from "./form.ts";
import type { Sample, Stroke, WidthProfile } from "./linje.ts";
import { toSvg } from "./svg.ts";
import { charsOf, checkSeed, compose, itemsFor, mergeSettings, messOf, type SettingsOverride } from "./write.ts";

type Xy = { readonly x: number; readonly y: number };

/** The most points a path may flatten to; it bounds the work a hostile path string can cause. */
export const MAX_PATH_POINTS = 20_000;
/** Straight pieces a curve is cut into: about one per unit of its length, within these bounds. */
const MIN_STEPS = 8;
const MAX_STEPS = 512;
/** Units of curve per straight piece. */
const STEP_LENGTH = 1;

function stepsFor(length: number): number {
  return Math.min(MAX_STEPS, Math.max(MIN_STEPS, Math.ceil(length / STEP_LENGTH)));
}

function bad(problem: string): HandError {
  return new HandError({ path: "path", problem });
}

/**
 * The points of an SVG path's first subpath, curves and arcs cut into straight pieces. Reads
 * M, L, H, V, C, S, Q, T, A and Z, absolute and relative. Later subpaths are refused, since a
 * line of text follows one curve.
 */
export function flattenSvgPath(d: string): Xy[] {
  if (d.length > 100_000) throw bad("longer than 100000 characters");
  if (!/^[\sMmLlHhVvCcSsQqTtAaZz0-9eE.,+-]*$/.test(d)) throw bad("holds a character that is not part of SVG path data");
  const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const out: Xy[] = [];
  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let sx = 0;
  let sy = 0;
  let ctrl: Xy | undefined;
  let lastCmd = "";
  const num = (): number => {
    const t = tokens[i];
    if (t === undefined || /[A-Za-z]/.test(t)) throw bad(`expected a number after "${cmd}"`);
    i += 1;
    return Number(t);
  };
  const push = (p: Xy): void => {
    if (out.length >= MAX_PATH_POINTS) throw bad(`flattens to more than ${MAX_PATH_POINTS} points`);
    out.push(p);
  };
  const cubic = (p1: Xy, p2: Xy, p3: Xy): void => {
    const p0 = { x: cx, y: cy };
    // The control polygon is never shorter than the curve, so it bounds the pieces needed.
    const steps = stepsFor(Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(p3.x - p2.x, p3.y - p2.y));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      push({
        x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
      });
    }
  };
  const quad = (p1: Xy, p2: Xy): void => {
    const p0 = { x: cx, y: cy };
    const steps = stepsFor(Math.hypot(p1.x - p0.x, p1.y - p0.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const u = 1 - t;
      push({ x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y });
    }
  };
  // Endpoint to centre form, as in SVG 1.1 appendix F.6.5.
  const arcTo = (rx0: number, ry0: number, rot: number, large: boolean, sweep: boolean, x: number, y: number): void => {
    let rx = Math.abs(rx0);
    let ry = Math.abs(ry0);
    if (rx === 0 || ry === 0 || (x === cx && y === cy)) {
      push({ x, y });
      return;
    }
    const phi = (rot * Math.PI) / 180;
    const cos = Math.cos(phi);
    const sin = Math.sin(phi);
    const dx = (cx - x) / 2;
    const dy = (cy - y) / 2;
    const x1 = cos * dx + sin * dy;
    const y1 = -sin * dx + cos * dy;
    const lambda = (x1 * x1) / (rx * rx) + (y1 * y1) / (ry * ry);
    if (lambda > 1) {
      rx *= Math.sqrt(lambda);
      ry *= Math.sqrt(lambda);
    }
    const num2 = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
    const den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
    const coef = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, num2 / den));
    const cxp = (coef * rx * y1) / ry;
    const cyp = (-coef * ry * x1) / rx;
    const ccx = cos * cxp - sin * cyp + (cx + x) / 2;
    const ccy = sin * cxp + cos * cyp + (cy + y) / 2;
    const angle = (ux: number, uy: number, vx: number, vy: number): number => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const t1 = angle(1, 0, (x1 - cxp) / rx, (y1 - cyp) / ry);
    let dt = angle((x1 - cxp) / rx, (y1 - cyp) / ry, (-x1 - cxp) / rx, (-y1 - cyp) / ry);
    if (!sweep && dt > 0) dt -= 2 * Math.PI;
    if (sweep && dt < 0) dt += 2 * Math.PI;
    const steps = stepsFor(Math.abs(dt) * Math.max(rx, ry));
    for (let k = 1; k <= steps; k++) {
      const t = t1 + (dt * k) / steps;
      const ex = rx * Math.cos(t);
      const ey = ry * Math.sin(t);
      push(k === steps ? { x, y } : { x: cos * ex - sin * ey + ccx, y: sin * ex + cos * ey + ccy });
    }
  };
  while (i < tokens.length) {
    const t = tokens[i]!;
    if (/[A-Za-z]/.test(t)) {
      cmd = t;
      i += 1;
      if ((cmd === "M" || cmd === "m") && out.length > 0) throw bad("holds more than one subpath; give one curve");
    } else if (cmd === "") throw bad("must start with M");
    if (out.length === 0 && cmd !== "M" && cmd !== "m") throw bad("must start with M");
    else if (cmd === "M") cmd = "L";
    else if (cmd === "m") cmd = "l";
    const rel = cmd === cmd.toLowerCase();
    const ox = rel ? cx : 0;
    const oy = rel ? cy : 0;
    switch (cmd.toUpperCase()) {
      case "M": {
        cx = ox + num();
        cy = oy + num();
        sx = cx;
        sy = cy;
        push({ x: cx, y: cy });
        ctrl = undefined;
        break;
      }
      case "L": {
        cx = ox + num();
        cy = oy + num();
        push({ x: cx, y: cy });
        ctrl = undefined;
        break;
      }
      case "H": {
        cx = ox + num();
        push({ x: cx, y: cy });
        ctrl = undefined;
        break;
      }
      case "V": {
        cy = oy + num();
        push({ x: cx, y: cy });
        ctrl = undefined;
        break;
      }
      case "C": {
        const p1 = { x: ox + num(), y: oy + num() };
        const p2 = { x: ox + num(), y: oy + num() };
        const p3 = { x: ox + num(), y: oy + num() };
        cubic(p1, p2, p3);
        [cx, cy, ctrl] = [p3.x, p3.y, p2];
        break;
      }
      case "S": {
        const p1 = ctrl && /[CcSs]/.test(lastCmd) ? { x: 2 * cx - ctrl.x, y: 2 * cy - ctrl.y } : { x: cx, y: cy };
        const p2 = { x: ox + num(), y: oy + num() };
        const p3 = { x: ox + num(), y: oy + num() };
        cubic(p1, p2, p3);
        [cx, cy, ctrl] = [p3.x, p3.y, p2];
        break;
      }
      case "Q": {
        const p1 = { x: ox + num(), y: oy + num() };
        const p2 = { x: ox + num(), y: oy + num() };
        quad(p1, p2);
        [cx, cy, ctrl] = [p2.x, p2.y, p1];
        break;
      }
      case "T": {
        const p1 = ctrl && /[QqTt]/.test(lastCmd) ? { x: 2 * cx - ctrl.x, y: 2 * cy - ctrl.y } : { x: cx, y: cy };
        const p2 = { x: ox + num(), y: oy + num() };
        quad(p1, p2);
        [cx, cy, ctrl] = [p2.x, p2.y, p1];
        break;
      }
      case "A": {
        const rx = num();
        const ry = num();
        const rot = num();
        const large = num() !== 0;
        const sweep = num() !== 0;
        const x = ox + num();
        const y = oy + num();
        arcTo(rx, ry, rot, large, sweep, x, y);
        [cx, cy, ctrl] = [x, y, undefined];
        break;
      }
      case "Z": {
        cx = sx;
        cy = sy;
        push({ x: cx, y: cy });
        ctrl = undefined;
        break;
      }
      default:
        throw bad(`cannot read "${cmd}"`);
    }
    lastCmd = cmd;
    if (cmd === "Z" || cmd === "z") cmd = "";
  }
  if (out.length < 2) throw bad("needs at least two points");
  return out;
}

/** A path ready to be walked: points, and the distance along it at each. */
interface Walk {
  readonly points: readonly Xy[];
  readonly lengths: readonly number[];
  readonly total: number;
}

function walkOf(points: readonly Xy[]): Walk {
  const kept: Xy[] = [];
  for (const p of points) {
    if (!(Number.isFinite(p.x) && Number.isFinite(p.y))) throw bad("holds a point that is not a finite number");
    const last = kept[kept.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) kept.push({ x: p.x, y: p.y });
  }
  if (kept.length < 2) throw bad("needs at least two distinct points");
  const lengths = [0];
  for (let i = 1; i < kept.length; i++) lengths.push(lengths[i - 1]! + Math.hypot(kept[i]!.x - kept[i - 1]!.x, kept[i]!.y - kept[i - 1]!.y));
  return { points: kept, lengths, total: lengths[lengths.length - 1]! };
}

/** The point and direction at distance `s` along the path; past either end it goes on straight. */
export function pointAt(walk: Walk, s: number): { x: number; y: number; angle: number } {
  const { points, lengths } = walk;
  let lo = 0;
  let hi = points.length - 1;
  if (s <= 0) hi = 1;
  else if (s >= walk.total) lo = points.length - 2;
  else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lengths[mid]! <= s) lo = mid;
      else hi = mid;
    }
  }
  const a = points[lo]!;
  const b = points[lo + 1]!;
  const seg = lengths[lo + 1]! - lengths[lo]!;
  const t = (s - lengths[lo]!) / seg;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, angle: Math.atan2(b.y - a.y, b.x - a.x) };
}

export interface PathOptions {
  /** Points in output units, or an SVG path string with one subpath. */
  readonly path: readonly Xy[] | string;
  readonly seed: number;
  /** Output units per em; defaults to the hand's size. */
  readonly size?: number;
  /** Where on the path the text sits: from its start, centred, or ending at its end. Default "start". */
  readonly align?: "start" | "center" | "end";
  /** Distance along the path added after aligning, in output units. */
  readonly offset?: number;
  readonly clean?: number;
  readonly tool?: string | ToolProfile;
  readonly settings?: SettingsOverride;
  readonly idPrefix?: string;
  readonly title?: string;
}

export interface PathLetter {
  readonly index: number;
  readonly char: string;
  /** Where the letter's baseline centre sits on the path, and its turn in degrees. */
  readonly x: number;
  readonly y: number;
  readonly angle: number;
}

export interface WrittenOnPath {
  readonly strokes: readonly Stroke[];
  readonly svg: string;
  readonly letters: readonly PathLetter[];
  /** Length of the path and of the writing along it, in output units. */
  readonly pathLength: number;
  readonly textLength: number;
  /** The writing runs past an end of the path; the letters there go on along its end directions. */
  readonly overflow: boolean;
  readonly widthProfile: WidthProfile;
}

/**
 * Writes one line of text along a path. Each letter is moved as one piece and turned to the
 * path's direction under its middle, so letters keep their shape on a curve; a joining line
 * between letters bends with the path. Line breaks are written as spaces.
 */
export function writeOnPath(text: string, hand: Hand, options: PathOptions): WrittenOnPath {
  checkSeed(options.seed);
  messOf(options.clean);
  const align = options.align ?? "start";
  if (!["start", "center", "end"].includes(align)) throw new HandError({ path: "align", problem: "must be start, center or end" });
  const offset = options.offset ?? 0;
  if (!Number.isFinite(offset)) throw new HandError({ path: "offset", problem: "must be a finite number" });
  const walk = walkOf(typeof options.path === "string" ? flattenSvgPath(options.path) : options.path);
  const chars = charsOf(text).map((c) => (c === "\n" ? " " : c));
  const settings = mergeSettings(hand.settings, options.settings);
  const size = options.size ?? settings.size;
  if (!(Number.isFinite(size) && size > 0)) throw new HandError({ path: "size", problem: "must be a positive number" });
  const flat = compose({
    items: itemsFor(chars, hand, options.seed),
    hand,
    settings,
    seed: options.seed,
    x: 0,
    y: 0,
    size,
    ...(options.tool !== undefined ? { tool: options.tool } : {}),
    ...(options.clean !== undefined ? { clean: options.clean } : {}),
    idPrefix: options.idPrefix ?? "h",
  });
  const last = flat.boxes[flat.boxes.length - 1];
  const textLength = last ? last.x + last.width : 0;
  const start = (align === "start" ? 0 : align === "end" ? walk.total - textLength : (walk.total - textLength) / 2) + offset;
  // The direction is read across a quarter em each way, so a letter turns smoothly along a
  // flattened curve instead of jumping from one straight piece to the next.
  const reach = size / 4;
  const at = (s: number): ReturnType<typeof pointAt> => {
    const p = pointAt(walk, s);
    const a = pointAt(walk, s - reach);
    const b = pointAt(walk, s + reach);
    return { x: p.x, y: p.y, angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  const letters = new Map<number, { anchor: number; at: ReturnType<typeof pointAt> }>();
  for (const b of flat.boxes) {
    if (b.key === undefined) continue;
    const anchor = b.x + b.width / 2;
    letters.set(b.index, { anchor, at: at(start + anchor) });
  }
  const place = (s: Sample, owner: number): Sample => {
    const l = letters.get(owner);
    // A joining line has no letter: each of its points goes to the path under it.
    const anchor = l?.anchor ?? s.x;
    const p = l?.at ?? at(start + s.x);
    const dx = s.x - anchor;
    const dy = s.y;
    const c = Math.cos(p.angle);
    const n = Math.sin(p.angle);
    return { ...s, x: p.x + c * dx - n * dy, y: p.y + n * dx + c * dy };
  };
  const strokes = flat.strokes.map((stroke, k) => ({
    meta: stroke.meta,
    samples: stroke.samples.map((s, i) => place(s, flat.owners[k]?.[i] ?? -1)),
  }));
  const placed: PathLetter[] = flat.boxes
    .filter((b) => b.key !== undefined)
    .map((b) => {
      const l = letters.get(b.index)!;
      return { index: b.index, char: b.char, x: l.at.x, y: l.at.y, angle: (l.at.angle * 180) / Math.PI };
    });
  return {
    strokes,
    svg: toSvg({ strokes, title: options.title ?? chars.join(""), profile: flat.widthProfile }),
    letters: placed,
    pathLength: walk.total,
    textLength,
    overflow: start < -1e-9 || start + textLength > walk.total + 1e-9,
    widthProfile: flat.widthProfile,
  };
}
