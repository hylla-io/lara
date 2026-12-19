/**
 * What every explainer maker shares: the options, the scene it returns, a frame context whose beats follow the
 * narration's sentences, labels set by kvot, colours by role, and small drawing helpers in math coordinates.
 */
import { textToSpeech, type GlyphSource } from "kvot";
import { canvasGlyphs, type TextMeasurer } from "../math/glyphs.ts";
import { itemShapes } from "../math/draw.ts";
import { math, type MathObject } from "../math/object.ts";
import { offLines, placeRect, type Rect, type Segment } from "./place.ts";
import type { Pen } from "../pen.ts";
import { narrationOf, type Narration, type NarrationInput, type Scene, type Stage } from "../scene.ts";
import type { Shape } from "../shapes.ts";
import { hueOf, themes, type ColorRole, type Theme, type ThemeName } from "../theme.ts";
import { clamp, linear, seg } from "../time.ts";
import type { Vec2, View } from "../vec.ts";
import { checked, fail, S, type Schema } from "./check.ts";

/** The roles a part of a picture may take: every one a person can see on every theme. */
export type ExplainRole = Exclude<ColorRole, "background" | "surface" | "grid" | "hairline">;

export const EXPLAIN_ROLES: readonly ExplainRole[] = [
  "a", "b", "c", "d", "e", "f", "highlight", "good", "bad",
  "blue", "teal", "amber", "violet", "rose", "green",
  "ink", "muted", "axis", "accent",
];

export const THEME_NAMES: readonly ThemeName[] = ["stage", "paper", "chalk"];

/** Sentences by slot name, to change some and keep the others. */
export type SlotNarration = Readonly<Record<string, string>>;

export interface ExplainOptions {
  /** The theme the scene is meant for; it draws on any theme, since every colour is a role. "stage" by default. */
  readonly theme?: ThemeName;
  /** The role of each part of the picture, by part name; each maker lists its parts and their default roles. */
  readonly roles?: Readonly<Record<string, string>>;
  /** Seconds; by default the narration's words set the length. */
  readonly duration?: number;
  /** One sentence per slot, sentences with prepared audio, or some sentences by slot name. */
  readonly narration?: NarrationInput | SlotNarration;
  readonly title?: string;
  readonly description?: string;
  /** Prefix of every shape key; give scenes on screen at once different ids. */
  readonly id?: string;
  /** "wide" (the default, 900 by 520) or "compact", a taller frame for a phone held upright. */
  readonly frame?: FrameKind;
}

/** A scene made by a maker, with what it was made from. */
export interface ExplainScene extends Scene {
  readonly id: string;
  readonly maker: string;
  readonly theme: ThemeName;
  /** The narration slot names, in order: one sentence each, and one beat of the picture each. */
  readonly slots: readonly string[];
  /** The role of every part, defaults and overrides together. */
  readonly roles: Readonly<Record<string, ExplainRole>>;
  readonly narration: Narration;
  /** Slots whose own words only count what is drawn ("And 6 points are marked."): a document's words take them first. */
  readonly generic?: readonly string[];
  readonly description: string;
  /** The frame the scene is laid out for; a player shows it at this size. */
  readonly stage: Stage;
}

/** The theme object an explain scene is meant for. */
export function themeOf(scene: Pick<ExplainScene, "theme">): Theme {
  return themes[scene.theme];
}

export interface Slot {
  readonly name: string;
  /** The default sentence. */
  readonly say: string;
  /** Its words only count what is drawn, so a document's own words are better there. */
  readonly generic?: boolean;
}

/** The wide stage every maker lays out for by default. */
export const STAGE_W = 900;
export const STAGE_H = 520;

/** Which frame a scene is laid out for: wide for a tablet or a desk, compact for a phone held upright. */
export type FrameKind = "wide" | "compact";

/**
 * What a frame gives the makers: its size, the box a graph sits in, how much larger labels are set than the wide
 * sizes the makers name, and how many ticks an axis aims for. A compact frame is narrow and tall, shown across a
 * phone's whole width, so its labels are set larger and its axes carry fewer ticks: on a 375 px wide screen a tick
 * label is about 14 px tall.
 */
export interface Layout {
  readonly kind: FrameKind;
  readonly width: number;
  readonly height: number;
  readonly graph: Box;
  readonly text: number;
  readonly xTicks: number;
  readonly yTicks: number;
}

export const WIDE_LAYOUT: Layout = { kind: "wide", width: STAGE_W, height: STAGE_H, graph: { left: 70, top: 80, width: 780, height: 400 }, text: 1, xTicks: 8, yTicks: 8 };
export const COMPACT_LAYOUT: Layout = { kind: "compact", width: 480, height: 600, graph: { left: 58, top: 120, width: 396, height: 430 }, text: 1.2, xTicks: 4, yTicks: 6 };

/** The layout an explainer's options ask for. */
export function layoutOf(options: Pick<ExplainOptions, "frame"> = {}): Layout {
  return options.frame === "compact" ? COMPACT_LAYOUT : WIDE_LAYOUT;
}

/** Pixels around the drawing box. */
export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** The view that fits x and y ranges into a box with one scale, centred. */
export function fitView(x: readonly [number, number], y: readonly [number, number], box: Box): View {
  const scale = Math.min(box.width / (x[1] - x[0]), box.height / (y[1] - y[0]));
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  return { origin: [cx - scale * (x[0] + x[1]) / 2, cy + scale * (y[0] + y[1]) / 2], scale };
}

const OPTIONS_SCHEMA: Schema = S.obj(
  {
    theme: S.oneOf(...THEME_NAMES),
    duration: S.num(1, 600),
    title: S.str(120),
    description: S.str(800),
    id: { t: "str", max: 40, min: 1 },
    frame: S.oneOf("wide", "compact"),
  },
  ["theme", "duration", "title", "description", "id", "frame"],
);

const isNarrationInput = (n: NarrationInput | SlotNarration): n is NarrationInput => Array.isArray(n) || "sentences" in n;

/**
 * A narration whose captions hold mathematics between dollar signs gets the words to say for it: spoken, as a teacher
 * says it aloud, for the voice; read, said exactly, for a screen reader. Words given already are kept.
 */
export function withSaidWords(n: Narration): Narration {
  if (!n.sentences.some((s) => s.includes("$"))) return n;
  return {
    ...n,
    spoken: n.spoken ?? n.sentences.map((s) => textToSpeech(s, { locale: "en", style: "teacher" })),
    read: n.read ?? n.sentences.map((s) => textToSpeech(s)),
  };
}

/** The sentences for the slots, from the defaults and the options; a count that does not match is refused. */
function sentencesFor(slots: readonly Slot[], given: ExplainOptions["narration"]): Narration {
  const names = slots.map((s) => s.name);
  if (given === undefined) return { sentences: slots.map((s) => s.say) };
  if (isNarrationInput(given)) {
    const n = narrationOf(given);
    if (n.sentences.length !== slots.length) {
      fail("narration", "has " + n.sentences.length + " sentences; this scene has " + slots.length + " slots: " + names.join(", "));
    }
    n.sentences.forEach((s, i) => checked(S.str(600), s, "narration[" + i + "]"));
    return n;
  }
  for (const [k, v] of Object.entries(given)) {
    if (!names.includes(k)) fail("narration." + k, "no such slot; slots: " + names.join(", "));
    checked(S.str(600), v, "narration." + k);
  }
  return { sentences: slots.map((s) => given[s.name] ?? s.say) };
}

/** The roles of the parts: defaults, then the options' choices, each checked. */
function rolesFor(parts: Readonly<Record<string, ExplainRole>>, given: ExplainOptions["roles"]): Readonly<Record<string, ExplainRole>> {
  const out: Record<string, ExplainRole> = { ...parts };
  for (const [k, v] of Object.entries(given ?? {})) {
    if (!(k in parts)) fail("roles." + k, "no such part; parts: " + Object.keys(parts).join(", "));
    if (!(EXPLAIN_ROLES as readonly string[]).includes(v)) fail("roles." + k, "unknown role " + JSON.stringify(v) + "; roles: " + EXPLAIN_ROLES.join(", "));
    out[k] = v as ExplainRole;
  }
  return out;
}

export interface MakeSpec<P extends string> {
  readonly maker: string;
  readonly title: string;
  readonly description: string;
  readonly slots: readonly Slot[];
  readonly parts: Readonly<Record<P, ExplainRole>>;
  readonly view: View;
  /** The stage when the maker wants another than its layout's, as a short strip for a picture that is wide. */
  readonly stage?: Stage;
  /** Draws one frame. Must read only the context. */
  readonly draw: (c: Frame<P>) => void;
}

/** Builds the scene a maker returns. */
export function explainScene<P extends string>(spec: MakeSpec<P>, options: ExplainOptions = {}): ExplainScene {
  checked(OPTIONS_SCHEMA, Object.fromEntries(Object.entries(options).filter(([k]) => k !== "roles" && k !== "narration")), "options");
  const narration = withSaidWords(sentencesFor(spec.slots, options.narration));
  const roles = rolesFor(spec.parts, options.roles);
  const id = options.id ?? spec.maker;
  const layout = layoutOf(options);
  const stage = spec.stage ?? { width: layout.width, height: layout.height };
  return {
    id,
    maker: spec.maker,
    theme: options.theme ?? "stage",
    slots: spec.slots.map((s) => s.name),
    ...(spec.slots.some((s) => s.generic === true) ? { generic: spec.slots.filter((s) => s.generic === true).map((s) => s.name) } : {}),
    roles,
    title: options.title ?? spec.title,
    description: options.description ?? spec.description,
    narration,
    ...(options.duration === undefined ? {} : { duration: { kind: "seconds" as const, seconds: options.duration } }),
    view: spec.view,
    stage,
    draw(pen, p) {
      const f = frame(pen, p, id, roles as Readonly<Record<P, ExplainRole>>, layout, stage);
      spec.draw(f);
      f.flush();
    },
  };
}

export interface LabelOptions {
  readonly size?: number;
  /** Which end of the formula sits at the point, across. */
  readonly align?: "start" | "middle" | "end";
  /** Pixels to move the label by, after mapping. */
  readonly offset?: Vec2;
  readonly opacity?: number;
  readonly color?: string;
  /**
   * A label that keeps its place, such as a tick label; other labels move around it. By default a label that would
   * cover another label or a marked point moves to the nearest free spot on the stage.
   */
  readonly fixed?: boolean;
}

/** One frame of an explainer: progress, beats by slot, colours by part, and drawing helpers. */
export interface Frame<P extends string> {
  readonly pen: Pen;
  readonly p: number;
  readonly id: string;
  readonly reduced: boolean;
  /** The colour of a part. */
  hue(part: P): string;
  /** A theme colour by role, for things that are not parts, such as the background. */
  role(role: ColorRole): string;
  /** Eased progress through the share [a, b] of slot i's window; under reduced motion a step at its start. */
  beat(i: number, a?: number, b?: number): number;
  /** The same, unshaped, for moves at an even speed and for math animations that ease themselves. */
  along(i: number, a?: number, b?: number): number;
  /** A unique key in this scene. */
  key(name: string): string;
  /** A formula set by kvot, its middle at a math point. */
  label(tex: string, at: Vec2, key: string, options?: LabelOptions): void;
  /** A formula set by kvot at a stage pixel. */
  screenLabel(tex: string, at: Vec2, key: string, options?: LabelOptions): void;
  /** Pixels per math unit. */
  readonly unit: number;
  /** The frame the scene is laid out for. */
  readonly layout: Layout;
}

/** Formulas laid out once and reused: layout is the slow part, and a formula never changes. */
const cache = new Map<string, MathObject>();
const CACHE_MAX = 600;

/** How labels measure their glyphs: undefined until first asked, then the page's own font or kvot's rough metrics. */
let labelGlyphs: GlyphSource | null | undefined;

/**
 * Sets how labels measure glyphs, and drops every laid-out label. A page that draws labels in its own font passes a
 * canvas source so the spacing of "sin" or "lim" matches the drawn letters; null goes back to kvot's rough metrics.
 */
export function setLabelGlyphs(source: GlyphSource | null): void {
  labelGlyphs = source;
  cache.clear();
}

/** In a browser, the page's font measured on a canvas; elsewhere, as in tests, nothing, and kvot's rough metrics. */
function defaultLabelGlyphs(): GlyphSource | null {
  const doc = (globalThis as { document?: { createElement?: (tag: string) => unknown } }).document;
  if (typeof doc?.createElement !== "function") return null;
  try {
    const canvas = doc.createElement("canvas") as { getContext?: (kind: string) => unknown } | null;
    const ctx = canvas?.getContext?.("2d") as TextMeasurer | null | undefined;
    return ctx && typeof ctx.measureText === "function" ? canvasGlyphs({ context: ctx }) : null;
  } catch {
    return null;
  }
}

/** A formula laid out at the stage origin; keyed by its text, size and alignment. */
export function laidOut(tex: string, size: number, align: "start" | "middle" | "end"): MathObject {
  const k = size + "|" + align + "|" + tex;
  const hit = cache.get(k);
  if (hit !== undefined) return hit;
  // A bounded cache: readouts that change with time make many formulas, and none is needed for long.
  if (cache.size >= CACHE_MAX) cache.clear();
  if (labelGlyphs === undefined) labelGlyphs = defaultLabelGlyphs();
  const obj = math(tex, { at: [0, 0], size, align, key: "label", ...(labelGlyphs === null ? {} : { glyphs: labelGlyphs }) });
  cache.set(k, obj);
  return obj;
}

/** Shapes of a laid-out formula moved so its middle sits at a stage pixel. */
export function placeFormula(obj: MathObject, at: Vec2, key: string, color: string, opacity: number): Shape[] {
  if (!(opacity > 0.001) || !Number.isFinite(at[0]) || !Number.isFinite(at[1])) return [];
  // The baseline sits below the middle by half the ink above it less half the ink below.
  const dy = at[1] + (obj.height - obj.depth) / 2;
  return obj.items.flatMap((it) => itemShapes(it, { key: key + "." + it.index, color, opacity: Math.min(1, opacity), reveal: 1, dx: at[0], dy }));
}

/** The box a laid-out label covers with its middle at a stage pixel, a little padded. */
export function labelRect(obj: MathObject, at: Vec2, pad = 2): Rect {
  const h = obj.height + obj.depth;
  const x0 = at[0] + obj.origin[0];
  return { x0: x0 - pad, y0: at[1] - h / 2 - pad, x1: x0 + obj.width + pad, y1: at[1] + h / 2 + pad };
}

/** A label as drawn in one frame: its key, text and box in stage pixels. */
export interface PlacedLabel {
  readonly key: string;
  readonly tex: string;
  /** Its font size in stage pixels. */
  readonly size: number;
  readonly rect: Rect;
  readonly fixed: boolean;
}

/** The labels each pen's last explainer frame placed, for tests and checks. */
const placedByPen = new WeakMap<Pen, readonly PlacedLabel[]>();

/** The labels an explainer frame drew with this pen, in stage pixels; empty for a pen no explainer drew with. */
export function placedLabels(pen: Pen): readonly PlacedLabel[] {
  return placedByPen.get(pen) ?? [];
}

/** Adds labels drawn with another pen whose shapes this pen took over, as a sequence does with its parts. */
export function addPlacedLabels(pen: Pen, labels: readonly PlacedLabel[]): void {
  placedByPen.set(pen, [...placedLabels(pen), ...labels]);
}

/** The points a label must leave visible: every dot drawn so far, with a little room around it. */
function markedPoints(pen: Pen): Rect[] {
  const out: Rect[] = [];
  for (const s of pen.shapes()) {
    if (s.kind !== "dot" || !(s.opacity > 0.05)) continue;
    const r = s.radius + 3;
    out.push({ x0: s.at[0] - r, y0: s.at[1] - r, x1: s.at[0] + r, y1: s.at[1] + r });
  }
  return out;
}

/**
 * The strokes a label should keep off: lines, curves and outlines at least as heavy as a plain stroke, so a curve, an
 * eigen line or an arrow, but not the thin grid. Each as segments in stage pixels.
 */
function strokes(pen: Pen): Segment[] {
  const min = pen.theme.lines.stroke;
  const out: Segment[] = [];
  for (const s of pen.shapes()) {
    if (!(s.opacity > 0.05)) continue;
    if (s.kind === "line" && s.width >= min && s.fraction > 0) {
      out.push([s.from, [s.from[0] + (s.to[0] - s.from[0]) * s.fraction, s.from[1] + (s.to[1] - s.from[1]) * s.fraction]]);
    } else if ((s.kind === "path" && s.width >= min) || (s.kind === "polygon" && s.stroke !== null && s.width >= min)) {
      const pts = s.points;
      for (let i = 1; i < pts.length; i += 1) out.push([pts[i - 1] as Vec2, pts[i] as Vec2]);
      if ((s.kind === "polygon" || s.closed) && pts.length > 2) out.push([pts[pts.length - 1] as Vec2, pts[0] as Vec2]);
    }
  }
  return out;
}

function frame<P extends string>(pen: Pen, p: number, id: string, roles: Readonly<Record<P, ExplainRole>>, layout: Layout, stage: Stage): Frame<P> & { flush(): void } {
  const bounds: Rect = { x0: 4, y0: 4, x1: stage.width - 4, y1: stage.height - 4 };
  const reduced = pen.reducedMotion;
  const t = pen.timeline;
  const windowOf = (i: number, a: number, b: number): readonly [number, number] => {
    const [s, e] = t.sentenceCount === 0 ? [0, 1] : t.window(i);
    return [s + (e - s) * a, s + (e - s) * b];
  };
  const progress = (i: number, a: number, b: number, eased: boolean): number => {
    const [s, e] = windowOf(i, a, b);
    // Reduced motion: each beat's change happens at once where the beat starts, so every step is still there.
    if (reduced) return p >= s - 1e-9 ? 1 : 0;
    return seg(p, s, e, eased ? pen.ease : linear);
  };
  const o0 = pen.map([0, 0]);
  const o1 = pen.map([1, 0]);
  const unit = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]) || 1;
  // Labels wait until the frame is drawn, so each can see every other label and every marked point, and are
  // drawn last, above the picture: fixed ones first, then the others in the order they were asked for.
  const pending: { obj: MathObject; at: Vec2; key: string; tex: string; size: number; color: string; opacity: number; fixed: boolean }[] = [];
  const screenLabel = (tex: string, at: Vec2, key: string, o: LabelOptions = {}): void => {
    const opacity = o.opacity ?? 1;
    const off = o.offset ?? [0, 0];
    const where: Vec2 = [at[0] + off[0], at[1] + off[1]];
    if (!(opacity > 0.001) || !Number.isFinite(where[0]) || !Number.isFinite(where[1])) return;
    // Sizes are named for the wide frame; a compact one sets every label larger, so it reads on a phone.
    const size = Math.round((o.size ?? 22) * layout.text * 10) / 10;
    const obj = laidOut(tex, size, o.align ?? "middle");
    pending.push({ obj, at: where, key: id + "." + key, tex, size, color: o.color ?? pen.hue("ink"), opacity, fixed: o.fixed ?? false });
  };
  const flush = (): void => {
    const taken: Rect[] = markedPoints(pen);
    const lines = strokes(pen);
    const placed: PlacedLabel[] = [];
    for (const fixed of [true, false]) {
      for (const l of pending) {
        if (l.fixed !== fixed) continue;
        const want = labelRect(l.obj, l.at);
        const [px, py] = fixed ? [0, 0] : placeRect(want, taken, bounds);
        const free: Rect = { x0: want.x0 + px, y0: want.y0 + py, x1: want.x1 + px, y1: want.y1 + py };
        // Free of other labels, a label also keeps off the lines drawn under it when a free spot is near.
        const off = fixed ? null : offLines(free, taken, lines, bounds);
        const dx = px + (off?.[0] ?? 0);
        const dy = py + (off?.[1] ?? 0);
        const rect: Rect = { x0: want.x0 + dx, y0: want.y0 + dy, x1: want.x1 + dx, y1: want.y1 + dy };
        taken.push(rect);
        placed.push({ key: l.key, tex: l.tex, size: l.size, rect, fixed });
        pen.add(placeFormula(l.obj, [l.at[0] + dx, l.at[1] + dy], l.key, l.color, l.opacity));
      }
    }
    pending.length = 0;
    placedByPen.set(pen, placed);
  };
  return {
    pen,
    p,
    id,
    reduced,
    unit,
    layout,
    hue: (part) => hueOf(pen.theme, roles[part]),
    role: (r) => hueOf(pen.theme, r),
    beat: (i, a = 0, b = 1) => progress(i, a, b, true),
    along: (i, a = 0, b = 1) => progress(i, a, b, false),
    key: (name) => id + "." + name,
    screenLabel,
    label: (tex, at, key, o = {}) => screenLabel(tex, pen.map(at), key, o),
    flush,
  };
}

/**
 * A graph's plane: x as given, y stretched by sy so a tall or flat function still fills the box, as on a
 * blackboard. Points are drawn at to(x, y); the box in drawn coordinates is bx by.
 */
export interface Plane {
  readonly view: View;
  readonly sy: number;
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
  readonly bx: readonly [number, number];
  readonly by: readonly [number, number];
  to(x: number, y: number): Vec2;
}

/** The plane for x and y ranges in a box; square keeps one unit the same both ways, for geometry. */
export function plane(x: readonly [number, number], y: readonly [number, number], box: Box, square = false): Plane {
  const want = ((x[1] - x[0]) / (y[1] - y[0])) * (box.height / box.width);
  const sy = square ? 1 : clamp(want, 1 / 50, 50);
  const by: readonly [number, number] = [y[0] * sy, y[1] * sy];
  return { view: fitView(x, by, box), sy, x, y, bx: x, by, to: (a, b) => [a, b * sy] };
}

/** The usual box for a graph on the wide frame: room above for a formula, room left and below for tick labels. */
export const GRAPH_BOX: Box = WIDE_LAYOUT.graph;

// ---- drawing helpers, in math coordinates ----

/** A number as short text: at most two decimals, no trailing zeros, a true minus sign through kvot. */
export function fmt(v: number, digits = 2): string {
  if (!Number.isFinite(v)) return "?";
  const r = Number(v.toFixed(digits));
  return String(Object.is(r, -0) ? 0 : r);
}

/** A tick spacing near a tenth of the span: 1, 2 or 5 times a power of ten. */
export function niceStep(span: number, target = 8): number {
  if (!(span > 0)) return 1;
  const raw = span / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export interface AxesSpec {
  readonly x: readonly [number, number];
  readonly y: readonly [number, number];
  readonly xStep?: number;
  readonly yStep?: number;
  /** How much of each axis is drawn, 0..1. */
  readonly fraction: number;
  /** Tick labels' opacity. */
  readonly labels?: number;
  /** How much y is stretched on screen, from a Plane; 1 by default. */
  readonly sy?: number;
}

/** Axes through the origin, or the nearest edge, with ticks and kvot tick labels. */
export function drawAxes<P extends string>(c: Frame<P>, spec: AxesSpec): void {
  const { pen } = c;
  const color = c.role("axis");
  const [x0, x1] = spec.x;
  const sy = spec.sy ?? 1;
  const y0 = spec.y[0] * sy;
  const y1 = spec.y[1] * sy;
  const cx = clamp(0, x0, x1);
  const cy = clamp(0, y0, y1);
  const f = spec.fraction;
  const lw = pen.theme.lines.axis;
  pen.line([x0, cy], [x1, cy], { color, width: lw, fraction: f, key: c.key("axes.x") });
  pen.line([cx, y0], [cx, y1], { color, width: lw, fraction: f, key: c.key("axes.y") });
  const half = 4 / c.unit;
  const lab = spec.labels ?? f;
  // A compact frame aims for fewer ticks, so each label has room at a size a phone can read.
  const xs = spec.xStep ?? niceStep(x1 - x0, c.layout.xTicks);
  const ys = spec.yStep ?? niceStep(spec.y[1] - spec.y[0], c.layout.yTicks);
  const shown = (v: number, a: number, b: number): number => ((v - a) / (b - a) <= f + 1e-9 ? 1 : 0);
  for (const v of ticksOf(x0, x1, xs)) {
    const o = shown(v, x0, x1);
    pen.line([v, cy - half], [v, cy + half], { color, width: lw, opacity: o, key: c.key("axes.xt" + v) });
    if (Math.abs(v - cx) > 1e-9) c.label(fmt(v), [v, cy], "axes.xl" + v, { size: 15, offset: [0, 16], color: c.role("muted"), opacity: o * lab, fixed: true });
  }
  for (const t of ticksOf(spec.y[0], spec.y[1], ys)) {
    const v = t * sy;
    const o = shown(v, y0, y1);
    pen.line([cx - half, v], [cx + half, v], { color, width: lw, opacity: o, key: c.key("axes.yt" + t) });
    if (Math.abs(v - cy) > 1e-9) c.label(fmt(t), [cx, v], "axes.yl" + t, { size: 15, offset: [-10, 0], align: "end", color: c.role("muted"), opacity: o * lab, fixed: true });
  }
}

/** Tick values on multiples of step inside [lo, hi]; none for a bad step, at most 40. */
export function ticksOf(lo: number, hi: number, step: number): number[] {
  if (!(step > 0) || !(hi > lo)) return [];
  const first = Math.ceil(lo / step - 1e-9);
  const last = Math.floor(hi / step + 1e-9);
  if (last - first > 40) return [];
  const out: number[] = [];
  for (let i = first; i <= last; i += 1) out.push(Number((i * step).toPrecision(10)));
  return out;
}

/** A faint background grid: decoration only, never the only sign of anything, so its key says so. */
export function drawGrid<P extends string>(c: Frame<P>, x: readonly [number, number], y: readonly [number, number], step: number, opacity: number): void {
  const color = c.role("grid");
  for (const v of ticksOf(x[0], x[1], step)) c.pen.line([v, y[0]], [v, y[1]], { color, width: 1, opacity, key: c.key("deco.gx" + v) });
  for (const v of ticksOf(y[0], y[1], step)) c.pen.line([x[0], v], [x[1], v], { color, width: 1, opacity, key: c.key("deco.gy" + v) });
}

/** An arrow from a toward b, drawn up to fraction f, its head a fixed size on screen. */
export function arrow<P extends string>(c: Frame<P>, a: Vec2, b: Vec2, key: string, style: { readonly color: string; readonly width?: number; readonly opacity?: number; readonly fraction?: number; readonly dashed?: boolean }): void {
  const f = clamp(style.fraction ?? 1);
  const tip: Vec2 = [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const len = Math.hypot(tip[0] - a[0], tip[1] - a[1]);
  const opacity = style.opacity ?? 1;
  if (!(f > 0.001) || !(opacity > 0.001)) {
    c.pen.line(a, a, { opacity: 0, key: c.key(key + ".shaft") });
    c.pen.polygon([], { opacity: 0, key: c.key(key + ".head") });
    return;
  }
  const head = Math.min(14 / c.unit, len * 0.45);
  const ux = len === 0 ? 1 : (tip[0] - a[0]) / len;
  const uy = len === 0 ? 0 : (tip[1] - a[1]) / len;
  const base: Vec2 = [tip[0] - ux * head, tip[1] - uy * head];
  const w = head * 0.45;
  c.pen.line(a, base, { color: style.color, width: style.width ?? c.pen.theme.lines.active, opacity, dashed: style.dashed ?? false, key: c.key(key + ".shaft") });
  c.pen.polygon([tip, [base[0] - uy * w, base[1] + ux * w], [base[0] + uy * w, base[1] - ux * w]], { fill: style.color, fillOpacity: 1, opacity, key: c.key(key + ".head") });
}

/** A small circle outline, as for an open end of an interval. */
export function ring<P extends string>(c: Frame<P>, at: Vec2, radiusPx: number, key: string, style: { readonly color: string; readonly opacity: number; readonly fill?: string }): void {
  const r = radiusPx / c.unit;
  const pts: Vec2[] = [];
  for (let i = 0; i <= 24; i += 1) pts.push([at[0] + r * Math.cos((i / 24) * 2 * Math.PI), at[1] + r * Math.sin((i / 24) * 2 * Math.PI)]);
  c.pen.path(pts, { color: style.color, width: 2.5, closed: true, opacity: style.opacity, key: c.key(key), ...(style.fill === undefined ? {} : { fill: style.fill, fillOpacity: 1 }) });
}

/** The part of the line through p with direction d inside the box, or null when it misses. */
export function clipLine(p: Vec2, d: Vec2, x: readonly [number, number], y: readonly [number, number]): readonly [Vec2, Vec2] | null {
  let lo = Number.NEGATIVE_INFINITY;
  let hi = Number.POSITIVE_INFINITY;
  for (const [pi, di, a, b] of [[p[0], d[0], x[0], x[1]], [p[1], d[1], y[0], y[1]]] as const) {
    if (Math.abs(di) < 1e-12) {
      if (pi < a || pi > b) return null;
      continue;
    }
    const t1 = (a - pi) / di;
    const t2 = (b - pi) / di;
    lo = Math.max(lo, Math.min(t1, t2));
    hi = Math.min(hi, Math.max(t1, t2));
  }
  if (!(hi > lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) return null;
  return [[p[0] + d[0] * lo, p[1] + d[1] * lo], [p[0] + d[0] * hi, p[1] + d[1] * hi]];
}

/** The part of segment a-b inside the box, or null. */
export function clipSegment(a: Vec2, b: Vec2, x: readonly [number, number], y: readonly [number, number]): readonly [Vec2, Vec2] | null {
  const d: Vec2 = [b[0] - a[0], b[1] - a[1]];
  const whole = clipLine(a, d, x, y);
  if (whole === null) return null;
  const tOf = (q: Vec2): number => (Math.abs(d[0]) > Math.abs(d[1]) ? (q[0] - a[0]) / d[0] : (q[1] - a[1]) / d[1]);
  const t0 = Math.max(0, tOf(whole[0]));
  const t1 = Math.min(1, tOf(whole[1]));
  if (!(t1 > t0)) return null;
  return [[a[0] + d[0] * t0, a[1] + d[1] * t0], [a[0] + d[0] * t1, a[1] + d[1] * t1]];
}

/** The y range a function shows over a domain: its values with a margin, outliers near asymptotes cut. */
export function autoRange(f: (x: number) => number, domain: readonly [number, number], extra: readonly number[] = []): [number, number] {
  const ys: number[] = [...extra];
  for (let i = 0; i <= 200; i += 1) {
    const v = f(domain[0] + ((domain[1] - domain[0]) * i) / 200);
    if (Number.isFinite(v)) ys.push(v);
  }
  if (ys.length === 0) return [-1, 1];
  ys.sort((a, b) => a - b);
  const q = (k: number): number => ys[Math.min(ys.length - 1, Math.max(0, Math.round(k * (ys.length - 1))))] ?? 0;
  const lo0 = Math.min(0, q(0.03));
  const hi0 = Math.max(0, q(0.97));
  const span = hi0 - lo0 || 2;
  return [lo0 - span * 0.12, hi0 + span * 0.12];
}

/** The central-difference slope of f at x. */
export function slopeAt(f: (x: number) => number, x: number, span: number): number {
  const h = span * 1e-5;
  return (f(x + h) - f(x - h)) / (2 * h);
}

/**
 * True when f jumps between a and b (an asymptote or a step): halving toward the larger change, the
 * change does not shrink away as the interval does. A steep but continuous stretch shrinks and passes;
 * a change below a hundredth of the box height is too small to see and passes at once.
 */
function jumpsBetween(f: (x: number) => number, a: number, b: number, height: number): boolean {
  let lo = a;
  let hi = b;
  let flo = f(lo);
  let fhi = f(hi);
  if (Math.abs(fhi - flo) <= height / 100) return false;
  const small = height * 1e-6;
  for (let k = 0; k < 80; k += 1) {
    if (!Number.isFinite(flo) || !Number.isFinite(fhi)) return true;
    if (Math.abs(fhi - flo) <= small) return false;
    const mid = (lo + hi) / 2;
    if (mid <= lo || mid >= hi) break;
    const fm = f(mid);
    if (!Number.isFinite(fm)) return true;
    if (Math.abs(fm - flo) >= Math.abs(fhi - fm)) {
      hi = mid;
      fhi = fm;
    } else {
      lo = mid;
      flo = fm;
    }
  }
  return Math.abs(fhi - flo) > small;
}

/**
 * Samples of y = f(x) clipped to the box x by y: runs of points that never leave it. A run ends
 * where the curve leaves the box (its last point on the edge) and where f jumps, so the vertical
 * jump across an asymptote is never drawn.
 */
export function sampleRuns(f: (x: number) => number, x: readonly [number, number], y: readonly [number, number], n = 240): Vec2[][] {
  const runs: Vec2[][] = [];
  let run: Vec2[] = [];
  const end = (): void => {
    if (run.length > 1) runs.push(run);
    run = [];
  };
  const same = (p: Vec2, q: Vec2): boolean => Math.abs(p[0] - q[0]) < 1e-12 && Math.abs(p[1] - q[1]) < 1e-12;
  const height = y[1] - y[0];
  let prev: Vec2 | null = null;
  for (let i = 0; i <= n; i += 1) {
    const xi = x[0] + ((x[1] - x[0]) * i) / n;
    const v = f(xi);
    const here: Vec2 | null = Number.isFinite(v) ? [xi, v] : null;
    if (prev === null || here === null || jumpsBetween(f, prev[0], xi, height)) {
      end();
      prev = here;
      continue;
    }
    const seg = clipSegment(prev, here, x, y);
    if (seg === null) {
      end();
    } else {
      const last = run[run.length - 1];
      if (last === undefined || !same(last, seg[0])) {
        end();
        run.push(seg[0]);
      }
      run.push(seg[1]);
      if (!same(seg[1], here)) end();
    }
    prev = here;
  }
  end();
  return runs;
}
/** The first fraction of runs by x, each run with its own key, so frames update in place. */
export function drawRuns<P extends string>(c: Frame<P>, runs: readonly (readonly Vec2[])[], key: string, f: number, x: readonly [number, number], style: { readonly color: string; readonly width?: number; readonly opacity?: number }): void {
  const cut = x[0] + (x[1] - x[0]) * clamp(f);
  runs.forEach((run, i) => {
    const pts = run.filter((q) => q[0] <= cut + 1e-9);
    c.pen.path(pts, { color: style.color, width: style.width ?? c.pen.theme.lines.active, opacity: style.opacity ?? 1, key: c.key(key + "." + i) });
  });
}

/** A short sentence from plain words of a formula. */
export const says = (words: string): string => words.replace(/\s+/g, " ").trim();

/** A view box in math coordinates for the whole stage. */
export function stageBox(view: View, stage: Stage = { width: STAGE_W, height: STAGE_H }): { readonly x: readonly [number, number]; readonly y: readonly [number, number] } {
  const [ox, oy] = view.origin;
  const k = view.scale;
  return { x: [-ox / k, (stage.width - ox) / k], y: [(oy - stage.height) / k, oy / k] };
}
