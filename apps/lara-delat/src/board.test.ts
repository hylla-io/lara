import { expect, test } from "bun:test";
import { foldCanvas } from "./board.ts";
import { foldHand, foldPagesOf, foldSections, foldStrokes, IMPLICIT_SECTION, outlineStroke } from "./board.ts";
import type { Json } from "./entry.ts";
import type { LoggedEntry } from "./conflicts.ts";

const HASH = (c: string) => c.repeat(64);
let n = 0;
const e = (kind: string, payload: Json, time = 1): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), device: "d", seq: n, time, kind, payload } };
};
const stroke = (id: string): Json => ({ v: 1, id, samples: [] });

test("strokes fold: the first add stays, a hide before the add still hides", () => {
  const f = foldStrokes([e("stroke.hide", { v: 1, page: "p1", ids: ["b"] }), e("stroke.add", { v: 1, page: "p1", stroke: stroke("a") }), e("stroke.add", { v: 1, page: "p1", stroke: stroke("b") }), e("stroke.add", { v: 1, page: "p2", stroke: stroke("c") })], "p1", outlineStroke);
  expect(f.strokes.map((s) => s.id)).toEqual(["a"]);
  expect(f.hidden).toEqual(["b"]);
});

test("a page with strokes and no section entries has the implicit ink section", () => {
  const list = [e("stroke.add", { v: 1, page: "p1", stroke: stroke("a") }, 5)];
  expect(foldSections(list, "p1").sections.map((s) => s.id)).toEqual([IMPLICIT_SECTION]);
});

test("the hand is the last save, with the last progress saved", () => {
  expect(foldHand([])).toBeNull();
  const list = [e("hand.save", { v: 1, hand: HASH("a"), handBytes: 3, progress: HASH("b"), progressBytes: 4 }), e("hand.save", { v: 1, hand: HASH("c"), handBytes: 5 })];
  expect(foldHand(list)).toEqual({ hand: HASH("c"), handBytes: 5, progress: HASH("b"), progressBytes: 4 });
});

test("pages fold from whole entries: titles, newest first, visible stroke counts", () => {
  const list = [e("page.create", { v: 1, page: "p1", title: "One" }, 1), e("stroke.add", { v: 1, page: "p1", stroke: stroke("a") }, 2), e("page.create", { v: 1, page: "p2", title: "Two" }, 3), e("page.rename", { v: 1, page: "p1", title: "First" }, 4)];
  expect(foldPagesOf(list)).toEqual([
    { id: "p2", title: "Two", created: 3, updated: 3, strokes: 0 },
    { id: "p1", title: "First", created: 1, updated: 4, strokes: 1 },
  ]);
});

test("a region says who made its result: the reader or the person; a check keeps it, back to ink clears it", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
  const result = { kind: "text", text: "x" };
  const base = [e("canvas.region.set", { v: 1, page: "p1", region: shape })];
  const read = [...base, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result, by: "reader" })];
  expect(foldCanvas(read, "p1").regions[0]?.by).toBe("reader");
  const fixed = [...read, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "y" }, by: "person" })];
  expect(foldCanvas(fixed, "p1").regions[0]?.by).toBe("person");
  const checked = [...fixed, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "y" } })];
  expect(foldCanvas(checked, "p1").regions[0]?.by).toBe("person");
  const ink = [...fixed, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink" })];
  expect(foldCanvas(ink, "p1").regions[0]?.by).toBeUndefined();
});
