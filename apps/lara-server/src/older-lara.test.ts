/**
 * An older Lära beside notes that can be deleted for good. One already released cannot learn the format number, so the Mac
 * refuses its writes to such a note, says why, and keeps them; one that knows the number (lara-delat format.ts) stops by
 * itself when the notes are in a newer form. And the Mac rolled back to an older Lära: what that wrote is not lost.
 */
import { afterAll, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { encodeStroke } from "linje";
import { ACCEPT_FORMAT, cursorAt, type Entry, HEADER_FORMAT, type Json, KIND_LOG_FORMAT, LARA_FORMAT, OLD_CLIENT_WORDS, OLDER_WORDS, parsePairLink, signedHeaders, validatePullReply } from "lara-delat";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog, REMOVED_PREFIX } from "./changelog.ts";
import { openDeviceFormats } from "./device-formats.ts";
import { createDeviceRegistry } from "./devices.ts";
import { startServer } from "./index.ts";
import { guardRemovedPages } from "./page-guard.ts";
import { createPageStore } from "./pages.ts";
import { createRecovery } from "./recover.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { createStrokeStore } from "./store.ts";
import { handleSync, type SyncDeps } from "./sync.ts";
import { encode, memoryBlobFiles, memoryDeviceFiles, memoryLogFiles, memoryTextFile } from "./test-fakes.ts";
import { removeTempDirs, tempDirSync } from "./test-tmp.ts";

afterAll(removeTempDirs);

const stroke = (id: string): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: [{ x: 1, y: 2, t: 0, pressure: 0.4 }, { x: 3, y: 4, t: 8, pressure: 0.6 }] })) as Json;
const uuid = () => crypto.randomUUID();

async function server() {
  let clock = 1_700_000_000_000;
  let sent = 0;
  const devices = createDeviceRegistry({ files: memoryDeviceFiles() });
  const files = memoryLogFiles();
  const raw = await openChangeLog({ dir: "/data", files, backup: { now: () => clock } });
  const file = memoryTextFile();
  const formats = await openDeviceFormats(file);
  const deps: SyncDeps = {
    log: raw, blobs: await openBlobStore({ files: memoryBlobFiles() }), devices, nonces: createNonceMemory(), floor: await openReplayFloor({ files: memoryDeviceFiles() }),
    now: () => clock, newNonce: () => "reply-" + sent++, formatOf: (d) => formats.get(d),
  };
  const { link } = await devices.pair({ label: "dev", base: "https://mac.example.ts.net", randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 29 + k) & 255), now: () => clock });
  const who = parsePairLink(link);
  const call = async (method: string, target: string, body?: Uint8Array) => {
    clock += 1000;
    const headers = await signedHeaders({ secret: who.secret, device: who.device, method, pathWithQuery: target, nowSeconds: clock / 1000, nonce: "req-nonce-" + sent++, body: body ?? new Uint8Array() });
    const res = await handleSync(deps, new Request("http://127.0.0.1:1" + target, { method, headers, ...(body ? { body: new Uint8Array(body) } : {}) }));
    return { status: res.status, text: await res.text() };
  };
  let seq = 0;
  const entry = (kind: string, payload: Json): Entry => ({ id: uuid(), device: who.device, seq: ++seq, time: clock, kind, payload });
  const push = (entries: readonly Entry[]) => call("POST", "/sync/push", encode(JSON.stringify({ v: 1, applet: "lara", device: who.device, entries })));
  const pages = createPageStore({ log: guardRemovedPages(raw), now: () => clock, newId: uuid });
  const { id } = await pages.create({ title: "Gone" });
  await pages.remove(id);
  await pages.purge(id);
  return { who, raw, files, file, formats, call, entry, push, pages, gone: id };
}

test("an older device's restore and writes for a note deleted for good: refused with words, kept, and its next round goes on", async () => {
  const s = await server();
  const batch = [s.entry("page.restore", { v: 1, page: s.gone }), s.entry("stroke.add", { v: 1, page: s.gone, stroke: stroke("late") }), s.entry("page.create", { v: 1, page: "other", title: "Other" })];
  const first = await s.push(batch);
  expect([first.status, first.text]).toEqual([409, OLD_CLIENT_WORDS + "\n"]);
  // All of it is held: the note stays gone, the rest is stored, and the late lines are in the copy.
  expect(await s.pages.listAll()).toMatchObject({ pages: [{ id: "other" }], removed: [], purged: [s.gone] });
  expect((await s.raw.purgedLines()).map((l) => l.entry).filter((e) => e.device === s.who.device)).toEqual(batch.slice(0, 2));
  // The host starts its round again: nothing is new, so it goes on to pull.
  const again = await s.push(batch);
  expect(again.status).toBe(200);
  expect((JSON.parse(again.text) as { have: string[] }).have).toEqual(batch.map((e) => e.id));
  const pulled = validatePullReply(JSON.parse((await s.call("GET", "/sync/pull?applet=lara&device=" + s.who.device + "&after=" + cursorAt(0) + "&limit=500")).text));
  expect(pulled.entries.map((e) => e.kind)).toContain(KIND_LOG_FORMAT);
  // Writes for other notes are taken from it as ever.
  expect((await s.push([s.entry("page.rename", { v: 1, page: "other", title: "Mine" })])).status).toBe(200);
});

test("a device whose Lära said it knows the form is not refused: its late write is kept, and its round goes on at once", async () => {
  const s = await server();
  await s.formats.note(s.who.device, LARA_FORMAT);
  expect((await s.push([s.entry("stroke.add", { v: 1, page: s.gone, stroke: stroke("late") })])).status).toBe(200);
  expect((await s.raw.purgedLines()).some((l) => l.entry.kind === "stroke.add")).toBe(true);
  // Kept over a restart, and written once.
  await s.formats.note(s.who.device, LARA_FORMAT);
  expect(s.file.writes).toBe(1);
  expect((await openDeviceFormats(s.file)).get(s.who.device)).toBe(LARA_FORMAT);
  expect((await openDeviceFormats(memoryTextFile("{"))).get(s.who.device)).toBeNull();
});

test("a device never marks the form of the notes", async () => {
  const s = await server();
  const mark = s.entry(KIND_LOG_FORMAT, { v: 1, format: 99 });
  const { status, text } = await s.push([mark]);
  expect([status, (JSON.parse(text) as { have: string[] }).have]).toEqual([200, []]);
  expect(s.raw.format()).toBe(LARA_FORMAT);
});

test("on /api/: a client that says no number is told it is older, one that says it is told the note is gone; what both sent is kept", async () => {
  const dataDir = tempDirSync("lara-older-");
  const running = await startServer({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir, log: () => undefined, env: () => undefined });
  try {
    const base = "http://127.0.0.1:" + running.port;
    const post = async (path: string, body: unknown, accept?: string) => {
      const res = await fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...(accept !== undefined ? { Accept: accept } : {}) }, body: JSON.stringify(body) });
      return { status: res.status, form: res.headers.get(HEADER_FORMAT), body: (await res.json()) as { error?: string; message?: string; page?: { id: string } } };
    };
    const made = await post("/api/pages", { title: "Gone" });
    expect(made.form).toBe("1");
    const id = made.body.page!.id;
    await post("/api/pages/" + id + "/remove", {});
    await post("/api/pages/" + id + "/purge", {});
    const add = (sid: string) => ({ page: id, ops: [{ op: "add", stroke: stroke(sid) }] });
    const old = await post("/api/ops", add("from-old"));
    expect([old.status, old.form, old.body]).toEqual([409, "2", { error: "older", message: OLD_CLIENT_WORDS }]);
    expect((await post("/api/pages/" + id + "/restore", {})).body).toEqual({ error: "older", message: OLD_CLIENT_WORDS });
    expect((await post("/api/ops", add("from-new"), ACCEPT_FORMAT)).body.error).toBe("page-purged");
    // A client that knows less than the notes' form writes nothing anywhere.
    expect(await post("/api/pages", { title: "No" }, "application/json;lara-format=1")).toMatchObject({ status: 409, body: { error: "older", message: OLDER_WORDS } });
    const copies = readdirSync(join(dataDir, "log")).filter((n) => n.startsWith(REMOVED_PREFIX));
    expect(copies).toHaveLength(1);
    const kept = readFileSync(join(dataDir, "log", copies[0]!), "utf8");
    for (const sid of ["from-old", "from-new"]) expect(kept).toContain(sid);
  } finally {
    running.stop();
  }
});

test("a server that meets notes in a newer form starts, reads them, says so, and writes not one byte", async () => {
  const dataDir = tempDirSync("lara-older-");
  mkdirSync(join(dataDir, "log"));
  const path = join(dataDir, "log", "changes.jsonl");
  const line = (at: number, kind: string, payload: Json) => JSON.stringify({ at, entry: { id: uuid(), device: "mac-page", seq: at, time: 1000 + at, kind, payload } }) + "\n";
  writeFileSync(path, line(1, "page.create", { v: 1, page: "kept", title: "Kept" }) + line(2, KIND_LOG_FORMAT, { v: 1, format: LARA_FORMAT + 1 }) + line(3, "of.the.future", { v: 1 }));
  // A file an import would read, and a deleted project's worth of nothing: neither moves the log.
  writeFileSync(join(dataDir, "early.jsonl"), JSON.stringify({ op: "add", stroke: stroke("early") }) + "\n");
  const bytes = readFileSync(path, "utf8");
  const said: string[] = [];
  const running = await startServer({ port: 0, tailscale: false, allowHosts: [], dev: false, dataDir, log: (l) => said.push(l), env: () => undefined });
  try {
    const base = "http://127.0.0.1:" + running.port;
    const listed = await fetch(base + "/api/pages");
    expect(listed.headers.get(HEADER_FORMAT)).toBe(String(LARA_FORMAT + 1));
    expect(((await listed.json()) as { pages: { title: string }[] }).pages.map((p) => p.title)).toEqual(["Kept"]);
    expect((await fetch(base + "/api/canvas?page=kept")).status).toBe(200);
    for (const accept of [undefined, ACCEPT_FORMAT]) {
      const res = await fetch(base + "/api/pages", { method: "POST", headers: { "Content-Type": "application/json", Origin: base, ...(accept ? { Accept: accept } : {}) }, body: '{"title":"New"}' });
      expect([res.status, await res.json()]).toEqual([409, { error: "older", message: OLDER_WORDS }]);
    }
  } finally {
    running.stop();
  }
  expect(said.some((l) => l.includes(OLDER_WORDS))).toBe(true);
  expect(readFileSync(path, "utf8")).toBe(bytes);
  // A device's push is refused with the same words and nothing said held, so the device keeps it and sends it again.
  const s = await server();
  await s.raw.append([{ id: uuid(), device: "mac-page", seq: 900, time: 1, kind: KIND_LOG_FORMAT, payload: { v: 1, format: LARA_FORMAT + 1 } }]);
  expect(await s.push([s.entry("page.create", { v: 1, page: "x", title: "X" })])).toEqual({ status: 409, text: OLDER_WORDS + "\n" });
});

for (const compacted of [false, true]) {
  test("the Mac rolled back to an older Lära after a delete for good, " + (compacted ? "its lines compacted" : "its lines not compacted yet") + ": the note stays gone when the newer one runs again, and what the older one wrote comes back by the recovery", async () => {
    const dir = tempDirSync("lara-rollback-");
    const clock = { t: Date.now() };
    const now = () => clock.t;
    const open = async () => {
      const raw = await openChangeLog({ dir, backup: { now } });
      const log = guardRemovedPages(raw);
      const pages = createPageStore({ log, now, newId: uuid });
      return { raw, pages, strokes: createStrokeStore({ log, now, newId: uuid }), recovery: createRecovery({ log, now, newId: uuid, bringBack: async (t) => t.length }) };
    };
    let s = await open();
    const { id } = await s.pages.create({ title: "Gone" });
    await s.strokes.add(id, JSON.stringify(stroke("before")));
    await s.pages.remove(id);
    await s.pages.purge(id);
    if (compacted) await s.raw.compactPurged();
    // The older server knows no page.purge: it lists the note, lets it be restored, and writes on it, straight into the log.
    let at = s.raw.head();
    for (const [kind, payload] of [["page.restore", { v: 1, page: id }], ["stroke.add", { v: 1, page: id, stroke: stroke("on-the-older-one") }]] as const) {
      appendFileSync(join(dir, "log", "changes.jsonl"), JSON.stringify({ at: ++at, entry: { id: uuid(), device: "mac-page", seq: at + 100, time: clock.t, kind, payload } }) + "\n");
    }
    s = await open();
    expect(s.raw.skipped).toBe(0);
    expect(await s.pages.listAll()).toEqual({ pages: [], removed: [], purged: [id] });
    expect(await s.recovery.list()).toEqual([{ id, title: "Gone", strokes: 2, purged: expect.any(Number) as never }]);
    // The next compaction takes those lines out of the log, into a copy.
    await s.raw.compactPurged();
    expect(readFileSync(join(dir, "log", "changes.jsonl"), "utf8")).not.toContain("on-the-older-one");
    const back = await s.recovery.recover(id);
    if (typeof back === "string") throw new Error(back);
    expect([back.title, back.strokes, back.page === id]).toEqual(["Gone", 2, false]);
    expect((await s.strokes.changes(back.page, null)).strokes.map((x) => x.id)).toEqual(["before", "on-the-older-one"]);
    expect(await s.recovery.recover("no-such")).toBe("unknown");
    // Once every copy has gone there is nothing to bring back, and the recovery says so.
    for (const n of readdirSync(join(dir, "log"))) if (n !== "changes.jsonl") (await import("node:fs")).rmSync(join(dir, "log", n));
    expect(await s.recovery.recover(id)).toBe("gone");
    expect(await s.recovery.list()).toEqual([]);
  });
}
