import { expect, test } from "bun:test";
import { MAX_WRITTEN_SAMPLES, type Shape, type Stroke } from "linje";
import { Board } from "lara-yta";
import { moveOp, moveShape, placedStrokes, thinForStore, wireOpsFor } from "./canvas-sync.ts";
import type { WireOp } from "./wire.ts";

const meta = (id: string) => ({ id, tool: "pen" as const, color: "currentColor", baseWidth: 2.6, seed: 1, device: "pencil" as const });

function line(id: string, n = 200): Stroke {
  return { meta: meta(id), samples: Array.from({ length: n }, (_, i) => ({ x: i * 0.5, y: 10 + Math.sin(i / 40), t: i * 4, pressure: 0.5 })) };
}

test("a stroke is kept thinned at the settings' level; a clean stroke keeps its shape and its writing exactly as written", () => {
  const s = line("a");
  const thin = thinForStore(s, "default");
  expect(thin.samples.length).toBeLessThan(s.samples.length / 3);
  expect(thinForStore(s, "full").samples.length).toBe(s.samples.length);
  const clean: Stroke = { ...line("b", 50), shape: { kind: "line", from: { x: 0, y: 10 }, to: { x: 24.5, y: 10 } }, written: { id: "a", samples: s.samples } };
  const t = thinForStore(clean, "default");
  expect(t.shape).toEqual(clean.shape!);
  expect(t.written?.id).toBe("a");
  // linje keeps the ink as written unchanged, so "back to my ink" gives back every sample.
  expect(t.written!.samples).toEqual(s.samples);
});

test("written ink past linje's cap is thinned to fit rather than refused", () => {
  const long = line("a", MAX_WRITTEN_SAMPLES + 10);
  const clean: Stroke = { ...line("b", 2), shape: { kind: "line", from: { x: 0, y: 10 }, to: { x: 1, y: 10 } }, written: { id: "a", samples: long.samples } };
  expect(thinForStore(clean, "full").written!.samples.length).toBeLessThanOrEqual(MAX_WRITTEN_SAMPLES);
});

/** The wire operations a Board sends, in order, as the page wires them. */
function wired(board: Board): { sent: WireOp[] } {
  const out = { sent: [] as WireOp[] };
  let known = new Set<string>();
  board.listen((op) => {
    const w = wireOpsFor(op, known);
    known = w.known;
    out.sent.push(...w.ops);
  });
  return out;
}

const kinds = (ops: readonly WireOp[]) => ops.map((o) => (o.kind === "add" ? "add " + o.stroke.id : o.kind + " " + o.ids.join(",")));

test("draw, undo, redo: the server sees add, hide, show and never a second add of one id", () => {
  const board = new Board();
  const w = wired(board);
  board.do({ kind: "add", strokes: [{ stroke: line("a") }] });
  board.undo();
  board.redo();
  board.do(board.removal(["a"]));
  board.undo();
  expect(kinds(w.sent)).toEqual(["add a", "hide a", "show a", "hide a", "show a"]);
});

test("a held line becomes two steps: the ink as written, then the clean line in its place, so undo brings back the ink", () => {
  const board = new Board();
  const w = wired(board);
  const written = line("w");
  const clean: Stroke = { ...line("c", 2), shape: { kind: "line", from: { x: 0, y: 10 }, to: { x: 0.5, y: 10 } }, written: { id: "w", samples: written.samples } };
  board.do({ kind: "add", strokes: [{ stroke: written }] });
  board.do({ kind: "batch", ops: [board.removal(["w"]), { kind: "add", strokes: [{ stroke: clean }] }] });
  board.undo();
  expect(board.strokes.all().map((s) => s.meta.id)).toEqual(["w"]);
  expect(kinds(w.sent)).toEqual(["add w", "hide w", "add c", "hide c", "show w"]);
});

test("a move is the old strokes out and copies under new ids in; undo gives the old ones back", () => {
  const board = new Board();
  const w = wired(board);
  board.do({ kind: "add", strokes: [{ stroke: line("a") }, { stroke: line("b") }] });
  let n = 0;
  const placed = placedStrokes(board, ["a", "b"]);
  const { op, ids } = moveOp(placed, 10, 20, () => "m" + ++n);
  board.do(op);
  expect(ids).toEqual(["m1", "m2"]);
  expect(board.strokes.get("m1")!.samples[0]).toMatchObject({ x: 10, y: 30 });
  board.undo();
  expect(board.strokes.all().map((s) => s.meta.id)).toEqual(["a", "b"]);
  expect(kinds(w.sent)).toEqual(["add a", "add b", "hide a,b", "add m1", "add m2", "hide m1,m2", "show a,b"]);
});

test("a moved clean stroke keeps its shape and its ink as written, both moved, the writing under an id of its own", () => {
  const board = new Board();
  const written = line("w", 20);
  const clean: Stroke = { ...line("c", 2), shape: { kind: "line", from: { x: 0, y: 10 }, to: { x: 9.5, y: 10 } }, written: { id: "w", samples: written.samples } };
  board.do({ kind: "add", strokes: [{ stroke: clean }] });
  let n = 0;
  const { op, ids } = moveOp(placedStrokes(board, ["c"]), 10, 20, () => "m" + ++n);
  board.do(op);
  const moved = board.strokes.get(ids[0]!)!;
  expect(moved.shape).toEqual({ kind: "line", from: { x: 10, y: 30 }, to: { x: 19.5, y: 30 } });
  expect(moved.written?.samples[0]).toMatchObject({ x: 10, y: 30 });
  expect(moved.written?.samples.length).toBe(20);
  expect(moved.written?.id).not.toBe("w");
  expect(moved.written?.id).not.toBe(moved.meta.id);
});

test("every kind of shape moves whole", () => {
  const shapes: Shape[] = [
    { kind: "polyline", points: [{ x: 0, y: 0 }, { x: 1, y: 1 }], closed: false, name: "open" },
    { kind: "ellipse", center: { x: 1, y: 2 }, rx: 3, ry: 4, rotation: 0, start: 0, direction: 1 },
    { kind: "arc", center: { x: 1, y: 2 }, radius: 3, start: 0, sweep: 1 },
    { kind: "curve", segments: [{ p0: { x: 0, y: 0 }, c1: { x: 1, y: 0 }, c2: { x: 2, y: 0 }, p1: { x: 3, y: 0 } }] },
  ];
  expect(shapes.map((s) => moveShape(s, 1, 1))).toEqual([
    { kind: "polyline", points: [{ x: 1, y: 1 }, { x: 2, y: 2 }], closed: false, name: "open" },
    { kind: "ellipse", center: { x: 2, y: 3 }, rx: 3, ry: 4, rotation: 0, start: 0, direction: 1 },
    { kind: "arc", center: { x: 2, y: 3 }, radius: 3, start: 0, sweep: 1 },
    { kind: "curve", segments: [{ p0: { x: 1, y: 1 }, c1: { x: 2, y: 1 }, c2: { x: 3, y: 1 }, p1: { x: 4, y: 1 } }] },
  ]);
});
