/**
 * The entries ordna writes, and a small fold of them over a page view. Every action compiles to
 * lara-delat's existing kinds where one exists; three things are new (see docs/wiring.md):
 *
 * - canvas.neat.set / canvas.neat.remove: the neat layer.
 * - agent.turn: the record of one agent turn (what it said, what it cost, its undo plan, applied
 *   or undone).
 * - meta.group on any entry: the turn it belongs to, so one undo takes back the whole turn.
 *
 * projectView mirrors lara-delat's folds for the kinds ordna writes (a repeated stroke add keeps
 * the first; region set keeps the state; remove ends an id), so apply can see its own work and
 * tests can check that undo gives back the page.
 */
import type { Problem } from "./spec.ts";
import type { NeatLayer, PageView, PortalIn, RegionIn, ResultIn, StrokeIn, TurnState } from "./view.ts";

export const KIND_NEAT_SET = "canvas.neat.set";
export const KIND_NEAT_REMOVE = "canvas.neat.remove";
export const KIND_AGENT_TURN = "agent.turn";
/** The kinds ordna adds to lara-delat's CHANGE_KINDS. */
export const NEW_KINDS = [KIND_NEAT_SET, KIND_NEAT_REMOVE, KIND_AGENT_TURN] as const;
/** The existing kinds ordna writes. */
export const EXISTING_KINDS = ["stroke.add", "stroke.hide", "stroke.show", "page.create", "page.remove", "canvas.region.set", "canvas.region.state", "canvas.region.remove", "canvas.portal.set", "canvas.portal.remove"] as const;

/** One entry to append: its kind and payload; the host adds id, device, seq and time. */
export interface OutEntry {
  readonly kind: string;
  readonly payload: { readonly [key: string]: unknown };
}

/** What the host performs; ordna only says what is wanted. */
export type Intent =
  | { readonly kind: "convert"; readonly page: string; readonly region: string; readonly want: "text" | "latex" | "lean" | "graph" | "image" | "auto" }
  | { readonly kind: "file"; readonly page: string; readonly project: string };

/** A step of undo: an entry to write when its guard holds, or a swap of moved ink back. */
export type UndoStep =
  | { readonly kind: "entry"; readonly entry: OutEntry; readonly guard?: { readonly target: string; readonly expect: string } }
  /** For each [moved, original]: while the moved copy is still shown, hide it and show the original. */
  | { readonly kind: "swap"; readonly pairs: readonly (readonly [string, string])[] };

export interface UndoPlan {
  readonly turn: string;
  readonly page: string;
  /** In the order they were made; undo runs them backwards. */
  readonly steps: readonly UndoStep[];
  /** Intents the turn asked of the host: the host takes those back itself (parm's undoMove for a filing). */
  readonly intents: readonly Intent[];
}

/** The record of a turn, as agent.turn holds it. */
export interface TurnRecord {
  readonly v: 1;
  readonly page: string;
  readonly turn: string;
  readonly state: "applied" | "undone";
  readonly model?: string;
  readonly cost?: { readonly usd?: number; readonly inputTokens?: number; readonly outputTokens?: number };
  readonly request?: string;
  readonly say?: readonly string[];
  readonly ask?: string;
  readonly undo?: UndoPlan;
  readonly problems?: readonly Problem[];
}

// ---- the working page ----------------------------------------------------------------------------

/** A page view as mutable maps, for apply and the fold. */
export interface Work {
  readonly page: string;
  readonly base: PageView;
  readonly strokes: Map<string, StrokeIn>;
  readonly hidden: Map<string, StrokeIn>;
  readonly regions: Map<string, RegionIn>;
  readonly portals: Map<string, PortalIn>;
  readonly neat: Map<string, NeatLayer>;
  readonly pages: Map<string, number>;
  readonly turns: Map<string, TurnState["state"]>;
  /** Ids ended by a remove: never used again. */
  readonly ended: Set<string>;
}

export function workOf(view: PageView): Work {
  return {
    page: view.page,
    base: view,
    strokes: new Map(view.strokes.map((s) => [s.id, s])),
    hidden: new Map((view.hiddenStrokes ?? []).map((s) => [s.id, s])),
    regions: new Map(view.regions.map((r) => [r.id, r])),
    portals: new Map(view.portals.map((p) => [p.id, p])),
    neat: new Map((view.neat ?? []).map((n) => [n.id, n])),
    pages: new Map((view.pages ?? []).map((p) => [p.id, p.strokes])),
    turns: new Map((view.turns ?? []).map((t) => [t.id, t.state])),
    ended: new Set(),
  };
}

export function viewOf(w: Work): PageView {
  const b = w.base;
  return {
    ...b,
    strokes: [...w.strokes.values()],
    hiddenStrokes: [...w.hidden.values()],
    regions: [...w.regions.values()],
    portals: [...w.portals.values()],
    neat: [...w.neat.values()],
    pages: [...w.pages].map(([id, strokes]) => ({ id, strokes })),
    turns: [...w.turns].map(([id, state]) => ({ id, state })),
  };
}

const rec = (v: unknown): Record<string, unknown> => v as Record<string, unknown>;

/** Folds one entry into the working page. Entries for another page are left out. */
export function projectEntry(w: Work, e: OutEntry): void {
  const p = rec(e.payload);
  if (e.kind === "page.create" && typeof p.page === "string") {
    if (!w.pages.has(p.page)) w.pages.set(p.page, 0);
    return;
  }
  if (e.kind === "page.remove" && typeof p.page === "string") {
    w.pages.delete(p.page);
    return;
  }
  if (p.page !== w.page) return;
  switch (e.kind) {
    case "stroke.add": {
      const s = p.stroke as StrokeIn;
      if (!w.strokes.has(s.id) && !w.hidden.has(s.id)) w.strokes.set(s.id, s);
      break;
    }
    case "stroke.hide":
      for (const id of p.ids as string[]) {
        const s = w.strokes.get(id);
        if (s !== undefined) {
          w.strokes.delete(id);
          w.hidden.set(id, s);
        }
      }
      break;
    case "stroke.show":
      for (const id of p.ids as string[]) {
        const s = w.hidden.get(id);
        if (s !== undefined) {
          w.hidden.delete(id);
          w.strokes.set(id, s);
        }
      }
      break;
    case "canvas.region.set": {
      const shape = rec(p.region);
      const id = shape.id as string;
      if (w.ended.has(id)) break;
      const old = w.regions.get(id);
      const { id: _i, ...fields } = shape;
      const show = shape.show ?? old?.show;
      const next = { ...(old ?? { state: "ink" as const }), ...fields, id } as Record<string, unknown>;
      if (shape.lasso === undefined) delete next.lasso;
      if (shape.title === undefined) delete next.title;
      if (show !== undefined) next.show = show;
      w.regions.set(id, next as unknown as RegionIn);
      break;
    }
    case "canvas.region.state": {
      const old = w.regions.get(p.region as string);
      if (old === undefined) break;
      const next: Record<string, unknown> = { ...old, state: p.state };
      if (p.image !== undefined) next.image = p.image;
      if (p.state === "converted") {
        next.result = p.result as ResultIn;
        if (p.by !== undefined) next.by = p.by;
        if (p.model !== undefined) next.model = p.model;
        else delete next.model;
      }
      if (p.state === "ink") {
        delete next.image;
        delete next.result;
        delete next.by;
        delete next.model;
      }
      w.regions.set(old.id, next as unknown as RegionIn);
      break;
    }
    case "canvas.region.remove":
      w.regions.delete(p.region as string);
      w.ended.add(p.region as string);
      break;
    case "canvas.portal.set": {
      const portal = p.portal as PortalIn;
      if (!w.ended.has(portal.id)) w.portals.set(portal.id, portal);
      break;
    }
    case "canvas.portal.remove":
      w.portals.delete(p.portal as string);
      w.ended.add(p.portal as string);
      break;
    case KIND_NEAT_SET: {
      const n = p.neat as NeatLayer;
      if (!w.ended.has(n.id)) w.neat.set(n.id, n);
      break;
    }
    case KIND_NEAT_REMOVE:
      w.neat.delete(p.neat as string);
      w.ended.add(p.neat as string);
      break;
    case KIND_AGENT_TURN:
      w.turns.set(p.turn as string, p.state as TurnState["state"]);
      break;
    default:
      break;
  }
}

/** The page after these entries. Pure. */
export function projectView(view: PageView, entries: readonly OutEntry[]): PageView {
  const w = workOf(view);
  for (const e of entries) projectEntry(w, e);
  return viewOf(w);
}
