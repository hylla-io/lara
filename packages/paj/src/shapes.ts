/**
 * Drawing commands as data. Every coordinate is in screen pixels: the pen has
 * already mapped math points, so a renderer needs no mapper.
 */
import type { Vec2 } from "./vec.ts";

export type TextAnchor = "start" | "middle" | "end";

/** What a text record is for; renderers may style the roles differently. */
export type TextRole = "text" | "label" | "equation" | "math";

interface ShapeBase {
  /** Stable identity between frames; the DOM renderer updates the element with this key in place. */
  readonly key: string;
  readonly opacity: number;
}

export interface LineShape extends ShapeBase {
  readonly kind: "line";
  readonly from: Vec2;
  readonly to: Vec2;
  /** How much of the line, from 'from' toward 'to', is drawn: 0..1. */
  readonly fraction: number;
  readonly color: string;
  readonly width: number;
  readonly dashed: boolean;
}

export interface PolygonShape extends ShapeBase {
  readonly kind: "polygon";
  readonly points: readonly Vec2[];
  readonly fill: string | null;
  readonly fillOpacity: number;
  readonly stroke: string | null;
  readonly width: number;
  readonly dashed: boolean;
}

export interface DotShape extends ShapeBase {
  readonly kind: "dot";
  readonly at: Vec2;
  readonly radius: number;
  readonly color: string;
}

export interface TextShape extends ShapeBase {
  readonly kind: "text";
  readonly role: TextRole;
  readonly at: Vec2;
  /** Plain Unicode text, always shown by today's renderers. */
  readonly text: string;
  /** TeX source for a later math renderer; today's renderers ignore it and show 'text'. */
  readonly tex: string | null;
  readonly color: string;
  readonly size: number;
  readonly anchor: TextAnchor;
  /** Absent means italic; math records set "normal" for digits, operators and function names. */
  readonly fontStyle?: "italic" | "normal";
}

export interface ArcShape extends ShapeBase {
  readonly kind: "arc";
  readonly center: Vec2;
  readonly radius: number;
  /** Screen angle in radians (y down, so positive turns clockwise on screen). */
  readonly start: number;
  /** Signed sweep in radians. */
  readonly sweep: number;
  readonly fraction: number;
  readonly color: string;
  readonly width: number;
}

export interface RightAngleShape extends ShapeBase {
  readonly kind: "rightAngle";
  /** The three corners of the mark's open square. */
  readonly points: readonly [Vec2, Vec2, Vec2];
  readonly color: string;
  readonly width: number;
}

export interface PathShape extends ShapeBase {
  readonly kind: "path";
  readonly points: readonly Vec2[];
  readonly closed: boolean;
  readonly color: string;
  readonly width: number;
  readonly fill: string | null;
  readonly fillOpacity: number;
  readonly dashed: boolean;
}

export type Shape = LineShape | PolygonShape | DotShape | TextShape | ArcShape | RightAngleShape | PathShape;

export type ShapeKind = Shape["kind"];
