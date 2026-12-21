/**
 * Ink undone or rubbed out is never removed by the Mac: not by a kept time, not by "Do not keep it", not by a tiny size
 * cap, not by a compaction, on a live page or one in the trash, whatever any device's clock says. Undo, redo, Take back
 * of an agent's turn and a restore all work after any sweep. Its size is a figure of its own (storage.ts erasedInkSize)
 * and no part of kept original ink. The one way it goes is with a whole note the person deletes for good.
 */
import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { act, type Entry, INK_ORIGINAL, type Json, readAgentView, selectionRefs, undoTurn } from "lara-delat";
import { createCanvasStore } from "./canvas.ts";
import { openChangeLog } from "./changelog.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { DAY_MS, erasedInkSize } from "./storage.ts";
import { createStrokeStore, MAC_PAGE_DEVICE } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";

const MB = 1_000_000;
/** The smallest "Keep at most": five strokes, by the size this test gives each. */
const CAP = 50;
const stroke = (id: string, x = 1): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: Array.from({ length: 12 }, (_, i) => ({ x: x + i * 3, y: 20 + i, t: i * 8, pressure: 0.5 })) })) as Json;

async function setup() {
  const clock = { t: 1_700_000_000_000 };
  const now = () => clock.t;
  const files = memoryLogFiles();
  const raw = await openChangeLog({ dir: "/data", files, backup: { now } });
  const log = guardRemovedPages(raw);
  const newId = counterIds();
  // No wait after a start or after a changed setting, and every stroke counts as 10 MB: all that could go would go.
  const canvas = createCanvasStore({ log, now, newId, inkBytes: () => 10 * MB, guard: { afterStartMs: 0, holdMs: 0 } });
  const strokes = createStrokeStore({ log, now, newId });
  const pages = createPageStore({ log, now, newId });
  const ops = (page: string, list: unknown[]) => strokes.applyOps(page, list, { inkStored: true });
  const seen = async (page: string) => (await strokes.changes(page, null)).strokes.map((s) => s.id).sort();
  let seq = 0;
  const device = (kind: string, payload: Json, time: number): Entry => ({ id: "10000000-0000-4000-8000-" + String(++seq).padStart(12, "0"), device: "dev-1", seq, time, kind, payload });
  const sweepAll = async (): Promise<void> => {
    await canvas.sweepInk();
    await raw.compactPurged();
  };
  return { clock, now, files, raw, log, newId, canvas, strokes, pages, ops, seen, device, sweepAll };
}
/** The ids of every stroke whose points the log file still holds. */
const stored = (files: ReturnType<typeof memoryLogFiles>): string[] =>
  new TextDecoder().decode(files.data.get("/data/log/changes.jsonl")!).split("\n").flatMap((l) => {
    if (l === "") return [];
    const e = (JSON.parse(l) as { entry: { kind: string; payload: { stroke?: { id: string; samples?: unknown; points?: unknown } } } }).entry;
    return e.kind === "stroke.add" && e.payload.stroke !== undefined ? [e.payload.stroke.id] : [];
  }).sort();

test("after any sweep, with any setting and any clock, every erased stroke of a live or trashed page is still in the log, and shows again", async () => {
  for (const original of INK_ORIGINAL) for (const cap of [CAP, "none"] as const) {
    const s = await setup();
    await s.canvas.patchSettings({ ink: { original, cap } });
    const live = (await s.pages.create({ title: "Live" })).id;
    const trashed = (await s.pages.create({ title: "Trashed" })).id;
    for (const p of [live, trashed]) await s.ops(p, [1, 2, 3, 4, 5, 6].map((n) => ({ op: "add", stroke: stroke(p.slice(0, 8) + n) })));
    const ids = (p: string) => [1, 2, 3, 4, 5, 6].map((n) => p.slice(0, 8) + n);
    await s.ops(live, ids(live).map((id) => ({ op: "hide", id })));
    await s.ops(trashed, ids(trashed).map((id) => ({ op: "hide", id })));
    // A device whose clock is years behind, and one whose clock is ahead, erased ink too.
    for (const [id, time] of [["slow", 1_000], ["fast", s.clock.t + 900 * DAY_MS]] as const) {
      await s.raw.append([s.device("stroke.add", { v: 1, page: live, stroke: stroke(id) }, time), s.device("stroke.hide", { v: 1, page: live, ids: [id] }, time)]);
    }
    await s.pages.remove(trashed);
    const all = [...ids(live), ...ids(trashed), "slow", "fast"].sort();
    for (const days of [1, 31, 400]) {
      s.clock.t += days * DAY_MS;
      await s.sweepAll();
    }
    expect(stored(s.files)).toEqual(all);
    expect((await s.log.select((r) => r.kind === "stroke.purge")).length).toBe(0);
    // Redo on the live page; the trashed one comes back with its ink, and that shows again too.
    expect((await s.ops(live, ids(live).map((id) => ({ op: "show", id })))).every((r) => r.ok)).toBe(true);
    expect(await s.seen(live)).toEqual(ids(live));
    expect(await s.pages.restore(trashed)).toBe(true);
    await s.canvas.get(trashed);
    await s.pages.showStrokes(trashed, ids(trashed));
    expect(await s.seen(trashed)).toEqual(ids(trashed));
  }
});

test("undo of a move, a redo written offline, and Take back of an agent's turn all work after the sweep", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "0d", cap: CAP } });
  // A move is a hide of the old stroke and an add of the new one; Undo shows the old one again.
  await s.ops("p1", [{ op: "add", stroke: stroke("a") }]);
  await s.ops("p1", [{ op: "hide", id: "a" }, { op: "add", stroke: stroke("a2", 50) }]);
  s.clock.t += 2 * DAY_MS;
  await s.sweepAll();
  expect((await s.ops("p1", [{ op: "hide", id: "a2" }, { op: "show", id: "a" }])).map((r) => r.ok)).toEqual([true, true]);
  expect(await s.seen("p1")).toEqual(["a"]);
  // Drawn and undone on a device; its redo, made offline, comes after the sweep.
  await s.raw.append([s.device("stroke.add", { v: 1, page: "p2", stroke: stroke("b") }, s.clock.t), s.device("stroke.hide", { v: 1, page: "p2", ids: ["b"] }, s.clock.t)]);
  const redo = s.device("stroke.show", { v: 1, page: "p2", ids: ["b"] }, s.clock.t + 60_000);
  s.clock.t += 2 * DAY_MS;
  await s.sweepAll();
  await s.raw.append([redo]);
  expect(await s.seen("p2")).toEqual(["b"]);
  // The agent moves two strokes; a month on, Take back puts them where they were.
  await s.ops("p3", [{ op: "add", stroke: stroke("m") }, { op: "add", stroke: stroke("n", 60) }]);
  const agentLog: Parameters<typeof readAgentView>[0] & Parameters<typeof act>[0] = {
    ofPage: (page: string) => s.log.entriesOfPage(page),
    append: async (es: readonly { kind: string; payload: Json }[]) => {
      await s.log.appendLocal((turn) => es.map((e) => ({ id: s.newId(), device: MAC_PAGE_DEVICE, seq: turn.nextSeq(MAC_PAGE_DEVICE), time: s.now(), kind: e.kind, payload: e.payload })));
    },
  } as never;
  const { view } = await readAgentView(agentLog, "p3");
  const done = await act(agentLog, { page: "p3", actions: [{ do: "move", items: selectionRefs(view, { strokes: ["m", "n"] }), dx: 100, dy: 0 }], model: "you", turn: "tabcdefghij" } as Parameters<typeof act>[1]);
  expect(done.ok).toBe(true);
  expect(await s.seen("p3")).not.toEqual(["m", "n"]);
  s.clock.t += 31 * DAY_MS;
  await s.sweepAll();
  await undoTurn(agentLog, "p3", "tabcdefghij");
  expect(await s.seen("p3")).toEqual(["m", "n"]);
});

test("ink rubbed out or undone in a converted section outlives the section's kept original ink: Undo and Erased ink work after it, and it is counted once, as erased", async () => {
  for (const original of ["30d", "0d"] as const) {
    const s = await setup();
    await s.canvas.patchSettings({ ink: { original, cap: "none" } });
    await s.ops("p1", ["a", "b"].map((id) => ({ op: "add", stroke: stroke(id) })));
    await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 90, h: 90 }, strokeIds: ["a", "b"] });
    await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "ab" }, by: "reader" });
    if (original === "30d") {
      expect(await s.canvas.keptInk()).toMatchObject({ keptBytes: 20 * MB, sections: 1 });
      s.clock.t += 29 * DAY_MS;
    }
    await s.ops("p1", [{ op: "hide", id: "b" }]);
    // In one figure or the other, never in both.
    if (original === "30d") expect(await s.canvas.keptInk()).toMatchObject({ keptBytes: 10 * MB, sections: 1 });
    expect(erasedInkSize(s.raw.rows()).strokes).toBe(1);
    s.clock.t += DAY_MS;
    expect(await s.canvas.sweepInk()).toBe(1);
    expect((await s.raw.select((r) => r.kind === "stroke.purge")).map((e) => (e.entry.payload as { ids: string[] }).ids)).toEqual([["a"]]);
    await s.raw.compactPurged();
    expect(await s.canvas.keptInk()).toMatchObject({ keptBytes: 0, sections: 0 });
    expect(erasedInkSize(s.raw.rows()).strokes).toBe(1);
    expect((await s.pages.erased("p1")).map((g) => g.ids)).toEqual([["b"]]);
    // Undo: it shows again, and no later sweep takes it.
    expect((await s.ops("p1", [{ op: "show", id: "b" }])).map((r) => r.ok)).toEqual([true]);
    expect(await s.seen("p1")).toEqual(["b"]);
    s.clock.t += 400 * DAY_MS;
    expect(await s.canvas.sweepInk()).toBe(0);
    expect(await s.seen("p1")).toEqual(["b"]);
  }
});

test("a section whose ink was all rubbed out keeps it; shown again long after, it has the full kept time from then", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "30d", cap: CAP } });
  await s.ops("p1", [{ op: "add", stroke: stroke("a") }]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 90, h: 90 }, strokeIds: ["a"] });
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "a" }, by: "reader" });
  await s.ops("p1", [{ op: "hide", id: "a" }]);
  s.clock.t += 60 * DAY_MS;
  await s.sweepAll();
  await s.ops("p1", [{ op: "show", id: "a" }]);
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.canvas.keptInk()).next).toEqual({ at: s.clock.t + 30 * DAY_MS, page: "p1", region: "r1" });
  s.clock.t += 30 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(1);
});

test("erased ink does not push kept original ink over Keep at most, in a converted section either", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "forever", cap: CAP } });
  const ids = ["a", "b", "c", "d", "e", "f"];
  await s.ops("p1", ids.map((id) => ({ op: "add", stroke: stroke(id) })));
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 90, h: 90 }, strokeIds: ids });
  await s.ops("p1", [{ op: "hide", id: "f" }]);
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "a" }, by: "reader" });
  // Six strokes of 10 MB, one rubbed out: 50 MB kept, at the limit and not over it.
  expect(await s.canvas.sweepInk()).toBe(0);
  expect((await s.canvas.keptInk()).keptBytes).toBe(CAP * MB);
});

test("erased ink is a figure of its own: it counts toward no choice, pushes no kept original ink out, and a redo takes it off", async () => {
  const s = await setup();
  await s.canvas.patchSettings({ ink: { original: "forever", cap: CAP } });
  await s.ops("p1", [{ op: "add", stroke: stroke("k") }]);
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["k"] });
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "k" }, by: "reader" });
  const kept = await s.canvas.keptInk();
  expect(erasedInkSize(s.raw.rows())).toEqual({ bytes: 0, strokes: 0 });
  // Far more than "Keep at most" is erased beside it: the kept ink's figures do not move, and it stays.
  const many = Array.from({ length: 40 }, (_, i) => "e" + i);
  await s.ops("p1", many.map((id) => ({ op: "add", stroke: stroke(id) })));
  await s.ops("p1", many.map((id) => ({ op: "hide", id })));
  expect(await s.canvas.keptInk()).toEqual(kept);
  s.clock.t += 40 * DAY_MS;
  expect(await s.canvas.sweepInk()).toBe(0);
  const size = erasedInkSize(s.raw.rows());
  expect(size.strokes).toBe(40);
  expect(size.bytes).toBe(s.raw.rows().filter((r) => r.kind === "stroke.add" && r.targets.some((t) => t.startsWith("stroke:p1/e"))).reduce((n, r) => n + r.bytes, 0));
  await s.ops("p1", [{ op: "show", id: "e0" }]);
  expect(erasedInkSize(s.raw.rows()).strokes).toBe(39);
  // The list a page offers is the last 30 days alone; what is older is kept all the same.
  expect(await s.pages.erased("p1")).toEqual([]);
});
