// Two devices change the same thing apart: both are kept, the page shows the conflict, one choice ends it. Ink never conflicts.
import { expect, test } from "bun:test";
import { foldCanvas, foldPagesOf, foldStrokes, outlineStroke, titleHeads } from "./board.ts";
import type { Json } from "./entry.ts";
import type { LoggedEntry } from "./conflicts.ts";

let at = 0;
const seqs = new Map<string, number>();
/** One entry from a device, with its own seq; the id is short and readable. */
const e = (device: string, id: string, kind: string, payload: Json, time = at + 1): LoggedEntry => {
  at += 1;
  const seq = (seqs.get(device) ?? 0) + 1;
  seqs.set(device, seq);
  return { at, entry: { id, device, seq, time, kind, payload } };
};
const shape = { id: "r1", rect: { x: 0, y: 0, w: 1, h: 1 }, strokeIds: [] };
const text = (t: string): Json => ({ kind: "text", text: t });
const made = (): LoggedEntry[] => [
  e("mac", "set", "canvas.region.set", { v: 1, page: "p1", region: shape }),
  e("mac", "v0", "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: text("x = 1"), by: "reader" }),
];
const edit = (device: string, id: string, t: string, base: string[]): LoggedEntry =>
  e(device, id, "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: text(t), by: "person", base });

test("an edit that saw the result before replaces it: no conflict", () => {
  const f = foldCanvas([...made(), edit("ipad", "a", "x = 2", ["v0"])], "p1");
  expect(f.regions[0]!.result).toEqual({ kind: "text", text: "x = 2" });
  expect(f.regions[0]!.conflict).toBeUndefined();
  expect(f.heads.get("r1")).toEqual(["a"]);
});

test("a result edited on two devices apart keeps both: the later shows, the other is the conflict's", () => {
  const list = [...made(), edit("ipad", "a", "x = 2", ["v0"]), edit("phone", "b", "x = 3", ["v0"])];
  const r = foldCanvas(list, "p1").regions[0]!;
  expect(r.result).toEqual({ kind: "text", text: "x = 3" });
  expect(r.conflict?.versions.map((v) => [v.id, v.device, (v.result as { text: string }).text])).toEqual([
    ["a", "ipad", "x = 2"],
    ["b", "phone", "x = 3"],
  ]);
  // The same entries in another order (as a device may read them) keep the same two.
  const other = foldCanvas([list[0]!, list[1]!, list[3]!, list[2]!], "p1").regions[0]!;
  expect(other.conflict?.versions.map((v) => v.id)).toEqual(["a", "b"]);
});

test("choosing one writes one entry naming both: the conflict ends with the chosen text", () => {
  const list = [...made(), edit("ipad", "a", "x = 2", ["v0"]), edit("phone", "b", "x = 3", ["v0"])];
  const heads = foldCanvas(list, "p1").heads.get("r1")!;
  expect([...heads].sort()).toEqual(["a", "b"]);
  const kept = foldCanvas([...list, edit("ipad", "c", "x = 2", [...heads])], "p1").regions[0]!;
  expect(kept.conflict).toBeUndefined();
  expect(kept.result).toEqual({ kind: "text", text: "x = 2" });
});

test("a write that came in after the one that replaced it changes nothing shown", () => {
  const [set, v0] = made();
  const a = edit("ipad", "a", "x = 2", ["v0"]);
  const b = edit("ipad", "b", "x = 4", ["a"]);
  const r = foldCanvas([set!, v0!, b, a], "p1").regions[0]!;
  expect(r.result).toEqual({ kind: "text", text: "x = 4" });
  expect(r.conflict).toBeUndefined();
});

test("a device's own earlier result is always seen; a write with no base replaces every version, as before", () => {
  const list = [...made(), edit("ipad", "a", "x = 2", ["v0"]), edit("phone", "b", "x = 3", ["v0"])];
  // The iPad writes again naming only the old version: its own earlier one is still replaced, the phone's stays.
  const again = foldCanvas([...list, edit("ipad", "c", "x = 5", ["v0"])], "p1").regions[0]!;
  expect(again.conflict?.versions.map((v) => v.id)).toEqual(["b", "c"]);
  const old = foldCanvas([...list, e("mac", "d", "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result: text("x = 9") })], "p1").regions[0]!;
  expect(old.conflict).toBeUndefined();
  expect(old.result).toEqual({ kind: "text", text: "x = 9" });
});

test("back to ink ends a conflict; a base on any other state is refused", () => {
  const list = [...made(), edit("ipad", "a", "x = 2", ["v0"]), edit("phone", "b", "x = 3", ["v0"])];
  const ink = foldCanvas([...list, e("mac", "i", "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "ink" })], "p1");
  expect(ink.regions[0]!.conflict).toBeUndefined();
  expect(ink.heads.has("r1")).toBe(false);
  const bad = foldCanvas([...list, e("mac", "j", "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "failed", error: "no", base: ["a"] })], "p1");
  expect(bad.skipped).toBe(1);
});

test("a page renamed on two devices apart keeps both names; a rename that saw both ends it", () => {
  const create = e("mac", "n0", "page.create", { v: 1, page: "p1", title: "Notes" });
  const a = e("ipad", "n1", "page.rename", { v: 1, page: "p1", title: "Algebra", base: ["n0"] });
  const b = e("phone", "n2", "page.rename", { v: 1, page: "p1", title: "Groups", base: ["n0"] });
  const both = foldPagesOf([create, a, b])[0]!;
  expect(both.title).toBe("Groups");
  expect(both.conflict?.versions.map((v) => v.title)).toEqual(["Algebra", "Groups"]);
  const heads = titleHeads([create, a, b].map((x) => x.entry), "p1");
  expect([...heads].sort()).toEqual(["n1", "n2"]);
  const chosen = foldPagesOf([create, a, b, e("ipad", "n3", "page.rename", { v: 1, page: "p1", title: "Algebra", base: heads })])[0]!;
  expect(chosen).toEqual({ id: "p1", title: "Algebra", created: create.entry.time, updated: chosen.updated, strokes: 0 });
  // A rename with no base (an older writer) is the last word, as before.
  expect(foldPagesOf([create, a, b, e("mac", "n4", "page.rename", { v: 1, page: "p1", title: "Plain" })])[0]!.conflict).toBeUndefined();
});

test("ink never conflicts: strokes written on two devices apart both stay", () => {
  const stroke = (id: string): Json => ({ v: 1, id, samples: [] });
  const list = [
    e("ipad", "s1", "stroke.add", { v: 1, page: "p1", stroke: stroke("ipad-1") }),
    e("phone", "s2", "stroke.add", { v: 1, page: "p1", stroke: stroke("phone-1") }),
    e("phone", "s3", "stroke.hide", { v: 1, page: "p1", ids: ["phone-1"] }),
    e("ipad", "s4", "stroke.add", { v: 1, page: "p1", stroke: stroke("ipad-2") }),
  ];
  expect(foldStrokes(list, "p1", outlineStroke).strokes.map((s) => s.id)).toEqual(["ipad-1", "ipad-2"]);
  expect(foldStrokes(list.slice(0, 2), "p1", outlineStroke).strokes.map((s) => s.id)).toEqual(["ipad-1", "phone-1"]);
  expect(foldPagesOf(list)[0]!.conflict).toBeUndefined();
});
