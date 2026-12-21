/**
 * Nothing written to a note deleted for good is thrown away without a copy, only Lära's own copies are ever removed, and
 * only when they are truly old: by the time in the name, by the file's own time, and at two sweeps most of a day apart.
 */
import { afterAll, expect, test } from "bun:test";
import { mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeStroke } from "linje";
import { type Entry, type Json, KIND_LOG_FORMAT, LARA_FORMAT, OLDER_WORDS, OlderLaraError, PagePurgedError } from "lara-delat";
import { nodeBlobFiles, openBlobStore, RETIRED_PREFIX } from "./blobs.ts";
import { createCanvasStore } from "./canvas.ts";
import { BACKUP_KEEP_MS, BACKUP_PREFIX, DUE_FILE, openChangeLog, REMOVED_PREFIX } from "./changelog.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { createRecovery } from "./recover.ts";
import { DAY_MS, logBackup } from "./storage.ts";
import { createStrokeStore } from "./store.ts";
import { counterIds, encode, memoryLogFiles } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";

afterAll(removeTempDirs);

const T0 = 1_700_000_000_000;
const stroke = (id: string): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] })) as Json;
const LOG = "/data/log/changes.jsonl";

async function mac(files = memoryLogFiles(), clock = { t: T0 }) {
  const now = () => clock.t;
  const raw = await openChangeLog({ dir: "/data", files, backup: { now } });
  const log = guardRemovedPages(raw);
  const newId = () => crypto.randomUUID();
  let seq = 0;
  const device = (kind: string, payload: Json): Entry => ({ id: newId(), device: "dev-1", seq: ++seq, time: clock.t, kind, payload });
  const pages = createPageStore({ log, now, newId });
  const purged = async (title: string): Promise<string> => {
    const { id } = await pages.create({ title });
    await pages.remove(id);
    clock.t += 1000;
    await pages.purge(id);
    return id;
  };
  const text = (path: string) => new TextDecoder().decode(files.data.get(path) ?? new Uint8Array());
  const copies = (prefix = "changes.jsonl.") => [...files.data.keys()].filter((k) => k.startsWith("/data/log/" + prefix)).map((k) => k.slice("/data/log/".length)).sort();
  return { files, clock, raw, log, pages, device, purged, text, copies, strokes: createStrokeStore({ log, now, newId }), canvas: createCanvasStore({ log, now, newId }) };
}

test("a late write to a note deleted for good: its own line is in a dated copy before its stub is in the log, one copy for a day", async () => {
  const s = await mac();
  const p = await s.purged("Algebra");
  s.clock.t += 60_000;
  const late = s.device("stroke.add", { v: 1, page: p, stroke: stroke("late-1") });
  const { added } = await s.raw.append([late]);
  expect(added.map((x) => x.entry.kind)).toEqual(["purged"]);
  expect(s.text(LOG)).not.toContain("late-1");
  const first = REMOVED_PREFIX + s.clock.t;
  expect(s.copies()).toEqual([first]);
  expect(s.text("/data/log/" + first).trim()).toBe(JSON.stringify({ at: added[0]!.at, entry: late }));
  // Sent again (a reply lost): held, so not copied twice. More in the same day: the same copy. The day after: its own.
  await s.raw.append([late]);
  s.clock.t += 3_600_000;
  await s.raw.append([s.device("stroke.hide", { v: 1, page: p, ids: ["late-1"] })]);
  expect(s.copies()).toEqual([first]);
  s.clock.t += DAY_MS;
  await s.raw.append([s.device("note.text", { v: 1, page: p, note: "n1", text: "late words" })]);
  expect(s.copies()).toEqual([first, REMOVED_PREFIX + s.clock.t]);
  expect((await s.raw.purgedLines()).map((l) => l.entry.kind)).toEqual(["page.create", "page.remove", "stroke.add", "stroke.hide", "note.text"]);
});

test("a copy that cannot be written stores nothing: the write is not said held, and works when it is sent again", async () => {
  const s = await mac();
  const p = await s.purged("Algebra");
  const late = s.device("stroke.add", { v: 1, page: p, stroke: stroke("late") });
  const before = s.text(LOG);
  s.files.failNextAfter = 10;
  await expect(s.raw.append([late])).rejects.toThrow("no space left");
  expect(s.text(LOG)).toBe(before);
  // The copy holds a cut line now; the next line stands on its own.
  expect((await s.raw.append([late])).added).toHaveLength(1);
  expect((await s.raw.purgedLines()).filter((l) => l.entry.id === late.id)).toHaveLength(1);
});

test("what the server itself refuses for such a note is kept too: strokes, a section, a typed result; not where a page was scrolled", async () => {
  const s = await mac();
  const p = await s.purged("Algebra");
  await expect(s.strokes.applyOps(p, [{ op: "add", stroke: stroke("typed-late") }, { op: "hide", id: "x" }], { inkStored: true })).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.canvas.setRegion(p, { id: "r1", rect: { x: 0, y: 0, w: 5, h: 5 }, strokeIds: ["typed-late"] })).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.canvas.setState(p, "r1", { state: "converted", result: { kind: "text", text: "by hand" }, by: "person" })).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.canvas.removeRegion(p, "r1")).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.canvas.setView(p, { x: 1, y: 2, zoom: 1 })).rejects.toBeInstanceOf(PagePurgedError);
  expect((await s.raw.purgedLines()).map((l) => l.entry.kind).slice(2)).toEqual(["stroke.add", "stroke.hide", "canvas.region.set", "canvas.region.state", "canvas.region.remove"]);
  // On a note that is there, a section it does not hold is still just not there.
  const live = (await s.pages.create({ title: "Live" })).id;
  expect(await s.canvas.setState(live, "no", { state: "converted", result: { kind: "text", text: "t" }, by: "person" })).toBeNull();
  expect(await s.canvas.removeRegion(live, "no")).toBe(false);
});

test("a late copy goes by the same rule as the others, 30 days after its last line", async () => {
  const s = await mac();
  const p = await s.purged("Algebra");
  await s.raw.append([s.device("stroke.add", { v: 1, page: p, stroke: stroke("late") })]);
  const name = "/data/log/" + s.copies(REMOVED_PREFIX)[0]!;
  // More came half a day later, into the same copy.
  s.files.modifiedAt.set(name, s.clock.t + DAY_MS / 2);
  s.clock.t += BACKUP_KEEP_MS;
  expect(await s.raw.tidyCopies()).toBe(0);
  s.clock.t += DAY_MS;
  expect(await s.raw.tidyCopies()).toBe(0);
  s.clock.t += DAY_MS;
  expect(await s.raw.tidyCopies()).toBe(1);
  expect(s.files.data.has(name)).toBe(false);
});

test("a late picture is set aside with the late line that names it, and goes with it; never while a line of the log names it", async () => {
  const dir = tempDirSync("lara-safety-copies-");
  const clock = { t: Date.now() };
  const log = await openChangeLog({ dir, backup: { now: () => clock.t } });
  const blobs = await openBlobStore({ files: nodeBlobFiles(join(dir, "blobs")) });
  const pages = createPageStore({ log, now: () => clock.t, newId: () => crypto.randomUUID() });
  const { id } = await pages.create({ title: "Gone" });
  await pages.remove(id);
  await pages.purge(id);
  const bytes = encode("a late picture");
  const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  await blobs.put(hash, bytes);
  await log.append([{ id: crypto.randomUUID(), device: "dev-1", seq: 1, time: clock.t, kind: "library.thumb", payload: { v: 1, of: id, blob: hash, bytes: bytes.length, width: 8, height: 8, paper: "auto", strokes: 1 } }]);
  const tidy = () => log.tidyCopies((o) => blobs.tidy(o));
  await tidy();
  expect(blobs.size(hash)).toBeNull();
  expect(await blobs.get(hash)).toEqual(bytes);
  expect(readdirSync(join(dir, "blobs")).filter((n) => n.startsWith(RETIRED_PREFIX))).toHaveLength(1);
  for (let i = 0; i < 3; i++) {
    clock.t += i === 0 ? BACKUP_KEEP_MS + DAY_MS : DAY_MS;
    await tidy();
  }
  expect(await blobs.get(hash)).toBeNull();
  expect(readdirSync(join(dir, "blobs"))).toEqual([]);
});

test("only a name with a 13-digit time is Lära's: any other is never removed, counted or taken for a young copy", async () => {
  const dir = tempDirSync("lara-safety-copies-");
  const clock = { t: T0 };
  const log = await openChangeLog({ dir, backup: { now: () => clock.t } });
  const pages = createPageStore({ log, now: () => clock.t, newId: () => crypto.randomUUID() });
  const { id } = await pages.create({ title: "Gone" });
  await pages.remove(id);
  await pages.purge(id);
  const others = ["20261220", "1", "my-copy", "2026-12-20", "17000000000000", "1700000000000.bak"].map((n) => BACKUP_PREFIX + n);
  for (const n of others) (writeFileSync(join(dir, "log", n), "mine"), utimesSync(join(dir, "log", n), 1, 1));
  mkdirSync(join(dir, "blobs", RETIRED_PREFIX + "20261220"), { recursive: true });
  // They hold up no compaction and are not counted in Storage.
  const done = await log.compactPurged();
  expect(done.waitUntil).toBeUndefined();
  const own = BACKUP_PREFIX + done.copiedAt;
  utimesSync(join(dir, "log", own), T0 / 1000, T0 / 1000);
  expect((await logBackup(join(dir, "log"), [BACKUP_PREFIX, REMOVED_PREFIX], BACKUP_KEEP_MS))!.until).toBe(done.copiedAt! + BACKUP_KEEP_MS);
  const blobs = await openBlobStore({ files: nodeBlobFiles(join(dir, "blobs")) });
  for (const days of [400, 1, 1]) {
    clock.t += days * DAY_MS;
    await log.tidyCopies((o) => blobs.tidy(o));
  }
  expect(readdirSync(join(dir, "log")).filter((n) => n !== DUE_FILE).sort()).toEqual(["changes.jsonl", ...others].sort());
  expect(readdirSync(join(dir, "blobs"))).toEqual([RETIRED_PREFIX + "20261220"]);
});

test("a clock wrong for one sweep removes nothing, nor does a name alone: the file's own time must be old too", async () => {
  const s = await mac();
  await s.purged("Algebra");
  await s.raw.compactPurged();
  const [copy] = s.copies(BACKUP_PREFIX);
  const name = "/data/log/" + copy;
  // A month ahead by mistake, then right again; and once more, a week later.
  for (let i = 0; i < 2; i++) {
    s.clock.t += 31 * DAY_MS;
    expect(await s.raw.tidyCopies()).toBe(0);
    s.clock.t -= 30 * DAY_MS;
    expect(await s.raw.tidyCopies()).toBe(0);
  }
  expect(s.copies(BACKUP_PREFIX)).toEqual([copy!]);
  // Truly a month on, over a restart in between; but the file was written to since.
  s.files.modifiedAt.set(name, s.clock.t);
  s.clock.t += 29 * DAY_MS;
  expect(await s.raw.tidyCopies()).toBe(0);
  s.clock.t += 2 * DAY_MS;
  expect(await s.raw.tidyCopies()).toBe(0);
  const again = await mac(s.files, s.clock);
  s.clock.t += 3_600_000;
  expect(await again.raw.tidyCopies()).toBe(0);
  s.clock.t += DAY_MS;
  expect(await again.raw.tidyCopies()).toBe(1);
  expect(s.copies()).toEqual([]);
});

test("a copy made while the clock is behind is named by the newest time the Mac wrote, so it is not old once the clock is right", async () => {
  const s = await mac();
  const p = await s.purged("Algebra");
  const right = s.clock.t;
  s.clock.t = right - 60 * DAY_MS;
  await s.raw.append([s.device("stroke.add", { v: 1, page: p, stroke: stroke("late") })]);
  const { copiedAt } = await s.raw.compactPurged();
  expect(copiedAt).toBeGreaterThanOrEqual(right);
  expect(s.copies().every((n) => Number(n.slice(-13)) >= right)).toBe(true);
  s.clock.t = right + DAY_MS;
  await s.raw.tidyCopies();
  s.clock.t += DAY_MS;
  expect(await s.raw.tidyCopies()).toBe(0);
  expect(s.copies()).toHaveLength(2);
});

test("a recovered note's stroke from a device whose clock ran ahead is dated now, so later copies are named by today; the note's pin comes back too", async () => {
  const s = await mac();
  const recovery = createRecovery({ log: s.log, now: () => s.clock.t, newId: () => crypto.randomUUID(), bringBack: async (t) => t.length });
  const { id } = await s.pages.create({ title: "Algebra" });
  const early = T0 - DAY_MS;
  await s.raw.append([
    { ...s.device("stroke.add", { v: 1, page: id, stroke: stroke("early") }), time: early },
    { ...s.device("stroke.add", { v: 1, page: id, stroke: stroke("ahead") }), time: T0 + 400 * DAY_MS },
    s.device("library.pin", { v: 1, of: id, pinned: true }),
  ]);
  await s.pages.remove(id);
  await s.pages.purge(id);
  await s.raw.compactPurged();
  s.clock.t += DAY_MS;
  const back = await recovery.recover(id);
  if (typeof back === "string") throw new Error(back);
  const times = (await s.raw.entriesOfPage(back.page)).filter((l) => l.entry.kind === "stroke.add").map((l) => l.entry.time);
  expect(times).toEqual([early, s.clock.t]);
  expect((await s.raw.all()).filter((l) => l.entry.kind === "library.pin").map((l) => (l.entry.payload as { of: string }).of)).toEqual([back.page]);
  s.clock.t += 60 * DAY_MS;
  await s.purged("Biology");
  await s.raw.compactPurged();
  expect(s.copies(BACKUP_PREFIX).at(-1)).toBe(BACKUP_PREFIX + s.clock.t);
});

test("the first delete for good marks the log's form, once; a log with none is form 1", async () => {
  const s = await mac();
  expect(s.raw.format()).toBe(1);
  await s.purged("Algebra");
  await s.purged("Biology");
  expect(s.raw.format()).toBe(LARA_FORMAT);
  const kinds = s.raw.rows().map((r) => r.kind);
  expect(kinds.filter((k) => k === KIND_LOG_FORMAT)).toHaveLength(1);
  expect(kinds.indexOf(KIND_LOG_FORMAT)).toBe(kinds.indexOf("page.purge") - 1);
  expect((await mac(s.files, s.clock)).raw.format()).toBe(LARA_FORMAT);
});

test("a log in a newer form is read and never written, compacted or tidied", async () => {
  const s = await mac();
  await s.pages.create({ title: "Kept" });
  const p = await s.purged("Algebra");
  await s.raw.append([{ id: crypto.randomUUID(), device: "mac-page", seq: 900, time: s.clock.t, kind: KIND_LOG_FORMAT, payload: { v: 1, format: LARA_FORMAT + 1 } }]);
  const bytes = s.text(LOG);
  const again = await mac(s.files, s.clock);
  expect((await again.pages.list()).map((x) => x.title)).toEqual(["Kept"]);
  await expect(again.pages.create({ title: "New" })).rejects.toThrow(OLDER_WORDS);
  await expect(again.raw.append([again.device("stroke.add", { v: 1, page: p, stroke: stroke("late") })])).rejects.toBeInstanceOf(OlderLaraError);
  await expect(again.raw.compactPurged()).rejects.toBeInstanceOf(OlderLaraError);
  s.clock.t += 90 * DAY_MS;
  expect(await again.raw.tidyCopies()).toBe(0);
  expect(await again.canvas.sweepInk()).toBe(0);
  expect(s.text(LOG)).toBe(bytes);
  expect(s.copies()).toEqual([]);
});

test("ids of late lines and of the log never clash: a counter's ids are read back once each", async () => {
  const files = memoryLogFiles();
  const log = await openChangeLog({ dir: "/data", files, backup: { now: () => T0 } });
  const pages = createPageStore({ log, now: () => T0, newId: counterIds() });
  const { id } = await pages.create({ title: "Gone" });
  await pages.remove(id);
  await pages.purge(id);
  const before = await log.purgedLines();
  await log.compactPurged();
  // Read from the log while it waits, from the copy after: the same lines.
  expect(await log.purgedLines()).toEqual(before);
});
