/**
 * The pen collects drawing commands as data. Calls with near-zero opacity or
 * fraction add nothing, so a scene can call every command on every frame.
 */
import type { Timeline } from "./scene.ts";
import { hueOf, stageTheme, type ColorRole, type Theme } from "./theme.ts";
import { cubicBezier, type Ease } from "./time.ts";
import type { Shape, TextAnchor, TextRole } from "./shapes.ts";
import { isFiniteVec, wrapAngle, type Mapper, type Vec2 } from "./vec.ts";

/** Below this opacity or draw fraction a command draws nothing. */
export const MIN_VISIBLE = 0.001;

export interface StrokeStyle {
  readonly color?: string;
  readonly width?: number;
  readonly opacity?: number;
  readonly dashed?: boolean;
  /** Overrides the automatic key. Give one when a call is conditional and you want in-place DOM updates. */
  readonly key?: string;
}

export interface LineStyle extends StrokeStyle {
  readonly fraction?: number;
}

export interface FillStyle extends StrokeStyle {
  readonly fill?: string;
  readonly fillOpacity?: number;
  /** Outline colour; omit for none on polygons. */
  readonly stroke?: string;
}

export interface DotStyle {
  readonly color?: string;
  readonly radius?: number;
  readonly opacity?: number;
  readonly key?: string;
}

export interface TextStyle {
  readonly color?: string;
  readonly opacity?: number;
  readonly size?: number;
  readonly anchor?: TextAnchor;
  readonly tex?: string;
  readonly key?: string;
}

export interface LabelStyle extends TextStyle {
  /** Screen pixels between the point and the label. */
  readonly distance?: number;
}

export interface ArcStyle extends StrokeStyle {
  readonly radius?: number;
  readonly fraction?: number;
}

export interface RightAngleStyle extends StrokeStyle {
  readonly size?: number;
}

export interface PathStyle extends StrokeStyle {
  readonly closed?: boolean;
  readonly fill?: string;
  readonly fillOpacity?: number;
}

export interface EquationColumn {
  readonly x: number;
  readonly top: number;
  readonly rowHeight: number;
}

export interface PenOptions {
  readonly map: Mapper;
  /** Scenes take their colours from here, so one scene draws on any theme; its ink is the default colour. */
  readonly theme?: Theme;
  /** @deprecated The old name of theme; theme wins when both are given. */
  readonly palette?: Theme;
  /** The scene's narration windows; render passes the scene's own. Defaults to an empty timeline. */
  readonly timeline?: Timeline;
  readonly column?: EquationColumn;
  /** When true, equations fade in without their small rise. */
  readonly reducedMotion?: boolean;
}

export interface Pen {
  readonly map: Mapper;
  readonly theme: Theme;
  /** @deprecated The same object as theme. */
  readonly palette: Theme;
  /** The scene's narration windows, so a scene follows its voice, prepared audio included. */
  readonly timeline: Timeline;
  /** The theme's easing, for a scene's own moves. */
  readonly ease: Ease;
  /** A colour by role, such as "a", "highlight" or "axis"; scenes never name hex. */
  hue(role: ColorRole): string;
  readonly reducedMotion: boolean;
  /** Where equation rows sit, in screen pixels. */
  readonly column: EquationColumn;
  /** Line from a toward b, drawn up to style.fraction. */
  line(a: Vec2, b: Vec2, style?: LineStyle): void;
  polygon(points: readonly Vec2[], style?: FillStyle): void;
  dot(at: Vec2, style?: DotStyle): void;
  /** Text at a math point. */
  text(at: Vec2, text: string, style?: TextStyle): void;
  /** Text at a screen pixel. */
  screenText(at: Vec2, text: string, style?: TextStyle, role?: TextRole): void;
  /** Label pushed away from a reference point 'away'. */
  label(at: Vec2, text: string, away: Vec2, style?: LabelStyle): void;
  /** Label beside the middle of segment a-b; a negative distance puts it on the other side. */
  midLabel(a: Vec2, b: Vec2, text: string, style?: LabelStyle): void;
  /** Angle arc at vertex from ray vertex-p1 to ray vertex-p2, the short way round. */
  arc(vertex: Vec2, p1: Vec2, p2: Vec2, style?: ArcStyle): void;
  /** Text on the bisector of the angle at vertex, at style.distance pixels. */
  arcLabel(vertex: Vec2, p1: Vec2, p2: Vec2, text: string, style?: LabelStyle): void;
  rightAngle(vertex: Vec2, p1: Vec2, p2: Vec2, style?: RightAngleStyle): void;
  path(points: readonly Vec2[], style?: PathStyle): void;
  /** A row of the equation column; it rises a little as it fades in. */
  equation(row: number, text: string, style?: TextStyle): void;
  /** Ready-made shape records in screen pixels, such as a formula from paj/math; hidden ones are dropped. */
  add(shapes: readonly Shape[]): void;
  shapes(): readonly Shape[];
}

export const DEFAULT_COLUMN: EquationColumn = { x: 600, top: 62, rowHeight: 46 };

const hidden = (v: number): boolean => !(v > MIN_VISIBLE);

/** A timeline with no sentences, for a pen made outside render. */
const NO_TIMELINE: Timeline = {
  starts: [1],
  sentenceCount: 0,
  at: () => 1,
  window: () => [1, 1],
  sentenceAt: () => -1,
};

/** One easing function per theme object, so a pen made every frame does not rebuild it. */
const easeCache = new WeakMap<Theme, Ease>();
export function themeEase(t: Theme): Ease {
  let e = easeCache.get(t);
  if (e === undefined) {
    const [x1, y1, x2, y2] = t.motion.ease;
    e = cubicBezier(x1, y1, x2, y2);
    easeCache.set(t, e);
  }
  return e;
}

export function createPen(options: PenOptions): Pen {
  const { map } = options;
  const theme = options.theme ?? options.palette ?? stageTheme;
  const ink = theme.ink;
  const column = options.column ?? DEFAULT_COLUMN;
  const reducedMotion = options.reducedMotion ?? false;
  const out: Shape[] = [];
  let calls = 0;
  // Every call takes a number, drawn or not, so skipping one call never renumbers the next.
  const nextKey = (kind: string, given: string | undefined): string => {
    calls += 1;
    return given ?? kind + calls;
  };
  const opacityOf = (o: number | undefined): number => Math.min(1, o ?? 1);

  const screenText = (at: Vec2, text: string, style: TextStyle = {}, role: TextRole = "text"): void => {
    const key = nextKey("text", style.key);
    const opacity = opacityOf(style.opacity);
    if (hidden(opacity) || !isFiniteVec(at)) return;
    out.push({
      kind: "text",
      key,
      role,
      at,
      text,
      tex: style.tex ?? null,
      color: style.color ?? ink,
      opacity,
      size: style.size ?? 24,
      anchor: style.anchor ?? "middle",
    });
  };

  const angleAt = (vertex: Vec2, p1: Vec2, p2: Vec2): { q: Vec2; a1: number; d: number } => {
    const q = map(vertex);
    const a = map(p1);
    const b = map(p2);
    const a1 = Math.atan2(a[1] - q[1], a[0] - q[0]);
    const d = wrapAngle(Math.atan2(b[1] - q[1], b[0] - q[0]) - a1);
    return { q, a1, d };
  };

  const pen: Pen = {
    map,
    theme,
    palette: theme,
    timeline: options.timeline ?? NO_TIMELINE,
    ease: themeEase(theme),
    hue: (role) => hueOf(theme, role),
    reducedMotion,
    column,
    line(a, b, style = {}) {
      const key = nextKey("line", style.key);
      const opacity = opacityOf(style.opacity);
      const fraction = Math.min(1, style.fraction ?? 1);
      if (hidden(opacity) || hidden(fraction)) return;
      const from = map(a);
      const to = map(b);
      if (!isFiniteVec(from) || !isFiniteVec(to)) return;
      out.push({ kind: "line", key, from, to, fraction, opacity, color: style.color ?? ink, width: style.width ?? 3, dashed: style.dashed ?? false });
    },
    polygon(points, style = {}) {
      const key = nextKey("polygon", style.key);
      const opacity = opacityOf(style.opacity);
      if (hidden(opacity) || points.length < 2) return;
      const mapped = points.map(map);
      if (!mapped.every(isFiniteVec)) return;
      out.push({
        kind: "polygon",
        key,
        points: mapped,
        fill: style.fill ?? null,
        fillOpacity: style.fillOpacity ?? (style.fill === undefined ? 0 : 1),
        stroke: style.stroke ?? style.color ?? null,
        width: style.width ?? 2,
        opacity,
        dashed: style.dashed ?? false,
      });
    },
    dot(at, style = {}) {
      const key = nextKey("dot", style.key);
      const opacity = opacityOf(style.opacity);
      if (hidden(opacity)) return;
      const s = map(at);
      if (!isFiniteVec(s)) return;
      out.push({ kind: "dot", key, at: s, radius: style.radius ?? 6, color: style.color ?? ink, opacity });
    },
    text(at, text, style = {}) {
      screenText(map(at), text, style, "text");
    },
    screenText,
    label(at, text, away, style = {}) {
      const a = map(at);
      const b = map(away);
      const dx = a[0] - b[0];
      const dy = a[1] - b[1];
      const len = Math.hypot(dx, dy) || 1;
      const r = style.distance ?? 25;
      screenText([a[0] + (dx / len) * r, a[1] + (dy / len) * r], text, style, "label");
    },
    midLabel(p1, p2, text, style = {}) {
      const a = map(p1);
      const b = map(p2);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len = Math.hypot(dx, dy) || 1;
      const off = style.distance ?? 20;
      screenText([(a[0] + b[0]) / 2 - (dy / len) * off, (a[1] + b[1]) / 2 + (dx / len) * off], text, style, "label");
    },
    arc(vertex, p1, p2, style = {}) {
      const key = nextKey("arc", style.key);
      const opacity = opacityOf(style.opacity);
      const fraction = Math.min(1, style.fraction ?? 1);
      if (hidden(opacity) || hidden(fraction)) return;
      const { q, a1, d } = angleAt(vertex, p1, p2);
      if (!isFiniteVec(q) || !Number.isFinite(a1 + d)) return;
      out.push({ kind: "arc", key, center: q, radius: style.radius ?? 30, start: a1, sweep: d, fraction, color: style.color ?? ink, width: style.width ?? 3, opacity });
    },
    arcLabel(vertex, p1, p2, text, style = {}) {
      const { q, a1, d } = angleAt(vertex, p1, p2);
      const m = a1 + d / 2;
      const r = style.distance ?? 52;
      screenText([q[0] + r * Math.cos(m), q[1] + r * Math.sin(m)], text, style, "label");
    },
    rightAngle(vertex, p1, p2, style = {}) {
      const key = nextKey("rightAngle", style.key);
      const opacity = opacityOf(style.opacity);
      if (hidden(opacity)) return;
      const q = map(vertex);
      const a = map(p1);
      const b = map(p2);
      const la = Math.hypot(a[0] - q[0], a[1] - q[1]);
      const lb = Math.hypot(b[0] - q[0], b[1] - q[1]);
      if (!(la > 0) || !(lb > 0)) return;
      const s = style.size ?? 16;
      const u: Vec2 = [((a[0] - q[0]) / la) * s, ((a[1] - q[1]) / la) * s];
      const v: Vec2 = [((b[0] - q[0]) / lb) * s, ((b[1] - q[1]) / lb) * s];
      out.push({
        kind: "rightAngle",
        key,
        points: [
          [q[0] + u[0], q[1] + u[1]],
          [q[0] + u[0] + v[0], q[1] + u[1] + v[1]],
          [q[0] + v[0], q[1] + v[1]],
        ],
        color: style.color ?? ink,
        width: style.width ?? 2.5,
        opacity,
      });
    },
    path(points, style = {}) {
      const key = nextKey("path", style.key);
      const opacity = opacityOf(style.opacity);
      if (hidden(opacity) || points.length < 2) return;
      const mapped = points.map(map).filter(isFiniteVec);
      if (mapped.length < 2) return;
      out.push({
        kind: "path",
        key,
        points: mapped,
        closed: style.closed ?? false,
        color: style.color ?? ink,
        width: style.width ?? 3,
        fill: style.fill ?? null,
        fillOpacity: style.fillOpacity ?? (style.fill === undefined ? 0 : 1),
        opacity,
        dashed: style.dashed ?? false,
      });
    },
    equation(row, text, style = {}) {
      const opacity = opacityOf(style.opacity);
      const rise = reducedMotion ? 0 : (1 - Math.max(0, opacity)) * 12;
      screenText([column.x, column.top + row * column.rowHeight + rise], text, { size: 27, anchor: "start", ...style }, "equation");
    },
    add(shapes) {
      for (const s of shapes) if (!hidden(s.opacity)) out.push(s);
    },
    shapes: () => out,
  };
  return pen;
}
