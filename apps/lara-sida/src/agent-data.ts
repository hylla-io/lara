/**
 * The agent on the page, as plain data: the routes (CONTRACT.md, "Agent on a page"), the sheet's state and a turn's
 * answer read from JSON, the sheet's words (which model answers, what a turn cost, what is sent where), the tappable
 * answers of the agent's question, the history's step-back, and the undo marks: one agent turn is one mark in the
 * page's undo history, so two fingers take back the whole turn and three fingers do it again.
 */
import type { Op } from "lara-yta";
import { humanWho } from "./tutor-data.ts";

export const API_AGENT = "/api/agent";
export const API_AGENT_TURN = "/api/agent/turn";
export const API_AGENT_ACT = "/api/agent/act";
export const API_AGENT_UNDO = "/api/agent/undo";
export const API_AGENT_REDO = "/api/agent/redo";
export const API_AGENT_NEAT = "/api/agent/neat";
export const agentPath = (page: string): string => API_AGENT + "?page=" + encodeURIComponent(page);
export const REQUEST_MAX = 2000;

export type Pt = readonly [number, number];
export type NeatShape =
  | { readonly k: "line"; readonly a: Pt; readonly b: Pt }
  | { readonly k: "arrow"; readonly a: Pt; readonly b: Pt; readonly heads: "end" | "both" }
  | { readonly k: "polyline"; readonly points: readonly Pt[]; readonly closed: boolean }
  | { readonly k: "rect"; readonly x: number; readonly y: number; readonly w: number; readonly h: number }
  | { readonly k: "ellipse"; readonly cx: number; readonly cy: number; readonly rx: number; readonly ry: number; readonly rotation: number }
  | { readonly k: "arc"; readonly cx: number; readonly cy: number; readonly r: number; readonly start: number; readonly sweep: number };
export type NeatShow = "neat" | "ink" | "both";
export interface Neat {
  readonly id: string;
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly cover: { readonly strokeIds: readonly string[]; readonly region?: string };
  readonly shapes: readonly NeatShape[];
  readonly labels: readonly { readonly at: Pt; readonly text: string; readonly size: number }[];
  readonly show: NeatShow;
  readonly by: "agent" | "rule";
}

export interface TurnCost {
  readonly usd?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}
export type CostKind = "reported" | "list-price-subscription";

export interface AgentTurn {
  readonly turn: string;
  readonly state: "applied" | "undone";
  readonly by: "agent" | "rule" | "you";
  readonly model?: string;
  readonly cost?: TurnCost;
  readonly request?: string;
  readonly say: readonly string[];
  readonly ask?: string;
  readonly problems: readonly { readonly path: string; readonly reason: string }[];
  readonly redoable: boolean;
  /** A turn done again (a three-finger tap): the turn it did again. It made no call of its own. */
  readonly redoOf?: string;
}

export interface ChangeRow {
  readonly by: "you" | "agent";
  readonly text: string;
  readonly turn?: string;
  readonly state?: "applied" | "undone";
}

export interface AgentState {
  readonly on: boolean;
  readonly reason?: string;
  readonly who?: string;
  readonly sends: string;
  readonly costKind: CostKind;
  readonly turns: readonly AgentTurn[];
  readonly changes: readonly ChangeRow[];
  readonly neat: readonly Neat[];
}

export interface TurnReply {
  readonly ok: boolean;
  readonly turn?: string;
  readonly say: readonly string[];
  readonly ask?: string;
  readonly problems: readonly { readonly path: string; readonly reason: string }[];
  readonly convert: readonly { readonly region: string; readonly want: string }[];
  readonly model: string;
  readonly cost?: TurnCost;
  readonly costKind: CostKind;
  /** No model, and the ask needed one: why, in the server's words. */
  readonly off?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const isPt = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);

function cost(v: unknown): TurnCost | undefined {
  if (!isObj(v)) return undefined;
  const out: { usd?: number; inputTokens?: number; outputTokens?: number } = {};
  if (isNum(v.usd)) out.usd = v.usd;
  if (isNum(v.inputTokens)) out.inputTokens = v.inputTokens;
  if (isNum(v.outputTokens)) out.outputTokens = v.outputTokens;
  return out;
}

const problems = (v: unknown): { path: string; reason: string }[] => (Array.isArray(v) ? v.filter(isObj).map((p) => ({ path: String(p.path ?? ""), reason: String(p.reason ?? "") })) : []);

function shape(v: unknown): NeatShape | null {
  if (!isObj(v)) return null;
  switch (v.k) {
    case "line":
    case "arrow":
      return isPt(v.a) && isPt(v.b) ? (v.k === "line" ? { k: "line", a: v.a, b: v.b } : { k: "arrow", a: v.a, b: v.b, heads: v.heads === "both" ? "both" : "end" }) : null;
    case "polyline":
      return Array.isArray(v.points) && v.points.every(isPt) ? { k: "polyline", points: v.points as Pt[], closed: v.closed === true } : null;
    case "rect":
      return isNum(v.x) && isNum(v.y) && isNum(v.w) && isNum(v.h) ? { k: "rect", x: v.x, y: v.y, w: v.w, h: v.h } : null;
    case "ellipse":
      return isNum(v.cx) && isNum(v.cy) && isNum(v.rx) && isNum(v.ry) ? { k: "ellipse", cx: v.cx, cy: v.cy, rx: v.rx, ry: v.ry, rotation: isNum(v.rotation) ? v.rotation : 0 } : null;
    case "arc":
      return isNum(v.cx) && isNum(v.cy) && isNum(v.r) && isNum(v.start) && isNum(v.sweep) ? { k: "arc", cx: v.cx, cy: v.cy, r: v.r, start: v.start, sweep: v.sweep } : null;
    default:
      return null;
  }
}

export function parseNeat(v: unknown): Neat | null {
  if (!isObj(v) || typeof v.id !== "string" || !isObj(v.rect) || !isObj(v.cover)) return null;
  const r = v.rect;
  if (!isNum(r.x) || !isNum(r.y) || !isNum(r.w) || !isNum(r.h)) return null;
  const shapes = Array.isArray(v.shapes) ? v.shapes.map(shape).filter((s): s is NeatShape => s !== null) : [];
  const labels = Array.isArray(v.labels) ? v.labels.filter(isObj).flatMap((l) => (isPt(l.at) && typeof l.text === "string" && isNum(l.size) ? [{ at: l.at, text: l.text, size: l.size }] : [])) : [];
  const show: NeatShow = v.show === "ink" || v.show === "both" ? v.show : "neat";
  const region = str(v.cover.region);
  return { id: v.id, rect: { x: r.x, y: r.y, w: r.w, h: r.h }, cover: { strokeIds: strs(v.cover.strokeIds), ...(region !== undefined ? { region } : {}) }, shapes, labels, show, by: v.by === "rule" ? "rule" : "agent" };
}

const costKindOf = (v: unknown): CostKind => (v === "list-price-subscription" ? "list-price-subscription" : "reported");

/** GET /api/agent's answer; null when it does not read. */
export function parseAgentState(v: unknown): AgentState | null {
  if (!isObj(v) || typeof v.on !== "boolean") return null;
  const turns: AgentTurn[] = (Array.isArray(v.turns) ? v.turns : []).filter(isObj).flatMap((t) => {
    if (typeof t.turn !== "string") return [];
    const c = cost(t.cost);
    return [{
      turn: t.turn,
      state: t.state === "undone" ? "undone" : "applied",
      by: t.by === "rule" ? "rule" : t.by === "you" ? "you" : "agent",
      ...(str(t.model) !== undefined ? { model: str(t.model)! } : {}),
      ...(c !== undefined ? { cost: c } : {}),
      ...(str(t.request) !== undefined ? { request: str(t.request)! } : {}),
      say: strs(t.say),
      ...(str(t.ask) !== undefined ? { ask: str(t.ask)! } : {}),
      problems: problems(t.problems),
      redoable: t.redoable === true,
      ...(str(t.redoOf) !== undefined ? { redoOf: str(t.redoOf)! } : {}),
    } satisfies AgentTurn];
  });
  const changes: ChangeRow[] = (Array.isArray(v.changes) ? v.changes : []).filter(isObj).flatMap((c) =>
    typeof c.text === "string" ? [{ by: c.by === "agent" ? "agent" : "you", text: c.text, ...(str(c.turn) !== undefined ? { turn: str(c.turn)! } : {}), ...(c.state === "applied" || c.state === "undone" ? { state: c.state } : {}) } satisfies ChangeRow] : [],
  );
  const neat = (Array.isArray(v.neat) ? v.neat : []).map(parseNeat).filter((n): n is Neat => n !== null);
  return {
    on: v.on,
    ...(str(v.reason) !== undefined ? { reason: str(v.reason)! } : {}),
    ...(str(v.who) !== undefined ? { who: str(v.who)! } : {}),
    sends: str(v.sends) ?? "",
    costKind: costKindOf(v.costKind),
    turns,
    changes,
    neat,
  };
}

/** POST /api/agent/turn, /act or /redo's answer; null when it does not read. */
export function parseTurnReply(v: unknown): TurnReply | null {
  if (!isObj(v) || typeof v.ok !== "boolean") return null;
  if (v.on === false) return { ok: false, say: [], problems: [], convert: [], model: "", costKind: "reported", off: str(v.reason) ?? "No model is set up for the agent." };
  const c = cost(v.cost);
  return {
    ok: v.ok,
    ...(str(v.turn) !== undefined ? { turn: str(v.turn)! } : {}),
    say: strs(v.say),
    ...(str(v.ask) !== undefined ? { ask: str(v.ask)! } : {}),
    problems: problems(v.problems),
    convert: (Array.isArray(v.convert) ? v.convert : []).filter(isObj).flatMap((x) => (typeof x.region === "string" && typeof x.want === "string" ? [{ region: x.region, want: x.want }] : [])),
    model: str(v.model) ?? "",
    ...(c !== undefined ? { cost: c } : {}),
    costKind: costKindOf(v.costKind),
  };
}

// ---- words ---------------------------------------------------------------------------------------

/** Dollars as a person reads them: "$0.04", "under a cent"; never four decimals. */
export function dollars(usd: number): string {
  return usd < 0.005 ? "under a cent" : "$" + usd.toFixed(2);
}

/** The quiet line after a turn: what it cost, as the model reported it; by rule, nothing. */
export function turnCostWords(t: { readonly model?: string; readonly cost?: TurnCost; readonly by?: string; readonly redoOf?: string }, kind: CostKind): string {
  if (t.by === "rule" || t.model === "rule") return "Done by rule, with no model: no cost.";
  if (t.by === "you" || t.model === "you") return "Done on the page: no cost.";
  const c = t.cost;
  // Done again from what the turn kept: no model was asked, so there is no cost to report.
  if (c === undefined && t.redoOf !== undefined) return "Done again, with no new call: no cost.";
  if (c === undefined) return "Its cost was not reported.";
  const tokens = c.inputTokens !== undefined && c.outputTokens !== undefined ? " (" + (c.inputTokens + c.outputTokens).toLocaleString("en") + " tokens)" : "";
  if (c.usd === undefined) return "Its cost was not reported" + tokens + ".";
  return "This turn cost " + (c.usd < 0.005 ? "" : "about ") + dollars(c.usd) + (kind === "list-price-subscription" ? " at list price, on your subscription" : "") + tokens + ".";
}

/** The sheet's model line: who answers. */
export function modelWords(s: Pick<AgentState, "on" | "who" | "reason">, device: string | null): string {
  if (device !== null) return "Answers: " + humanWho(device) + ", on this device (the Mac is off).";
  // Off: the first sentence only; what still works by rule is said once, under the quick asks.
  if (!s.on) return firstSentence(s.reason ?? "No model is set up for the agent.");
  return "Answers: " + (s.who === null || s.who === undefined ? "the agent's model on your Mac" : humanWho(s.who)) + ".";
}

/** A reason's first sentence: "No model is set up. Tidy works by rule." is "No model is set up." */
export const firstSentence = (text: string): string => /^.*?[.!?](?=\s|$)/su.exec(text.trim())?.[0] ?? text.trim();

/** The answers to tap for the agent's question: its choices when it offers some ("A or B?"), else Yes and No. */
export function answersOf(question: string): string[] {
  const q = question.trim().replace(/[?.!]+$/u, "");
  const tail = q.includes(":") ? q.slice(q.lastIndexOf(":") + 1) : q;
  const lead = /^(should i|shall i|do you want me to|would you like me to|do you want|would you like)\s+/iu;
  const body = tail.replace(lead, "").trim();
  const parts = body.split(/,\s*(?:or\s+)?|\s+or\s+/u).map((p) => p.trim()).filter((p) => p !== "");
  if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => p.length <= 48)) return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1));
  return ["Yes", "No"];
}

/** The quick asks: each acts on the selection (or what is on screen); done by rule when there is no model. */
export const QUICK_ASKS = [
  { quick: "tidy", label: "Tidy this", request: "Tidy this: make the drawing neat, keep what I drew." },
  { quick: "line-up", label: "Line these up", request: "Line these up." },
  { quick: "section", label: "Make this a section", request: "Make this a section." },
] as const;
export type QuickAsk = (typeof QUICK_ASKS)[number]["quick"];

/** The turns to take back to step back to a history row: that row's turn and every later one still applied, newest first. */
/**
 * The History as the sheet shows it: one line per event. A turn taken back is said once, by its undo line
 * ("you undid: agent tidied the triangle"), so the turn's own line, marked undone, is left out. Each row keeps its
 * index in the full list, which "Go back to here" counts from.
 */
export function shownChanges(rows: readonly ChangeRow[]): { readonly row: ChangeRow; readonly index: number }[] {
  return rows.flatMap((row, index) => (row.state === "undone" ? [] : [{ row, index }]));
}

export function stepBackTurns(rows: readonly ChangeRow[], index: number): string[] {
  const out: string[] = [];
  for (let i = rows.length - 1; i >= index; i--) {
    const r = rows[i]!;
    if (r.turn !== undefined && r.state === "applied") out.push(r.turn);
  }
  return out;
}

/**
 * The conversation: turns asked in words or by a quick ask (a drag by hand is in the history only). A turn taken back
 * and done again is one row: the first turn's words and cost (the one call made), with the id and state of the last
 * turn that did it again, so the row says what is true now.
 */
export function conversation(turns: readonly AgentTurn[]): AgentTurn[] {
  const byId = new Map(turns.map((t) => [t.turn, t]));
  /** The first turn of a chain of turns done again; a chain whose first turn is no longer listed starts at its oldest listed one. */
  const firstOf = (t: AgentTurn): AgentTurn => {
    let at = t;
    for (let hops = 0; at.redoOf !== undefined && byId.has(at.redoOf) && hops < turns.length; hops++) at = byId.get(at.redoOf)!;
    return at;
  };
  const last = new Map<string, AgentTurn>();
  for (const t of turns) last.set(firstOf(t).turn, t);
  return turns.flatMap((t) => {
    if (t.request === undefined || t.request === "") return [];
    if (firstOf(t) !== t) return [];
    const now = last.get(t.turn) ?? t;
    return [now === t ? t : { ...t, turn: now.turn, state: now.state, redoable: now.redoable }];
  });
}

// ---- undo marks ----------------------------------------------------------------------------------

/** A turn's mark in the page's undo history: a move of no stroke, which the Board, the store and sync pass over. */
export const MARK_PREFIX = "agent-turn:";
export const markOp = (mark: string): Op => ({ kind: "move", ids: [MARK_PREFIX + mark], dx: 0, dy: 0 });
/** The mark an operation carries, or null; undo gives back the same ids, so a mark is known both ways. */
export function markOf(op: Op): string | null {
  if (op.kind !== "move" || op.ids.length !== 1) return null;
  const id = op.ids[0]!;
  return id.startsWith(MARK_PREFIX) ? id.slice(MARK_PREFIX.length) : null;
}

// ---- geometry ------------------------------------------------------------------------------------

export type Box = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
export const inBox = (b: Box, p: { readonly x: number; readonly y: number }, pad = 0): boolean => p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad;

/** The SVG path of a neat shape, in page units. */
export function shapePath(s: NeatShape): string {
  const f = (n: number): string => (Math.round(n * 100) / 100).toString();
  const head = (a: Pt, b: Pt): string => {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = Math.max(8, Math.min(18, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.15));
    const p1: Pt = [b[0] - len * Math.cos(ang - 0.45), b[1] - len * Math.sin(ang - 0.45)];
    const p2: Pt = [b[0] - len * Math.cos(ang + 0.45), b[1] - len * Math.sin(ang + 0.45)];
    return " M" + f(p1[0]) + " " + f(p1[1]) + " L" + f(b[0]) + " " + f(b[1]) + " L" + f(p2[0]) + " " + f(p2[1]);
  };
  switch (s.k) {
    case "line":
      return "M" + f(s.a[0]) + " " + f(s.a[1]) + " L" + f(s.b[0]) + " " + f(s.b[1]);
    case "arrow":
      return "M" + f(s.a[0]) + " " + f(s.a[1]) + " L" + f(s.b[0]) + " " + f(s.b[1]) + head(s.a, s.b) + (s.heads === "both" ? head(s.b, s.a) : "");
    case "polyline":
      return s.points.map((p, i) => (i === 0 ? "M" : "L") + f(p[0]) + " " + f(p[1])).join(" ") + (s.closed ? " Z" : "");
    case "rect":
      return "M" + f(s.x) + " " + f(s.y) + " h" + f(s.w) + " v" + f(s.h) + " h" + f(-s.w) + " Z";
    case "ellipse": {
      const c = Math.cos(s.rotation);
      const n = Math.sin(s.rotation);
      const at = (t: number): string => f(s.cx + s.rx * Math.cos(t) * c - s.ry * Math.sin(t) * n) + " " + f(s.cy + s.rx * Math.cos(t) * n + s.ry * Math.sin(t) * c);
      const deg = f((s.rotation * 180) / Math.PI);
      return "M" + at(0) + " A" + f(s.rx) + " " + f(s.ry) + " " + deg + " 1 1 " + at(Math.PI) + " A" + f(s.rx) + " " + f(s.ry) + " " + deg + " 1 1 " + at(0) + " Z";
    }
    case "arc": {
      const sweep = Math.max(-2 * Math.PI + 0.001, Math.min(2 * Math.PI - 0.001, s.sweep));
      const a0 = s.start;
      const a1 = s.start + sweep;
      const p0 = f(s.cx + s.r * Math.cos(a0)) + " " + f(s.cy + s.r * Math.sin(a0));
      const p1 = f(s.cx + s.r * Math.cos(a1)) + " " + f(s.cy + s.r * Math.sin(a1));
      return "M" + p0 + " A" + f(s.r) + " " + f(s.r) + " 0 " + (Math.abs(sweep) > Math.PI ? 1 : 0) + " " + (sweep > 0 ? 1 : 0) + " " + p1;
    }
  }
}
