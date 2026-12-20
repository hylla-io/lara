// Two devices change one section's result apart: the page reads both, offers one choice, and the choice is one entry.
import { expect, test } from "bun:test";
import { foldCanvas, foldPagesOf, type Json } from "lara-delat";
import { parseConflict, parseRegion } from "./canvas-api.ts";
import { CONFLICT_DOT_WORDS, KEEP_THIS, keepVersionBody, shownWhy, versionName, versionText } from "./canvas-regions.ts";
import { type BoardHost, type HostEntry, LogBoard, MemoryBoardCache } from "./log-board.ts";

/** A host log in memory: entries from other devices are put in by the test; this device appends. */
function memoryHost(others: Omit<HostEntry, "order">[]) {
  const log: HostEntry[] = others.map((e, i) => ({ ...e, order: i + 1 }));
  let mine = 0;
  const host: BoardHost = {
    log: {
      append: async (e) => {
        mine += 1;
        const got = { order: log.length + 1, id: e.id, device: "this-device", seq: mine, time: 100 + mine, kind: e.kind, payload: e.payload };
        log.push(got);
        return got;
      },
      since: async (order = 0, limit = 500) => {
        const out = log.filter((e) => e.order > order).slice(0, limit);
        return { entries: out, last: out.at(-1)?.order ?? order, more: false };
      },
    },
    kv: { get: async () => null, set: async () => undefined },
  };
  return { host, log };
}

const shape = { id: "r1", rect: { x: 0, y: 0, w: 10, h: 10 }, strokeIds: [] };
const state = (t: string, base?: string[]): Json => ({ v: 1, page: "p1", region: "r1", state: "converted", result: { kind: "text", text: t }, by: "person", ...(base ? { base } : {}) });
const two = (): Omit<HostEntry, "order">[] => [
  { id: "set", device: "mac", seq: 1, time: 1, kind: "canvas.region.set", payload: { v: 1, page: "p1", region: shape } },
  { id: "v0", device: "mac", seq: 2, time: 2, kind: "canvas.region.state", payload: state("x = 1") },
  { id: "a", device: "ipad", seq: 1, time: 3, kind: "canvas.region.state", payload: state("x = 2", ["v0"]) },
  { id: "b", device: "phone", seq: 1, time: 4, kind: "canvas.region.state", payload: state("x = 3", ["v0"]) },
];

test("the page reads a conflict from the fold and names its versions plainly", () => {
  const folded = foldCanvas(two().map((e, i) => ({ at: i + 1, entry: { ...e, payload: e.payload as Json } })), "p1");
  const region = parseRegion(JSON.parse(JSON.stringify(folded.regions[0])))!;
  expect(region.conflict?.versions.map((v) => [v.id, versionText(v.result)])).toEqual([["a", "x = 2"], ["b", "x = 3"]]);
  expect([versionName(0, 2), versionName(1, 2), versionName(2, 3)]).toEqual(["Earlier", "Later", "Version 3"]);
  expect(KEEP_THIS).toBe("Keep this one");
  expect(CONFLICT_DOT_WORDS).toContain("two devices");
  // One version alone, or none that reads, is no conflict.
  expect(parseConflict({ versions: [{ id: "a", result: { kind: "text", text: "x" } }] })).toBeUndefined();
  expect(parseConflict({ versions: [{ id: "a" }, { id: "b" }] })).toBeUndefined();
});

test("keeping one version on a device writes one entry naming both, and the conflict ends", async () => {
  const { host, log } = memoryHost(two());
  const board = new LogBoard({ host, cache: new MemoryBoardCache(), newId: () => "keep-1" });
  await board.open();
  expect(foldCanvas(board.entries(), "p1").regions[0]!.conflict?.versions.length).toBe(2);
  const before = log.length;
  const body = JSON.parse(keepVersionBody("p1", { kind: "text", text: "x = 2" })) as { page: string; result: Json };
  await board.append("canvas.region.state", { v: 1, page: body.page, region: "r1", state: "converted", result: body.result, by: "person" });
  expect(log.length).toBe(before + 1);
  expect([...((log.at(-1)!.payload as { base: string[] }).base)].sort()).toEqual(["a", "b"]);
  const after = foldCanvas(board.entries(), "p1").regions[0]!;
  expect(after.conflict).toBeUndefined();
  expect(after.result).toEqual({ kind: "text", text: "x = 2" });
});

test("a device writes what it has seen as the base: an edit and a rename apart from another device's stay as conflicts", async () => {
  const { host, log } = memoryHost([
    { id: "set", device: "mac", seq: 1, time: 1, kind: "canvas.region.set", payload: { v: 1, page: "p1", region: shape } },
    { id: "v0", device: "mac", seq: 2, time: 2, kind: "canvas.region.state", payload: state("x = 1") },
    { id: "n0", device: "mac", seq: 3, time: 2, kind: "page.create", payload: { v: 1, page: "p1", title: "Notes" } },
  ]);
  let id = 0;
  const board = new LogBoard({ host, cache: new MemoryBoardCache(), newId: () => "mine-" + ++id });
  await board.open();
  await board.append("canvas.region.state", state("x = 5"));
  await board.append("page.rename", { v: 1, page: "p1", title: "Algebra" });
  expect((log.at(-2)!.payload as { base: string[] }).base).toEqual(["v0"]);
  expect((log.at(-1)!.payload as { base: string[] }).base).toEqual(["n0"]);
  // Another device, apart, did the same from what it had seen; both stay.
  log.push({ order: log.length + 1, id: "theirs-1", device: "phone", seq: 1, time: 50, kind: "canvas.region.state", payload: state("x = 6", ["v0"]) });
  log.push({ order: log.length + 1, id: "theirs-2", device: "phone", seq: 2, time: 51, kind: "page.rename", payload: { v: 1, page: "p1", title: "Groups", base: ["n0"] } });
  await board.refresh();
  expect(foldCanvas(board.entries(), "p1").regions[0]!.conflict?.versions.map((v) => v.id).sort()).toEqual(["mine-1", "theirs-1"]);
  expect(foldPagesOf(board.entries())[0]!.conflict?.versions.map((v) => v.title).sort()).toEqual(["Algebra", "Groups"]);
});

test("a section shown in the person's hand says, in its More, that the text is the same, with the way back", () => {
  expect(shownWhy("hand", "text")).toEqual({ line: "Shown in your hand. The text is the same.", back: "Show as plain text", to: "result" });
  // Shown plainly, or as the reader made it, nothing more is said.
  for (const mode of ["ink", "result", "both"] as const) expect(shownWhy(mode, "text")).toBeNull();
  expect(shownWhy("hand", "latex")).toBeNull();
});
