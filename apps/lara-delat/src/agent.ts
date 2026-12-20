/**
 * The agent on a page, folded from the change log: ONE reducer for the page and the server.
 *
 * - foldNeat: a page's neat layers. canvas.neat.set makes a layer or replaces it; canvas.neat.remove
 *   ends its id for good. Listed by creation time, then id.
 * - foldTurns: each agent turn's record as first applied (what it said and asked, its cost, its
 *   undo plan and actions), with its last state (applied or undone).
 * - foldChanges: the page's change history, newest last, in plain words and by whom ("you moved
 *   section 2 to the right", "agent tidied the triangle", "you converted section 3 to LaTeX"), built
 *   from the entries people write and the agent's turns. The entries of a turn (meta.group
 *   "turn-<id>" and "turn-<id>-undo") are said once, by the turn's record.
 * - changesForModel: the newest of those lines that fit a budget in characters, with the refs the
 *   agent acts by: enough for it to know what was done, little enough to save cost.
 *
 * Pure: entries in, in the order the log holds them, the folds out.
 */
import { foldCanvas } from "./board.ts";
import { type LoggedEntry } from "./conflicts.ts";
import { isRecord, type Json } from "./entry.ts";
import { changeOf, type Change } from "./kinds.ts";
import { type AgentTurnFields, type NeatLayer, type NeatShape, type TurnCost, type TurnProblem } from "./agent-kinds.ts";

// ---- neat layers ---------------------------------------------------------------------------------

export interface CanvasNeat extends NeatLayer {
  /** Epoch milliseconds of the first set, as the writing device gave them. */
  readonly created: number;
}

function changeIn(e: LoggedEntry, page: string): Change | null {
  try {
    const c = changeOf(e.entry);
    return c !== null && "page" in c && c.page === page ? c : null;
  } catch {
    return null;
  }
}

const byCreated = (a: { created: number; id: string }, b: { created: number; id: string }): number => a.created - b.created || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** A page's live neat layers. Pure. */
export function foldNeat(entries: readonly LoggedEntry[], page: string): CanvasNeat[] {
  const live = new Map<string, { layer: NeatLayer; created: number; removed: boolean }>();
  for (const e of entries) {
    if (e.entry.kind !== "canvas.neat.set" && e.entry.kind !== "canvas.neat.remove") continue;
    const c = changeIn(e, page);
    if (c === null) continue;
    if (c.kind === "canvas.neat.set") {
      const old = live.get(c.neat.id);
      if (old === undefined) live.set(c.neat.id, { layer: c.neat, created: e.entry.time, removed: false });
      else if (!old.removed) old.layer = c.neat;
    } else if (c.kind === "canvas.neat.remove") {
      const old = live.get(c.neat);
      if (old !== undefined) old.removed = true;
      else live.set(c.neat, { layer: { id: c.neat, rect: { x: 0, y: 0, w: 0, h: 0 }, cover: { strokeIds: [] }, shapes: [], labels: [], show: "neat", by: "rule" }, created: e.entry.time, removed: true });
    }
  }
  return [...live.values()].filter((n) => !n.removed).map((n) => ({ ...n.layer, created: n.created })).sort(byCreated);
}

/** The ids of strokes a neat layer draws over in place of the ink (its show is "neat"). */
export function coveredInk(neat: readonly NeatLayer[]): Set<string> {
  const out = new Set<string>();
  for (const n of neat) if (n.show === "neat") for (const id of n.cover.strokeIds) out.add(id);
  return out;
}

// ---- turns ---------------------------------------------------------------------------------------

/** Who a turn was by: the agent (a model), a rule (tidy with no model), or the person (a drag, a quick action). */
export type TurnBy = "agent" | "rule" | "you";

/** The model name a person's own turn carries. */
export const MODEL_YOU = "you";
export const MODEL_RULE = "rule";

export const turnBy = (model: string | undefined): TurnBy => (model === MODEL_YOU ? "you" : model === MODEL_RULE ? "rule" : "agent");

export interface TurnRecordView extends AgentTurnFields {
  readonly by: TurnBy;
  /** Epoch milliseconds of the applied record. */
  readonly time: number;
  /** The log position of the applied record. */
  readonly at: number;
}

/** Each turn on a page, oldest first: its first applied record with its last state. Pure. */
export function foldTurns(entries: readonly LoggedEntry[], page: string): TurnRecordView[] {
  const turns = new Map<string, TurnRecordView>();
  const order: string[] = [];
  for (const e of entries) {
    if (e.entry.kind !== "agent.turn") continue;
    const c = changeIn(e, page);
    if (c === null || c.kind !== "agent.turn") continue;
    const old = turns.get(c.turn);
    if (old === undefined) {
      if (c.state !== "applied") continue;
      const { kind: _k, v: _v, page: _p, meta: _m, ...fields } = c;
      turns.set(c.turn, { ...fields, by: turnBy(c.model), time: e.entry.time, at: e.at });
      order.push(c.turn);
    } else turns.set(c.turn, { ...old, state: c.state });
  }
  return order.map((id) => turns.get(id)!);
}

// ---- words ---------------------------------------------------------------------------------------

/** How the page names its sections: by creation order, as the page numbers them. */
export interface Names {
  /** "section 2", "the text box", or "a section" for one no longer on the page. */
  section(id: string): string;
}

const r0 = (n: number): number => Math.round(Math.abs(n));

/** How far a thing moved, for the agent, which acts by numbers: "right 120", "left 40 and down 12"; "" for no move. */
export function distanceWords(dx: number, dy: number): string {
  const parts: string[] = [];
  if (r0(dx) > 0) parts.push((dx > 0 ? "right " : "left ") + r0(dx));
  if (r0(dy) > 0) parts.push((dy > 0 ? "down " : "up ") + r0(dy));
  return parts.join(" and ");
}

/** Which way a thing moved, in words a person says: "to the right", "up and to the left"; "" for no move. No pixel counts. */
export function directionWords(dx: number, dy: number): string {
  const parts: string[] = [];
  if (r0(dy) > 0) parts.push(dy > 0 ? "down" : "up");
  if (r0(dx) > 0) parts.push(dx > 0 ? "to the right" : "to the left");
  return parts.join(" and ");
}

const WANT_WORDS: Readonly<Record<string, string>> = { text: " to text", latex: " to LaTeX", lean: " to Lean", graph: " to a graph", image: " to a picture", auto: "" };

/** A drawing's name from its neat shapes: "triangle", "circle", "arrow", or "drawing of 3 shapes". */
export function drawingName(shapes: readonly NeatShape[]): string {
  if (shapes.length === 1) {
    const s = shapes[0]!;
    switch (s.k) {
      case "polyline": {
        const n = s.points.length - (s.closed && s.points.length > 2 && s.points[0]![0] === s.points.at(-1)![0] && s.points[0]![1] === s.points.at(-1)![1] ? 1 : 0);
        if (!s.closed) return n === 2 ? "line" : "lines";
        return n === 3 ? "triangle" : n === 4 ? "four-sided shape" : n + "-sided shape";
      }
      case "rect":
        return "rectangle";
      case "ellipse":
        return Math.abs(s.rx - s.ry) <= 0.1 * Math.max(s.rx, s.ry, 1) ? "circle" : "ellipse";
      default:
        return s.k;
    }
  }
  return "drawing of " + shapes.length + " shapes";
}

const refName = (ref: unknown, names: Names): string => {
  if (typeof ref !== "string") return "something";
  const i = ref.indexOf(":");
  const kind = ref.slice(0, i);
  const id = ref.slice(i + 1);
  if (kind === "section" || kind === "text") return names.section(id);
  if (kind === "group") return "some ink";
  if (kind === "neat") return "a neat drawing";
  if (kind === "portal") return "a portal";
  return "something";
};

const listWords = (items: readonly unknown[], names: Names): string => (items.length === 1 ? refName(items[0], names) : items.length + " things");

/**
 * What a turn did, in a few plain words: "tidied the triangle in section 2 and moved section 1 to the right". exact:
 * moves say how far, for the agent ("moved section 1 right 40").
 */
export function describeActions(actions: readonly { readonly [key: string]: Json }[], names: Names, exact = false): string {
  const did: string[] = [];
  for (const a of actions) {
    switch (a.do) {
      case "move": {
        const items = Array.isArray(a.items) ? a.items : [];
        did.push("moved " + listWords(items, names) + " " + (exact ? distanceWords : directionWords)(Number(a.dx) || 0, Number(a.dy) || 0));
        break;
      }
      case "resize":
        did.push("resized " + refName(a.section, names));
        break;
      case "remove":
        did.push("deleted " + listWords(Array.isArray(a.items) ? a.items : [], names));
        break;
      case "duplicate":
        did.push("duplicated " + listWords(Array.isArray(a.items) ? a.items : [], names));
        break;
      case "align":
        did.push("lined up " + listWords(Array.isArray(a.items) ? a.items : [], names));
        break;
      case "distribute":
        did.push("spaced out " + listWords(Array.isArray(a.items) ? a.items : [], names));
        break;
      case "tidy": {
        const shapes = (Array.isArray(a.shapes) ? a.shapes : []) as unknown as NeatShape[];
        const where = typeof a.target === "string" && a.target.startsWith("section:") ? " in " + refName(a.target, names) : "";
        did.push("tidied the " + drawingName(shapes) + where);
        break;
      }
      case "editText":
        did.push("edited " + refName(a.section, names));
        break;
      case "convert":
        did.push("converted " + refName(a.target, names) + (WANT_WORDS[String(a.as)] ?? ""));
        break;
      case "makeSection":
        did.push("made a section" + (typeof a.title === "string" ? " " + JSON.stringify(a.title) : ""));
        break;
      case "newPage":
        did.push("made a new page");
        break;
      case "fileInProject":
        did.push("filed a page");
        break;
      case "addText":
        did.push("added a text box");
        break;
      case "addPortal":
        did.push("added a portal");
        break;
      default:
        break;
    }
  }
  if (did.length === 0) return "";
  return did.length === 1 ? did[0]! : did.slice(0, -1).join(", ") + " and " + did.at(-1)!;
}

/** The refs a turn's actions name, for the agent to act by. */
function actionRefs(actions: readonly { readonly [key: string]: Json }[]): string[] {
  const out = new Set<string>();
  for (const a of actions) {
    for (const k of ["items", "section", "target", "from"] as const) {
      const v = a[k];
      if (typeof v === "string" && v.includes(":")) out.add(v);
      if (Array.isArray(v)) for (const x of v) if (typeof x === "string") out.add(x);
    }
  }
  return [...out];
}

// ---- the change history --------------------------------------------------------------------------

/** One line of a page's change history. */
export interface ChangeLine {
  readonly by: "you" | "agent";
  /** Plain words, with who first: "you moved section 2 to the right". */
  readonly text: string;
  /** The same line with its distances, for the agent, when they differ: "you moved section 2 right 120". */
  readonly exact?: string;
  /** The refs it names, for the agent ("section:r2"). */
  readonly refs: readonly string[];
  /** A turn's line: the turn, and whether it is still applied (it can be taken back) or undone. */
  readonly turn?: string;
  readonly state?: "applied" | "undone";
  /** Epoch milliseconds, as the writing device gave them. */
  readonly time: number;
}

const groupOfEntry = (payload: Json): string | null => {
  if (!isRecord(payload) || !isRecord(payload.meta)) return null;
  const g = (payload.meta as Record<string, unknown>).group;
  return typeof g === "string" ? g : null;
};

/** The page's sections named as the page names them: by creation order of the live ones. */
export function namesOf(entries: readonly LoggedEntry[], page: string): Names {
  const live = foldCanvas(entries, page).regions;
  const num = new Map<string, string>();
  let n = 0;
  for (const r of live) {
    if (r.strokeIds.length === 0 && r.result?.kind === "text") num.set(r.id, "the text box");
    else num.set(r.id, "section " + ++n);
  }
  return { section: (id) => num.get(id) ?? "a section" };
}

const plural = (n: number, one: string, many: string): string => (n === 1 ? "a " + one : n + " " + many);

/** The page's change history, oldest first. Pure. */
export function foldChanges(entries: readonly LoggedEntry[], page: string, names: Names = namesOf(entries, page)): ChangeLine[] {
  const lines: ChangeLine[] = [];
  const turns = new Map(foldTurns(entries, page).map((t) => [t.turn, t]));
  const turnLine = new Map<string, number>();
  const shapes = new Map<string, { x: number; y: number; w: number; h: number }>();
  const portalsSeen = new Set<string>();
  /** The last line, when it is one a next entry of the same sort adds to. */
  let run: { sort: "wrote" | "erased" | "shown"; n: number; index: number } | null = null;
  const push = (line: ChangeLine): void => {
    lines.push(line);
    run = null;
  };
  const you = (text: string, time: number, refs: readonly string[] = [], exact?: string): void =>
    push({ by: "you", text: "you " + text, ...(exact !== undefined && exact !== text ? { exact: "you " + exact } : {}), refs, time });
  const counted = (sort: "wrote" | "erased" | "shown", n: number, time: number): void => {
    if (run !== null && run.sort === sort) {
      run.n += n;
      const words = sort === "wrote" ? "wrote " + plural(run.n, "stroke", "strokes") : sort === "erased" ? "erased " + plural(run.n, "stroke", "strokes") : "brought back " + plural(run.n, "stroke", "strokes");
      lines[run.index] = { by: "you", text: "you " + words, refs: [], time };
      return;
    }
    const words = sort === "wrote" ? "wrote " + plural(n, "stroke", "strokes") : sort === "erased" ? "erased " + plural(n, "stroke", "strokes") : "brought back " + plural(n, "stroke", "strokes");
    lines.push({ by: "you", text: "you " + words, refs: [], time });
    run = { sort, n, index: lines.length - 1 };
  };
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]!;
    const c = changeIn(e, page);
    if (c === null) continue;
    const time = e.entry.time;
    const group = groupOfEntry(e.entry.payload);
    if (c.kind === "agent.turn") {
      const t = turns.get(c.turn);
      if (t === undefined) continue;
      if (c.state === "applied") {
        const none = t.say !== undefined || t.ask !== undefined ? "answered" : "changed nothing";
        const who = t.by === "agent" ? "agent" : "you";
        const said = (did: string): string => (t.redoOf !== undefined ? who + " did again: " : who + " ") + (did || none) + (t.by === "rule" ? " (by rule)" : "");
        const text = said(describeActions(t.actions ?? [], names));
        const exact = said(describeActions(t.actions ?? [], names, true));
        turnLine.set(c.turn, lines.length);
        push({ by: who === "agent" ? "agent" : "you", text, ...(exact !== text ? { exact } : {}), refs: actionRefs(t.actions ?? []), turn: c.turn, state: t.state, time });
      } else {
        const at = turnLine.get(c.turn);
        const before = at === undefined ? undefined : lines[at];
        if (before !== undefined && at !== undefined) lines[at] = { ...before, state: "undone" };
        if (before !== undefined) you("undid: " + before.text.replace(/^you /, ""), time, before.refs, before.exact === undefined ? undefined : "undid: " + before.exact.replace(/^you /, ""));
      }
      continue;
    }
    // A turn's own entries are said by its record.
    if (group !== null && group.startsWith("turn-")) {
      if (c.kind === "canvas.region.set") shapes.set(c.region.id, c.region.rect);
      if (c.kind === "canvas.portal.set") portalsSeen.add(c.portal.id);
      continue;
    }
    switch (c.kind) {
      case "stroke.add":
        counted("wrote", 1, time);
        break;
      case "stroke.hide": {
        // The page moves strokes as a hide and the same number of adds right after: a move.
        let adds = 0;
        while (i + 1 + adds < entries.length && entries[i + 1 + adds]!.entry.kind === "stroke.add" && groupOfEntry(entries[i + 1 + adds]!.entry.payload) === null) adds += 1;
        if (adds === c.ids.length && adds > 0) {
          you("moved " + plural(adds, "stroke", "strokes"), time);
          i += adds;
        } else counted("erased", c.ids.length, time);
        break;
      }
      case "stroke.show":
        counted("shown", c.ids.length, time);
        break;
      case "canvas.region.set": {
        const id = c.region.id;
        const old = shapes.get(id);
        const now = c.region.rect;
        shapes.set(id, now);
        const ref = ["section:" + id];
        if (old === undefined) {
          if (c.region.strokeIds.length === 0) you("added a text box", time, ["text:" + id]);
          else you("marked " + names.section(id), time, ref);
        } else if (old.w !== now.w || old.h !== now.h) you("resized " + names.section(id), time, ref);
        else if (old.x !== now.x || old.y !== now.y) you("moved " + names.section(id) + " " + directionWords(now.x - old.x, now.y - old.y), time, ref, "moved " + names.section(id) + " " + distanceWords(now.x - old.x, now.y - old.y));
        break;
      }
      case "canvas.region.state":
        if (c.state === "converting" && c.want !== undefined) you("converted " + names.section(c.region) + (WANT_WORDS[c.want] ?? ""), time, ["section:" + c.region]);
        else if (c.state === "converted" && c.by === "person") you("edited " + names.section(c.region), time, ["section:" + c.region]);
        break;
      case "canvas.region.remove":
        you("removed " + names.section(c.region), time, []);
        break;
      case "canvas.portal.set":
        you(portalsSeen.has(c.portal.id) ? "moved a portal" : "added a portal", time, ["portal:" + c.portal.id]);
        portalsSeen.add(c.portal.id);
        break;
      case "canvas.portal.remove":
        you("removed a portal", time, []);
        break;
      case "canvas.neat.set":
        you(c.neat.show === "neat" ? "showed the neat drawing" : "showed their ink under a neat drawing", time, ["neat:" + c.neat.id]);
        break;
      case "page.rename":
        you("renamed the page " + JSON.stringify(c.title), time);
        break;
      default:
        break;
    }
  }
  return lines;
}

/** The newest lines that fit the budget, oldest first, each with its refs and distances: what the agent is told of the page's past. */
export function changesForModel(lines: readonly ChangeLine[], budget = 1200): string[] {
  const out: string[] = [];
  let used = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    const text = "- " + (l.exact ?? l.text) + (l.state === "undone" ? " (undone)" : "") + (l.refs.length > 0 ? " [" + l.refs.slice(0, 6).join(", ") + "]" : "");
    if (used + text.length + 1 > budget) break;
    out.unshift(text);
    used += text.length + 1;
  }
  return out;
}

/** What a turn's record keeps of its cost, for the sheet. */
export type { TurnCost, TurnProblem };
