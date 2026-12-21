/**
 * What Delete for good leaves on the Mac, and for how long. The note is out of the change log at the next daily sweep,
 * whatever other safety copy is young; its lines and pictures then wait in a dated copy, and go once they are 30 days old
 * by the daily tidy, at the sweep after the one that first finds them so, with no other compaction needed. A picture any line names again is brought back first; a crash at any
 * point of the compaction leaves nothing in the store for good.
 */
import { afterAll, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { encodeStroke } from "linje";
import type { Entry, Json } from "lara-delat";
import { type BlobStore, nodeBlobFiles, openBlobStore, RETIRED_PREFIX } from "./blobs.ts";
import { createCanvasStore } from "./canvas.ts";
import { BACKUP_KEEP_MS, BACKUP_PREFIX, type ChangeLog, DUE_FILE, type LogFiles, nodeLogFiles, openChangeLog, REMOVED_PREFIX } from "./changelog.ts";
import { createPageStore } from "./pages.ts";
import { COMPACT_AT_BYTES, DAY_MS, logBackup, startDailySweep } from "./storage.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, encode } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";

afterAll(removeTempDirs);

const stroke = (id: string): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: Array.from({ length: 20 }, (_, i) => ({ x: i, y: 2 + i, t: i * 8, pressure: 0.5 })) })) as Json;
const hashOf = (b: Uint8Array): string => new Bun.CryptoHasher("sha256").update(b).digest("hex");

async function open(dir: string, clock: { t: number }, files: LogFiles = nodeLogFiles) {
  const now = () => clock.t;
  // These clocks are years behind the disk's: every file counts as last written long ago (safety-copies.test.ts has the file's own time).
  const log = await openChangeLog({ dir, files: { ...files, modified: async () => 0 }, backup: { now } });
  const disk = nodeBlobFiles(join(dir, "blobs"));
  const aside = { ...disk.aside!, list: async () => (await disk.aside!.list()).map((f) => ({ ...f, modified: 0 })) };
  const blobs = await openBlobStore({ files: { ...disk, aside } });
  const newId = () => crypto.randomUUID();
  const canvas = createCanvasStore({ log, now, newId, guard: { afterStartMs: 0, holdMs: 0 } });
  // Wired as index.ts wires it.
  const daily = startDailySweep({
    sweep: () => canvas.sweepInk(),
    compact: {
      reclaimable: () => log.reclaimable(),
      pending: () => log.purgePending(),
      run: () => log.compactPurged({ setAside: (hs, at) => blobs.retire(hs, at) }),
      tidy: () => log.tidyCopies((o) => blobs.tidy(o)),
    },
    timer: { set: () => null, clear: () => undefined },
    log: () => undefined,
  });
  return { log, blobs, canvas, pages: createPageStore({ log, now, newId }), strokes: createStrokeStore({ log, now, newId }), day: () => daily.runNow() };
}
const logNames = (dir: string): string[] => readdirSync(join(dir, "log")).filter((n) => n !== DUE_FILE).sort();
const blobNames = (dir: string): string[] => readdirSync(join(dir, "blobs"), { recursive: true }).map(String).sort();
const holds = async (dir: string, words: string): Promise<string[]> => {
  const out: string[] = [];
  for (const n of logNames(dir)) if ((await Bun.file(join(dir, "log", n)).text()).includes(words)) out.push(n);
  return out;
};
let seq = 0;
const thumb = (of: string, blob: string, t: number, device = "dev-1"): Entry => ({ id: crypto.randomUUID(), device, seq: ++seq, time: t, kind: "library.thumb", payload: { v: 1, of, blob, bytes: 3, width: 8, height: 8, paper: "auto", strokes: 1 } });
async function note(s: { log: ChangeLog; blobs: BlobStore; pages: ReturnType<typeof createPageStore>; strokes: ReturnType<typeof createStrokeStore> }, title: string, t: number): Promise<{ id: string; hash: string }> {
  const { id } = await s.pages.create({ title });
  await s.strokes.add(id, JSON.stringify(stroke("s-" + title.toLowerCase())));
  const bytes = encode("picture of " + title);
  const hash = hashOf(bytes);
  await s.blobs.put(hash, bytes);
  await s.log.append([thumb(id, hash, t)]);
  return { id, hash };
}

test("the copy and the pictures of a note deleted for good go together, 30 days after the sweep, with no other compaction", async () => {
  const dir = tempDirSync("lara-purge-copies-");
  const clock = { t: 1_700_000_000_000 };
  const s = await open(dir, clock);
  const kept = await note(s, "Kept", clock.t);
  const gone = await note(s, "SecretTitle", clock.t);
  await s.pages.remove(gone.id);
  await s.pages.purge(gone.id);
  clock.t += DAY_MS;
  await s.day();
  // Out of the log itself at that day's sweep; one dated copy of the log, and the picture beside it, by the same time.
  expect(await holds(dir, "SecretTitle")).toEqual([BACKUP_PREFIX + clock.t]);
  expect(blobNames(dir)).toEqual([RETIRED_PREFIX + clock.t, RETIRED_PREFIX + clock.t + "/" + gone.hash, kept.hash].sort());
  expect((await logBackup(join(dir, "log"), [BACKUP_PREFIX, REMOVED_PREFIX], BACKUP_KEEP_MS))?.until).toBeGreaterThanOrEqual(clock.t + BACKUP_KEEP_MS);
  clock.t += BACKUP_KEEP_MS - 1;
  await s.day();
  expect((await holds(dir, "SecretTitle")).length).toBe(1);
  clock.t += 1;
  await s.day();
  // Old enough now, and found so for the first time: it goes at the next day's sweep.
  expect((await holds(dir, "SecretTitle")).length).toBe(1);
  clock.t += DAY_MS;
  await s.day();
  expect(logNames(dir)).toEqual(["changes.jsonl"]);
  expect(blobNames(dir)).toEqual([kept.hash]);
  expect(await holds(dir, "SecretTitle")).toEqual([]);
  expect((await s.pages.list()).map((p) => p.title)).toEqual(["Kept"]);
});

test("a younger safety copy does not keep a deleted note in the log: its lines alone go, and wait in a copy of their own", async () => {
  const dir = tempDirSync("lara-purge-copies-");
  const clock = { t: 1_700_000_000_000 };
  const s = await open(dir, clock);
  // Kept original ink is removed and compacted first: a whole copy of the log, holding both notes.
  await note(s, "Live", clock.t);
  await s.canvas.patchSettings({ ink: { original: "1d" } });
  await s.strokes.add("p1", JSON.stringify(stroke("ink-1")));
  await s.canvas.setRegion("p1", { id: "r1", rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["ink-1"] });
  await s.canvas.setState("p1", "r1", { state: "converted", result: { kind: "text", text: "a" }, by: "reader" });
  const first = await note(s, "FirstSecret", clock.t);
  clock.t += 2 * DAY_MS;
  await s.canvas.sweepInk();
  await s.log.compactPurged();
  const whole = BACKUP_PREFIX + clock.t;
  expect(logNames(dir)).toEqual(["changes.jsonl", whole]);
  // Eighteen days on the note is deleted for good, and more kept ink is due; the whole copy is still young.
  clock.t += 18 * DAY_MS;
  await s.strokes.add("p1", JSON.stringify(stroke("ink-2")));
  await s.canvas.setRegion("p1", { id: "r2", rect: { x: 0, y: 0, w: 50, h: 20 }, strokeIds: ["ink-2"] });
  await s.canvas.setState("p1", "r2", { state: "converted", result: { kind: "text", text: "b" }, by: "reader" });
  await s.pages.remove(first.id);
  await s.pages.purge(first.id);
  clock.t += 2 * DAY_MS;
  await s.day();
  const lines = REMOVED_PREFIX + clock.t;
  expect(logNames(dir)).toEqual(["changes.jsonl", whole, lines].sort());
  expect(await holds(dir, "FirstSecret")).toEqual([whole, lines].sort());
  // The kept ink waits as before: its bytes are still in the log.
  expect(await holds(dir, '"ink-2"')).toContain("changes.jsonl");
  // The lines kept are the note's as they were, each whole.
  const saved = (await Bun.file(join(dir, "log", lines)).text()).trimEnd().split("\n").map((l) => JSON.parse(l) as { entry: Entry });
  expect(saved.map((l) => l.entry.kind)).toEqual(["page.create", "stroke.add", "library.thumb", "page.remove"]);
  expect((await s.pages.list()).map((p) => p.title).sort()).toContain("Live");
  // The whole copy goes on its day, the lines 20 days later; then nothing of the note is left.
  clock.t += 10 * DAY_MS;
  await s.day();
  clock.t += DAY_MS;
  await s.day();
  // The ink that waited is compacted then, with a new whole copy: the note was out of the log by then.
  expect(await holds(dir, "FirstSecret")).toEqual([lines]);
  clock.t += 19 * DAY_MS;
  await s.day();
  clock.t += DAY_MS;
  await s.day();
  expect(await holds(dir, "FirstSecret")).toEqual([]);
  expect(blobNames(dir)).not.toContain(first.hash);
  // A log opened again reads the same.
  const again = await open(dir, clock);
  expect((await again.pages.list()).map((p) => p.title)).toEqual((await s.pages.list()).map((p) => p.title));
  expect(again.log.skipped).toBe(0);
});

test("a picture set aside that a live line names is never lost: it reads, is not asked for again, and is brought back before its folder goes", async () => {
  const dir = tempDirSync("lara-purge-copies-");
  const clock = { t: 1_700_000_000_000 };
  let s = await open(dir, clock);
  const n = await note(s, "Original", clock.t);
  await s.pages.remove(n.id);
  await s.pages.purge(n.id);
  await s.day();
  const bytes = encode("picture of Original");
  expect(s.blobs.size(n.hash)).toBeNull();
  // A copy of the note made on a device that was away names the same picture.
  await s.log.append([{ id: crypto.randomUUID(), device: "dev-2", seq: 1, time: clock.t, kind: "page.create", payload: { v: 1, page: "copy", title: "Copy" } }, { ...thumb("copy", n.hash, clock.t, "dev-2"), seq: 2 }]);
  expect(s.blobs.missing([n.hash])).toEqual([]);
  expect(await s.blobs.get(n.hash)).toEqual(bytes);
  // The same after a restart.
  s = await open(dir, clock);
  expect(s.blobs.missing([n.hash])).toEqual([]);
  expect(await s.blobs.get(n.hash)).toEqual(bytes);
  clock.t += DAY_MS;
  await s.day();
  expect(s.blobs.size(n.hash)).toBe(bytes.length);
  clock.t += 40 * DAY_MS;
  await s.day();
  clock.t += DAY_MS;
  await s.day();
  expect(blobNames(dir)).toEqual([n.hash]);
  expect(await s.blobs.get(n.hash)).toEqual(bytes);
});

test("a stop at any point of the compaction loses no other note and leaves no picture for good", async () => {
  for (const stopAt of ["rename", "set aside", "copy"] as const) {
    const dir = tempDirSync("lara-purge-copies-");
    const clock = { t: 1_700_000_000_000 };
    // The step throws, and nothing after it runs: as when the server is stopped there.
    const dead = async (): Promise<never> => {
      throw new Error("stopped");
    };
    const broken: LogFiles = { ...nodeLogFiles, ...(stopAt === "rename" ? { rename: dead } : {}), ...(stopAt === "copy" ? { link: dead } : {}), remove: async (p) => (p.endsWith("changes.jsonl") ? undefined : rm(p, { force: true })) };
    const a = await open(dir, clock, broken);
    const kept = await note(a, "Kept", clock.t);
    const gone = await note(a, "Gone", clock.t);
    await a.pages.remove(gone.id);
    await a.pages.purge(gone.id);
    await expect(a.log.compactPurged({ setAside: stopAt === "set aside" ? dead : (hs, at) => a.blobs.retire(hs, at) })).rejects.toThrow("stopped");
    // Started again: the same note is compacted the next day, and a month later nothing of it is left.
    clock.t += DAY_MS;
    const b = await open(dir, clock);
    expect(b.log.purgePending()).toBe(true);
    expect(await b.blobs.get(kept.hash)).not.toBeNull();
    await b.day();
    expect(b.log.purgePending()).toBe(false);
    clock.t += BACKUP_KEEP_MS;
    await b.day();
    clock.t += DAY_MS;
    await b.day();
    expect(blobNames(dir)).toEqual([kept.hash]);
    expect(logNames(dir).filter((x) => !x.includes(".tmp"))).toEqual(["changes.jsonl"]);
    expect((await b.pages.list()).map((p) => p.title)).toEqual(["Kept"]);
  }
});

test("small kept ink alone still waits for enough bytes; a note deleted for good does not", async () => {
  let ran = 0;
  let pending = false;
  let tidied = 0;
  const daily = startDailySweep({
    sweep: async () => 0,
    compact: { reclaimable: () => COMPACT_AT_BYTES - 1, pending: () => pending, run: async () => ((ran += 1), Promise.reject(new Error("no space"))), tidy: async () => (tidied += 1) },
    timer: { set: () => null, clear: () => undefined },
    log: () => undefined,
  });
  await daily.runNow();
  expect([ran, tidied]).toEqual([0, 1]);
  pending = true;
  // A compaction that fails keeps nothing from its day: the old copies still go.
  await daily.runNow();
  expect([ran, tidied]).toEqual([1, 2]);
});
