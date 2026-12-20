/**
 * A purged stroke across sync and a compaction, with two devices and the server's own code. The one rule (lara-delat
 * isPurgedStubAdd): a stub is the purge of its stroke, carried in the add's place. So /sync/pull sends the stub to a
 * device that had not seen the add; a device that still held the whole stroke drops its bytes when the purge comes
 * (lara-delat stubPurged); a push may carry a stub (a device that compacted its own copy and sends again) and the
 * batch is not refused; and every fold, on the Mac's index and on a device, gives the same page before and after.
 */
import { expect, test } from "bun:test";
import { encodeStroke } from "linje";
import { erasedGroups, type Entry, foldPages, foldStrokes, isPurgedStub, type Json, type LoggedEntry, outlineStroke, pageRowsOf, parsePairLink, purgedStub, signedHeaders, validateEntry, validatePullReply } from "lara-delat";
import { createFakeHost } from "../../lara-applet/src/fake-host.ts";
import { checkPayload, LogBoard, MemoryBoardCache } from "../../lara-sida/src/log-board.ts";
import { openBlobStore } from "./blobs.ts";
import { openChangeLog } from "./changelog.ts";
import { createDeviceRegistry } from "./devices.ts";
import { createNonceMemory, openReplayFloor } from "./replay.ts";
import { createStrokeStore } from "./store.ts";
import { checkEntry, handleSync, type SyncDeps } from "./sync.ts";
import { counterIds, encode, memoryBlobFiles, memoryDeviceFiles, memoryLogFiles } from "./test-fakes.ts";

const stroke = (id: string, x = 1): Json =>
  JSON.parse(encodeStroke({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2, seed: 1, device: "pencil" }, samples: Array.from({ length: 30 }, (_, i) => ({ x: x + i, y: 2 + i, t: i * 8, pressure: 0.5 })) })) as Json;

async function server() {
  let clock = 1_700_000_000_000;
  let nonce = 0;
  const devices = createDeviceRegistry({ files: memoryDeviceFiles() });
  const blobs = await openBlobStore({ files: memoryBlobFiles() });
  const log = await openChangeLog({ dir: "/data", files: memoryLogFiles() });
  const deps: SyncDeps = { log, blobs, devices, nonces: createNonceMemory(), floor: await openReplayFloor({ files: memoryDeviceFiles() }), now: () => clock, newNonce: () => "reply-" + nonce++ };
  let seed = 0;
  const pair = async () => {
    seed += 1;
    const s = seed;
    const { link } = await devices.pair({ label: "dev" + s, base: "https://mac.tail1.ts.net", randomBytes: (k) => new Uint8Array(k).map((_, i) => (i * 29 + s * 11 + k) & 255), now: () => clock });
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
  const store = createStrokeStore({ log, now: () => clock, newId: counterIds() });
  return { log, store, pair, call };
}

type Server = Awaited<ReturnType<typeof server>>;
type Paired = { device: string; secret: string };

/** A device: Zephium's log (the fake host) and the page's board over it. */
function device(id: string) {
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }), device: id, now: () => 1_700_000_000_000 });
  const cache = new MemoryBoardCache();
  const board = new LogBoard({ host, cache });
  return { host, cache, board };
}
type Device = ReturnType<typeof device>;

/** A sync round as Zephium runs it: push this device's own entries, then pull the rest into its log. */
async function round(s: Server, who: Paired, d: Device, cursor: string): Promise<{ push: number; cursor: string; pulled: Entry[] }> {
  const own = (await d.host.log.since(0, 500)).entries.filter((e) => e.device === who.device).map((e) => validateEntry({ id: e.id, device: e.device, seq: e.seq, time: e.time, kind: e.kind, payload: e.payload }));
  const push = own.length === 0 ? 200 : (await s.call(who, "POST", "/sync/push", encode(JSON.stringify({ v: 1, applet: "lara", device: who.device, entries: own })))).status;
  const pulled = await s.call(who, "GET", "/sync/pull?applet=lara&device=" + who.device + "&after=" + cursor + "&limit=500");
  if (pulled.status !== 200) throw new Error("pull " + pulled.status + ": " + pulled.text);
  const reply = validatePullReply(JSON.parse(pulled.text));
  d.host.pull(reply.entries as never);
  await d.board.refresh();
  return { push, cursor: reply.cursor, pulled: [...reply.entries] };
}

const visible = (entries: readonly LoggedEntry[]) => foldStrokes(entries, "p1", outlineStroke);
const ids = (list: readonly { id: string }[]) => list.map((s) => s.id).sort();

test("a purge across a compaction: the stub travels by pull, a device that held the stroke drops it, and every fold agrees", async () => {
  const s = await server();
  const ipad = await s.pair();
  const phone = await s.pair();
  const a = device(ipad.device);
  const b = device(phone.device);
  await a.board.open();
  await b.board.open();
  for (const [id, x] of [["s1", 1], ["s2", 50]] as const) await a.board.append("stroke.add", { v: 1, page: "p1", stroke: stroke(id, x) });

  // The phone sees the whole stroke first.
  const first = await round(s, phone, b, "");
  expect(first.pulled).toEqual([]);
  expect((await round(s, ipad, a, "")).push).toBe(200);
  const early = await round(s, phone, b, first.cursor);
  expect(ids(visible(b.board.entries()).strokes)).toEqual(["s1", "s2"]);

  // The Mac removes s1 for good, then gives its bytes back.
  await s.log.appendLocal((turn) => [{ id: "99999999-0000-4000-8000-000000000001", device: "mac-page", seq: turn.nextSeq("mac-page"), time: 5, kind: "stroke.purge", payload: { v: 1, page: "p1", ids: ["s1"], region: "r1", days: 0 } }]);
  const macBefore = { list: await s.store.list("p1"), changes: await s.store.changes("p1", null), pages: foldPages({ rows: s.log.rows(), titled: [] }) };
  expect((await s.log.compactPurged()).stubbed).toBe(1);
  const macAfter = { list: await s.store.list("p1"), changes: await s.store.changes("p1", null), pages: foldPages({ rows: s.log.rows(), titled: [] }) };
  expect({ ...macAfter, changes: { ...macAfter.changes, cursor: "" } }).toEqual({ ...macBefore, changes: { ...macBefore.changes, cursor: "" } });
  expect(ids(macAfter.list.strokes)).toEqual(["s2"]);
  expect(macAfter.changes.hidden).toEqual(["s1"]);

  // The phone, which held the whole stroke, gets the purge and keeps only the stub.
  await round(s, phone, b, early.cursor);
  const heldOnPhone = b.board.entries().filter((e) => e.entry.kind === "stroke.add" && (e.entry.payload as { stroke: { id: string } }).stroke.id === "s1");
  expect(heldOnPhone.length).toBe(1);
  expect(isPurgedStub((heldOnPhone[0]!.entry.payload as { stroke: unknown }).stroke)).toBe(true);
  expect(JSON.stringify(b.cache.value)).not.toContain('"samples"'.slice(0, 0) + "pressure\":0.5,\"t\":0,\"x\":1,");

  // A third device that never saw the add pulls after the compaction: it gets the stub, not the stroke.
  const lateWho = await s.pair();
  const fresh = device(lateWho.device);
  await fresh.board.open();
  const pulled = (await round(s, lateWho, fresh, "")).pulled;
  const s1 = pulled.find((e) => e.kind === "stroke.add" && (e.payload as { stroke: { id: string } }).stroke.id === "s1")!;
  expect(isPurgedStub((s1.payload as { stroke: unknown }).stroke)).toBe(true);

  // Every fold of the page is the same: the Mac, the phone that held the stroke, the device that only had the stub.
  for (const d of [b, fresh]) {
    const f = visible(d.board.entries());
    expect(ids(f.strokes)).toEqual(["s2"]);
    expect(f.hidden).toEqual(["s1"]);
    expect(f.skipped).toBe(0);
    expect(foldPages({ rows: pageRowsOf(d.board.entries()), titled: [] })).toEqual(macAfter.pages);
  }

  // The iPad compacted its own copy when it pulled the purge; it sends its entries again (a lost reply): the stub
  // and a new stroke go in one batch, and neither is refused.
  await round(s, ipad, a, "");
  const mine = a.board.entries().filter((e) => e.entry.device === ipad.device);
  expect(mine.some((e) => isPurgedStub((e.entry.payload as { stroke: unknown }).stroke))).toBe(true);
  await a.board.append("stroke.add", { v: 1, page: "p1", stroke: stroke("s3", 90) });
  const again = await round(s, ipad, a, "");
  expect(again.push).toBe(200);
  expect(ids((await s.store.list("p1")).strokes)).toEqual(["s2", "s3"]);
});

test("a device never removes ink on the Mac: its new purge, or its stub of a stroke no purge names, is not stored; the rest of its push is", async () => {
  const s = await server();
  const phone = await s.pair();
  const p = device(phone.device);
  await p.board.open();
  // Another device's ink on the Mac, then the phone's own entries: a stub of that stroke, a purge of it, and a stroke.
  await s.store.add("p1", JSON.stringify(stroke("m", 9)));
  await p.board.append("stroke.add", { v: 1, page: "p1", stroke: purgedStub("m") as unknown as Json });
  await p.board.append("stroke.purge", { v: 1, page: "p1", ids: ["m"], region: "r1", days: 0 });
  await p.board.append("stroke.add", { v: 1, page: "p1", stroke: stroke("k", 70) });
  expect((await round(s, phone, p, "")).push).toBe(200);
  const changes = await s.store.changes("p1", null);
  expect(ids(changes.strokes)).toEqual(["k", "m"]);
  expect(changes.hidden).toEqual([]);
  expect(s.log.rows().map((r) => r.kind)).toEqual(["stroke.add", "stroke.add"]);
  // Nothing of it is for compaction to give back.
  expect(s.log.reclaimable()).toBe(0);
  expect(foldPages({ rows: s.log.rows(), titled: [] })[0]!.strokes).toBe(2);
  // A stub of a stroke the Mac's own purge names is taken: it removes nothing more.
  await s.log.append([{ id: "99999999-0000-4000-8000-0000000000aa", device: "mac-page", seq: 1, time: 1, kind: "stroke.purge", payload: { v: 1, page: "p1", ids: ["m"], region: "r1", days: 0 } }]);
  const q = await s.pair();
  const d2 = device(q.device);
  await d2.board.open();
  await d2.board.append("stroke.add", { v: 1, page: "p1", stroke: purgedStub("m") as unknown as Json });
  expect((await round(s, q, d2, "")).push).toBe(200);
  expect(s.log.rows().filter((r) => r.stub).length).toBe(1);
});

test("a stub passes the server's check and the applet's, and a stroke that does not read is still refused", () => {
  const e = (stroke: Json): Entry => ({ id: "99999999-0000-4000-8000-000000000002", device: "aXBhZC1kZXZpY2UtaWQtLS0tLQ", seq: 1, time: 1, kind: "stroke.add", payload: { v: 1, page: "p1", stroke } });
  expect(() => checkEntry(validateEntry(e(purgedStub("x") as unknown as Json)))).not.toThrow();
  expect(() => checkPayload("stroke.add", e(purgedStub("x") as unknown as Json).payload)).not.toThrow();
  for (const bad of [{ v: 1, id: "x" }, { v: 1, id: "x", purged: true, samples: [] }, { v: 2, id: "x", purged: true }]) {
    expect(() => checkEntry(validateEntry(e(bad as Json)))).toThrow();
    expect(() => checkPayload("stroke.add", e(bad as Json).payload)).toThrow();
  }
});
