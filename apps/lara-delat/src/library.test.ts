import { expect, test } from "bun:test";
import { ContractError, type Entry, foldCanvas, foldStrokes, type Json, type LoggedEntry, outlineStroke, readChange } from "./index.ts";
import { foldSections } from "./index.ts";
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
  expect(plan.map((p) => p.kind)).toEqual(["page.create", "stroke.add", "stroke.add", "canvas.region.set", "canvas.region.state", "canvas.region.set", "canvas.portal.set", "canvas.view.set"]);
  for (const p of plan) expect(() => readChange(p.kind as never, p.payload)).not.toThrow();
  const copied = plan.map((p, i) => e("ipad", 100 + i, p.kind, p.payload));
  const strokes = foldStrokes(copied, "copy1", outlineStroke).strokes.map((s) => s.id);
  expect(strokes).toEqual(["n1", "n2"]);
  const canvas = foldCanvas(copied, "copy1");
  expect(canvas.regions.map((r) => [r.title ?? null, r.strokeIds, r.state, r.result?.kind ?? null])).toEqual([
    ["First", ["n1"], "converted", "text"],
    [null, ["n2"], "ink", null],
  ]);
  expect(canvas.portals.map((p) => [p.from.region ?? null, p.to.page, p.to.region ?? null])).toEqual([[null, "p2", null]]);
  expect(canvas.view).toEqual({ x: 1, y: 2, zoom: 1.5 });
  // The original is untouched by the plan.
  expect(foldStrokes(log, "p1", outlineStroke).strokes.map((s) => s.id)).toEqual(["s1", "s2"]);
  expect(() => duplicatePlan(log, "P!", "x", "t", () => "a")).toThrow(ContractError);
});

const stk = (id: string): Json => ({ v: 1, id, samples: [] });
const run = (log: LoggedEntry[], from = "p1") => {
  let n = 0;
  const plan = duplicatePlan(log, from, "copy1", "T", () => "n" + ++n);
  for (const p of plan) expect(() => readChange(p.kind as never, p.payload)).not.toThrow();
  return { plan, copied: plan.map((p, i) => e("ipad", 500 + i, p.kind, p.payload)) };
};

test("duplicatePlan copies portals with new ids: inside the page they point at the copies, to another page they keep their target", () => {
  const log = [
    e("a", 1, "stroke.add", { v: 1, page: "p1", stroke: stk("s1") }),
    e("a", 2, "canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 0, y: 0, w: 9, h: 9 }, strokeIds: ["s1"], keepInk: true } }),
    e("a", 3, "canvas.region.set", { v: 1, page: "p1", region: { id: "r2", rect: { x: 20, y: 0, w: 9, h: 9 }, strokeIds: [] } }),
    e("a", 4, "canvas.portal.set", { v: 1, page: "p1", portal: { id: "in", from: { x: 1, y: 1, region: "r1" }, to: { page: "p1", x: 25, y: 5, region: "r2" }, by: "person", label: "see" } }),
    e("a", 5, "canvas.portal.set", { v: 1, page: "p1", portal: { id: "out", from: { x: 2, y: 2, region: "r2" }, to: { page: "p2", x: 3, y: 3, region: "q" }, by: "agent" } }),
    e("a", 6, "canvas.portal.set", { v: 1, page: "p1", portal: { id: "gone", from: { x: 2, y: 2 }, to: { page: "p2", x: 3, y: 3 }, by: "person" } }),
    e("a", 7, "canvas.portal.remove", { v: 1, page: "p1", portal: "gone" }),
  ];
  const { copied } = run(log);
  const c = foldCanvas(copied, "copy1");
  const [r1, r2] = c.regions;
  expect(r1!.keepInk).toBe(true);
  expect(r2!.keepInk).toBeUndefined();
  expect(c.portals.length).toBe(2);
  const [a, b] = c.portals;
  expect(a!.id).not.toBe("in");
  expect(a).toMatchObject({ from: { x: 1, y: 1, region: r1!.id }, to: { page: "copy1", x: 25, y: 5, region: r2!.id }, label: "see", by: "person" });
  expect(b).toMatchObject({ from: { x: 2, y: 2, region: r2!.id }, to: { page: "p2", x: 3, y: 3, region: "q" }, by: "agent" });
  // The original keeps its own.
  expect(foldCanvas(log, "p1").portals.map((p) => p.id)).toEqual(["in", "out"]);
});

test("duplicatePlan copies the older sections with new ids and their ink mapped to the copied strokes", () => {
  const show = { as: "typed" };
  const log = [
    e("a", 1, "stroke.add", { v: 1, page: "p1", stroke: stk("s1") }),
    e("a", 2, "stroke.add", { v: 1, page: "p1", stroke: stk("s2") }),
    e("a", 3, "stroke.add", { v: 1, page: "p1", stroke: stk("s3") }),
    e("a", 4, "stroke.hide", { v: 1, page: "p1", ids: ["s3"] }),
    e("a", 5, "section.add", { v: 1, page: "p1", section: "a", order: "V", kind: "ink", ink: { strokeIds: ["s1", "s2"], readingId: "rd" }, show }),
    e("a", 6, "section.add", { v: 1, page: "p1", section: "b", order: "W", kind: "text", text: { blocks: [{ kind: "text", text: "hello" }] }, show }),
    e("a", 7, "section.add", { v: 1, page: "p1", section: "c", order: "X", kind: "explainer", explainer: { style: "learn", blocks: [{ kind: "math", latex: "x^2" }] }, show }),
    e("a", 8, "section.add", { v: 1, page: "p1", section: "d", order: "Y", kind: "ink", ink: { strokeIds: ["s3"] }, show }),
    e("a", 9, "section.add", { v: 1, page: "p1", section: "e", order: "Z", kind: "text", text: { blocks: [] }, show }),
    e("a", 10, "section.remove", { v: 1, page: "p1", section: "e" }),
  ];
  const { copied } = run(log);
  const strokes = foldStrokes(copied, "copy1", outlineStroke).strokes.map((s) => s.id);
  expect(strokes.length).toBe(2);
  const sections = foldSections(copied, "copy1").sections;
  expect(sections.map((s) => [s.kind, s.order])).toEqual([["ink", "V"], ["text", "W"], ["explainer", "X"], ["ink", "Y"]]);
  expect(sections.some((s) => ["a", "b", "c", "d", "e"].includes(s.id))).toBe(false);
  expect(sections[0]!.ink).toEqual({ strokeIds: strokes });
  expect(sections[1]!.text!.blocks[0]!.text).toBe("hello");
  expect(sections[2]!.explainer!.blocks[0]!.latex).toBe("x^2");
  expect(sections[3]!.ink).toEqual({ strokeIds: [] });
  // A page with only an implicit ink section gets no section entries.
  expect(run([e("a", 1, "stroke.add", { v: 1, page: "p1", stroke: stk("s1") })]).plan.map((p) => p.kind)).toEqual(["page.create", "stroke.add"]);
});

test("duplicatePlan keeps the picture and result of a section whose original ink was purged, with no strokes", () => {
  const image = { blob: SHA, width: 40, height: 30 };
  const result = { kind: "image" };
  const log = [
    e("a", 1, "stroke.add", { v: 1, page: "p1", stroke: stk("s1") }),
    e("a", 2, "canvas.region.set", { v: 1, page: "p1", region: { id: "r1", rect: { x: 5, y: 6, w: 40, h: 30 }, strokeIds: ["s1"] } }),
    e("a", 3, "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted", result, image, by: "reader" }),
    e("a", 4, "stroke.purge", { v: 1, page: "p1", ids: ["s1"], region: "r1", days: 30 }),
  ];
  const before = foldCanvas(log, "p1").regions[0]!;
  expect(before.inkRemoved).toEqual({ days: 30 });
  const { copied } = run(log);
  expect(foldStrokes(copied, "copy1", outlineStroke).strokes).toEqual([]);
  const [r] = foldCanvas(copied, "copy1").regions;
  expect(r).toMatchObject({ strokeIds: [], state: "converted", image, result, rect: { x: 5, y: 6, w: 40, h: 30 }, inkRemoved: { days: 30 } });
});
