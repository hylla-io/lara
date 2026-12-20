/**
 * Temporary guides: a box dragged out on the page shows writing guides inside it (lines with a
 * baseline and an x-height band as training draws them, a grid, or dots), at a spacing the person
 * sets, turned to any angle of its own. "Done" takes the box away; nothing but the ink is ever kept
 * (guides are this device's overlay: never synced, never in the picture sent to the reader).
 *
 * "Keep my lines straight" (off unless switched on): after a line is written inside the box, its
 * baseline is fitted and the line is moved, rigidly (a turn and a shift, never a reshaping), onto
 * the nearest guide. Plain data and pure maths here; guides-view.ts is the DOM.
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export const GUIDE_KINDS = ["lines", "grid", "dots"] as const;
export type GuideKind = (typeof GUIDE_KINDS)[number];
export const GUIDE_WORDS: Readonly<Record<GuideKind, string>> = { lines: "Lines", grid: "Grid", dots: "Dots" };

/** A box of guides, in page units: its centre, size, its own turn (radians, clockwise), and how it guides. */
export interface GuideBox {
  readonly cx: number;
  readonly cy: number;
  readonly w: number;
  readonly h: number;
  readonly angle: number;
  readonly kind: GuideKind;
  /** From one baseline to the next, in page units. */
  readonly pitch: number;
  /** The x-height as a share of the pitch. */
  readonly xRatio: number;
  readonly straighten: boolean;
}

export const PITCH = { min: 16, max: 160, step: 4, fallback: 40 } as const;
export const X_RATIO = 0.4;
/** The smallest box, in page units, so a slip of the pen makes no box. */
export const MIN_BOX = 24;
/** Where the baseline sits in each row, from the row's top, as a share of the pitch: room above for capitals, below for descenders. */
export const BASE_AT = 0.7;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const clampPitch = (p: number): number => clamp(Math.round(p / PITCH.step) * PITCH.step, PITCH.min, PITCH.max);

/** The little of a trained hand the spacing needs (handstil Hand). */
export interface HandSize {
  readonly settings: { readonly size: number; readonly lineHeight: number };
  readonly metrics: { readonly xHeight: number };
}

/** The spacing to start with: the trained hand's line height and x-height when there is a hand, else a plain size. */
export function startingPitch(hand: HandSize | null): { readonly pitch: number; readonly xRatio: number } {
  if (hand === null) return { pitch: PITCH.fallback, xRatio: X_RATIO };
  const pitch = hand.settings.size * hand.settings.lineHeight;
  const x = hand.settings.size * hand.metrics.xHeight;
  if (!(pitch > 0) || !(x > 0)) return { pitch: PITCH.fallback, xRatio: X_RATIO };
  return { pitch: clampPitch(pitch), xRatio: clamp(x / pitch, 0.2, 0.6) };
}

/** A box from a drag between two page points, upright on the page. Null for a drag too small to be one. */
export function boxFromDrag(a: Point, b: Point, start: { readonly pitch: number; readonly xRatio: number }, kind: GuideKind = "lines"): GuideBox | null {
  const w = Math.abs(b.x - a.x);
  const h = Math.abs(b.y - a.y);
  if (w < MIN_BOX || h < MIN_BOX) return null;
  return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, w, h, angle: 0, kind, pitch: start.pitch, xRatio: start.xRatio, straighten: false };
}

/** A page point in the box's own frame: u along the lines from the box's left edge, v down from its top edge. */
export function toBox(p: Point, b: GuideBox): Point {
  const dx = p.x - b.cx;
  const dy = p.y - b.cy;
  const c = Math.cos(-b.angle);
  const s = Math.sin(-b.angle);
  return { x: dx * c - dy * s + b.w / 2, y: dx * s + dy * c + b.h / 2 };
}

/** A point of the box's frame on the page. */
export function fromBox(q: Point, b: GuideBox): Point {
  const dx = q.x - b.w / 2;
  const dy = q.y - b.h / 2;
  const c = Math.cos(b.angle);
  const s = Math.sin(b.angle);
  return { x: dx * c - dy * s + b.cx, y: dx * s + dy * c + b.cy };
}

export const inside = (p: Point, b: GuideBox): boolean => {
  const q = toBox(p, b);
  return q.x >= 0 && q.y >= 0 && q.x <= b.w && q.y <= b.h;
};

/** The box's corners on the page, clockwise from its top left. */
export function corners(b: GuideBox): [Point, Point, Point, Point] {
  return [fromBox({ x: 0, y: 0 }, b), fromBox({ x: b.w, y: 0 }, b), fromBox({ x: b.w, y: b.h }, b), fromBox({ x: 0, y: b.h }, b)];
}

/** Each row's baseline, in the box's frame (v from the top). */
export function baselines(b: GuideBox): number[] {
  const out: number[] = [];
  for (let v = b.pitch * BASE_AT; v <= b.h + 1e-9; v += b.pitch) out.push(v);
  return out;
}

export interface GuideMarks {
  /** Lines to stroke, page units. */
  readonly lines: readonly (readonly [Point, Point])[];
  /** Fainter lines (the x-line, a grid's lines between the main ones). */
  readonly faint: readonly (readonly [Point, Point])[];
  /** The x-height bands, as four page points each. */
  readonly bands: readonly (readonly [Point, Point, Point, Point])[];
  readonly dots: readonly Point[];
}

/** What to draw inside the box, in page units; nothing is drawn past its edges. */
export function guideMarks(b: GuideBox): GuideMarks {
  const lines: [Point, Point][] = [];
  const faint: [Point, Point][] = [];
  const bands: [Point, Point, Point, Point][] = [];
  const dots: Point[] = [];
  const row = (v: number): [Point, Point] => [fromBox({ x: 0, y: v }, b), fromBox({ x: b.w, y: v }, b)];
  const col = (u: number): [Point, Point] => [fromBox({ x: u, y: 0 }, b), fromBox({ x: u, y: b.h }, b)];
  if (b.kind === "lines") {
    for (const base of baselines(b)) {
      const x = Math.max(0, base - b.pitch * b.xRatio);
      lines.push(row(base));
      faint.push(row(x));
      bands.push([fromBox({ x: 0, y: x }, b), fromBox({ x: b.w, y: x }, b), fromBox({ x: b.w, y: base }, b), fromBox({ x: 0, y: base }, b)]);
    }
  } else {
    const step = b.pitch / 2;
    for (let v = step, k = 1; v < b.h; v += step, k++) (k % 2 === 0 ? lines : faint).push(row(v));
    if (b.kind === "grid") for (let u = step, k = 1; u < b.w; u += step, k++) (k % 2 === 0 ? lines : faint).push(col(u));
    else {
      lines.length = 0;
      faint.length = 0;
      for (let v = step; v < b.h; v += step) for (let u = step; u < b.w; u += step) dots.push(fromBox({ x: u, y: v }, b));
    }
  }
  return { lines, faint, bands, dots };
}

/** The row a page point is written in: the guide line its baseline is nearest; null outside the box. */
export function rowAt(p: Point, b: GuideBox): number | null {
  if (!inside(p, b)) return null;
  const q = toBox(p, b);
  return Math.max(0, Math.floor(q.y / b.pitch));
}

/** A fitted baseline in the box's frame: v = a + slope·u, from n bottoms, over u from u0 to u1. */
export interface BaselineFit {
  readonly a: number;
  readonly slope: number;
  readonly n: number;
  readonly u0: number;
  readonly u1: number;
}

/** The steepest a written line may lean and still be nudged: past this it is not a line of writing. */
export const MAX_LEAN = (12 * Math.PI) / 180;

/**
 * The baseline of a written line, from where each stroke comes lowest (in the box's frame): a
 * least-squares line, then again without the bottoms far from it (a descender, a crossbar), twice.
 * Null with fewer than three bottoms left, or a line leaning past MAX_LEAN.
 */
export function fitBaseline(strokes: readonly (readonly Point[])[], tolerance: number): BaselineFit | null {
  let pts = strokes.filter((s) => s.length > 0).map((s) => s.reduce((lo, q) => (q.y > lo.y ? q : lo), s[0]!));
  if (pts.length < 3) return null;
  const fit = (ps: readonly Point[]): { a: number; slope: number } => {
    const n = ps.length;
    const mx = ps.reduce((t, p) => t + p.x, 0) / n;
    const my = ps.reduce((t, p) => t + p.y, 0) / n;
    let sxx = 0;
    let sxy = 0;
    for (const p of ps) {
      sxx += (p.x - mx) ** 2;
      sxy += (p.x - mx) * (p.y - my);
    }
    const slope = sxx > 0 ? sxy / sxx : 0;
    return { a: my - slope * mx, slope };
  };
  let f = fit(pts);
  for (let round = 0; round < 2; round++) {
    const kept = pts.filter((p) => Math.abs(p.y - (f.a + f.slope * p.x)) <= tolerance);
    if (kept.length < 3) break;
    pts = kept;
    f = fit(pts);
  }
  if (pts.length < 3 || Math.abs(Math.atan(f.slope)) > MAX_LEAN) return null;
  const us = strokes.flat().map((q) => q.x);
  return { a: f.a, slope: f.slope, n: pts.length, u0: Math.min(...us), u1: Math.max(...us) };
}

/** A rigid move on the page: a turn by `angle` about `about`, then a shift. */
export interface Rigid {
  readonly angle: number;
  readonly about: Point;
  readonly dx: number;
  readonly dy: number;
}

/**
 * The move that lays a fitted line on the nearest guide: turned level with the box's lines about
 * the middle of the line, then shifted across to the nearest baseline. Null when the line already
 * lies on it (within a tenth of a degree and a third of a unit).
 */
export function nudgeFor(fit: BaselineFit, b: GuideBox): Rigid | null {
  const um = (fit.u0 + fit.u1) / 2;
  const vm = fit.a + fit.slope * um;
  const bases = baselines(b);
  if (bases.length === 0) return null;
  const target = bases.reduce((best, v) => (Math.abs(v - vm) < Math.abs(best - vm) ? v : best), bases[0]!);
  const turn = -Math.atan(fit.slope);
  const dv = target - vm;
  if (Math.abs(turn) < (0.1 * Math.PI) / 180 && Math.abs(dv) < 1 / 3) return null;
  // The box's v axis on the page.
  const vx = -Math.sin(b.angle);
  const vy = Math.cos(b.angle);
  return { angle: turn, about: fromBox({ x: um, y: vm }, b), dx: vx * dv, dy: vy * dv };
}

/** A page point moved by a rigid move. */
export function moveRigid<T extends Point>(p: T, m: Rigid): T {
  const c = Math.cos(m.angle);
  const s = Math.sin(m.angle);
  const dx = p.x - m.about.x;
  const dy = p.y - m.about.y;
  return { ...p, x: m.about.x + dx * c - dy * s + m.dx, y: m.about.y + dx * s + dy * c + m.dy };
}

/** Part of a rigid move, for the settle: 0 is where the ink was, 1 the whole move. */
export const partOf = (m: Rigid, t: number): Rigid => ({ angle: m.angle * t, about: m.about, dx: m.dx * t, dy: m.dy * t });

/** The box moved, resized from its bottom-right corner (in its own frame), or turned. */
export function moveBox(b: GuideBox, dx: number, dy: number): GuideBox {
  return { ...b, cx: b.cx + dx, cy: b.cy + dy };
}

/** Resized by du, dv along its own axes, its top-left corner staying where it is. */
export function resizeBox(b: GuideBox, du: number, dv: number): GuideBox {
  const w = Math.max(MIN_BOX, b.w + du);
  const h = Math.max(MIN_BOX, b.h + dv);
  const tl = fromBox({ x: 0, y: 0 }, b);
  const c = Math.cos(b.angle);
  const s = Math.sin(b.angle);
  // The new centre is half the new size from the same top-left corner, along the box's axes.
  return { ...b, w, h, cx: tl.x + (w / 2) * c - (h / 2) * s, cy: tl.y + (w / 2) * s + (h / 2) * c };
}

export function turnBox(b: GuideBox, angle: number): GuideBox {
  let a = angle % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a <= -Math.PI) a += Math.PI * 2;
  return { ...b, angle: a + 0 };
}

/** The spacing in plain words: "lines 40 apart". */
export const pitchWords = (b: GuideBox): string => (b.kind === "lines" ? "Lines " : b.kind === "grid" ? "Squares " : "Dots ") + Math.round(b.kind === "lines" ? b.pitch : b.pitch / 2) + " apart";
