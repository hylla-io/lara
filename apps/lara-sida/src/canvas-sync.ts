/**
 * The canvas's strokes on their way to the server, as plain data. Every change goes through
 * lara-yta's Board, which knows how to undo it; each applied Board operation becomes the wire
 * operations the stroke API already takes (add, hide, show). A stroke the server already holds
 * comes back by "show", never by a second "add" under the same id.
 */
import { MAX_WRITTEN_SAMPLES, type Shape, type Stroke, strokeToJson } from "linje";
import { type Board, type Op, type Placed, THIN_LEVELS, type ThinLevel, thinStroke } from "lara-yta";
import type { WireOp } from "./wire.ts";

/**
 * The stroke as it is kept: thinned at the level the settings name. A cleaned-up stroke keeps its
 * shape, and its ink as written is kept unchanged, as linje promises, so "back to my ink" gives the
 * writing back exactly; only ink past linje's cap (MAX_WRITTEN_SAMPLES) is thinned to fit.
 */
export function thinForStore(stroke: Stroke, level: ThinLevel): Stroke {
  const settings = THIN_LEVELS[level];
  const samples = thinStroke(stroke, settings).stroke.samples;
  const w = stroke.written;
  const written = w ? { id: w.id, samples: w.samples.length <= MAX_WRITTEN_SAMPLES ? w.samples : capWritten(thinStroke({ meta: stroke.meta, samples: w.samples }, THIN_LEVELS.default).stroke.samples) } : undefined;
  return { meta: stroke.meta, samples, ...(stroke.shape ? { shape: stroke.shape } : {}), ...(written ? { written } : {}) };
}

/**
 * The stroke as it is first kept, at pen-up: as drawn, with only ink past linje's cap for the
 * writing under a clean shape cut to fit (a pick of samples, no thinning), so it can be stored at
 * once. Thinning comes later, in idle time, as a replace (thinForStore).
 */
export function capForStore(stroke: Stroke): Stroke {
  const w = stroke.written;
  if (!w || w.samples.length <= MAX_WRITTEN_SAMPLES) return stroke;
  return { ...stroke, written: { id: w.id, samples: capWritten(w.samples) } };
}

/** Every few samples, first and last kept, so the writing fits linje's cap. */
function capWritten<T>(samples: readonly T[]): readonly T[] {
  if (samples.length <= MAX_WRITTEN_SAMPLES) return samples;
  const step = (samples.length - 1) / (MAX_WRITTEN_SAMPLES - 1);
  return Array.from({ length: MAX_WRITTEN_SAMPLES }, (_, i) => samples[Math.round(i * step)]!);
}

/** A clean shape moved by dx, dy. */
export function moveShape(shape: Shape, dx: number, dy: number): Shape {
  const p = (q: { readonly x: number; readonly y: number }): { x: number; y: number } => ({ x: q.x + dx, y: q.y + dy });
  switch (shape.kind) {
    case "line":
      return { ...shape, from: p(shape.from), to: p(shape.to) };
    case "polyline":
      return { ...shape, points: shape.points.map(p) };
    case "ellipse":
    case "arc":
      return { ...shape, center: p(shape.center) };
    case "curve":
      return { ...shape, segments: shape.segments.map((s) => ({ p0: p(s.p0), c1: p(s.c1), c2: p(s.c2), p1: p(s.p1) })) };
  }
}

/** The ids already held, asked one at a time: a Set, or a Map's has, never copied. */
export interface KnownIds {
  has(id: string): boolean;
}

/** The wire operations of one applied Board operation, and the ids the server holds after them. */
export function wireOpsFor(op: Op, known: ReadonlySet<string>): { ops: WireOp[]; known: Set<string> } {
  const ops = wireOpsOf(op, known);
  const next = new Set(known);
  for (const w of ops) if (w.kind === "add") next.add(w.stroke.id);
  return { ops, known: next };
}

/**
 * The wire operations of one Board operation, in time that grows with the operation alone:
 * `known` is asked about each stroke the operation names and never walked. A stroke added
 * twice within the one operation goes once, then as a show.
 */
export function wireOpsOf(op: Op, known: KnownIds): WireOp[] {
  const added = new Set<string>();
  const next = { has: (id: string): boolean => added.has(id) || known.has(id), add: (id: string): void => void added.add(id) };
  const ops: WireOp[] = [];
  const push = (w: WireOp): void => {
    const last = ops[ops.length - 1];
    // Neighbouring hides, or shows, travel as one request.
    if (last && w.kind !== "add" && last.kind === w.kind) ops[ops.length - 1] = { kind: w.kind, ids: [...last.ids, ...w.ids] };
    else ops.push(w);
  };
  const walk = (o: Op): void => {
    switch (o.kind) {
      case "add":
        for (const p of o.strokes) {
          const id = p.stroke.meta.id;
          if (next.has(id)) push({ kind: "show", ids: [id] });
          else {
            push({ kind: "add", stroke: strokeToJson(p.stroke) });
            next.add(id);
          }
        }
        return;
      case "remove":
        if (o.strokes.length > 0) push({ kind: "hide", ids: o.strokes.map((p) => p.stroke.meta.id) });
        return;
      case "batch":
        for (const inner of o.ops) walk(inner);
        return;
      case "move":
      case "section":
      case "portal":
        // The page moves strokes as remove-and-add under new ids, and keeps regions and portals
        // on the canvas API, so these never reach the stroke API.
        return;
    }
  };
  walk(op);
  return ops;
}

/** The strokes with these ids and their places in the drawing order, so undo can put them back beneath what lay over them. */
export function placedStrokes(board: Board, ids: Iterable<string>): Placed[] {
  const out: Placed[] = [];
  for (const id of ids) {
    const stroke = board.strokes.get(id);
    const at = board.strokes.orderOf(id);
    if (stroke) out.push(at === undefined ? { stroke } : { stroke, at });
  }
  return out;
}

/** The Board operation that moves strokes: the old ones out, copies under new ids in, so the stroke API needs no move. */
export function moveOp(strokes: readonly Placed[], dx: number, dy: number, makeId: () => string): { op: Op; ids: string[] } {
  const ids: string[] = [];
  const added = strokes.map(({ stroke }) => {
    const id = makeId();
    ids.push(id);
    // A clean stroke keeps its shape and its ink as written, both moved with it; the written ink
    // gets an id of its own too, so bringing it back never names the copy left at the old place.
    const shift = <T extends { readonly x: number; readonly y: number }>(s: T): T => ({ ...s, x: s.x + dx, y: s.y + dy });
    const moved: Stroke = {
      meta: { ...stroke.meta, id },
      samples: stroke.samples.map(shift),
      ...(stroke.shape ? { shape: moveShape(stroke.shape, dx, dy) } : {}),
      ...(stroke.shape && stroke.written ? { written: { id: makeId(), samples: stroke.written.samples.map(shift) } } : {}),
    };
    return { stroke: moved };
  });
  return { op: { kind: "batch", ops: [{ kind: "remove", strokes }, { kind: "add", strokes: added }] }, ids };
}
