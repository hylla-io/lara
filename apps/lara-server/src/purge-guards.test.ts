/**
 * The guards between a kept-ink setting and the removal of ink for good (canvas.ts sweepInk, changelog.ts compactPurged):
 * nothing goes in the first minutes after a start, a choice that keeps less waits a day from when the Mac first saw it, a
 * device clock that is behind never ages ink, a page in the trash and a picture the Mac does not hold keep their ink,
 * and a compaction keeps the log as it was for 30 days, and waits while that copy is young.
 */
import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import type { Entry, Json } from "lara-delat";
import { createCanvasStore, PURGE_AFTER_START_MS, SETTING_HOLD_MS } from "./canvas.ts";
import { BACKUP_KEEP_MS, BACKUP_PREFIX, openChangeLog } from "./changelog.ts";
import { createPageStore } from "./pages.ts";
import { createStrokeStore } from "./store.ts";
import { DAY_MS } from "./storage.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const MB = 1_000_000;
const H = "a".repeat(64);
const stroke = (id: string): string =>
  encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] });

async function setup(o: { guard?: { afterStartMs?: number; holdMs?: number }; blobHeld?: (k: string) => boolean; start?: number } = {}) {
  const files = memoryLogFiles();
  const clock = { t: o.start ?? 1_000_000_000_000 };
  const now = () => clock.t;
  const log = await openChangeLog({ dir: "/data", files, backup: { now } });
  const newId = counterIds();
  const make = () => createCanvasStore({ log, now, newId, inkBytes: () => 10 * MB, ...(o.guard ? { guard: o.guard } : {}), ...(o.blobHeld ? { blobHeld: o.blobHeld } : {}) });
  const canvas = make();
  const strokes = createStrokeStore({ log, now, newId });
  const section = async (page: string, id: string, n = 1): Promise<string[]> => {
    const ids = Array.from({ length: n }, (_, i) => id + "-" + i);
    for (const s of ids) await strokes.add(page, stroke(s));
    await canvas.setRegion(page, { id, rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ids });
    await canvas.setState(page, id, { state: "converted", result: { kind: "text", text: id }, by: "reader" });
    return ids;
  };
  return { files, log, clock, canvas, strokes, section, make, newId };
}
const purged = async (log: Awaited<ReturnType<typeof setup>>["log"]) => (await log.select((r) => r.kind === "stroke.purge")).map((e) => (e.entry.payload as { region: string }).region);

test("no kept ink goes in the first ten minutes after the server starts, however long it is past due", async () => {
  const s = await setup({ guard: { holdMs: 0 } });
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  await s.section("p1", "a");
  s.clock.t += 400 * DAY_MS;
  // A store made now is a server just started, with a clock that may have jumped.
  const fresh = s.make();
  expect(await fresh.sweepInk()).toBe(0);
  await fresh.get("p1");
  expect(await purged(s.log)).toEqual([]);
  s.clock.t += PURGE_AFTER_START_MS - 1;
  expect(await fresh.sweepInk()).toBe(0);
  s.clock.t += 1;
  expect(await fresh.sweepInk()).toBe(1);
});

test("a choice that keeps less waits a day from when the Mac first saw it; the looser one rules until then", async () => {
  const s = await setup({ guard: { afterStartMs: 0 } });
  await s.section("p1", "a", 3);
  await s.section("p1", "b", 3);
  s.clock.t += 2 * DAY_MS;
  // Kept 30 days (the default) and at most 200 MB: nothing is due.
  await s.canvas.patchSettings({ ink: { original: "1d", cap: 50 } });
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.canvas.keptInk()).sections).toBe(2);
  // What it would remove is said before it is chosen, by the rules as they would be.
  expect(await s.canvas.purgePreview({ original: "1d" })).toEqual({ sections: 2, bytes: 60 * MB });
  expect(await s.canvas.purgePreview({ original: "90d", cap: 50 })).toEqual({ sections: 1, bytes: 30 * MB });
  s.clock.t += SETTING_HOLD_MS - 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  // Changed back within the day: nothing went.
  await s.canvas.patchSettings({ ink: { original: "30d", cap: 200 } });
  s.clock.t += 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  // Lowered again: a day after this one was seen, it rules.
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  s.clock.t += SETTING_HOLD_MS;
  expect(await s.canvas.sweepInk()).toBe(2);
});

test("after a start, every setting counts as first seen at the start: a lowered one waits a day again", async () => {
  const s = await setup({ guard: { afterStartMs: 0 } });
  await s.section("p1", "a");
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  s.clock.t += 5 * DAY_MS;
  const fresh = s.make();
  expect(await fresh.sweepInk()).toBe(0);
  s.clock.t += SETTING_HOLD_MS;
  expect(await fresh.sweepInk()).toBe(1);
});

test("a device clock that is behind does not age ink: the converted time counts from no earlier than the Mac's own last write", async () => {
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 } });
  await s.canvas.patchSettings({ ink: { original: "7d" } });
  await s.strokes.add("p1", stroke("x"));
  await s.canvas.setRegion("p1", { id: "r", rect: { x: 0, y: 0, w: 5, h: 5 }, strokeIds: ["x"] });
  // The phone converts with its clock a year behind.
  const phone: Entry = { id: "99999999-0000-4000-8000-0000000000c1", device: "phone", seq: 1, time: s.clock.t - 365 * DAY_MS, kind: "canvas.region.state", payload: { v: 1, page: "p1", region: "r", state: "converted", result: { kind: "text", text: "x" } } as Json };
  await s.log.append([phone]);
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += 7 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
});

test("a page in the trash keeps its kept ink, and a picture keeps its ink until the Mac holds the picture", async () => {
  let held = false;
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 }, blobHeld: () => held });
  const pages = createPageStore({ log: s.log, now: () => s.clock.t, newId: s.newId });
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  const p = await pages.create({ title: "Gone" });
  await s.section(p.id, "t");
  await s.strokes.add("p2", stroke("pic-0"));
  await s.canvas.setRegion("p2", { id: "pic", rect: { x: 0, y: 0, w: 5, h: 5 }, strokeIds: ["pic-0"] });
  await s.canvas.setState("p2", "pic", { state: "converting", want: "image", image: { blob: H, width: 4, height: 2 } });
  await s.canvas.setState("p2", "pic", { state: "converted", result: { kind: "image" }, by: "person" });
  expect(await pages.remove(p.id)).toBe(true);
  s.clock.t += 3 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  held = true;
  s.clock.t += 1;
  await s.strokes.add("p3", stroke("nudge"));
  expect(await s.canvas.sweepInk()).toBe(1);
  expect(await purged(s.log)).toEqual(["pic"]);
  expect(await pages.restore(p.id)).toBe(true);
  // Restored past its kept time: the restore gives it the full day again, then it goes.
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
});

test("a page restored late gives its kept ink the full time again: restored on day 45, nothing goes until day 75", async () => {
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 } });
  const pages = createPageStore({ log: s.log, now: () => s.clock.t, newId: s.newId });
  const day0 = s.clock.t;
  const p = await pages.create({ title: "Late" });
  await s.section(p.id, "kept");
  s.clock.t = day0 + 1 * DAY_MS;
  expect(await pages.remove(p.id)).toBe(true);
  // In the trash past the kept time (30 days, the default): its ink waits.
  s.clock.t = day0 + 45 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  expect(await pages.restore(p.id)).toBe(true);
  // Restored on day 45: not purged at the next sweep, nor on any day before 75.
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.canvas.keptInk()).next).toEqual({ at: day0 + 75 * DAY_MS, page: p.id, region: "kept" });
  s.clock.t = day0 + 75 * DAY_MS - 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t = day0 + 75 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
  expect(await purged(s.log)).toEqual(["kept"]);
});

test("a convert again restarts the kept time of a section's ink", async () => {
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 } });
  const day0 = s.clock.t;
  await s.section("p1", "a");
  s.clock.t = day0 + 20 * DAY_MS;
  await s.canvas.setState("p1", "a", { state: "converted", result: { kind: "text", text: "again" }, by: "reader" });
  s.clock.t = day0 + 49 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t = day0 + 50 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
});

test("a compaction keeps the log as it was for 30 days, one copy at most, and waits while that copy is young", async () => {
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 } });
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  await s.section("p1", "a", 3);
  s.clock.t += 2 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
  const path = "/data/log/changes.jsonl";
  const before = s.files.data.get(path)!;
  const first = await s.log.compactPurged();
  expect(first.stubbed).toBe(3);
  const copy = "/data/log/" + BACKUP_PREFIX + s.clock.t;
  expect(s.files.data.get(copy)).toEqual(before);
  expect(s.files.data.get(path)!.length).toBeLessThan(before.length);
  // More ink goes; the next compaction waits for the copy to be 30 days old.
  await s.section("p1", "b", 3);
  s.clock.t += 2 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
  const waited = await s.log.compactPurged();
  expect(waited).toMatchObject({ stubbed: 0, waitUntil: s.clock.t - 2 * DAY_MS + BACKUP_KEEP_MS });
  expect(s.log.reclaimable()).toBeGreaterThan(0);
  s.clock.t += BACKUP_KEEP_MS;
  const second = await s.log.compactPurged();
  expect(second.stubbed).toBe(3);
  // The first copy goes by the daily tidy alone, at the sweep after the one that finds it old.
  const copies = () => [...s.files.data.keys()].filter((k) => k.includes(BACKUP_PREFIX));
  const newest = "/data/log/" + BACKUP_PREFIX + s.clock.t;
  expect(copies()).toHaveLength(2);
  expect(await s.log.tidyCopies()).toBe(0);
  s.clock.t += DAY_MS;
  expect(await s.log.tidyCopies()).toBe(1);
  expect(copies()).toEqual([newest]);
});

test("a compaction whose rename fails leaves the log, and no copy of it, as it was", async () => {
  const s = await setup({ guard: { afterStartMs: 0, holdMs: 0 } });
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  await s.section("p1", "a", 2);
  s.clock.t += 2 * DAY_MS;
  await s.canvas.sweepInk();
  const before = s.files.data.get("/data/log/changes.jsonl")!.slice();
  const rename = s.files.rename;
  s.files.rename = async () => {
    throw new Error("the disk is gone");
  };
  await expect(s.log.compactPurged()).rejects.toThrow("the disk is gone");
  s.files.rename = rename!;
  expect(s.files.data.get("/data/log/changes.jsonl")).toEqual(before);
  expect([...s.files.data.keys()].filter((k) => k.includes(BACKUP_PREFIX) || k.endsWith(".compact"))).toEqual([]);
  expect((await s.log.compactPurged()).stubbed).toBe(2);
});

test('"Do not keep it" (0d) waits a day from when the Mac first saw it, like every choice that keeps less; then converted ink goes at the next sweep', async () => {
  const s = await setup({ guard: { afterStartMs: 0 } });
  await s.section("p1", "a");
  await s.canvas.patchSettings({ ink: { original: "0d" } });
  // Asked first on Settings, by the Mac's preview: one section would go.
  expect(await s.canvas.purgePreview({ original: "0d" })).toEqual({ sections: 1, bytes: 10 * MB });
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += SETTING_HOLD_MS - 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += 1;
  expect(await s.canvas.sweepInk()).toBe(1);
  // From then on, a section converted now loses its original ink at the next sweep.
  await s.section("p1", "b");
  expect(await s.canvas.sweepInk()).toBe(1);
  expect(await purged(s.log)).toEqual(["a", "b"]);
});
