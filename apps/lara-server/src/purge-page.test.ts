/**
 * Delete for good (lara-delat purge.ts), on the Mac and across sync: only a deleted page or project can be deleted for
 * good; after it nothing brings it back (the Mac's restore, its own writes, a late write or restore a device pushes);
 * a device never deletes for good itself; at compaction every line of the page becomes its stub while every other
 * line stays byte for byte, the dated copy of the old log is kept, and the pictures only it named are said freed; and a
 * synced device keeps no byte of it either.
 */
import { afterAll, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { encodeStroke } from "linje";
import { cursorAt, type Entry, foldPageListOf, type Json, KIND_PAGE_PURGE, PAGE_PURGED_WORDS, PagePurgedError, parsePairLink, signedHeaders, validateEntry, validatePullReply } from "lara-delat";
import { createFakeHost } from "../../lara-applet/src/fake-host.ts";
import { LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { nodeBlobFiles, openBlobStore, RETIRED_PREFIX } from "./blobs.ts";
import { BACKUP_PREFIX, openChangeLog } from "./changelog.ts";
import { createDeviceRegistry } from "./devices.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { createProjectsRoute } from "./projects.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { COMPACT_AT_BYTES, startDailySweep, type SweepTimer } from "./storage.ts";
import { createStrokeStore } from "./store.ts";
import { handleSync, type SyncDeps } from "./sync.ts";
import { counterIds, encode, memoryBlobFiles, memoryDeviceFiles, memoryLogFiles } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";

afterAll(removeTempDirs);

const strokeJson = (id: string, x = 1): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: Array.from({ length: 20 }, (_, i) => ({ x: x + i, y: 2 + i, t: i * 8, pressure: 0.5 })) })) as Json;
const stroke = (id: string): string => JSON.stringify(strokeJson(id));
const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
const LOG = "/data/log/changes.jsonl";

async function mac() {
  const files = memoryLogFiles();
  const clock = { t: 1_700_000_000_000 };
  const now = () => clock.t;
  const raw = await openChangeLog({ dir: "/data", files, backup: { now } });
  const log = guardRemovedPages(raw);
  const newId = counterIds();
  const pages = createPageStore({ log, now, newId });
  const strokes = createStrokeStore({ log, now, newId });
  return { files, clock, raw, log, pages, strokes, newId, now };
}

/** Each line of the log file by entry id, as its bytes. */
const lines = (files: ReturnType<typeof memoryLogFiles>, path = LOG): Map<string, string> => {
  const out = new Map<string, string>();
  for (const l of new TextDecoder().decode(files.data.get(path)!).split("\n")) if (l !== "") out.set((JSON.parse(l) as { entry: { id: string } }).entry.id, l);
  return out;
};

test("only a deleted page can be deleted for good; after it, no restore, write or second purge brings it back", async () => {
  const s = await mac();
  const a = await s.pages.create({ title: "Algebra" });
  const b = await s.pages.create({ title: "Biology" });
  await s.strokes.add(a.id, stroke("s1"));
  // A live page is refused, and an unknown one.
  expect(await s.pages.purge(a.id)).toBe("live");
  expect(await s.pages.purge("no-such-page")).toBe("unknown");
  expect(await s.pages.remove(a.id)).toBe(true);
  expect((await s.pages.listAll()).removed.map((p) => p.id)).toEqual([a.id]);
  expect(await s.pages.purge(a.id)).toBe("purged");
  // In neither list, and Recently deleted no longer holds it.
  const all = await s.pages.listAll();
  expect(all.pages.map((p) => p.id)).toEqual([b.id]);
  expect(all.removed).toEqual([]);
  // Never restored, never purged twice, and no write of the Mac's own lands on it.
  await expect(s.pages.restore(a.id)).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.pages.purge(a.id)).rejects.toBeInstanceOf(PagePurgedError);
  await expect(s.strokes.add(a.id, stroke("s2"))).rejects.toThrow(PAGE_PURGED_WORDS);
  await expect(s.pages.rename({ id: a.id, title: "Back" })).rejects.toBeInstanceOf(PagePurgedError);
  // Read as stubs at once, before any compaction: nothing of the page is given to anyone.
  const left = await s.raw.entriesOfPage(a.id);
  expect(left.map((e) => e.entry.kind).sort()).toEqual(["page.purge", "purged", "purged", "purged"]);
  expect(JSON.stringify(left)).not.toContain("Algebra");
  expect((await s.strokes.changes(a.id, null)).strokes).toEqual([]);
  // The other page is as it was.
  expect((await s.pages.list()).map((p) => p.title)).toEqual(["Biology"]);
  expect(s.raw.purgePending()).toBe(true);
});

test("compaction: every line of the page becomes its stub, every other line stays byte for byte, the old log is kept as a dated copy, and only the page's own pictures are freed", async () => {
  const s = await mac();
  const a = await s.pages.create({ title: "Algebra" });
  const b = await s.pages.create({ title: "Biology" });
  for (const id of ["a1", "a2", "a3"]) await s.strokes.add(a.id, stroke(id));
  for (const id of ["b1", "b2"]) await s.strokes.add(b.id, stroke(id));
  const thumb = (of: string, blob: string): Entry => ({ id: s.newId(), device: "dev-1", seq: Number(blob[0]) + (of === a.id ? 10 : 20), time: s.now(), kind: "library.thumb", payload: { v: 1, of, blob, bytes: 10, width: 8, height: 8, paper: "auto", strokes: 1 } });
  // A picture both pages name (a copy's), and one only the deleted page names; a section of text on each.
  await s.raw.append([thumb(a.id, H1), thumb(a.id, H2), thumb(b.id, H1)]);
  await s.raw.append([
    { id: s.newId(), device: "dev-1", seq: 40, time: s.now(), kind: "section.add", payload: { v: 1, page: a.id, section: "sa", order: "V", kind: "text", text: { blocks: [] }, show: "text" } as Json },
    { id: s.newId(), device: "dev-1", seq: 41, time: s.now(), kind: "settings.set", payload: { v: 1, patch: { ink: { original: "7d" } } } as Json },
  ]);
  await s.strokes.hide(b.id, JSON.stringify({ ids: ["b2"] }));
  await s.pages.remove(a.id);
  const before = lines(s.files);
  await s.pages.purge(a.id);
  const purgeId = s.raw.rows().at(-1)!.id;
  const oldBytes = new Uint8Array(s.files.data.get(LOG)!);
  expect(s.raw.reclaimable()).toBeGreaterThan(0);

  s.clock.t += 1000;
  const done = await s.raw.compactPurged();
  expect(done.stubbed).toBeGreaterThanOrEqual(8);
  expect(done.blobs).toEqual([H2]);
  expect(done.copiedAt).toBe(s.clock.t);
  const after = lines(s.files);
  // The same lines, in the same order, with the same at.
  expect([...after.keys()]).toEqual([...before.keys(), purgeId]);
  const aEntries = new Set([...before].filter(([, l]) => l.includes('"page":"' + a.id + '"') || l.includes('"of":"' + a.id + '"')).map(([id]) => id));
  expect(aEntries.size).toBeGreaterThanOrEqual(8);
  for (const [id, line] of after) {
    if (aEntries.has(id)) {
      const e = JSON.parse(line) as { at: number; entry: Entry };
      expect(e.entry.kind).toBe("purged");
      expect(e.entry.payload).toEqual({ v: 1, page: a.id });
      expect(e.at).toBe((JSON.parse(before.get(id)!) as { at: number }).at);
    } else if (id === purgeId) expect(line).toContain(KIND_PAGE_PURGE);
    // Every line of another page, and every line of no page, byte for byte.
    else expect(line).toBe(before.get(id)!);
  }
  // The old file, whole, under a dated name; nothing is pending now; a restart reads the same.
  const copy = [...s.files.data.keys()].find((k) => k.startsWith("/data/log/" + BACKUP_PREFIX))!;
  expect(copy).toBe("/data/log/" + BACKUP_PREFIX + s.clock.t);
  expect(s.files.data.get(copy)).toEqual(oldBytes);
  expect(s.raw.purgePending()).toBe(false);
  expect(s.raw.reclaimable()).toBe(0);
  const again = await openChangeLog({ dir: "/data", files: s.files, backup: { now: s.now } });
  expect(again.purgePending()).toBe(false);
  expect((await again.entriesOfPage(b.id)).length).toBe((await s.raw.entriesOfPage(b.id)).length);
  expect(new TextDecoder().decode(s.files.data.get(LOG)!)).not.toContain("Algebra");
});

test("the daily sweep compacts for a page deleted for good whatever its size, and sets its pictures aside until the copy goes", async () => {
  const dir = tempDirSync("lara-purge-blobs-");
  const blobs = await openBlobStore({ files: nodeBlobFiles(join(dir, "blobs")) });
  const png = encode("not a real picture, only bytes");
  const hash = new Bun.CryptoHasher("sha256").update(png).digest("hex");
  await blobs.put(hash, png);
  let pending = true;
  let ran = 0;
  const timer: SweepTimer & { run?: () => void } = { set: (run) => ((timer.run = run), 1), clear: () => undefined };
  const daily = startDailySweep({
    sweep: async () => 0,
    compact: {
      reclaimable: () => COMPACT_AT_BYTES - 1,
      pending: () => pending,
      run: async () => ((ran += 1), (pending = false), { before: 10, after: 5, blobs: [hash] }),
      retire: async (h) => void (await blobs.retire(h, 1_000)),
      tidy: async () => void (await blobs.tidy(1_000 + 30 * 86_400_000, 30 * 86_400_000)),
    },
    timer,
    log: () => undefined,
  });
  // Set aside at 1 000, and the tidy of the same run is 30 days on: it goes then, not before.
  await blobs.retire([], 0);
  await daily.runNow();
  daily.stop();
  expect(ran).toBe(1);
  expect(blobs.size(hash)).toBeNull();
  expect(readdirSync(join(dir, "blobs")).filter((n) => n.startsWith(RETIRED_PREFIX))).toEqual([]);
  // A younger set-aside folder stays.
  const fresh = await openBlobStore({ files: nodeBlobFiles(join(dir, "blobs2")) });
  await fresh.put(hash, png);
  expect(await fresh.retire([hash], 5_000)).toBe(1);
  expect(await fresh.tidy(5_000 + 29 * 86_400_000, 30 * 86_400_000)).toBe(0);
  expect(readdirSync(join(dir, "blobs2", RETIRED_PREFIX + 5000))).toEqual([hash]);
  expect(await fresh.tidy(5_000 + 30 * 86_400_000, 30 * 86_400_000)).toBe(1);
});

// ---- across sync ------------------------------------------------------------------------------------

async function server() {
  let clock = 1_700_000_000_000;
  let nonce = 0;
  const devices = createDeviceRegistry({ files: memoryDeviceFiles() });
  const blobs = await openBlobStore({ files: memoryBlobFiles() });
  const files = memoryLogFiles();
  const raw = await openChangeLog({ dir: "/data", files });
  const deps: SyncDeps = { log: raw, blobs, devices, nonces: createNonceMemory(), floor: await openReplayFloor({ files: memoryDeviceFiles() }), now: () => clock, newNonce: () => "reply-" + nonce++ };
  let seed = 0;
  const pair = async () => {
    seed += 1;
    const sd = seed;
    const { link } = await devices.pair({ label: "dev" + sd, base: "https://mac.example.ts.net", randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 29 + sd * 11 + k) & 255), now: () => clock });
    return parsePairLink(link);
  };
  let sent = 0;
  const call = async (who: { device: string; secret: string }, method: string, target: string, body?: Uint8Array) => {
    clock += 1000;
    const bytes = body ?? new Uint8Array();
    const headers = await signedHeaders({ secret: who.secret, device: who.device, method, pathWithQuery: target, nowSeconds: clock / 1000, nonce: "req-nonce-" + sent++, body: bytes });
    const response = await handleSync(deps, new Request("http://127.0.0.1:1" + target, { method, headers, ...(body ? { body: new Uint8Array(bytes) } : {}) }));
    return { status: response.status, text: await response.text() };
  };
  const log = guardRemovedPages(raw);
  const pages = createPageStore({ log, now: () => clock, newId: counterIds() });
  return { files, raw, log, pages, pair, call };
}
type Server = Awaited<ReturnType<typeof server>>;
type Paired = { device: string; secret: string };

function device(id: string) {
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }), device: id, now: () => 1_700_000_000_000 });
  const cache = new MemoryBoardCache();
  const board = new LogBoard({ host, cache });
  return { host, cache, board, cursor: cursorAt(0) };
}
type Device = ReturnType<typeof device>;

/** A sync round as Zephium runs it: this device's own entries pushed, the rest pulled into its log. */
async function round(s: Server, who: Paired, d: Device): Promise<{ have: string[] }> {
  const own = (await d.host.log.since(0, 500)).entries.filter((e) => e.device === who.device).map((e) => validateEntry({ id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload: e.payload }));
  let have: string[] = [];
  if (own.length > 0) {
    const pushed = await s.call(who, "POST", "/sync/push", encode(JSON.stringify({ v: 1, applet: "lara", device: who.device, entries: own })));
    if (pushed.status !== 200) throw new Error("push " + pushed.status + ": " + pushed.text);
    have = (JSON.parse(pushed.text) as { have: string[] }).have;
  }
  const pulled = await s.call(who, "GET", "/sync/pull?applet=lara&device=" + who.device + "&after=" + d.cursor + "&limit=500");
  const reply = validatePullReply(JSON.parse(pulled.text));
  d.host.pull(reply.entries as never);
  d.cursor = reply.cursor;
  await d.board.refresh();
  return { have };
}

test("a device away during the purge: its late write and late restore are kept as stubs alone, said held, and the page never comes back; its board drops the page", async () => {
  const s = await server();
  const one = await s.pair();
  const two = await s.pair();
  const d1 = device(one.device);
  const d2 = device(two.device);
  await d1.board.append("page.create", { v: 1, page: "alg", title: "Algebra" });
  await d1.board.append("stroke.add", { v: 1, page: "alg", stroke: strokeJson("s1") });
  await d1.board.append("page.create", { v: 1, page: "bio", title: "Biology" });
  await round(s, one, d1);
  await round(s, two, d2);
  expect(foldPageListOf(d2.board.entries()).pages.map((p) => p.id).sort()).toEqual(["alg", "bio"]);
  // The Mac deletes it, then deletes it for good, while the second device is away and writes on it.
  expect(await s.pages.remove("alg")).toBe(true);
  expect(await s.pages.purge("alg")).toBe("purged");
  const late = await d2.board.append("stroke.add", { v: 1, page: "alg", stroke: strokeJson("late", 9) });
  const back = await d2.board.append("page.restore", { v: 1, page: "alg" });
  const { have } = await round(s, two, d2);
  // Said held, so the device does not send them for ever; stored as stubs, so nothing of them is on the Mac.
  expect(have).toEqual(expect.arrayContaining([late.entry.id, back.entry.id]));
  const stored = (await s.raw.select((r) => r.id === late.entry.id || r.id === back.entry.id)).map((e) => e.entry.kind);
  expect(stored).toEqual(["purged", "purged"]);
  expect(new TextDecoder().decode(s.files.data.get(LOG)!)).not.toContain('"late"');
  const list = await s.pages.listAll();
  expect(list.pages.map((p) => p.id)).toEqual(["bio"]);
  expect(list.removed).toEqual([]);
  // Both devices, once synced, keep no byte of the page, and list it nowhere.
  await round(s, one, d1);
  for (const d of [d1, d2]) {
    const pl = foldPageListOf(d.board.entries());
    expect(pl.pages.map((p) => p.id)).toEqual(["bio"]);
    expect(pl.removed).toEqual([]);
    const ofAlg = d.board.entries().filter((e) => JSON.stringify(e.entry.payload).includes('"alg"'));
    expect(ofAlg.every((e) => e.entry.kind === "purged" || e.entry.kind === "page.purge")).toBe(true);
    expect(JSON.stringify(d.cache.value)).not.toContain('"stroke"');
    // A write on it from the device itself is refused at once.
    await expect(d.board.append("stroke.add", { v: 1, page: "alg", stroke: strokeJson("again") })).rejects.toBeInstanceOf(PagePurgedError);
  }
});

test("a device cannot delete for good: its page.purge, project.purge, or a stub of a live page is not stored and not said held", async () => {
  const s = await server();
  const one = await s.pair();
  const d1 = device(one.device);
  await d1.board.append("page.create", { v: 1, page: "bio", title: "Biology" });
  await round(s, one, d1);
  // Written into the host log past the board's checks, as a faulty or hostile device would.
  const bad = [
    await d1.host.log.append({ kind: "page.purge", payload: { v: 1, page: "bio" } }),
    await d1.host.log.append({ kind: "project.purge", payload: { v: 1, project: "geo" } }),
    await d1.host.log.append({ kind: "purged", payload: { v: 1, page: "bio" } }),
  ];
  const ok = await d1.host.log.append({ kind: "page.rename", payload: { v: 1, page: "bio", title: "Biology 2" } });
  const { have } = await round(s, one, d1);
  for (const b of bad) expect(have).not.toContain(b.id);
  expect(have).toContain(ok.id);
  expect(s.raw.rows().some((r) => r.kind === "page.purge" || r.kind === "project.purge" || r.kind === "purged")).toBe(false);
  expect((await s.pages.list()).map((p) => p.title)).toEqual(["Biology 2"]);
});

test("a deleted project deleted for good: only a deleted one; its own entries read as stubs; a late restore never brings it back", async () => {
  const s = await mac();
  const route = createProjectsRoute({ log: s.log, known: async () => [], now: s.now, newId: s.newId });
  const post = async (path: string, body: unknown) => {
    const r = (await route.post(path, JSON.stringify(body)))!;
    return { status: r.status, body: (await r.json()) as { id?: string; view?: { removed?: { id: string }[]; projects?: { id: string }[] }; error?: string } };
  };
  const made = await post("/api/projects/entry", { v: 1, kind: "parm.project.set", payload: { v: 1, project: "geo", name: "Geometry", order: "V", base: [] } });
  expect(made.status).toBe(200);
  expect((await post("/api/projects/geo/purge", {})).body.error).toBe("project-live");
  const removed = await post("/api/projects/entry", { v: 1, kind: "parm.project.remove", payload: { v: 1, project: "geo", base: [made.body.id] } });
  expect(removed.status).toBe(200);
  expect(removed.body.view?.removed?.map((p) => p.id)).toEqual(["geo"]);
  const gone = await post("/api/projects/geo/purge", {});
  expect(gone.status).toBe(200);
  expect(gone.body.view?.removed).toEqual([]);
  expect((await post("/api/projects/geo/purge", {})).status).toBe(404);
  const own = await s.raw.select((r) => r.kind === "project.purge" || r.kind === "purged");
  expect(own.map((e) => e.entry.kind)).toEqual(["purged", "purged", "project.purge"]);
  expect(JSON.stringify(own)).not.toContain("Geometry");
  // A restore written late (as a device away would have written it) is refused here, and never lists the project.
  const late = await post("/api/projects/entry", { v: 1, kind: "parm.project.set", payload: { v: 1, project: "geo", restore: true, base: [removed.body.id] } }).catch((e: Error) => ({ status: 409, body: { error: e.name } }));
  expect(late.status).toBe(409);
  const view = (await (await route.get("/api/projects"))!.json()) as { removed: unknown[]; projects: { id: string }[] };
  expect(view.removed).toEqual([]);
  expect(view.projects.map((p) => p.id)).not.toContain("geo");
});
