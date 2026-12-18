/** One shape record to one SVG element description, shared by both renderers so they never disagree. */
import type { ArcShape, Shape } from "./shapes.ts";
import { lerp, type Vec2 } from "./vec.ts";

export interface SvgNode {
  readonly tag: "line" | "polygon" | "polyline" | "circle" | "text" | "path";
  readonly attrs: Readonly<Record<string, string>>;
  /** Text content, for text nodes. */
  readonly text: string | null;
}

/** Font stack for math text; only local fonts, nothing is fetched. */
export const MATH_FONT = "'STIX Two Text', Georgia, serif";

const DASH = "8 8";

export const fmt = (n: number): string => {
  const s = n.toFixed(1);
  return s === "-0.0" ? "0.0" : s;
};
const op = (n: number): string => n.toFixed(3);
/** Widths, radii and font sizes: two decimals at most, so a size that glides writes the same text for the same value. */
const len = (n: number): string => {
  const r = Math.round(n * 100) / 100;
  return String(Object.is(r, -0) ? 0 : r);
};
const pt = (p: Vec2): string => fmt(p[0]) + "," + fmt(p[1]);
const pts = (ps: readonly Vec2[]): string => ps.map(pt).join(" ");

/** SVG path data for an arc; sweeps of a full turn or more are split so the arc command stays valid. */
export function arcPathData(shape: Pick<ArcShape, "center" | "radius" | "start" | "sweep" | "fraction">): string {
  const { center, radius: r } = shape;
  const total = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, shape.sweep * shape.fraction));
  const at = (a: number): string => fmt(center[0] + r * Math.cos(a)) + " " + fmt(center[1] + r * Math.sin(a));
  const steps = Math.abs(total) > Math.PI ? 2 : 1;
  const part = total / steps;
  let d = "M" + at(shape.start);
  for (let i = 1; i <= steps; i += 1) {
    d += " A" + fmt(r) + " " + fmt(r) + " 0 0 " + (part > 0 ? 1 : 0) + " " + at(shape.start + part * i);
  }
  return d;
}

export function shapeToNode(shape: Shape): SvgNode {
  switch (shape.kind) {
    case "line": {
      const end = lerp(shape.from, shape.to, shape.fraction);
      const attrs: Record<string, string> = {
        x1: fmt(shape.from[0]),
        y1: fmt(shape.from[1]),
        x2: fmt(end[0]),
        y2: fmt(end[1]),
        stroke: shape.color,
        "stroke-width": len(shape.width),
        opacity: op(shape.opacity),
        "stroke-linecap": "round",
      };
      if (shape.dashed) attrs["stroke-dasharray"] = DASH;
      return { tag: "line", attrs, text: null };
    }
    case "polygon": {
      const attrs: Record<string, string> = {
        points: pts(shape.points),
        fill: shape.fill ?? "none",
        "fill-opacity": String(shape.fillOpacity),
        stroke: shape.stroke ?? "none",
        "stroke-width": len(shape.width),
        opacity: op(shape.opacity),
        "stroke-linejoin": "round",
      };
      if (shape.dashed) attrs["stroke-dasharray"] = DASH;
      return { tag: "polygon", attrs, text: null };
    }
    case "dot":
      return {
        tag: "circle",
        attrs: { cx: fmt(shape.at[0]), cy: fmt(shape.at[1]), r: len(shape.radius), fill: shape.color, opacity: op(shape.opacity) },
        text: null,
      };
    case "text":
      return {
        tag: "text",
        attrs: {
          x: fmt(shape.at[0]),
          y: fmt(shape.at[1]),
          fill: shape.color,
          opacity: op(shape.opacity),
          "font-size": len(shape.size),
          "font-family": MATH_FONT,
          "font-style": shape.fontStyle ?? "italic",
          "text-anchor": shape.anchor,
          "dominant-baseline": "middle",
          class: "paj-" + shape.role,
        },
        text: shape.text,
      };
    case "arc":
      return {
        tag: "path",
        attrs: { d: arcPathData(shape), fill: "none", stroke: shape.color, "stroke-width": len(shape.width), opacity: op(shape.opacity) },
        text: null,
      };
    case "rightAngle":
      return {
        tag: "polyline",
        attrs: { points: pts(shape.points), fill: "none", stroke: shape.color, "stroke-width": len(shape.width), opacity: op(shape.opacity) },
        text: null,
      };
    case "path": {
      const [first, ...rest] = shape.points;
      const d = first === undefined ? "" : "M" + fmt(first[0]) + " " + fmt(first[1]) + rest.map((p) => " L" + fmt(p[0]) + " " + fmt(p[1])).join("") + (shape.closed ? " Z" : "");
      const attrs: Record<string, string> = {
        d,
        fill: shape.fill ?? "none",
        "fill-opacity": String(shape.fillOpacity),
        stroke: shape.color,
        "stroke-width": len(shape.width),
        opacity: op(shape.opacity),
        "stroke-linejoin": "round",
        "stroke-linecap": "round",
      };
      if (shape.dashed) attrs["stroke-dasharray"] = DASH;
      return { tag: "path", attrs, text: null };
    }
  }
}
