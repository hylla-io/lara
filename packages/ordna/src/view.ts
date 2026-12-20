/**
 * The page as ordna reads it: a plain-data view the host builds from lara-delat's folds
 * (foldStrokes, foldCanvas) plus the two folds ordna adds (neat layers and agent turns, see
 * docs/wiring.md). ordna has no dependency on lara-delat: these types are the shapes it needs,
 * and lara-delat's own values fit them.
 */
import type { Pt, Rect } from "./geometry.ts";

/** A stroke in linje's JSON form: ordna reads id and xy (flat x, y pairs) and copies the rest. */
export interface StrokeIn {
  readonly id: string;
  readonly xy: readonly number[];
  readonly [key: string]: unknown;
}

/** A region's result as lara-delat holds it; ordna reads kind, text and latex and keeps the rest. */
export interface ResultIn {
  readonly kind: string;
  readonly text?: string;
  readonly latex?: string;
  readonly [key: string]: unknown;
}

/** A canvas region (in the app, a "section": a marked part of the page that converts). */
export interface RegionIn {
  readonly id: string;
  readonly rect: Rect;
  readonly lasso?: readonly Pt[];
  readonly title?: string;
  readonly strokeIds: readonly string[];
  readonly state: "ink" | "converting" | "converted" | "failed";
  readonly result?: ResultIn;
  /** How it is shown once converted (lara-delat RegionShow): "result" | "ink" | "both" | "hand". */
  readonly show?: string;
  readonly by?: "reader" | "person";
  readonly model?: string;
  /** The picture it was read from, or that it was kept as: copied with it (lara-delat RegionImage). */
  readonly image?: { readonly blob: string; readonly width: number; readonly height: number };
  /** "Keep this ink": copied with it. */
  readonly keepInk?: boolean;
}

export interface PortalEnd {
  readonly x: number;
  readonly y: number;
  readonly region?: string;
}
export interface PortalIn {
  readonly id: string;
  readonly from: PortalEnd;
  readonly to: PortalEnd & { readonly page: string };
  readonly label?: string;
  readonly by: "person" | "agent";
}

// ---- the neat layer (new) -----------------------------------------------------------------------

export type NeatShape =
  | { readonly k: "line"; readonly a: Pt; readonly b: Pt }
  | { readonly k: "arrow"; readonly a: Pt; readonly b: Pt; readonly heads: "end" | "both" }
  | { readonly k: "polyline"; readonly points: readonly Pt[]; readonly closed: boolean }
  | { readonly k: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly k: "ellipse"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly rotation: number }
  | { readonly k: "arc"; readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly sweep: number };

/** A text or maths label: inline LaTeX between $ signs, as a canvas text block holds it. */
export interface NeatLabel {
  readonly at: Pt;
  readonly text: string;
  /** The height of a line of it, in page units. */
  readonly size: number;
}

export const NEAT_SHOWS = ["neat", "ink", "both"] as const;
export type NeatShow = (typeof NEAT_SHOWS)[number];

/**
 * A neat version laid over ink: shapes and labels in the ink's own coordinates. The ink it covers
 * is never hidden by an entry: the page draws those strokes only when show is "ink" or "both".
 * One tap (show "ink") brings the ink back.
 */
export interface NeatLayer {
  readonly id: string;
  readonly rect: Rect;
  /** The link back: the strokes it covers, and the region (section) it tidies, when it tidies one. */
  readonly cover: { readonly strokeIds: readonly string[]; readonly region?: string };
  readonly shapes: readonly NeatShape[];
  readonly labels: readonly NeatLabel[];
  readonly show: NeatShow;
  /** "agent" for a model's tidy, "rule" for ordna's tidy by rule. */
  readonly by: "agent" | "rule";
  readonly model?: string;
}

export interface TurnState {
  readonly id: string;
  readonly state: "applied" | "undone";
}

/** One page as the agent acts on it. */
export interface PageView {
  readonly page: string;
  readonly title?: string;
  /** The visible strokes, oldest first. */
  readonly strokes: readonly StrokeIn[];
  /** Hidden strokes the host still has (undo shows them again); optional, used by projectView. */
  readonly hiddenStrokes?: readonly StrokeIn[];
  readonly regions: readonly RegionIn[];
  readonly portals: readonly PortalIn[];
  readonly neat?: readonly NeatLayer[];
  /** A region's result versions not replaced yet (foldCanvas heads), by region id: an edit names them as its base. */
  readonly heads?: Readonly<Record<string, readonly string[]>>;
  /** Agent turns already written on this page. */
  readonly turns?: readonly TurnState[];
  /** The other pages, with their stroke counts: undo of a new page removes it only while it is empty. */
  readonly pages?: readonly { readonly id: string; readonly strokes: number }[];
  /** The page's paper size in page units, when it has one (a ruled page); the canvas is endless otherwise. */
  readonly size?: { readonly w: number; readonly h: number };
  /** The part of the page on screen. */
  readonly visible?: Rect;
  readonly paper?: { readonly colour: string; readonly style: string };
}
