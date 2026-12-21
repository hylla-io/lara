/**
 * Erased ink (what undo or the eraser hid, and no redo brought back) goes by the same rules as kept original ink
 * (Settings › Storage): its time counts from when it was hid, it counts toward "Keep at most", it is kept at least a day
 * whatever the setting, and the sweep's guards hold for it (ten minutes after a start, a setting that keeps less waits a
 * day). A redo within the time works; a redo of ink already removed is answered "purged", never an error.
 */
import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { ERASED_MIN_MS } from "lara-delat";
import { createCanvasStore, PURGE_AFTER_START_MS, SETTING_HOLD_MS } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { DAY_MS } from "./storage.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const MB = 1_000_000;
const stroke = (id: string) => JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] })) as unknown;

async function setup(o: { guard?: { afterStartMs?: number; holdMs?: number } } = {}) {
  const clock = { t: 1_000_000_000_000 };
  const now = () => clock.t;
  const log = guardRemovedPages(await openChangeLog({ dir: "/data", files: memoryLogFiles(), backup: false }));
  const newId = counterIds();
  const make = () => createCanvasStore({ log, now, newId, inkBytes: () => 10 * MB, guard: o.guard ?? { afterStartMs: 0, holdMs: 0 } });
  const canvas = make();
  const strokes = createStrokeStore({ log, now, newId });
  const pages = createPageStore({ log, now, newId });
  const ops = (page: string, list: unknown[]) => strokes.applyOps(page, list, { inkStored: true });
  const write = async (page: string, ...ids: string[]) => ops(page, ids.map((id) => ({ op: "add", stroke: stroke(id) })));
  const purges = async () => (await log.select((r) => r.kind === "stroke.purge")).map((e) => e.entry.payload as { ids: string[]; region?: string; why?: string });
  return { clock, log, canvas, strokes, pages, ops, write, purges, make };
}

test("erased ink goes after the kept time, counted from when it was erased; a redo within it brings it back; a redo after is answered purged", async () => {
  const s = await setup();
  await s.write("p1", "a", "b");
  // Undo of "a" (a hide), as the page sends it.
  expect(await s.ops("p1", [{ op: "hide", id: "a" }])).toEqual([{ id: "a", ok: true }]);
  s.clock.t += 29 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.pages.erased("p1")).flatMap((g) => g.ids)).toEqual(["a"]);
  // Redo, then erased again on day 29: its time starts again.
  expect(await s.ops("p1", [{ op: "show", id: "a" }])).toEqual([{ id: "a", ok: true }]);
  expect((await s.strokes.changes("p1", null)).strokes.map((x) => x.id)).toEqual(["a", "b"]);
  await s.ops("p1", [{ op: "hide", id: "a" }]);
  s.clock.t += 29 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.canvas.keptInk()).erasedStrokes).toBe(1);
  expect((await s.canvas.keptInk()).erasedBytes).toBe(10 * MB);
  s.clock.t += DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
  expect(await s.purges()).toEqual([expect.objectContaining({ ids: ["a"], days: 30 })]);
  expect((await s.purges())[0]!.region).toBeUndefined();
  // Gone: not offered under Erased ink, and a redo now is answered purged (nothing written, nothing broken).
  expect(await s.pages.erased("p1")).toEqual([]);
  const before = s.log.head();
  expect(await s.ops("p1", [{ op: "show", id: "a" }, { op: "hide", id: "b" }])).toEqual([
    { id: "a", ok: false, error: "purged", message: expect.stringContaining("removed for good") },
    { id: "b", ok: true },
  ]);
  expect(s.log.head()).toBe(before + 1);
  expect((await s.strokes.changes("p1", null)).strokes.map((x) => x.id)).toEqual([]);
  expect((await s.canvas.keptInk()).erasedStrokes).toBe(1);
});

test("erased ink counts toward Keep at most with kept original ink, the oldest going first, never ink erased within the last day", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "forever", cap: 50 } });
  await s.write("p1", "e1", "e2", "e3", "e4", "e5", "e6", "e7");
  for (const id of ["e1", "e2", "e3", "e4", "e5", "e6"]) {
    await s.ops("p1", [{ op: "hide", id }]);
    s.clock.t += 60_000;
  }
  // 60 MB of erased ink, over 50 MB, but all of it erased within the day: none goes.
  expect(await s.canvas.sweepInk()).toBe(0);
  expect(await s.canvas.purgePreview({ cap: 50 })).toEqual({ sections: 0, bytes: 0 });
  s.clock.t += ERASED_MIN_MS;
  await s.ops("p1", [{ op: "hide", id: "e7" }]);
  // Past the day: the oldest goes until the rest is within the cap; the one erased just now stays whatever the cap.
  expect(await s.canvas.purgePreview({ cap: 50 })).toEqual({ sections: 0, bytes: 20 * MB, erased: 2 });
  expect(await s.canvas.sweepInk()).toBe(2);
  expect((await s.purges()).map((p) => [p.ids, p.why])).toEqual([[["e1"], "size"], [["e2"], "size"]]);
  expect((await s.canvas.keptInk()).keptBytes).toBe(50 * MB);
});

test("Do not keep it still keeps erased ink a day; a page in the trash keeps its erased ink; no erased ink goes in the first minutes after a start", async () => {
  const s = await setup({ guard: { holdMs: 0 } });
  await s.canvas.patchSettings({ ink: { original: "0d" } });
  await s.write("p1", "a");
  await s.write("p2", "b");
  await s.ops("p1", [{ op: "hide", id: "a" }]);
  await s.ops("p2", [{ op: "hide", id: "b" }]);
  s.clock.t += PURGE_AFTER_START_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  // p2 is in the trash: it waits, as its kept ink would.
  await s.log.appendLocal((turn) => [{ id: "00000000-0000-4000-8000-0000000000ff", device: "mac-page", seq: turn.nextSeq("mac-page"), time: s.clock.t, kind: "page.remove", payload: { v: 1, page: "p2" } }]);
  s.clock.t += ERASED_MIN_MS;
  // A store just made is a server just started: nothing for ten minutes.
  const fresh = s.make();
  expect(await fresh.sweepInk()).toBe(0);
  s.clock.t += PURGE_AFTER_START_MS;
  expect(await fresh.sweepInk()).toBe(1);
  expect((await s.purges()).map((p) => p.ids)).toEqual([["a"]]);
});

test("a choice that keeps less waits a day for erased ink too, and what it would remove is said first", async () => {
  const s = await setup({ guard: { afterStartMs: 0 } });
  await s.write("p1", "a");
  await s.ops("p1", [{ op: "hide", id: "a" }]);
  s.clock.t += 5 * DAY_MS;
  // Kept 30 days by default: nothing goes. Asked about 1 day, the Mac says what would go.
  expect(await s.canvas.purgePreview({ original: "1d" })).toEqual({ sections: 0, bytes: 10 * MB, erased: 1 });
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += SETTING_HOLD_MS - 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += 1;
  expect(await s.canvas.sweepInk()).toBe(1);
});
