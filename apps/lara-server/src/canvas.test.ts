import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { CanvasInputError, CanvasRemovedError, createCanvasStore, foldCanvas, foldSettings } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const H = "b".repeat(64);
const shape = (id: string, title?: string) => ({ id, rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["s1"], ...(title ? { title } : {}) });
const stroke = (id: string): string =>
  encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] });

async function setup() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  let clock = 1000;
  const now = () => clock++;
  const newId = counterIds();
  return { log, canvas: createCanvasStore({ log, now, newId }), strokes: createStrokeStore({ log, now, newId }) };
}

test("a region is made in state ink; a shape change leaves its state; each write is one entry", async () => {
  const s = await setup();
  const made = await s.canvas.setRegion("p1", shape("r1"));
  expect(made).toMatchObject({ id: "r1", page: "p1", state: "ink", strokeIds: ["s1"], rect: { x: 0, y: 0, w: 50, h: 20 } });
  await s.canvas.setState("p1", "r1", { state: "converting", want: "text", image: { blob: H, width: 4, height: 2 } });
  const moved = await s.canvas.setRegion("p1", { ...shape("r1", "Newton"), lasso: [[0, 0], [5, 0], [0, 5]] });
  expect(moved).toMatchObject({ state: "converting", title: "Newton", image: { blob: H }, lasso: [[0, 0], [5, 0], [0, 5]] });
  expect(moved.changed).toBeGreaterThan(moved.created);
  expect(s.log.rows().map((r) => r.kind)).toEqual(["canvas.region.set", "canvas.region.state", "canvas.region.set"]);
});

test("states: converting keeps the last result, converted replaces it, failed sets the error, ink clears", async () => {
  const s = await setup();
  await s.canvas.setRegion("p1", shape("r1"));
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "F = ma" }, by: "reader" });
  const again = await s.canvas.setState("p1", "r1", { state: "converting", want: "latex", image: { blob: H, width: 1, height: 1 } });
  expect(again).toMatchObject({ state: "converting", result: { kind: "text", text: "F = ma" } });
  const failed = await s.canvas.setState("p1", "r1", { state: "failed", error: "the reader could not read this; convert again" });
  expect(failed).toMatchObject({ state: "failed", error: "the reader could not read this; convert again", result: { text: "F = ma" } });
  const done = await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "latex", latex: "F = ma" } });
  expect(done?.error).toBeUndefined();
  expect(done?.result).toEqual({ kind: "latex", latex: "F = ma" });
  const reset = await s.canvas.setState("p1", "r1", { state: "ink" });
  expect([reset?.result, reset?.image]).toEqual([undefined, undefined]);
  expect(await s.canvas.setState("p1", "nope", { state: "ink" })).toBeNull();
});

test("a state that does not carry what it must is refused, and nothing is written", async () => {
  const s = await setup();
  await s.canvas.setRegion("p1", shape("r1"));
  const before = s.log.head();
  await expect(s.canvas.setState("p1", "r1", { state: "converted" })).rejects.toBeInstanceOf(CanvasInputError);
  await expect(s.canvas.setState("p1", "r1", { state: "failed", error: "x".repeat(501) })).rejects.toBeInstanceOf(CanvasInputError);
  await expect(s.canvas.setRegion("Bad", shape("r1"))).rejects.toBeInstanceOf(CanvasInputError);
  expect(s.log.head()).toBe(before);
});

test("a removed region or portal id is not used again; a late state for it changes nothing", async () => {
  const s = await setup();
  await s.canvas.setRegion("p1", shape("r1"));
  expect(await s.canvas.removeRegion("p1", "r1")).toBe(true);
  expect(await s.canvas.removeRegion("p1", "r1")).toBe(false);
  await expect(s.canvas.setRegion("p1", shape("r1"))).rejects.toBeInstanceOf(CanvasRemovedError);
  expect(await s.canvas.setState("p1", "r1", { state: "failed", error: "late" })).toBeNull();
  const portal = { id: "q1", from: { x: 0, y: 0 }, to: { page: "p2", x: 5, y: 5 }, by: "person" as const };
  expect(await s.canvas.setPortal("p1", portal)).toMatchObject({ id: "q1", page: "p1", to: { page: "p2" }, by: "person" });
  expect(await s.canvas.setPortal("p1", { ...portal, label: "see the proof", by: "agent" })).toMatchObject({ label: "see the proof", by: "agent" });
  expect(await s.canvas.removePortal("p1", "q1")).toBe(true);
  await expect(s.canvas.setPortal("p1", portal)).rejects.toBeInstanceOf(CanvasRemovedError);
  expect(await s.canvas.get("p1")).toEqual({ page: "p1", regions: [], portals: [] });
});

test("the view is the last one set, per page; pages keep their own canvas", async () => {
  const s = await setup();
  await s.canvas.setView("p1", { x: 1, y: 2, zoom: 1 });
  await s.canvas.setView("p1", { x: -40, y: 8, zoom: 2.5 });
  await s.canvas.setRegion("p2", shape("r1"));
  expect((await s.canvas.get("p1")).view).toEqual({ x: -40, y: 8, zoom: 2.5 });
  expect(await s.canvas.get("p2")).toMatchObject({ regions: [{ id: "r1" }] });
  expect((await s.canvas.get("p2")).view).toBeUndefined();
});

test("settings: defaults, then each patch over the last; an entry that does not read changes nothing", async () => {
  const s = await setup();
  expect(await s.canvas.settings()).toEqual({ ink: { keep: "keep", level: "default" }, chrome: { mode: "zen", corner: "tr" } });
  await s.canvas.patchSettings({ ink: { keep: "drop-after-convert" } });
  expect(await s.canvas.patchSettings({ chrome: { corner: "bl" } })).toEqual({ ink: { keep: "drop-after-convert", level: "default" }, chrome: { mode: "zen", corner: "bl" } });
  const bad = { at: 9, entry: { id: "00000000-0000-4000-8000-000000000099", device: "d", seq: 1, time: 0, kind: "settings.set", payload: { v: 1, patch: { ink: { keep: "forever" } } } } };
  const good = { at: 10, entry: { ...bad.entry, id: "00000000-0000-4000-8000-000000000098", seq: 2, payload: { v: 1, patch: { chrome: { mode: "standard" } } } } };
  expect(foldSettings([bad, good])).toEqual({ ink: { keep: "keep", level: "default" }, chrome: { mode: "standard", corner: "tr" } });
});

test("hideStrokes hides the region's strokes in the same write; converting() and hasBlob() see every page", async () => {
  const s = await setup();
  await s.strokes.add("p1", stroke("s1"));
  await s.canvas.setRegion("p1", shape("r1"));
  await s.canvas.setRegion("p2", shape("r2"));
  await s.canvas.setState("p2", "r2", { state: "converting", want: "auto", image: { blob: H, width: 1, height: 1 } });
  expect((await s.canvas.converting()).map((r) => r.page + "/" + r.id)).toEqual(["p2/r2"]);
  expect(await s.canvas.hasBlob(H)).toBe(true);
  expect(await s.canvas.hasBlob("c".repeat(64))).toBe(false);
  const head = s.log.head();
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "a" } }, { hideStrokes: true });
  expect(s.log.head()).toBe(head + 2);
  expect((await s.strokes.list("p1")).strokes).toEqual([]);
});

test("fold: entries of other pages, unknown kinds and entries that do not read are passed over", () => {
  const e = (at: number, kind: string, payload: unknown) => ({ at, entry: { id: "00000000-0000-4000-8000-00000000000" + at, device: "d", seq: at, time: at, kind, payload: payload as never } });
  const folded = foldCanvas(
    [
      e(1, "canvas.region.set", { v: 1, page: "p1", region: shape("r1") }),
      e(2, "canvas.region.set", { v: 1, page: "p2", region: shape("r9") }),
      e(3, "canvas.region.state", { v: 1, page: "p1", region: "r1", state: "converted" }),
      e(4, "canvas.future", { v: 1, page: "p1" }),
    ],
    "p1",
  );
  expect({ ids: folded.regions.map((r) => r.id), state: folded.regions[0]?.state, skipped: folded.skipped }).toEqual({ ids: ["r1"], state: "ink", skipped: 1 });
});

// ---- the original ink of a converted section, removed after the kept time -----------------------------------

const DAY = 86_400_000;
async function clocked() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const clock = { t: 1_000 };
  const now = () => clock.t;
  const newId = counterIds();
  return { log, clock, canvas: createCanvasStore({ log, now, newId }), strokes: createStrokeStore({ log, now, newId }) };
}

test("the Mac removes a converted section's original ink for good once the kept time has passed, as one purge entry", async () => {
  const s = await clocked();
  await s.strokes.add("p1", stroke("s1"));
  await s.canvas.setRegion("p1", shape("r1"));
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "F = ma" }, by: "reader" });
  s.clock.t = 1_000 + 30 * DAY - 1;
  expect((await s.canvas.get("p1")).regions[0]).not.toHaveProperty("inkRemoved");
  expect((await s.strokes.list("p1")).strokes.map((x) => x.id)).toEqual(["s1"]);
  s.clock.t = 1_000 + 30 * DAY;
  const after = await s.canvas.get("p1");
  expect(after.regions[0]?.inkRemoved).toEqual({ days: 30 });
  expect(s.log.rows().filter((r) => r.kind === "stroke.purge").length).toBe(1);
  expect((await s.strokes.list("p1")).strokes).toEqual([]);
  // A device catching up hears the stroke is gone; a show of it changes nothing.
  expect((await s.strokes.changes("p1", null)).hidden).toEqual(["s1"]);
  await s.strokes.show("p1", JSON.stringify({ ids: ["s1"] }));
  expect((await s.strokes.list("p1")).strokes).toEqual([]);
  expect((await s.strokes.changes("p1", null)).hidden).toEqual(["s1"]);
  // Read again: nothing more is written.
  await s.canvas.get("p1");
  expect(s.log.rows().filter((r) => r.kind === "stroke.purge").length).toBe(1);
});

test("kept ink is never removed: Keep this ink, forever, or the ink shown", async () => {
  const s = await clocked();
  await s.strokes.add("p1", stroke("s1"));
  await s.canvas.setRegion("p1", { ...shape("r1"), keepInk: true });
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "x" }, by: "reader" });
  await s.strokes.add("p1", stroke("s2"));
  await s.canvas.setRegion("p1", { ...shape("r2"), strokeIds: ["s2"], show: "ink" });
  await s.canvas.setState("p1", "r2", { state: "converted", result: { kind: "text", text: "y" }, by: "reader" });
  s.clock.t = 1_000 + 400 * DAY;
  await s.canvas.get("p1");
  expect(s.log.rows().some((r) => r.kind === "stroke.purge")).toBe(false);
  // Forever, for every page: a third section is kept too.
  await s.canvas.patchSettings({ ink: { original: "forever" } });
  await s.strokes.add("p1", stroke("s3"));
  await s.canvas.setRegion("p1", { ...shape("r3"), strokeIds: ["s3"] });
  await s.canvas.setState("p1", "r3", { state: "converted", result: { kind: "text", text: "z" }, by: "reader" });
  s.clock.t += 4_000 * DAY;
  await s.canvas.get("p1");
  expect(s.log.rows().some((r) => r.kind === "stroke.purge")).toBe(false);
});
