/**
 * The strict reader of a reply: the table checks first (spec.ts, the same tables the JSON Schema
 * comes from), then what a schema cannot say: totals over the whole turn and places inside the
 * page. Every refusal names its path and says why in plain words.
 */
import { boxOfXy, type Rect, union } from "./geometry.ts";
import { type Problem, read } from "./spec.ts";
import { type Action, LIMITS, PAGE_REPLY, REPLY, type Reply, type Shape } from "./vocabulary.ts";
import type { PageView } from "./view.ts";

export interface Context {
  /** The page the turn acts on: a portal's far end is checked only when it is on this page. */
  readonly page?: string;
  /** Where places may be: the page's bounds, widened by the margin. */
  readonly bounds?: Rect;
  /** The turn comes from the person's own page: its page-only actions (remove, duplicate) are taken too. */
  readonly fromPage?: boolean;
}

export type Checked = { readonly ok: true; readonly reply: Reply } | { readonly ok: false; readonly problems: readonly Problem[] };

/** The page's bounds: its paper, the part on screen, and everything on it; a 1000 square when empty. */
export function pageBounds(view: PageView): Rect {
  const parts: (Rect | null)[] = [];
  if (view.size !== undefined) parts.push({ x: 0, y: 0, w: view.size.w, h: view.size.h });
  if (view.visible !== undefined) parts.push(view.visible);
  for (const s of view.strokes) parts.push(boxOfXy(s.xy));
  for (const r of view.regions) parts.push(r.rect);
  for (const n of view.neat ?? []) parts.push(n.rect);
  for (const p of view.portals) parts.push({ x: p.from.x, y: p.from.y, w: 0, h: 0 });
  return union(parts) ?? { x: 0, y: 0, w: 1000, h: 1000 };
}

/** The bounds with the margin a place may go past them. */
export function allowedBounds(view: PageView): Rect {
  const b = pageBounds(view);
  const m = Math.max(LIMITS.marginMin, LIMITS.marginShare * Math.max(b.w, b.h));
  return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
}

export function contextOf(view: PageView): Context {
  return { page: view.page, bounds: allowedBounds(view) };
}

function shapePoints(s: Shape): [number, number][] {
  switch (s.k) {
    case "line":
    case "arrow":
      return [[s.a[0]!, s.a[1]!], [s.b[0]!, s.b[1]!]];
    case "polyline":
      return s.points.map((p) => [p[0]!, p[1]!]);
    case "rect":
      return [[s.x, s.y], [s.x + s.w, s.y + s.h]];
    case "ellipse": {
      const r = Math.max(s.rx, s.ry);
      return [[s.cx - r, s.cy - r], [s.cx + r, s.cy + r]];
    }
    case "arc":
      return [[s.cx - s.r, s.cy - s.r], [s.cx + s.r, s.cy + s.r]];
  }
}

/** The places an action names, with the path of each, for the bounds check. */
function placesOf(a: Action, path: string, page: string | undefined): { path: string; x: number; y: number }[] {
  const out: { path: string; x: number; y: number }[] = [];
  const rect = (r: { x: number; y: number; w: number; h: number }, p: string) => {
    out.push({ path: p, x: r.x, y: r.y }, { path: p, x: r.x + r.w, y: r.y + r.h });
  };
  switch (a.do) {
    case "resize":
    case "addText":
      rect(a.rect, path + ".rect");
      break;
    case "makeSection":
      if (typeof a.from !== "string") rect(a.from, path + ".from");
      break;
    case "tidy":
      a.shapes.forEach((s, i) => {
        for (const [x, y] of shapePoints(s)) out.push({ path: path + ".shapes[" + i + "]", x, y });
      });
      a.labels.forEach((l, i) => out.push({ path: path + ".labels[" + i + "].at", x: l.at[0]!, y: l.at[1]! }));
      break;
    case "addPortal":
      out.push({ path: path + ".from", x: a.from.x, y: a.from.y });
      if (page === undefined || a.to.page === page) out.push({ path: path + ".to", x: a.to.x, y: a.to.y });
      break;
    default:
      break;
  }
  return out;
}

/** Reads a reply value: the tables, then totals and places. */
export function validateReply(value: unknown, context: Context = {}): Checked {
  const problems: Problem[] = [];
  const reply = read(context.fromPage === true ? PAGE_REPLY : REPLY, value, "", problems) as Reply | undefined;
  if (reply === undefined || problems.length > 0) return { ok: false, problems };
  let shapes = 0;
  let labels = 0;
  let points = 0;
  let says = 0;
  let asks = 0;
  reply.actions.forEach((a, i) => {
    const path = "actions[" + i + "]";
    if (a.do === "tidy") {
      shapes += a.shapes.length;
      labels += a.labels.length;
      for (const s of a.shapes) if (s.k === "polyline") points += s.points.length;
      if (a.shapes.length === 0 && a.labels.length === 0) problems.push({ path, reason: "a tidy needs at least one shape or label" });
      a.shapes.forEach((s, j) => {
        if (s.k === "rect" && (s.w === 0 || s.h === 0)) problems.push({ path: path + ".shapes[" + j + "]", reason: "a rectangle needs width and height above 0; use a line" });
        if (s.k === "ellipse" && (s.rx === 0 || s.ry === 0)) problems.push({ path: path + ".shapes[" + j + "]", reason: "an ellipse needs both radii above 0" });
      });
    }
    if (a.do === "say") says += 1;
    if (a.do === "ask") asks += 1;
    if (a.do === "move" && a.dx === 0 && a.dy === 0) problems.push({ path, reason: "a move of 0, 0 does nothing" });
    if (a.do === "duplicate" && a.dx === 0 && a.dy === 0) problems.push({ path, reason: "a copy at 0, 0 would cover the original" });
    if (a.do === "move" || a.do === "align" || a.do === "distribute" || a.do === "remove" || a.do === "duplicate") {
      const seen = new Set<string>();
      a.items.forEach((r, j) => {
        if (seen.has(r)) problems.push({ path: path + ".items[" + j + "]", reason: "names " + r + " twice" });
        seen.add(r);
      });
    }
    if (context.bounds !== undefined) {
      const b = context.bounds;
      for (const p of placesOf(a, path, context.page)) {
        if (p.x < b.x || p.x > b.x + b.w || p.y < b.y || p.y > b.y + b.h) {
          problems.push({ path: p.path, reason: "is off the page: (" + Math.round(p.x) + ", " + Math.round(p.y) + ") is outside x " + Math.round(b.x) + " to " + Math.round(b.x + b.w) + ", y " + Math.round(b.y) + " to " + Math.round(b.y + b.h) });
          break;
        }
      }
      if ((a.do === "move" || a.do === "duplicate") && (Math.abs(a.dx) > b.w || Math.abs(a.dy) > b.h)) problems.push({ path, reason: "moves further than the page is wide or high" });
    }
  });
  if (shapes > LIMITS.shapes) problems.push({ path: "actions", reason: "holds " + shapes + " shapes; a turn may hold at most " + LIMITS.shapes });
  if (labels > LIMITS.labels) problems.push({ path: "actions", reason: "holds " + labels + " labels; a turn may hold at most " + LIMITS.labels });
  if (points > LIMITS.points) problems.push({ path: "actions", reason: "holds " + points + " polyline points; a turn may hold at most " + LIMITS.points });
  if (says > LIMITS.says) problems.push({ path: "actions", reason: "says " + says + " times; at most " + LIMITS.says });
  if (asks > LIMITS.asks) problems.push({ path: "actions", reason: "asks " + asks + " questions; ask at most " + LIMITS.asks });
  return problems.length > 0 ? { ok: false, problems } : { ok: true, reply };
}
