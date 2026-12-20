import { expect, test } from "bun:test";
import { viewFromEntries } from "./agent-engine.ts";
import { strokeJson } from "./agent-fixture.ts";
import { foldStrokes, outlineStroke } from "./board.ts";
import type { LoggedEntry } from "./conflicts.ts";
import { validateEntry, type Json } from "./entry.ts";
import { isPurgedStub, purgedStub, readChange } from "./kinds.ts";

// The stub a purged stroke's add keeps once the server has reclaimed its bytes (kinds.ts purgedStub).

let n = 0;
const e = (device: string, seq: number, kind: string, payload: Json, time = 10): LoggedEntry => {
  n += 1;
  return { at: n, entry: { id: "00000000-0000-4000-a000-" + String(n).padStart(12, "0"), device, seq, time, kind, payload } };
};
const full = (id: string, device = "ipad", seq = 1) => e(device, seq, "stroke.add", { v: 1, page: "p", stroke: strokeJson(id, [[0, 0], [10, 10], [20, 0]]) as unknown as Json });
const stub = (id: string, device = "ipad", seq = 1) => e(device, seq, "stroke.add", { v: 1, page: "p", stroke: purgedStub(id) as unknown as Json });
const purge = (list: string[]) => e("mac-page", 1, "stroke.purge", { v: 1, page: "p", ids: list, region: "r1", days: 0 });
const orders = <T,>(list: readonly T[]): T[][] => (list.length <= 1 ? [list.slice()] : list.flatMap((x, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [x, ...rest])));
const arrived = (list: readonly LoggedEntry[]): LoggedEntry[] => list.map((x, i) => ({ at: i + 1, entry: x.entry }));

test("a stub is told apart from a stroke, and still reads as a stroke.add entry", () => {
  expect(purgedStub("a")).toEqual({ v: 1, id: "a", purged: true });
  expect(isPurgedStub(purgedStub("a"))).toBe(true);
  for (const not of [null, "a", [], { v: 1, id: "a" }, { v: 2, id: "a", purged: true }, { v: 1, id: "a", purged: "yes" }, { v: 1, id: 7, purged: true }, { v: 1, id: "a", purged: true, samples: [] }]) {
    expect(isPurgedStub(not)).toBe(false);
  }
  expect(isPurgedStub(strokeJson("a", [[0, 0]]))).toBe(false);
  const s = stub("a");
  expect(validateEntry(s.entry)).toEqual(s.entry);
  expect(readChange("stroke.add", s.entry.payload)).toEqual({ kind: "stroke.add", v: 1, page: "p", stroke: purgedStub("a") });
});

test("foldStrokes leaves a stub out without counting it unreadable, and a later add of its id does not come back", () => {
  const f = foldStrokes(arrived([full("a"), stub("b"), full("b", "phone", 1)]), "p", outlineStroke);
  expect(f.strokes.map((s) => s.id)).toEqual(["a"]);
  expect(f.skipped).toBe(0);
});

test("in every arrival order, a stub and its purge fold as the whole stroke and its purge do", () => {
  const keep = full("k", "phone", 1);
  const show = e("phone", 2, "stroke.show", { v: 1, page: "p", ids: ["x"] }, 99);
  for (const o of orders([stub("x"), purge(["x"]), keep, show])) {
    const withStub = arrived(o);
    const withStroke = arrived(o.map((x) => (x.entry.kind === "stroke.add" && x.entry.payload !== null && isPurgedStub((x.entry.payload as { stroke: unknown }).stroke) ? { at: x.at, entry: { ...x.entry, payload: full("x").entry.payload } } : x)));
    const a = foldStrokes(withStub, "p", outlineStroke);
    const b = foldStrokes(withStroke, "p", outlineStroke);
    expect(a).toEqual(b);
    expect(a.strokes.map((s) => s.id)).toEqual(["k"]);
    expect(a.hidden).toEqual(["x"]);
    expect(viewFromEntries(withStub, "p")).toEqual(viewFromEntries(withStroke, "p"));
  }
});

test("the agent's view of a page holds no stub and no purged stroke", () => {
  const view = viewFromEntries(arrived([full("a"), stub("b"), full("c"), purge(["c"])]), "p");
  expect(view.strokes.map((s) => s.id)).toEqual(["a"]);
  expect(view.hiddenStrokes).toEqual([]);
});
