/**
 * The agent's kinds of change (ordna writes them; see packages/ordna/docs/wiring.md):
 *
 * - canvas.neat.set / canvas.neat.remove: a neat layer, the tidy version of some ink drawn over it.
 *   The ink is never hidden by an entry: the page draws a covered stroke only when the layer's show
 *   is "ink" or "both". One tap is one canvas.neat.set with the new show.
 * - agent.turn: the record of one turn on a page (the agent's, a rule's, or the person's own drag),
 *   what it said and asked, what it cost, its undo plan, its actions (so it can be done again), and
 *   whether it is applied or undone.
 *
 * The readers check the outline and the limits; an undo plan's steps are checked as an outline only,
 * as stroke payloads are left to linje: ordna writes them and reads them back.
 */
import { ContractError, exactKeys, isRecord, type Json } from "./entry.ts";
import { type CanvasRect, MAX_CANVAS_COORD, readCanvasId, readRect } from "./canvas.ts";

export const KIND_CANVAS_NEAT_SET = "canvas.neat.set";
export const KIND_CANVAS_NEAT_REMOVE = "canvas.neat.remove";
export const KIND_AGENT_TURN = "agent.turn";

/** ordna's LIMITS (packages/ordna/src/vocabulary.ts), the same on both sides. */
export const NEAT_LIMITS = { shapes: 400, labels: 200, label: 500, pointsPerPolyline: 400, points: 8000 } as const;
/** An agent turn's id (ordna TURN_ID). */
export const TURN_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;
/** A turn's undo group in meta.group: 1 to 64 of a-z, 0-9 and -. */
export const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_TURN_MODEL = 200;
export const MAX_TURN_REQUEST = 4000;
export const MAX_TURN_SAY = 4000;
export const MAX_TURN_SAYS = 4;
export const MAX_TURN_ASK = 1000;
export const MAX_TURN_PROBLEMS = 200;
export const MAX_TURN_ACTIONS = 40;
export const MAX_UNDO_STEPS = 4000;

export type NeatPt = readonly [number, number];
export type NeatShape =
  | { readonly k: "line"; readonly a: NeatPt; readonly b: NeatPt }
  | { readonly k: "arrow"; readonly a: NeatPt; readonly b: NeatPt; readonly heads: "end" | "both" }
  | { readonly k: "polyline"; readonly points: readonly NeatPt[]; readonly closed: boolean }
  | { readonly k: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly k: "ellipse"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly rotation: number }
  | { readonly k: "arc"; readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly sweep: number };

export interface NeatLabel {
  readonly at: NeatPt;
  readonly text: string;
  readonly size: number;
}

export const NEAT_SHOWS = ["neat", "ink", "both"] as const;
export type NeatShow = (typeof NEAT_SHOWS)[number];

/** A neat layer: shapes and labels over the ink it covers (ordna view.ts NeatLayer). */
export interface NeatLayer {
  readonly id: string;
  readonly rect: CanvasRect;
  readonly cover: { readonly strokeIds: readonly string[]; readonly region?: string };
  readonly shapes: readonly NeatShape[];
  readonly labels: readonly NeatLabel[];
  readonly show: NeatShow;
  readonly by: "agent" | "rule";
  readonly model?: string;
}

/** What a turn cost, as the model reported it (ordna Cost). */
export interface TurnCost {
  readonly usd?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface TurnProblem {
  readonly path: string;
  readonly reason: string;
}

/** The payload of agent.turn, past v and page. */
export interface AgentTurnFields {
  readonly turn: string;
  readonly state: "applied" | "undone";
  readonly model?: string;
  readonly cost?: TurnCost;
  readonly request?: string;
  readonly say?: readonly string[];
  readonly ask?: string;
  /** ordna's UndoPlan, read as an outline: { turn, page, steps[], intents[] }. */
  readonly undo?: { readonly [key: string]: Json };
  readonly problems?: readonly TurnProblem[];
  /** The turn's actions, as ordna's reader took them: what a redo applies again under fresh ids. */
  readonly actions?: readonly { readonly [key: string]: Json }[];
  /** With a redo: the turn it does again. */
  readonly redoOf?: string;
}

const MAX_IDS = 10_000;
const isCoord = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= MAX_CANVAS_COORD;
const isSize = (v: unknown): v is number => isCoord(v) && v >= 0;
const isAngle = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 7;
const isShortId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 128;

function text(v: unknown, where: string, min: number, max: number): string {
  if (typeof v !== "string" || v.length < min || v.length > max) throw new ContractError(where + " must be text of " + min + " to " + max + " characters");
  return v;
}

function pt(v: unknown, where: string): NeatPt {
  if (!Array.isArray(v) || v.length !== 2 || !isCoord(v[0]) || !isCoord(v[1])) throw new ContractError(where + " must be [x, y] within " + MAX_CANVAS_COORD);
  return [v[0], v[1]];
}

function readShape(v: unknown, where: string): NeatShape {
  if (!isRecord(v)) throw new ContractError(where + " must be an object");
  switch (v.k) {
    case "line": {
      const s = exactKeys(v, where, ["k", "a", "b"]);
      return { k: "line", a: pt(s.a, where + ".a"), b: pt(s.b, where + ".b") };
    }
    case "arrow": {
      const s = exactKeys(v, where, ["k", "a", "b", "heads"]);
      if (s.heads !== "end" && s.heads !== "both") throw new ContractError(where + '.heads must be "end" or "both"');
      return { k: "arrow", a: pt(s.a, where + ".a"), b: pt(s.b, where + ".b"), heads: s.heads };
    }
    case "polyline": {
      const s = exactKeys(v, where, ["k", "points", "closed"]);
      if (!Array.isArray(s.points) || s.points.length < 2 || s.points.length > NEAT_LIMITS.pointsPerPolyline) throw new ContractError(where + ".points must be 2 to " + NEAT_LIMITS.pointsPerPolyline + " points");
      if (typeof s.closed !== "boolean") throw new ContractError(where + ".closed must be true or false");
      return { k: "polyline", points: s.points.map((p, i) => pt(p, where + ".points[" + i + "]")), closed: s.closed };
    }
    case "rect": {
      const s = exactKeys(v, where, ["k", "x", "y", "w", "h"]);
      if (!isCoord(s.x) || !isCoord(s.y) || !isSize(s.w) || !isSize(s.h)) throw new ContractError(where + " must have finite x, y and w, h not below 0");
      return { k: "rect", x: s.x, y: s.y, w: s.w, h: s.h };
    }
    case "ellipse": {
      const s = exactKeys(v, where, ["k", "cx", "cy", "rx", "ry", "rotation"]);
      if (!isCoord(s.cx) || !isCoord(s.cy) || !isSize(s.rx) || !isSize(s.ry) || !isAngle(s.rotation)) throw new ContractError(where + " must have finite cx, cy, rx and ry not below 0, and rotation from -7 to 7");
      return { k: "ellipse", cx: s.cx, cy: s.cy, rx: s.rx, ry: s.ry, rotation: s.rotation };
    }
    case "arc": {
      const s = exactKeys(v, where, ["k", "cx", "cy", "r", "start", "sweep"]);
      if (!isCoord(s.cx) || !isCoord(s.cy) || !isSize(s.r) || !isAngle(s.start) || !isAngle(s.sweep)) throw new ContractError(where + " must have finite cx, cy, r not below 0, and start and sweep from -7 to 7");
      return { k: "arc", cx: s.cx, cy: s.cy, r: s.r, start: s.start, sweep: s.sweep };
    }
    default:
      throw new ContractError(where + ".k must be line, arrow, polyline, rect, ellipse or arc");
  }
}

/** A neat layer, with ordna's limits. Throws ContractError. */
export function readNeatLayer(v: unknown, where: string): NeatLayer {
  const r = exactKeys(v, where, ["id", "rect", "cover", "shapes", "labels", "show", "by"], ["model"]);
  const id = readCanvasId(r.id, where + ".id");
  const rect = readRect(r.rect, where + ".rect");
  const c = exactKeys(r.cover, where + ".cover", ["strokeIds"], ["region"]);
  if (!Array.isArray(c.strokeIds) || c.strokeIds.length > MAX_IDS || !c.strokeIds.every(isShortId)) throw new ContractError(where + ".cover.strokeIds must be at most " + MAX_IDS + " stroke ids");
  const region = c.region === undefined ? undefined : readCanvasId(c.region, where + ".cover.region");
  if (!Array.isArray(r.shapes) || r.shapes.length > NEAT_LIMITS.shapes) throw new ContractError(where + ".shapes must be at most " + NEAT_LIMITS.shapes + " shapes");
  const shapes = r.shapes.map((s, i) => readShape(s, where + ".shapes[" + i + "]"));
  const points = shapes.reduce((n, s) => n + (s.k === "polyline" ? s.points.length : 0), 0);
  if (points > NEAT_LIMITS.points) throw new ContractError(where + ".shapes has " + points + " polyline points; at most " + NEAT_LIMITS.points);
  if (!Array.isArray(r.labels) || r.labels.length > NEAT_LIMITS.labels) throw new ContractError(where + ".labels must be at most " + NEAT_LIMITS.labels + " labels");
  const labels = r.labels.map((l, i) => {
    const w = where + ".labels[" + i + "]";
    const x = exactKeys(l, w, ["at", "text", "size"]);
    if (typeof x.size !== "number" || !(x.size >= 2 && x.size <= 2000)) throw new ContractError(w + ".size must be from 2 to 2000");
    return { at: pt(x.at, w + ".at"), text: text(x.text, w + ".text", 1, NEAT_LIMITS.label), size: x.size };
  });
  if (!(NEAT_SHOWS as readonly unknown[]).includes(r.show)) throw new ContractError(where + '.show must be "neat", "ink" or "both"');
  if (r.by !== "agent" && r.by !== "rule") throw new ContractError(where + '.by must be "agent" or "rule"');
  const model = r.model === undefined ? undefined : text(r.model, where + ".model", 1, MAX_TURN_MODEL);
  if (model !== undefined && r.by !== "agent") throw new ContractError(where + '.model goes only with by "agent"');
  return {
    id,
    rect,
    cover: { strokeIds: c.strokeIds as string[], ...(region !== undefined ? { region } : {}) },
    shapes,
    labels,
    show: r.show as NeatShow,
    by: r.by,
    ...(model !== undefined ? { model } : {}),
  };
}

const isCount = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v >= 0;

function readCost(v: unknown, where: string): TurnCost {
  const c = exactKeys(v, where, [], ["usd", "inputTokens", "outputTokens"]);
  for (const k of ["usd", "inputTokens", "outputTokens"] as const) if (c[k] !== undefined && !isCount(c[k])) throw new ContractError(where + "." + k + " must be a number not below 0");
  return {
    ...(c.usd !== undefined ? { usd: c.usd as number } : {}),
    ...(c.inputTokens !== undefined ? { inputTokens: c.inputTokens as number } : {}),
    ...(c.outputTokens !== undefined ? { outputTokens: c.outputTokens as number } : {}),
  };
}

/** An undo plan's outline: ordna's own reader takes the steps. */
function readUndoOutline(v: unknown, where: string, turn: string): { readonly [key: string]: Json } {
  const u = exactKeys(v, where, ["turn", "page", "steps", "intents"]);
  if (u.turn !== turn) throw new ContractError(where + ".turn must be the turn's own id");
  if (!Array.isArray(u.steps) || u.steps.length > MAX_UNDO_STEPS || !u.steps.every(isRecord)) throw new ContractError(where + ".steps must be at most " + MAX_UNDO_STEPS + " objects");
  if (!Array.isArray(u.intents) || u.intents.length > MAX_TURN_ACTIONS || !u.intents.every(isRecord)) throw new ContractError(where + ".intents must be at most " + MAX_TURN_ACTIONS + " objects");
  return u as { readonly [key: string]: Json };
}

/** agent.turn's fields past v and page. Throws ContractError. */
export function readTurnFields(p: Record<string, unknown>, kind: string): AgentTurnFields {
  if (typeof p.turn !== "string" || !TURN_ID.test(p.turn)) throw new ContractError(kind + ": turn must be 1 to 48 of a-z, 0-9 and -, starting with a letter or digit");
  const turn = p.turn;
  if (p.state !== "applied" && p.state !== "undone") throw new ContractError(kind + ': state must be "applied" or "undone"');
  const model = p.model === undefined ? undefined : text(p.model, kind + ": model", 1, MAX_TURN_MODEL);
  const cost = p.cost === undefined ? undefined : readCost(p.cost, kind + ": cost");
  const request = p.request === undefined ? undefined : text(p.request, kind + ": request", 0, MAX_TURN_REQUEST);
  let say: string[] | undefined;
  if (p.say !== undefined) {
    if (!Array.isArray(p.say) || p.say.length > MAX_TURN_SAYS) throw new ContractError(kind + ": say must be at most " + MAX_TURN_SAYS + " texts");
    say = p.say.map((s) => text(s, kind + ": say[]", 1, MAX_TURN_SAY));
  }
  const ask = p.ask === undefined ? undefined : text(p.ask, kind + ": ask", 1, MAX_TURN_ASK);
  const undo = p.undo === undefined ? undefined : readUndoOutline(p.undo, kind + ": undo", turn);
  let problems: TurnProblem[] | undefined;
  if (p.problems !== undefined) {
    if (!Array.isArray(p.problems) || p.problems.length > MAX_TURN_PROBLEMS) throw new ContractError(kind + ": problems must be at most " + MAX_TURN_PROBLEMS);
    problems = p.problems.map((x) => {
      const q = exactKeys(x, kind + ": problems[]", ["path", "reason"]);
      return { path: text(q.path, kind + ": problems[].path", 0, 500), reason: text(q.reason, kind + ": problems[].reason", 0, 2000) };
    });
  }
  let actions: { readonly [key: string]: Json }[] | undefined;
  if (p.actions !== undefined) {
    if (!Array.isArray(p.actions) || p.actions.length > MAX_TURN_ACTIONS || !p.actions.every((a) => isRecord(a) && typeof a.do === "string")) throw new ContractError(kind + ": actions must be at most " + MAX_TURN_ACTIONS + " actions, each with do");
    actions = p.actions as { readonly [key: string]: Json }[];
  }
  if (p.redoOf !== undefined && (typeof p.redoOf !== "string" || !TURN_ID.test(p.redoOf))) throw new ContractError(kind + ": redoOf must be a turn id");
  if (p.state === "undone" && (undo !== undefined || actions !== undefined)) throw new ContractError(kind + ": an undone record carries no plan and no actions");
  return {
    turn,
    state: p.state,
    ...(model !== undefined ? { model } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(request !== undefined ? { request } : {}),
    ...(say !== undefined ? { say } : {}),
    ...(ask !== undefined ? { ask } : {}),
    ...(undo !== undefined ? { undo } : {}),
    ...(problems !== undefined ? { problems } : {}),
    ...(actions !== undefined ? { actions } : {}),
    ...(p.redoOf !== undefined ? { redoOf: p.redoOf as string } : {}),
  };
}

/** The keys agent.turn may hold past v, page and meta. */
export const TURN_KEYS = ["model", "cost", "request", "say", "ask", "undo", "problems", "actions", "redoOf"] as const;
