import { expect, test } from "bun:test";
import { foldPageListOf, foldStrokes, outlineStroke, pageRowsOf } from "./board.ts";
import type { LoggedEntry } from "./conflicts.ts";
import type { Json } from "./entry.ts";
import { readChange } from "./kinds.ts";
import { erasedGroups, isPageRemoved, pageLives, removeUpto, writerOrder } from "./page-life.ts";

let n = 0;
/** One entry: device, seq and time as given; at counts arrivals. */
const e = (device: string, seq: number, time: number, kind: string, payload: Json): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "00000000-0000-4000-8000-" + String(n).padStart(12, "0"), device, seq, time, kind, payload } };
};
const stroke = (id: string): Json => ({ v: 1, id, samples: [] });
const add = (device: string, seq: number, time: number, page: string, id: string) => e(device, seq, time, "stroke.add", { v: 1, page, stroke: stroke(id) });
const remove = (device: string, seq: number, time: number, page: string, upto?: Record<string, number>) => e(device, seq, time, "page.remove", { v: 1, page, ...(upto ? { upto } : {}) });
const restore = (device: string, seq: number, time: number, page: string) => e(device, seq, time, "page.restore", { v: 1, page });
const live = (list: readonly LoggedEntry[]) => foldPageListOf(list).pages.map((p) => p.id);
const gone = (list: readonly LoggedEntry[]) => foldPageListOf(list).removed.map((p) => p.id);
/** Every order of a short list. */
const orders = <T,>(list: readonly T[]): T[][] => (list.length <= 1 ? [list.slice()] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));
/** The same entries as a device would hold them, in another order: at renumbered. */
const arrived = (list: readonly LoggedEntry[]): LoggedEntry[] => list.map((x, i) => ({ at: i + 1, entry: x.entry }));

test("page.remove takes upto and page.restore reads; anything else is refused", () => {
  expect(readChange("page.remove", { v: 1, page: "p1", upto: { a: 3 } })).toEqual({ kind: "page.remove", v: 1, page: "p1", upto: { a: 3 } });
  expect(readChange("page.restore", { v: 1, page: "p1" })).toEqual({ kind: "page.restore", v: 1, page: "p1" });
  expect(() => readChange("page.remove", { v: 1, page: "p1", upto: { a: -1 } })).toThrow();
  expect(() => readChange("page.remove", { v: 1, page: "p1", upto: [] })).toThrow();
  expect(() => readChange("page.restore", { v: 1, page: "p1", upto: {} })).toThrow();
});

test("remove then restore lists the page again; the last remove or restore decides", () => {
  const made = e("a", 1, 1, "page.create", { v: 1, page: "x", title: "X" });
  const r = remove("a", 2, 2, "x", {});
  expect(live([made, r])).toEqual([]);
  expect(gone([made, r])).toEqual(["x"]);
  expect(foldPageListOf([made, r]).removed[0]).toMatchObject({ id: "x", title: "X", removed: 2 });
  expect(live([made, r, restore("a", 3, 3, "x")])).toEqual(["x"]);
  expect(live([made, r, restore("a", 3, 3, "x"), remove("a", 4, 4, "x", {})])).toEqual([]);
});

test("remove and restore end the same in every arrival order", () => {
  const list = [e("a", 1, 1, "page.create", { v: 1, page: "x", title: "X" }), remove("a", 2, 5, "x", {}), restore("b", 1, 7, "x"), remove("c", 1, 6, "x", {})];
  for (const o of orders(list)) expect(live(arrived(o))).toEqual(["x"]);
  const later = [...list, remove("c", 2, 9, "x", {})];
  for (const o of orders(later)) expect(live(arrived(o))).toEqual([]);
});

test("a remove does not win over another device's write it had not seen: the page stays, with that write", () => {
  // A removes x having seen b's seq 1; b writes seq 2 on x without having seen the remove.
  const list = [add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x", { b: 1 }), add("b", 2, 2, "x", "s2")];
  for (const o of orders(list)) {
    const f = foldPageListOf(arrived(o));
    expect(f.pages.map((p) => [p.id, p.strokes])).toEqual([["x", 2]]);
  }
});

test("a remove the writer had seen still removes; the remover's own later writes do not bring the page back", () => {
  expect(live([add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x", { b: 1 })])).toEqual([]);
  // The old bug: one device removed a page and then wrote on it. Removed still.
  expect(live([add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x", { b: 1 }), add("a", 2, 4, "x", "s2")])).toEqual([]);
  // A remove written before upto existed wins over everything, as before.
  expect(live([add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x"), add("b", 2, 2, "x", "s2")])).toEqual([]);
  // A view change is not a write: it keeps nothing.
  expect(live([add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x", { b: 1 }), e("b", 2, 4, "canvas.view.set", { v: 1, page: "x", view: { x: 0, y: 0, zoom: 1 } })])).toEqual([]);
});

test("removeUpto names each device's highest write seq on the page", () => {
  const rows = pageRowsOf([add("b", 1, 1, "x", "s1"), add("b", 4, 2, "x", "s2"), add("c", 2, 3, "x", "s3"), add("d", 9, 4, "y", "s4"), e("e", 7, 5, "canvas.view.set", { v: 1, page: "x", view: { x: 0, y: 0, zoom: 1 } })]);
  expect(removeUpto(rows, "x")).toEqual({ b: 4, c: 2 });
  expect(isPageRemoved(rows, [], "x")).toBe(false);
});

test("pageLives: a remove whose entry is not given counts as one with no upto", () => {
  const list = [add("b", 1, 1, "x", "s1"), remove("a", 1, 3, "x", { b: 0 })];
  expect(pageLives(pageRowsOf(list), []).get("x")).toEqual({ removed: true, removedAt: 3 });
  expect(pageLives(pageRowsOf(list), [list[1]!.entry]).get("x")).toEqual({ removed: false });
});

test("hide and show end the same on every device: two devices hide and show one stroke in opposite arrival orders", () => {
  const a = add("a", 1, 1, "p", "s");
  const hide = e("a", 2, 10, "stroke.hide", { v: 1, page: "p", ids: ["s"] });
  const show = e("b", 1, 20, "stroke.show", { v: 1, page: "p", ids: ["s"] });
  const onServer = foldStrokes(arrived([a, hide, show]), "p", outlineStroke);
  const onDevice = foldStrokes(arrived([a, show, hide]), "p", outlineStroke);
  expect(onServer.strokes.map((s) => s.id)).toEqual(["s"]);
  expect(onDevice.strokes.map((s) => s.id)).toEqual(["s"]);
  // The page list's counts agree too.
  expect(foldPageListOf(arrived([a, show, hide])).pages[0]?.strokes).toBe(1);
  expect(foldPageListOf(arrived([a, hide, show])).pages[0]?.strokes).toBe(1);
  // The later hide wins, whichever came in first.
  const hide2 = e("c", 1, 30, "stroke.hide", { v: 1, page: "p", ids: ["s"] });
  for (const o of orders([a, hide, show, hide2])) expect(foldStrokes(arrived(o), "p", outlineStroke).strokes).toEqual([]);
});

test("writerOrder is time, then device, then seq", () => {
  expect(writerOrder({ time: 1, device: "b", seq: 1 }, { time: 2, device: "a", seq: 1 })).toBeLessThan(0);
  expect(writerOrder({ time: 1, device: "a", seq: 9 }, { time: 1, device: "b", seq: 1 })).toBeLessThan(0);
  expect(writerOrder({ time: 1, device: "a", seq: 1 }, { time: 1, device: "a", seq: 2 })).toBeLessThan(0);
});

test("erased ink: the hides still standing, newest first, only strokes that were added", () => {
  const list = [
    add("a", 1, 1, "p", "s1"),
    add("a", 2, 2, "p", "s2"),
    add("a", 3, 3, "p", "s3"),
    e("a", 4, 100, "stroke.hide", { v: 1, page: "p", ids: ["s1", "s2", "ghost"] }),
    e("a", 5, 200, "stroke.hide", { v: 1, page: "p", ids: ["s3"] }),
    e("a", 6, 300, "stroke.show", { v: 1, page: "p", ids: ["s2"] }),
  ];
  const groups = erasedGroups(pageRowsOf(list), "p");
  expect(groups.map((g) => [g.time, g.ids])).toEqual([
    [200, ["s3"]],
    [100, ["s1"]],
  ]);
  expect(erasedGroups(pageRowsOf(list), "p", 150).map((g) => g.time)).toEqual([200]);
});
