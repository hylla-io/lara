import { expect, test } from "bun:test";
import { foldPageListOf, foldStrokes, outlineStroke, pageRowsOf } from "./board.ts";
import type { LoggedEntry } from "./conflicts.ts";
import type { Json } from "./entry.ts";
import { erasedGroups } from "./page-life.ts";

// The merge of the last-writer order for hide and show with stroke.purge: a purge is final in every arrival order.

let n = 0;
const e = (device: string, seq: number, time: number, kind: string, payload: Json): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "00000000-0000-4000-9000-" + String(n).padStart(12, "0"), device, seq, time, kind, payload } };
};
const add = (device: string, seq: number, time: number, id: string) => e(device, seq, time, "stroke.add", { v: 1, page: "p", stroke: { v: 1, id, samples: [] } });
const ids = (kind: string, device: string, seq: number, time: number, list: string[]) => e(device, seq, time, kind, { v: 1, page: "p", ids: list });
const orders = <T,>(list: readonly T[]): T[][] => (list.length <= 1 ? [list.slice()] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));
const arrived = (list: readonly LoggedEntry[]): LoggedEntry[] => list.map((x, i) => ({ at: i + 1, entry: x.entry }));

test("a purge stays final whatever the writer order of a show: no later-written show brings the ink back", () => {
  const list = [add("a", 1, 1, "s1"), add("a", 2, 2, "s2"), ids("stroke.hide", "a", 3, 3, ["s1"]), ids("stroke.purge", "mac", 1, 4, ["s1"]), ids("stroke.show", "b", 1, 9, ["s1"])];
  for (const o of orders(list)) {
    const list2 = arrived(o);
    const f = foldStrokes(list2, "p", outlineStroke);
    expect(f.strokes.map((s) => s.id)).toEqual(["s2"]);
    expect(f.hidden).toContain("s1");
    expect(foldPageListOf(list2).pages.map((p) => [p.id, p.strokes])).toEqual([["p", 1]]);
  }
});

test("without a purge the last writer still decides hide and show in every order", () => {
  const list = [add("a", 1, 1, "s1"), ids("stroke.hide", "a", 2, 5, ["s1"]), ids("stroke.show", "b", 1, 4, ["s1"])];
  for (const o of orders(list)) expect(foldStrokes(arrived(o), "p", outlineStroke).strokes.map((s) => s.id)).toEqual([]);
});

test("erased ink never offers back a stroke that was purged", () => {
  const list = [add("a", 1, 1, "s1"), add("a", 2, 1, "s2"), ids("stroke.hide", "a", 3, 2, ["s1", "s2"]), ids("stroke.purge", "mac", 1, 3, ["s1"])];
  const rows = pageRowsOf(list);
  expect(erasedGroups(rows, "p").map((g) => g.ids)).toEqual([["s2"]]);
});
