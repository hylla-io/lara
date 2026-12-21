import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { createCanvasStore } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { createStrokeStore } from "./store.ts";
import { COMPACT_AT_BYTES, DAY_MS, startDailySweep, storageReport, type SweepTimer } from "./storage.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const MB = 1_000_000;
const stroke = (id: string): string =>
  encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] });

/** Each stroke stands for 10 MB of ink, so a few sections pass the smallest cap. */
async function setup() {
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const clock = { t: 1_000 };
  const now = () => clock.t;
  const newId = counterIds();
  const canvas = createCanvasStore({ log, now, newId, inkBytes: () => 10 * MB });
  const strokes = createStrokeStore({ log, now, newId });
  /** A converted section of n strokes on a page, at the clock's time. */
  const section = async (page: string, id: string, n: number, extra: { keepInk?: boolean; show?: "ink" } = {}): Promise<string[]> => {
    const ids = Array.from({ length: n }, (_, i) => id + "-" + i);
    for (const s of ids) await strokes.add(page, stroke(s));
    await canvas.setRegion(page, { id, rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ids, ...extra });
    await canvas.setState(page, id, { state: "converted", result: { kind: "text", text: id }, by: "reader" });
    return ids;
  };
  return { log, clock, canvas, strokes, section };
}

const purges = (log: Awaited<ReturnType<typeof setup>>["log"]) => log.select((r) => r.kind === "stroke.purge");

test("over Keep at most the oldest kept ink goes first, on every page, until the rest fits; pinned ink stays and counts", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "forever", cap: 50 } });
  await s.section("p1", "old", 2); // 20 MB, the oldest
  s.clock.t += DAY_MS;
  await s.section("p2", "pinned", 2, { keepInk: true }); // 20 MB, never goes
  s.clock.t += DAY_MS;
  await s.section("p1", "mid", 2); // 20 MB
  s.clock.t += DAY_MS;
  await s.section("p2", "new", 1); // 10 MB
  s.clock.t += DAY_MS;
  await s.section("p3", "shown", 3, { show: "ink" }); // shown as ink: not kept out of sight, not counted
  // 70 MB kept against 50: opening any page removes the oldest unpinned, "old", and that is enough.
  // What is kept is said as it will be once the due ink goes: 50 MB, with nothing written until the Mac sweeps.
  expect((await s.canvas.keptInk()).keptBytes).toBe(50 * MB);
  expect(await purges(s.log)).toEqual([]);
  await s.canvas.get("p3");
  const first = await purges(s.log);
  expect(first.map((e) => e.entry.payload)).toEqual([{ v: 1, page: "p1", ids: ["old-0", "old-1"], region: "old", days: 4, why: "size", meta: expect.anything() }]);
  const k = await s.canvas.keptInk();
  expect(k).toMatchObject({ keptBytes: 50 * MB, pinnedBytes: 20 * MB, sections: 3, cap: 50, original: "forever", next: null });
  expect((await s.canvas.get("p1")).regions.find((r) => r.id === "old")?.inkRemoved).toEqual({ days: 4, why: "size" });
  expect((await s.strokes.list("p1")).strokes.map((x) => x.id)).toEqual(["mid-0", "mid-1"]);
  // A lower cap: the oldest unpinned go, the pinned never; the plan is the same at every open, written once.
  await s.canvas.patchSettings({ ink: { cap: 50 } });
  await s.section("p4", "more", 1);
  expect(await s.canvas.sweepInk()).toBe(1);
  expect((await purges(s.log)).map((e) => (e.entry.payload as { region: string }).region)).toEqual(["old", "mid"]);
  expect(await s.canvas.sweepInk()).toBe(0);
});

test("the time rule and the cap together, with the longer kept times; the next to go is said", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "90d", cap: 200 } });
  await s.section("p1", "a", 1);
  s.clock.t += 10 * DAY_MS;
  await s.section("p1", "b", 1);
  const k = await s.canvas.keptInk();
  expect(k.next).toEqual({ at: 1_000 + 90 * DAY_MS, page: "p1", region: "a" });
  s.clock.t = 1_000 + 90 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
  expect((await s.canvas.keptInk()).next).toEqual({ at: 1_000 + 100 * DAY_MS, page: "p1", region: "b" });
  await s.canvas.patchSettings({ ink: { original: "1y" } });
  s.clock.t = 1_000 + 10 * DAY_MS + 365 * DAY_MS - 1;
  expect(await s.canvas.sweepInk()).toBe(0);
  s.clock.t += 1;
  expect(await s.canvas.sweepInk()).toBe(1);
  expect((await purges(s.log)).map((e) => (e.entry.payload as { days: number }).days)).toEqual([90, 365]);
});

test("a page's load leaves out the ink its converted sections keep out of sight, counted; Show my ink fetches it", async () => {
  const s = await setup();
  await s.strokes.add("p1", stroke("loose"));
  const ids = await s.section("p1", "r1", 3);
  await s.section("p1", "r2", 2, { show: "ink" });
  const held = await s.canvas.heldInk("p1");
  expect([...held]).toEqual(ids.map((id) => [id, "r1"]));
  const c = await s.strokes.changes("p1", null, held);
  expect(c.strokes.map((x) => x.id)).toEqual(["loose", "r2-0", "r2-1"]);
  expect(c.held).toEqual([{ region: "r1", count: 3, bytes: expect.any(Number) }]);
  expect(c.held![0]!.bytes).toBe(s.log.rows().filter((r) => r.kind === "stroke.add" && ids.some((id) => r.targets.includes("stroke:p1/" + id))).reduce((n, r) => n + r.bytes, 0));
  // Without held, the load is as it always was.
  expect((await s.strokes.changes("p1", null)).strokes.map((x) => x.id)).toEqual(["loose", ...ids, "r2-0", "r2-1"]);
  expect((await s.strokes.changes("p1", null)).held).toBeUndefined();
  // The section's ink, fetched on its own; an erased stroke of it is not.
  await s.strokes.hide("p1", JSON.stringify({ ids: [ids[1]] }));
  expect((await s.strokes.some("p1", new Set(ids))).map((x) => x.id)).toEqual([ids[0]!, ids[2]!]);
  expect((await s.strokes.changes("p1", null, await s.canvas.heldInk("p1"))).held).toEqual([{ region: "r1", count: 2, bytes: expect.any(Number) }]);
});

class FakeTimer implements SweepTimer {
  waiting: { run: () => void; ms: number } | null = null;
  set(run: () => void, ms: number): unknown {
    this.waiting = { run, ms };
    return this.waiting;
  }
  clear(h: unknown): void {
    if (this.waiting === h) this.waiting = null;
  }
  /** Runs what waits and lets its promise chain settle. */
  async fire(): Promise<void> {
    const w = this.waiting!;
    this.waiting = null;
    w.run();
    for (let i = 0; i < 10; i++) await Promise.resolve();
  }
}

test("the daily sweep: just past the guarded first ten minutes after the start, then each day; compaction only when the removed ink is worth it; stop ends it", async () => {
  const timer = new FakeTimer();
  const said: string[] = [];
  let swept = 0;
  let reclaim = 0;
  let compacted = 0;
  const daily = startDailySweep({
    sweep: async () => (swept += 1, 2),
    compact: { reclaimable: () => reclaim, run: async () => (compacted += 1, { before: 9 * MB, after: 4 * MB }) },
    timer,
    log: (l) => said.push(l),
  });
  expect(timer.waiting?.ms).toBe(11 * 60_000);
  await timer.fire();
  expect([swept, compacted]).toEqual([1, 0]);
  expect(timer.waiting?.ms).toBe(DAY_MS);
  reclaim = COMPACT_AT_BYTES;
  await timer.fire();
  expect([swept, compacted]).toEqual([2, 1]);
  expect(said).toContain("lara-server: the change log gave back 5000000 bytes of removed ink");
  // A sweep that fails is said, and the next day tries again.
  const failing = startDailySweep({ sweep: async () => Promise.reject(new Error("disk")), timer: new FakeTimer(), log: (l) => said.push(l) });
  await failing.runNow();
  expect(said.at(-1)).toBe("lara-server: the daily sweep of kept ink failed: disk");
  failing.stop();
  daily.stop();
  expect(timer.waiting).toBeNull();
});

test("Settings › Storage: kept ink against the cap, the next to go by name, and what each other thing takes", async () => {
  const r = await storageReport({
    keptInk: async () => ({ keptBytes: 12 * MB, pinnedBytes: 2 * MB, sections: 3, erasedBytes: MB, erasedStrokes: 40, cap: 200, original: "30d", next: { at: 5, page: "alg" } }),
    notes: () => ({ bytes: 48 * MB, pages: 4 }),
    pictures: async () => 3 * MB,
    previews: async () => MB,
    explainers: async () => ({ bytes: 2 * MB, count: 5 }),
    titleOf: async (p) => (p === "alg" ? "Algebra" : null),
  });
  expect(r).toEqual({
    v: 1,
    keptInk: { bytes: 12 * MB, pinnedBytes: 2 * MB, sections: 3, erasedBytes: MB, erasedStrokes: 40, cap: 200, original: "30d", next: { at: 5, page: "alg", title: "Algebra" } },
    notes: { bytes: 48 * MB, pages: 4 },
    pictures: { bytes: 3 * MB },
    previews: { bytes: MB },
    explainers: { bytes: 2 * MB, count: 5 },
    backup: null,
  });
  // The kept copy of the log, and what a choice would remove, when asked.
  const more = await storageReport({
    keptInk: async () => ({ keptBytes: 0, pinnedBytes: 0, sections: 0, erasedBytes: 0, erasedStrokes: 0, cap: 200, original: "30d", next: null }),
    notes: () => ({ bytes: 0, pages: 0 }),
    pictures: async () => 0,
    previews: async () => 0,
    explainers: async () => ({ bytes: 0, count: 0 }),
    titleOf: async () => null,
    backup: async () => ({ bytes: 7 * MB, until: 99 }),
    preview: async () => ({ sections: 12, bytes: 30 * MB }),
  });
  expect(more).toMatchObject({ backup: { bytes: 7 * MB, until: 99 }, preview: { sections: 12, bytes: 30 * MB } });
});
