import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeStroke, type Stroke } from "linje";
import { type Entry, isPurgedStub, type Json, type LoggedEntry, purgedStub } from "lara-delat";
import { type ChangeLog, type LogFiles, nodeLogFiles, openChangeLog } from "./changelog.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, memoryLogFiles } from "./test-fakes.ts";
import { removeTempDirs, tempDir } from "./test-tmp.ts";

// Compaction of purged strokes (changelog.ts compactPurged): the bytes go, every answer but the purged payload stays.

afterAll(removeTempDirs);

const PATH = "/data/log/changes.jsonl";
const TEMP = PATH + ".compact";
const newId = counterIds();

/** A linje stroke of many samples, as its JSON outline: a few KB, as real ink is. */
function outline(id: string, samples = 60): Json {
  const s: Stroke = {
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" },
    samples: Array.from({ length: samples }, (_, i) => ({ x: i * 1.5, y: i * 0.75, t: i * 8, pressure: 0.5 })),
  };
  return JSON.parse(encodeStroke(s)) as Json;
}

let n = 0;
function entry(device: string, seq: number, kind: string, payload: Json, time = 100): Entry {
  n += 1;
  return { id: "22222222-0000-4000-8000-" + String(n).padStart(12, "0"), device, seq, time, kind, payload };
}
const add = (device: string, seq: number, page: string, id: string): Entry => entry(device, seq, "stroke.add", { v: 1, page, stroke: outline(id) });
const ids = (device: string, seq: number, kind: string, page: string, list: string[], more: Record<string, Json> = {}): Entry => entry(device, seq, kind, { v: 1, page, ids: list, ...more });

/** A log with ink on two pages, a hide and a show that conflict, a seq hole, and a purge of s1 and s2 on p1. */
function history(): Entry[] {
  return [
    add("ipad", 1, "p1", "s1"),
    add("ipad", 2, "p1", "s2"),
    add("phone", 1, "p1", "s3"),
    entry("ipad", 3, "page.rename", { v: 1, page: "p1", title: "Notes" }),
    ids("ipad", 4, "stroke.hide", "p1", ["s3"]),
    ids("phone", 3, "stroke.show", "p1", ["s3"]),
    add("phone", 4, "p2", "u1"),
    ids("mac-page", 1, "stroke.purge", "p1", ["s1", "s2"], { region: "r1", days: 0 }),
    // A purge on another page does not name p1's s3.
    ids("mac-page", 2, "stroke.purge", "p2", ["s3"]),
    add("ipad", 5, "p1", "s4"),
  ];
}

/** Every answer the log gives that a compaction must keep. */
async function answers(log: ChangeLog) {
  const store = createStrokeStore({ log, now: () => 1000, newId });
  const pulls: Record<string, unknown> = {};
  for (const device of ["ipad", "phone", "mac-page"])
    for (let at = 0; at <= log.head(); at++) {
      let cursor = at === 0 ? "" : "1." + at;
      const got: unknown[] = [];
      for (;;) {
        const p = await log.pull({ device, after: cursor, limit: 3 });
        got.push(p.entries.map((e) => [e.id, e.seq, e.kind]), p.cursor, p.more);
        cursor = p.cursor;
        if (!p.more) break;
      }
      pulls[device + "@" + at] = got;
    }
  const changes: Record<string, unknown> = {};
  for (const page of ["p1", "p2"]) for (let at = 0; at <= log.head(); at++) changes[page + "@" + at] = await store.changes(page, at === 0 ? null : "1." + at);
  return {
    head: log.head(),
    rows: log.rows().map((r) => [r.at, r.id, r.device, r.seq, r.time, r.kind, r.page, r.targets]),
    p1: await store.list("p1"),
    p2: await store.list("p2"),
    changes,
    pulls,
    conflicts: await log.conflicts(),
    gaps: log.gaps(),
    pages: log.pages(),
  };
}

/** The entries with each purged stroke's payload as its stub. */
const stubbed = (list: readonly LoggedEntry[], purged: ReadonlySet<string>): LoggedEntry[] =>
  list.map((x) => {
    const p = x.entry.payload as { page?: string; stroke?: { id?: string } };
    if (x.entry.kind !== "stroke.add" || !purged.has(p.page + "/" + p.stroke?.id)) return x;
    return { at: x.at, entry: { ...x.entry, payload: { ...(x.entry.payload as Record<string, Json>), stroke: purgedStub(p.stroke!.id!) } } };
  });
const PURGED = new Set(["p1/s1", "p1/s2"]);

/** memoryLogFiles with the rewrite methods, each able to fail once at its step. */
function rewritableFiles() {
  const base = memoryLogFiles();
  const fake = Object.assign(base, {
    failAt: null as "write" | "fsync" | "rename" | null,
    /** When set, writeAll waits for it before it writes. */
    gate: null as Promise<void> | null,
    writes: 0,
    async writeAll(path: string, bytes: Uint8Array) {
      if (fake.gate) await fake.gate;
      fake.writes += 1;
      const fail = fake.failAt;
      if (fail === "write") {
        fake.failAt = null;
        base.data.set(path, bytes.slice(0, bytes.length >> 1));
        throw new Error("no space left on the device");
      }
      base.data.set(path, bytes.slice());
      if (fail === "fsync") {
        fake.failAt = null;
        throw new Error("the disk did not sync");
      }
    },
    async rename(from: string, to: string) {
      if (fake.failAt === "rename") {
        fake.failAt = null;
        throw new Error("the rename was refused");
      }
      const d = base.data.get(from);
      if (!d) throw new Error("no such file: " + from);
      base.data.set(to, d);
      base.data.delete(from);
    },
    async remove(path: string) {
      base.data.delete(path);
    },
  });
  return fake satisfies LogFiles;
}

test("on disk: the purged strokes' bytes are given back, every other line stays byte for byte, and every answer stays", async () => {
  const dir = await tempDir("lara-compact-");
  const file = join(dir, "log", "changes.jsonl");
  const log = await openChangeLog({ dir, files: nodeLogFiles });
  await log.append(history());
  const before = await answers(log);
  const pageBefore = await log.entriesOfPage("p1");
  const linesBefore = readFileSync(file, "utf8").split("\n");
  const sizeBefore = readFileSync(file).length;
  const free = log.reclaimable();
  expect(free).toBeGreaterThan(2000);
  // The rows know their line lengths, newline not counted.
  expect(log.rows().reduce((s, r) => s + r.bytes + 1, 0)).toBe(sizeBefore);

  const done = await log.compactPurged();
  const sizeAfter = readFileSync(file).length;
  expect(done).toEqual({ before: sizeBefore, after: sizeAfter, stubbed: 2, copiedAt: expect.any(Number) });
  expect(sizeBefore - sizeAfter).toBe(free);
  expect(log.bytes()).toBe(sizeAfter);
  expect(log.reclaimable()).toBe(0);
  expect(existsSync(file + ".compact")).toBe(false);

  const linesAfter = readFileSync(file, "utf8").split("\n");
  expect(linesAfter.length).toBe(linesBefore.length);
  const changed = linesAfter.flatMap((l, i) => (l === linesBefore[i] ? [] : [i]));
  expect(changed).toEqual([0, 1]);
  for (const i of changed) {
    const was = JSON.parse(linesBefore[i]!) as { at: number; entry: Entry };
    const now = JSON.parse(linesAfter[i]!) as { at: number; entry: Entry };
    expect(now.at).toBe(was.at);
    expect({ ...now.entry, payload: null }).toEqual({ ...was.entry, payload: null });
    expect(isPurgedStub((now.entry.payload as { stroke: unknown }).stroke)).toBe(true);
  }

  expect(await answers(log)).toEqual(before);
  expect(await log.entriesOfPage("p1")).toEqual(stubbed(pageBefore, PURGED));
  // conflicts() and gaps() answered something to compare.
  expect(before.conflicts.length).toBeGreaterThan(0);
  expect(before.gaps).toEqual([{ device: "phone", missing: [[2, 2]] }]);

  // A reopen reads the same index, line lengths and all.
  const again = await openChangeLog({ dir, files: nodeLogFiles });
  expect(again.skipped).toBe(0);
  expect(again.rows()).toEqual(log.rows());
  expect(again.reclaimable()).toBe(0);
  expect(await answers(again)).toEqual(before);
});

test("compacting twice changes nothing the second time, and nothing is written when nothing is purged", async () => {
  const files = rewritableFiles();
  const log = await openChangeLog({ dir: "/data", files });
  await log.append(history().filter((e) => e.kind !== "stroke.purge"));
  expect(log.reclaimable()).toBe(0);
  const size = log.bytes();
  expect(await log.compactPurged()).toEqual({ before: size, after: size, stubbed: 0 });
  expect(files.writes).toBe(0);

  await log.append([ids("mac-page", 1, "stroke.purge", "p1", ["s1"])]);
  const first = await log.compactPurged();
  expect(first.stubbed).toBe(1);
  expect(files.writes).toBe(1);
  const bytes = files.data.get(PATH)!.slice();
  expect(await log.compactPurged()).toEqual({ before: first.after, after: first.after, stubbed: 0 });
  expect(files.writes).toBe(1);
  expect(files.data.get(PATH)).toEqual(bytes);
});

test("a new file a crash left before its rename is removed at open, and the old file is read as it was", async () => {
  const dir = await tempDir("lara-compact-");
  const log = await openChangeLog({ dir, files: nodeLogFiles });
  await log.append(history());
  const leftover = join(dir, "log", "changes.jsonl.compact");
  writeFileSync(leftover, '{"at":1,"entry":{"id":"half');
  const reopened = await openChangeLog({ dir, files: nodeLogFiles });
  expect(existsSync(leftover)).toBe(false);
  expect(reopened.rows()).toEqual(log.rows());
  expect(reopened.skipped).toBe(0);
});

for (const step of ["write", "fsync", "rename"] as const) {
  test("a failure at " + step + " leaves the old file and a usable log; the next compaction finishes the work", async () => {
    const files = rewritableFiles();
    const log = await openChangeLog({ dir: "/data", files });
    await log.append(history());
    const before = await answers(log);
    const bytes = files.data.get(PATH)!.slice();
    const free = log.reclaimable();
    files.failAt = step;
    await expect(log.compactPurged()).rejects.toThrow();
    expect(files.data.get(PATH)).toEqual(bytes);
    expect(files.data.has(TEMP)).toBe(false);
    expect(log.reclaimable()).toBe(free);
    expect(await answers(log)).toEqual(before);
    // Still a log: a write lands at the end, and a reopen agrees.
    const r = await log.append([add("phone", 5, "p2", "u2")]);
    expect(r.added.map((x) => x.at)).toEqual([before.head + 1]);
    expect((await log.entriesOfPage("p2")).map((x) => x.entry.id)).toContain(r.added[0]!.entry.id);
    expect((await openChangeLog({ dir: "/data", files })).rows()).toEqual(log.rows());
    // Nothing of the failed try is left to get in the way.
    const done = await log.compactPurged();
    expect(done.stubbed).toBe(2);
    expect(done.before - done.after).toBe(free);
    expect((await openChangeLog({ dir: "/data", files })).rows()).toEqual(log.rows());
  });
}

test("an append and a pull that race a compaction wait for it, and the append is indexed at its true offset", async () => {
  const files = rewritableFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const list = history();
  await log.append(list);
  const head = log.head();
  let open!: () => void;
  files.gate = new Promise<void>((r) => (open = r));
  const compacting = log.compactPurged();
  const late = add("phone", 5, "p2", "u2");
  const appending = log.append([late]);
  const pulling = log.pull({ device: "ipad", after: "", limit: 100 });
  const reading = log.entriesOfPage("p1");
  // Nothing has gone past the compaction while it waits on its write.
  await Bun.sleep(5);
  expect(log.head()).toBe(head);
  open();
  const [done, appended, pulled, page] = await Promise.all([compacting, appending, pulling, reading]);
  expect(done.stubbed).toBe(2);
  expect(appended.added.map((x) => x.at)).toEqual([head + 1]);
  // The reads ran after the rename, so they read the new file at its new offsets.
  expect(pulled.entries.map((e) => e.id)).toEqual([...list.filter((e) => e.device !== "ipad"), late].map((e) => e.id));
  expect(page.filter((x) => x.entry.kind === "stroke.add").map((x) => isPurgedStub((x.entry.payload as { stroke: unknown }).stroke))).toEqual([true, true, false, false]);
  expect((await log.entriesOfPage("p2")).at(-1)?.entry).toEqual(late);
  const text = new TextDecoder().decode(files.data.get(PATH));
  expect(text.endsWith(JSON.stringify({ at: head + 1, entry: late }) + "\n")).toBe(true);
  expect(log.bytes()).toBe(files.data.get(PATH)!.length);
  expect((await openChangeLog({ dir: "/data", files })).rows()).toEqual(log.rows());
});

test("a stub that comes by sync from another device is stored, and folds as the purged stroke does, before its purge and after", async () => {
  const files = rewritableFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const store = createStrokeStore({ log, now: () => 1000, newId });
  await log.append([add("phone", 1, "p1", "keep")]);
  const stub = entry("ipad", 1, "stroke.add", { v: 1, page: "p1", stroke: purgedStub("gone") });
  expect((await log.append([stub])).added.length).toBe(1);
  // Before its purge: no stroke, and nothing counted as unreadable.
  expect(await store.list("p1")).toEqual({ strokes: [(await store.list("p1")).strokes[0]!], skipped: 0 });
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["keep"]);
  const early = await store.changes("p1", null);
  expect(early.strokes.map((s) => s.id)).toEqual(["keep"]);
  expect(early.skipped).toBe(0);
  // A stub is not compacted again.
  expect(log.reclaimable()).toBe(0);

  await log.append([ids("ipad", 2, "stroke.purge", "p1", ["gone"])]);
  const late = await store.changes("p1", null);
  expect(late.strokes.map((s) => s.id)).toEqual(["keep"]);
  expect(late.hidden).toEqual(["gone"]);
  expect(late.skipped).toBe(0);
  expect(await log.compactPurged()).toMatchObject({ stubbed: 0 });

  // The same as a log that held the whole stroke and its purge.
  const plain = await openChangeLog({ dir: "/other", files: memoryLogFiles() });
  const plainStore = createStrokeStore({ log: plain, now: () => 1000, newId });
  await plain.append([add("phone", 1, "p1", "keep"), add("ipad", 1, "p1", "gone"), ids("ipad", 2, "stroke.purge", "p1", ["gone"])]);
  expect(await plainStore.list("p1")).toEqual(await store.list("p1"));
  expect({ ...(await plainStore.changes("p1", null)), cursor: "" }).toEqual({ ...late, cursor: "" });
});

test("the page adding a purged stroke again is answered the same before and after the compaction", async () => {
  const files = rewritableFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const store = createStrokeStore({ log, now: () => 1000, newId });
  await log.append(history());
  const ops = [{ op: "add", stroke: outline("s1") }];
  const before = await store.applyOps("p1", ops, { inkStored: true });
  await log.compactPurged();
  const after = await store.applyOps("p1", ops, { inkStored: true });
  expect(after).toEqual(before);
  expect(after).toEqual([{ id: "s1", ok: false, error: "conflict", message: "the stroke s1 was removed for good; it is not stored again" }]);
  // s3's show is the later writer (by device order at the same time), so it stays shown.
  expect((await store.list("p1")).strokes.map((s) => s.id)).toEqual(["s3", "s4"]);
});

test("re-adding a purged id, the same or other content, before or after compaction (memoryLogFiles too): refused, never stored, never 'already'", async () => {
  // memoryLogFiles itself can be compacted, as the node files can.
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files });
  const store = createStrokeStore({ log, now: () => 1000, newId });
  await log.append(history());
  const refusal = (id: string) => ({ id, ok: false, error: "conflict", message: "the stroke " + id + " was removed for good; it is not stored again" });
  const same = [{ op: "add", stroke: outline("s1") }];
  const other = [{ op: "add", stroke: outline("s1", 7) }];
  const asked = async () => [await store.applyOps("p1", same, { inkStored: true }), await store.applyOps("p1", other, { inkStored: true })];
  const head = log.head();
  const before = await asked();
  expect(before).toEqual([[refusal("s1")], [refusal("s1")]]);
  expect((await log.compactPurged()).stubbed).toBe(2);
  expect(await asked()).toEqual(before);
  // Nothing was written, and the stroke stays gone.
  expect(log.head()).toBe(head);
  expect((await store.list("p1")).strokes.map((s) => s.id)).not.toContain("s1");
  // An id purged before any add of it arrived (sync order) is refused too: its bytes are never stored.
  await log.append([ids("ipad", 9, "stroke.purge", "p1", ["early"])]);
  const h2 = log.head();
  expect(await store.applyOps("p1", [{ op: "add", stroke: outline("early") }], { inkStored: true })).toEqual([refusal("early")]);
  expect(log.head()).toBe(h2);
});
