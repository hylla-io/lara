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

test("a region's show is kept for every device: a set without show leaves the last choice", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
  const made = [e("canvas.region.set", { v: 1, page: "p1", region: shape })];
  expect(foldCanvas(made, "p1").regions[0]).not.toHaveProperty("show");
  const shown = [...made, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, show: "ink" } })];
  expect(foldCanvas(shown, "p1").regions[0]?.show).toBe("ink");
  const moved = [...shown, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, rect: { x: 5, y: 5, w: 1, h: 1 } } })];
  expect(foldCanvas(moved, "p1").regions[0]).toMatchObject({ show: "ink", rect: { x: 5 } });
  const back = [...moved, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, show: "result" } })];
  expect(foldCanvas(back, "p1").regions[0]?.show).toBe("result");
  // A show that is not one of the four does not read: the entry is skipped.
  expect(foldCanvas([...made, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, show: "poster" } })], "p1").skipped).toBe(1);
});

test("a converting region carries its progress line until the next state; only converting may carry one", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
  const image = { blob: HASH("a"), width: 1, height: 1 };
  const busy = [e("canvas.region.set", { v: 1, page: "p1", region: shape }), e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", image }), e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converting", image, progress: "The reading service is busy. Trying again…" })];
  expect(foldCanvas(busy, "p1").regions[0]).toMatchObject({ state: "converting", progress: "The reading service is busy. Trying again…" });
  const failed = [...busy, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "x" })];
  expect(foldCanvas(failed, "p1").regions[0]).not.toHaveProperty("progress");
  expect(foldCanvas([...busy, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "x", progress: "y" })], "p1").skipped).toBe(1);
});

test("a removed page leaves the list for good; the other pages stay", () => {
  const list = [e("page.create", { v: 1, page: "p1", title: "One" }, 1), e("page.create", { v: 1, page: "p2", title: "Two" }, 2), e("page.remove", { v: 1, page: "p2" }, 3), e("stroke.add", { v: 1, page: "p2", stroke: stroke("z") }, 4)];
  expect(foldPagesOf(list).map((p) => p.id)).toEqual(["p1"]);
});

// ---- the original ink of a converted section, kept for a limited time ------------------------------------------

test("a purge removes strokes for good: a later show or a second add brings none back, and the data leaves the fold", () => {
  const list = [
    e("stroke.add", { v: 1, page: "p1", stroke: stroke("a") }),
    e("stroke.add", { v: 1, page: "p1", stroke: stroke("b") }),
    e("stroke.purge", { v: 1, page: "p1", ids: ["a"], region: "r1", days: 30 }),
    e("stroke.show", { v: 1, page: "p1", ids: ["a"] }),
    e("stroke.add", { v: 1, page: "p1", stroke: stroke("a") }),
  ];
  const f = foldStrokes(list, "p1", outlineStroke);
  expect(f.strokes.map((s) => s.id)).toEqual(["b"]);
  expect(f.hidden).toContain("a");
  expect(foldPagesOf(list).find((p) => p.id === "p1")?.strokes).toBe(1);
});

test("a region keeps when it was first converted; converting again restarts nothing; a purge naming it says so", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: ["a"] };
  const list = [
    e("canvas.region.set", { v: 1, page: "p1", region: shape }, 1),
    e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "x" } }, 100),
    e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "y" } }, 200),
  ];
  expect(foldCanvas(list, "p1").regions[0]).toMatchObject({ converted: 100 });
  expect(foldCanvas(list, "p1").regions[0]).not.toHaveProperty("inkRemoved");
  const purged = [...list, e("stroke.purge", { v: 1, page: "p1", ids: ["a"], region: "r1", days: 7 }, 300)];
  expect(foldCanvas(purged, "p1").regions[0]?.inkRemoved).toEqual({ days: 7 });
});

test("Back to my ink restarts the kept time: a result after it keeps the ink the full time from then", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: ["a"] };
  const list = [
    e("canvas.region.set", { v: 1, page: "p1", region: shape }, 1),
    e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "x" } }, 100),
    e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink" }, 150),
  ];
  expect(foldCanvas(list, "p1").regions[0]).not.toHaveProperty("converted");
  const again = [...list, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "y" } }, 900)];
  expect(foldCanvas(again, "p1").regions[0]).toMatchObject({ converted: 900 });
});

test("Keep this ink is kept for every device: a set without it leaves the last choice", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
  const kept = [e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, keepInk: true } })];
  expect(foldCanvas(kept, "p1").regions[0]?.keepInk).toBe(true);
  const moved = [...kept, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, rect: { x: 9, y: 9, w: 1, h: 1 } } })];
  expect(foldCanvas(moved, "p1").regions[0]?.keepInk).toBe(true);
  const let_go = [...moved, e("canvas.region.set", { v: 1, page: "p1", region: { ...shape, keepInk: false } })];
  expect(foldCanvas(let_go, "p1").regions[0]).not.toHaveProperty("keepInk");
});

test("a convert again restarts the kept time (reconverted), in any arrival order; Back to my ink clears it", () => {
  const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: ["a"] };
  const set = e("canvas.region.set", { v: 1, page: "p1", region: shape }, 1);
  const first = e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "x" } }, 100);
  const again = e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: "y" } }, 700);
  expect(foldCanvas([set, first], "p1").regions[0]).not.toHaveProperty("reconverted");
  expect(foldCanvas([set, first, again], "p1").regions[0]).toMatchObject({ converted: 100, reconverted: 700 });
  // Arrived the other way round: the latest result still counts.
  const swapped = foldCanvas([set, again, first], "p1").regions[0]!;
  expect(Math.max(swapped.converted!, swapped.reconverted ?? 0)).toBe(700);
  const back = foldCanvas([set, first, again, e("canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink" }, 800)], "p1").regions[0];
  expect(back).not.toHaveProperty("converted");
  expect(back).not.toHaveProperty("reconverted");
});
