/** The number line: intervals with open and closed ends, and marked points. */
import type { Vec2 } from "../vec.ts";
import { checked, fail, ordered, S, type Schema } from "./check.ts";
import { texReads, texWords } from "./expr.ts";
import { math } from "../math/object.ts";
import { arrow, explainScene, fmt, laidOut, layoutOf, niceStep, ring, ticksOf, type ExplainOptions, type ExplainRole, type ExplainScene, type Slot } from "./kit.ts";

export interface IntervalData {
  /** null for minus infinity. */
  readonly from: number | null;
  /** null for infinity. */
  readonly to: number | null;
  readonly left?: "open" | "closed";
  readonly right?: "open" | "closed";
  /** LaTeX shown above it; its interval notation by default. */
  readonly label?: string;
}

export interface NumberLineData {
  readonly range: readonly [number, number];
  readonly intervals?: readonly IntervalData[];
  readonly points?: readonly { readonly at: number; readonly label?: string }[];
}

const END = S.oneOf("open", "closed");
export const NUMBER_LINE_SCHEMA: Schema = S.obj({
  range: S.pair(S.num()),
  intervals: S.list(S.obj({ from: S.maybeNull(S.num()), to: S.maybeNull(S.num()), left: END, right: END, label: S.str(60) }, ["left", "right", "label"]), 4),
  points: S.list(S.obj({ at: S.num(), label: S.str(40) }, ["label"]), 6),
}, ["intervals", "points"]);
export const NUMBER_LINE_PARTS = { line: "axis", first: "a", second: "b", third: "d", fourth: "e", point: "highlight" } as const satisfies Record<string, ExplainRole>;
const ORDER = ["first", "second", "third", "fourth"] as const;

/** Interval notation for an interval, as LaTeX: [1, 3) or (-\infty, 2]. */
export function intervalTex(iv: IntervalData): string {
  const l = iv.from === null || (iv.left ?? "closed") === "open" ? "(" : "[";
  const r = iv.to === null || (iv.right ?? "closed") === "open" ? ")" : "]";
  return l + (iv.from === null ? "-\\infty" : fmt(iv.from)) + ", " + (iv.to === null ? "\\infty" : fmt(iv.to)) + r;
}

const endWords = (v: number | null, end: "open" | "closed" | undefined, inf: string): string =>
  v === null ? inf : fmt(v) + ((end ?? "closed") === "open" ? ", not included" : ", included");

/** Pixels from the line up to the first interval, and between intervals. */
const LEVEL_PX = 54;
const LEVEL_STEP_PX = 60;
/** Room the picture takes above the line (four intervals and their labels) and below it (tick and point labels). */
const ABOVE_PX = 312;
const BELOW_PX = 144;

/**
 * Which tick labels a line of ticks shows: every one when they have room, else every 2nd, 5th or 10th (a tick at 0
 * always among them), the fewest left out so that no two labels at size come closer than 10 pixels. A label's width
 * is measured as the formula kvot lays out.
 */
export function labelEvery(ticks: readonly number[], step: number, scale: number, size: number): number {
  const widest = ticks.reduce((w, v) => Math.max(w, math(fmt(v), { at: [0, 0], size }).width), 0);
  for (const k of [1, 2, 5, 10, 20]) if (step * k * scale >= widest + 10) return k;
  return 40;
}

/** Room between two point labels on one row, in pixels. */
const LABEL_GAP = 8;

/**
 * How crowded points on the line are drawn: one dot radius for all, at most 8 pixels and small enough that no two dots
 * touch (at least 3), and each label's row under the line, so that no two labels in a row come closer than LABEL_GAP.
 * xs are the points' places in pixels; widths their labels' widths, null for none.
 */
export function pointMarks(xs: readonly number[], widths: readonly (number | null)[]): { readonly radius: number; readonly rows: readonly number[] } {
  const sorted = [...xs].sort((a, b) => a - b);
  let gap = Infinity;
  for (let i = 1; i < sorted.length; i += 1) gap = Math.min(gap, sorted[i]! - sorted[i - 1]!);
  const radius = Math.max(3, Math.min(8, (gap - 2) / 2));
  const rows: number[] = xs.map(() => 0);
  const ends: number[] = [];
  const order = xs.map((x, i) => i).filter((i) => widths[i] !== null).sort((a, b) => xs[a]! - xs[b]!);
  for (const i of order) {
    const half = widths[i]! / 2;
    let row = ends.findIndex((end) => xs[i]! - half >= end + LABEL_GAP);
    if (row < 0) row = ends.length;
    ends[row] = xs[i]! + half;
    rows[i] = row;
  }
  return { radius, rows };
}

/** A number line; intervals are laid on it one by one, each with its ends shown open or closed, then points. */
export function makeNumberLine(data: NumberLineData, options: ExplainOptions = {}): ExplainScene {
  const d = checked<NumberLineData>(NUMBER_LINE_SCHEMA, data);
  ordered(d.range, "data.range");
  const ivs = d.intervals ?? [];
  const pts = d.points ?? [];
  ivs.forEach((iv, i) => {
    if (iv.from !== null && iv.to !== null && !(iv.to > iv.from)) fail("data.intervals[" + i + "]", "must end after it starts");
    const bad = texReads(iv.label ?? intervalTex(iv));
    if (bad !== null) fail("data.intervals[" + i + "].label", bad);
  });
  pts.forEach((p, i) => {
    if (p.at < d.range[0] || p.at > d.range[1]) fail("data.points[" + i + "].at", "must be inside the range");
    const bad = p.label === undefined ? null : texReads(p.label);
    if (bad !== null) fail("data.points[" + i + "].label", bad);
  });
  const [lo, hi] = d.range;
  const L = layoutOf(options);
  const step = niceStep(hi - lo, L.xTicks + 2);
  // The line spans the stage's width whatever its range; heights above and below it are in pixels (LEVEL_PX), not
  // in the line's units, so a short range such as [-0.2, 1.2] is not squeezed into a stub with its labels on top of
  // one another.
  const scale = (L.width - 120) / (hi - lo + step * 0.8);
  const lineY = 40 + (L.height - 80) / 2 + (ABOVE_PX - BELOW_PX) / 2;
  const view = { origin: [L.width / 2 - (scale * (lo + hi)) / 2, lineY] as Vec2, scale };
  const ticks = ticksOf(lo, hi, step);
  const every = labelEvery(ticks, step, scale, 17);
  const slots: Slot[] = [{ name: "line", say: "Here is the number line from " + fmt(lo) + " to " + fmt(hi) + "." }];
  ivs.forEach((iv, i) => slots.push({ name: "interval" + (i + 1), say: "This interval, " + texWords(iv.label ?? intervalTex(iv)) + ", runs from " + endWords(iv.from, iv.left, "minus infinity") + ", to " + endWords(iv.to, iv.right, "infinity") + "." }));
  if (pts.length > 0) slots.push({ name: "points", say: pts.length === 1 ? "And one point is marked." : "And " + pts.length + " points are marked.", generic: true });
  const pointSlot = slots.length - 1;
  const laid = pts.map((p) => (p.label === undefined ? null : laidOut(p.label, Math.round(20 * L.text * 10) / 10, "middle")));
  const marks = pointMarks(pts.map((p) => view.origin[0] + p.at * scale), laid.map((o) => o?.width ?? null));
  // A row as tall as the tallest label, a stacked fraction too, and a little room.
  const rowPx = Math.max(24, ...laid.map((o) => (o === null ? 0 : o.height + o.depth + 8)));
  return explainScene({
    maker: "numberLine",
    title: "Intervals on the number line",
    description: "A number line from " + fmt(lo) + " to " + fmt(hi) + ". " + ivs.map((iv) => "The interval " + texWords(iv.label ?? intervalTex(iv)) + " from " + endWords(iv.from, iv.left, "minus infinity") + " to " + endWords(iv.to, iv.right, "infinity") + ".").join(" ") + (pts.length > 0 ? " Points at " + pts.map((p) => fmt(p.at)).join(", ") + "." : ""),
    slots,
    parts: NUMBER_LINE_PARTS,
    view,
    draw(c) {
      const { pen } = c;
      const lw = pen.theme.lines;
      const ln = c.beat(0, 0, 0.6);
      arrow(c, [(lo + hi) / 2, 0], [hi + step * 0.4, 0], "right", { color: c.hue("line"), width: lw.active, fraction: ln });
      arrow(c, [(lo + hi) / 2, 0], [lo - step * 0.4, 0], "left", { color: c.hue("line"), width: lw.active, fraction: ln });
      const half = 6 / c.unit;
      for (const v of ticks) {
        const o = c.beat(0, 0.3, 1);
        pen.line([v, -half], [v, half], { color: c.hue("line"), width: lw.stroke, opacity: o, key: c.key("t" + v) });
        // Dense ticks keep a label on every few only (labelEvery), so no two labels touch.
        if (Math.round(v / step) % every === 0) c.label(fmt(v), [v, 0], "tl" + v, { size: 17, offset: [0, 22], color: c.role("muted"), opacity: o, fixed: true });
      }
      ivs.forEach((iv, i) => {
        const part = ORDER[i] ?? "first";
        const color = c.hue(part);
        const level = (LEVEL_PX + i * LEVEL_STEP_PX) / c.unit;
        const a = iv.from === null ? lo - step * 0.4 : iv.from;
        const b = iv.to === null ? hi + step * 0.4 : iv.to;
        const grow = c.beat(i + 1, 0, 0.7);
        const shown = c.beat(i + 1, 0, 0.1);
        const ends = c.beat(i + 1, 0.5, 0.9);
        // Each interval sits above the line at its own height, with thin drops to where its ends are.
        const right: Vec2 = [a + (b - a) * grow, level];
        if (iv.to === null) arrow(c, [a, level], [b, level], "iv" + i, { color, width: lw.highlight + 1, fraction: grow });
        else {
          pen.line([a, level], right, { color, width: lw.highlight + 1, opacity: shown, key: c.key("iv" + i + ".shaft") });
          pen.polygon([], { opacity: 0, key: c.key("iv" + i + ".head") });
        }
        for (const [v, end, k] of [[iv.from, iv.left, "l"], [iv.to, iv.right, "r"]] as const) {
          if (v === null) continue;
          pen.line([v, 0], [v, level], { color, width: 1.5, dashed: true, opacity: ends * 0.8, key: c.key("iv" + i + ".drop" + k) });
          if ((end ?? "closed") === "closed") pen.dot([v, level], { color, radius: 7, opacity: ends, key: c.key("iv" + i + ".end" + k) });
          else ring(c, [v, level], 7, "iv" + i + ".end" + k, { color, opacity: ends, fill: c.role("background") });
        }
        const mid = (Math.max(a, lo) + Math.min(b, hi)) / 2;
        c.label(iv.label ?? intervalTex(iv), [mid, level], "iv" + i + ".name", { size: 22, offset: [0, -22], color, opacity: c.beat(i + 1, 0.4, 0.9) });
      });
      if (pts.length > 0) {
        pts.forEach((pt, i) => {
          const o = c.beat(pointSlot, (i / pts.length) * 0.6, (i / pts.length) * 0.6 + 0.4);
          pen.dot([pt.at, 0], { color: c.hue("point"), radius: marks.radius, opacity: o, key: c.key("p" + i) });
          // Crowded labels go down in rows (pointMarks), so none covers another; each keeps its place.
          if (pt.label !== undefined) c.label(pt.label, [pt.at, 0], "pl" + i, { size: 20, offset: [0, 48 + (marks.rows[i] ?? 0) * rowPx], color: c.hue("point"), opacity: o, fixed: true });
        });
      }
    },
  }, options);
}
