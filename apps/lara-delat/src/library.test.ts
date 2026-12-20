import { expect, test } from "bun:test";
import { ContractError, type Entry, foldCanvas, foldStrokes, type Json, type LoggedEntry, outlineStroke, readChange } from "./index.ts";
import { checkLibraryPayload, duplicatePlan, foldLibrary, isLibraryKind, libraryReply, MAX_THUMB_BYTES } from "./library.ts";

const SHA = "a".repeat(64);
const SHB = "b".repeat(64);
const e = (device: string, seq: number, kind: string, payload: unknown, time = 1000 + seq, id = device + seq): LoggedEntry => ({
  at: seq,
  entry: { id, device, seq, time, kind, payload: payload as Json } as Entry,
});
const thumb = (of: string, blob = SHA) => ({ v: 1, of, blob, bytes: 1200, width: 480, height: 360, paper: "auto", strokes: 3 });

test("library kinds are checked: a page as of, a small PNG, a paper", () => {
  expect(isLibraryKind("library.thumb")).toBe(true);
  expect(isLibraryKind("library.pin")).toBe(true);
  expect(isLibraryKind("page.create")).toBe(false);
  expect(() => checkLibraryPayload("library.thumb", thumb("p1"))).not.toThrow();
  expect(() => checkLibraryPayload("library.thumb", { ...thumb("p1"), paper: "#26282e" })).not.toThrow();
  const bad: [string, unknown, RegExp][] = [
    ["library.thumb", { ...thumb("p1"), of: "P 1" }, /page id/],
    ["library.thumb", { ...thumb("p1"), blob: "x" }, /sha256/],
    ["library.thumb", { ...thumb("p1"), bytes: MAX_THUMB_BYTES + 1 }, /bytes/],
    ["library.thumb", { ...thumb("p1"), width: 0 }, /width/],
    ["library.thumb", { ...thumb("p1"), paper: "red" }, /paper/],
    ["library.thumb", { ...thumb("p1"), page: "p1" }, /./],
    ["library.thumb", { ...thumb("p1"), strokes: -1 }, /strokes/],
    ["library.pin", { v: 1, of: "p1", pinned: "yes" }, /pinned/],
    ["library.pin", { v: 2, of: "p1", pinned: true }, /v must be 1/],
    ["page.create", { v: 1, page: "p1", title: "x" }, /not a library kind/],
  ];
  for (const [kind, payload, why] of bad) expect(() => checkLibraryPayload(kind, payload)).toThrow(why);
  expect(() => checkLibraryPayload("library.pin", {})).toThrow(ContractError);
});

test("the fold keeps the latest preview and pin of each page, whatever the order the entries came in", () => {
  const log = [
    e("ipad", 1, "library.thumb", thumb("p1", SHA), 10),
    e("mac", 1, "library.thumb", thumb("p1", SHB), 20),
    e("ipad", 2, "library.pin", { v: 1, of: "p1", pinned: true }, 30),
    e("ipad", 3, "library.pin", { v: 1, of: "p2", pinned: true }, 40),
    e("mac", 2, "library.pin", { v: 1, of: "p1", pinned: false }, 35),
    e("ipad", 4, "library.thumb", { v: 1, of: "p3" }, 50),
    e("ipad", 5, "page.create", { v: 1, page: "p4", title: "x" }, 60),
  ];
  for (const order of [log, [...log].reverse()]) {
    const v = foldLibrary(order);
    expect(v.thumbs.get("p1")?.blob).toBe(SHB);
    expect(v.thumbs.has("p3")).toBe(false);
    expect(v.pins).toEqual(["p2"]);
  }
  const later = foldLibrary([...log, e("ipad", 6, "library.pin", { v: 1, of: "p1", pinned: true }, 70)]);
  expect(later.pins).toEqual(["p1", "p2"]);
  expect(libraryReply(later)).toEqual({ v: 1, thumbs: { p1: { page: "p1", blob: SHB, bytes: 1200, width: 480, height: 360, paper: "auto", strokes: 3, time: 20 } }, pins: ["p1", "p2"] });
});

test("a tie in time goes by device, then seq, so every device agrees", () => {
  const a = e("a", 1, "library.thumb", thumb("p1", SHA), 5);
  const b = e("b", 1, "library.thumb", thumb("p1", SHB), 5);
  expect(foldLibrary([a, b]).thumbs.get("p1")?.blob).toBe(SHB);
  expect(foldLibrary([b, a]).thumbs.get("p1")?.blob).toBe(SHB);
});

test("duplicatePlan copies the visible strokes, the sections with their results and the view, with new ids", () => {
  const stroke = (id: string): Json => ({ v: 1, id, samples: [] });
  const result = { kind: "text", text: "x squared" };
  const log = [
    e("mac", 1, "page.create", { v: 1, page: "p1", title: "Algebra" }),
    e("ipad", 1, "stroke.add", { v: 1, page: "p1", stroke: stroke("s1") }),
    e("ipad", 2, "stroke.add", { v: 1, page: "p1", stroke: stroke("s2") }),
    e("ipad", 3, "stroke.add", { v: 1, page: "p1", stroke: stroke("s3") }),
    e("ipad", 4, "stroke.hide", { v: 1, page: "p1", ids: ["s3"] }),
    e("ipad", 5, "canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 100, h: 50 }, strokeIds: ["s1", "s3"], title: "First" } }),
    e("ipad", 6, "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result, by: "person" }),
    e("ipad", 7, "canvas.region.set", { v: 1, page: "p1", region: { id: "r2", rect: { x: 0, y: 80, w: 10, h: 10 }, strokeIds: ["s2"] } }),
    e("ipad", 8, "canvas.view.set", { v: 1, page: "p1", view: { x: 1, y: 2, zoom: 1.5 } }),
    e("ipad", 9, "canvas.portal.set", { v: 1, page: "p1", portal: { id: "po", from: { x: 0, y: 0 }, to: { page: "p2", x: 0, y: 0 }, by: "person" } }),
    e("ipad", 10, "stroke.add", { v: 1, page: "p2", stroke: stroke("other") }),
  ];
  let n = 0;
  const plan = duplicatePlan(log, "p1", "copy1", "Algebra copy", () => "n" + ++n);
  expect(plan.map((p) => p.kind)).toEqual(["page.create", "stroke.add", "stroke.add", "canvas.region.set", "canvas.region.state", "canvas.region.set", "canvas.view.set"]);
  for (const p of plan) expect(() => readChange(p.kind as never, p.payload)).not.toThrow();
  const copied = plan.map((p, i) => e("ipad", 100 + i, p.kind, p.payload));
  const strokes = foldStrokes(copied, "copy1", outlineStroke).strokes.map((s) => s.id);
  expect(strokes).toEqual(["n1", "n2"]);
  const canvas = foldCanvas(copied, "copy1");
  expect(canvas.regions.map((r) => [r.title ?? null, r.strokeIds, r.state, r.result?.kind ?? null])).toEqual([
    ["First", ["n1"], "converted", "text"],
    [null, ["n2"], "ink", null],
  ]);
  expect(canvas.portals).toEqual([]);
  expect(canvas.view).toEqual({ x: 1, y: 2, zoom: 1.5 });
  // The original is untouched by the plan.
  expect(foldStrokes(log, "p1", outlineStroke).strokes.map((s) => s.id)).toEqual(["s1", "s2"]);
  expect(() => duplicatePlan(log, "P!", "x", "t", () => "a")).toThrow(ContractError);
});
