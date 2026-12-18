/**
 * Portals: an edge from one place or section on the canvas to another, with a label, made by
 * the person or by an agent. Jumping moves the view along the edge; a back-stack walks home.
 */
import type { Point } from "./geom.ts";
import { centreOn, fitRect, type View, type ViewLimits, DEFAULT_LIMITS } from "./view.ts";
import type { Rect } from "./geom.ts";

export type Anchor =
  | { readonly kind: "place"; readonly x: number; readonly y: number; readonly scale: number }
  | { readonly kind: "section"; readonly sectionId: string };

export interface Portal {
  readonly id: string;
  readonly from: Anchor;
  readonly to: Anchor;
  readonly label: string;
  readonly by: "person" | "agent";
  /** Milliseconds since 1970, given by the caller. */
  readonly created: number;
}

export const MAX_LABEL = 200;

/** Where an anchor sits on the canvas, for drawing its marker; null when its section is gone. */
export function anchorPoint(anchor: Anchor, sectionRect: (id: string) => Rect | null): Point | null {
  if (anchor.kind === "place") return { x: anchor.x, y: anchor.y };
  const r = sectionRect(anchor.sectionId);
  return r ? { x: r.maxX, y: r.minY } : null;
}

/** The view a jump to the anchor ends at: a place at its own scale, a section fitted to the screen. */
export function anchorView(
  anchor: Anchor,
  sectionRect: (id: string) => Rect | null,
  size: { readonly width: number; readonly height: number },
  limits: ViewLimits = DEFAULT_LIMITS,
): View | null {
  if (anchor.kind === "place") return centreOn(anchor, anchor.scale, size, limits);
  const r = sectionRect(anchor.sectionId);
  return r ? fitRect(r, size, 48, limits) : null;
}

/** The portals that leave from or arrive at a section, for listing beside it. */
export function portalsOf(portals: Iterable<Portal>, sectionId: string): Portal[] {
  const out: Portal[] = [];
  for (const p of portals) {
    if ((p.from.kind === "section" && p.from.sectionId === sectionId) || (p.to.kind === "section" && p.to.sectionId === sectionId)) out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- the jump

export interface Jump {
  readonly from: View;
  readonly to: View;
  readonly durationMs: number;
  readonly size: { readonly width: number; readonly height: number };
}

/** A jump lasts this long at most; short hops are quicker. */
const JUMP_MS = 600;

/** Plans the move; with reduced motion it takes no time at all, so the first frame is the end. */
export function planJump(from: View, to: View, size: { readonly width: number; readonly height: number }, reducedMotion: boolean): Jump {
  if (reducedMotion) return { from, to, durationMs: 0, size };
  const c0 = centreOf(from, size);
  const c1 = centreOf(to, size);
  const screens = Math.hypot(c1.x - c0.x, c1.y - c0.y) * Math.min(from.scale, to.scale) / Math.max(1, Math.hypot(size.width, size.height));
  return { from, to, durationMs: Math.round(Math.min(JUMP_MS, 250 + 150 * Math.log2(1 + screens))), size };
}

function centreOf(v: View, size: { readonly width: number; readonly height: number }): Point {
  return { x: v.x + size.width / 2 / v.scale, y: v.y + size.height / 2 / v.scale };
}

function ease(u: number): number {
  return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
}

/**
 * The view elapsed milliseconds into the jump. The centre glides and the scale changes evenly in
 * log terms; a long jump sinks the scale a little midway so the person sees where they travel.
 */
export function jumpAt(jump: Jump, elapsedMs: number): { view: View; done: boolean } {
  if (jump.durationMs <= 0 || elapsedMs >= jump.durationMs) return { view: jump.to, done: true };
  const u = ease(Math.max(0, elapsedMs / jump.durationMs));
  const c0 = centreOf(jump.from, jump.size);
  const c1 = centreOf(jump.to, jump.size);
  const centre = { x: c0.x + (c1.x - c0.x) * u, y: c0.y + (c1.y - c0.y) * u };
  const logScale = Math.log(jump.from.scale) + (Math.log(jump.to.scale) - Math.log(jump.from.scale)) * u;
  const screens = Math.hypot(c1.x - c0.x, c1.y - c0.y) * Math.exp(logScale) / Math.max(1, Math.hypot(jump.size.width, jump.size.height));
  const dip = 1 - Math.min(0.5, 0.25 * Math.log2(1 + screens)) * 4 * u * (1 - u);
  const scale = Math.exp(logScale) * dip;
  return { view: { x: centre.x - jump.size.width / 2 / scale, y: centre.y - jump.size.height / 2 / scale, scale }, done: false };
}

// ---------------------------------------------------------------- back and forward

export interface Trail {
  readonly back: readonly View[];
  readonly forward: readonly View[];
}

export const EMPTY_TRAIL: Trail = { back: [], forward: [] };

/** The person left `current` by a jump: it can be returned to. */
export function leave(trail: Trail, current: View, limit = 50): Trail {
  return { back: [...trail.back, current].slice(-limit), forward: [] };
}

export function goBack(trail: Trail, current: View): { trail: Trail; view: View } | null {
  const view = trail.back[trail.back.length - 1];
  if (!view) return null;
  return { trail: { back: trail.back.slice(0, -1), forward: [...trail.forward, current] }, view };
}

export function goForward(trail: Trail, current: View): { trail: Trail; view: View } | null {
  const view = trail.forward[trail.forward.length - 1];
  if (!view) return null;
  return { trail: { back: [...trail.back, current], forward: trail.forward.slice(0, -1) }, view };
}
