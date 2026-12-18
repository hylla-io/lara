/**
 * A camera for scenes: frame(pen, camera) gives a pen that draws through a zoom about a chosen point. A scene
 * computes the camera from p like anything else, so the camera is a pure function of time too.
 */
import { createPen, type Pen } from "./pen.ts";
import type { Shape } from "./shapes.ts";
import { lerp, type Mapper, type Vec2 } from "./vec.ts";

export interface Camera {
  /** The math point the camera looks at. */
  readonly center: Vec2;
  /** 1 shows the scene as drawn; 2 shows it twice as large. Not finite or not above 0 counts as 1. */
  readonly zoom: number;
  /** Screen pixel where center appears; defaults to where the base view puts it, so the zoom is about center. */
  readonly at?: Vec2;
}

export interface CameraFrameOptions {
  /** Prefix for the keys of shapes drawn through this camera; give each camera in one draw its own. */
  readonly key?: string;
}

/** The screen-to-screen part of a camera on a base map: s' = at + (s - map(center)) * zoom. */
export interface ScreenZoom {
  readonly from: Vec2;
  readonly to: Vec2;
  readonly zoom: number;
}

const safeZoom = (z: number): number => (Number.isFinite(z) && z > 0 ? z : 1);

export function screenZoom(map: Mapper, camera: Camera): ScreenZoom {
  const from = map(camera.center);
  return { from, to: camera.at ?? from, zoom: safeZoom(camera.zoom) };
}

export function zoomPoint(z: ScreenZoom, s: Vec2): Vec2 {
  return [z.to[0] + (s[0] - z.from[0]) * z.zoom, z.to[1] + (s[1] - z.from[1]) * z.zoom];
}

/** The base map followed by the camera: math to screen through the camera. */
export function cameraMapper(map: Mapper, camera: Camera): Mapper {
  const z = screenZoom(map, camera);
  return (p) => zoomPoint(z, map(p));
}

/** One shape record seen through the camera: places move, and lengths (widths, radii, font sizes) scale. */
export function zoomShape(z: ScreenZoom, shape: Shape, keyPrefix = ""): Shape {
  const pt = (s: Vec2): Vec2 => zoomPoint(z, s);
  const key = keyPrefix + shape.key;
  const k = z.zoom;
  switch (shape.kind) {
    case "line":
      return { ...shape, key, from: pt(shape.from), to: pt(shape.to), width: shape.width * k };
    case "polygon":
      return { ...shape, key, points: shape.points.map(pt), width: shape.width * k };
    case "path":
      return { ...shape, key, points: shape.points.map(pt), width: shape.width * k };
    case "dot":
      return { ...shape, key, at: pt(shape.at), radius: shape.radius * k };
    case "text":
      return { ...shape, key, at: pt(shape.at), size: shape.size * k };
    case "arc":
      return { ...shape, key, center: pt(shape.center), radius: shape.radius * k, width: shape.width * k };
    case "rightAngle":
      return { ...shape, key, points: [pt(shape.points[0]), pt(shape.points[1]), pt(shape.points[2])], width: shape.width * k };
  }
}

/** A camera part way between two: the centre glides and the zoom changes at an even rate on a log scale. */
export function lerpCamera(a: Camera, b: Camera, t: number): Camera {
  const za = safeZoom(a.zoom);
  const zb = safeZoom(b.zoom);
  const out: Camera = { center: lerp(a.center, b.center, t), zoom: za * (zb / za) ** t };
  if (a.at === undefined && b.at === undefined) return out;
  const pa = a.at ?? b.at ?? [0, 0];
  const pb = b.at ?? a.at ?? [0, 0];
  return { ...out, at: lerp(pa, pb, t) };
}

/**
 * A pen that draws into pen through camera. Its map is the base map then the camera, and every shape it makes,
 * ready-made ones from add() included, is seen through the camera before it reaches pen.
 */
export function frame(pen: Pen, camera: Camera, options: CameraFrameOptions = {}): Pen {
  const z = screenZoom(pen.map, camera);
  const prefix = (options.key ?? "camera") + ":";
  // Shapes are made by a pen on the base map, then zoomed in screen space, so widths and sizes scale with the picture.
  const inner = createPen({ map: pen.map, theme: pen.theme, timeline: pen.timeline, reducedMotion: pen.reducedMotion, column: pen.column });
  let sent = 0;
  const flush = (): void => {
    const all = inner.shapes();
    if (all.length > sent) pen.add(all.slice(sent).map((s) => zoomShape(z, s, prefix)));
    sent = all.length;
  };
  const via = <A extends unknown[]>(f: (...args: A) => void) => (...args: A): void => {
    f(...args);
    flush();
  };
  return {
    map: cameraMapper(pen.map, camera),
    theme: pen.theme,
    palette: pen.theme,
    timeline: pen.timeline,
    ease: pen.ease,
    hue: pen.hue,
    reducedMotion: pen.reducedMotion,
    column: pen.column,
    line: via(inner.line),
    polygon: via(inner.polygon),
    dot: via(inner.dot),
    text: via(inner.text),
    screenText: via(inner.screenText),
    label: via(inner.label),
    midLabel: via(inner.midLabel),
    arc: via(inner.arc),
    arcLabel: via(inner.arcLabel),
    rightAngle: via(inner.rightAngle),
    path: via(inner.path),
    equation: via(inner.equation),
    add: via(inner.add),
    /** What this camera drew, as it reached pen. */
    shapes: () => inner.shapes().map((s) => zoomShape(z, s, prefix)),
  };
}
