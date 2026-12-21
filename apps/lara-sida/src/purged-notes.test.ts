import { expect, test } from "bun:test";
import { strokeToJson } from "linje";
import type { Json } from "lara-delat";
import { createFakeHost } from "../../lara-applet/src/fake-host.ts";
import { FakeClock, FakeServer, settle } from "./canvas-fakes.ts";
import { type CanvasAnswer, OutboxSender, type PostAnswer } from "./canvas-sender.ts";
import { type CanvasCall, MemoryDeviceStore, type NewEntry } from "./canvas-store.ts";
import { httpTransport } from "./canvas-transport.ts";
import { createDeviceKeep, type KvLike, type StorageLike } from "./device-keep.ts";
import { LogBoard, MemoryBoardCache } from "./log-board.ts";
import { parsePagesAnswer } from "./page-safety.ts";
import { createPurgedNotes, forgetLocal, handOver, lostHereWords, lostWords, notedSections, parseMemo, PURGED_KEY, unsentKey } from "./purged-notes.ts";
import { line } from "./test-strokes.ts";

const strokeOf = (id: string) => strokeToJson(line({ id, from: [0, 0], to: [10, 10] }));
const add = (page: string, id: string): NewEntry => ({ page, op: { op: "add", stroke: strokeOf(id) } });
const call = (page: string, key: string): NewEntry => ({ page, op: { op: "canvas", method: "PUT", path: "/x", body: "{}", key } as CanvasCall });

function memoryLocal(values: Record<string, unknown>): StorageLike & { readonly all: Map<string, string>; writes: number } {
  const all = new Map(Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? v : JSON.stringify(v)]));
  const s = {
    all,
    writes: 0,
    getItem: (k: string) => all.get(k) ?? null,
    setItem: (k: string, v: string) => void ((s.writes += 1), all.set(k, v)),
    removeItem: (k: string) => void ((s.writes += 1), all.delete(k)),
  };
  return s;
}
/** What a device holds of two notes, "gone" and "kept", beside choices of its own. */
const LOCAL = {
  "lara-paper:gone": { colour: "auto", style: "grid" }, "lara-paper:kept": { colour: "auto", style: "grid" },
  "lara-turn:gone": "90", "lara-turn:kept": "90",
  "lara-thumb-sig:gone": "sig", "lara-thumb-sig:kept": "sig",
  "lara-unsent:gone": "x", "lara-unsent:kept": "x",
  "lara-sections:gone": ["r1", "r2"], "lara-sections:kept": ["r3"],
  "lara-canvas-show": { r1: "result", r3: "both" },
  "lara-canvas-hand": { r2: { clean: 1, spelling: "corrected" } },
  "lara-canvas-as-read": { r1: "SECRET words as first read", r3: "kept words" },
  "lara.convert.waiting": [{ page: "gone", region: "r1", want: "text" }, { page: "kept", region: "r3", want: "text" }],
  "lara.device.leanWaiting": [{ page: "gone", region: "r1" }],
  "lara-theme": "dark",
};
const LEFT = {
  "lara-paper:kept": LOCAL["lara-paper:kept"], "lara-turn:kept": "90", "lara-thumb-sig:kept": "sig", "lara-unsent:kept": "x", "lara-sections:kept": ["r3"],
  "lara-canvas-show": { r3: "both" }, "lara-canvas-as-read": { r3: "kept words" }, "lara.convert.waiting": [LOCAL["lara.convert.waiting"][1]], "lara-theme": "dark",
};
const values = (m: Map<string, string>): Record<string, unknown> => Object.fromEntries([...m].map(([k, v]) => [k, v.startsWith("{") || v.startsWith("[") ? (JSON.parse(v) as unknown) : v]));

/** The Mac, for a note deleted for good: it refuses each change and keeps it. */
function goneMac() {
  const mac = {
    given: [] as string[],
    down: false,
    /** Answers this many more calls, then none for one call. */
    failAfter: null as number | null,
    /** The most ops one batch may have. */
    most: 200,
    /** Run once, in the middle of the first call. */
    during: null as (() => Promise<void>) | null,
    async take(what: string): Promise<{ kind: "purged" } | { kind: "unreachable" }> {
      const run = mac.during;
      mac.during = null;
      await run?.();
      if (mac.failAfter === 0) return (mac.failAfter = null), { kind: "unreachable" };
      if (mac.failAfter !== null) mac.failAfter -= 1;
      if (mac.down) return { kind: "unreachable" };
      mac.given.push(what);
      return { kind: "purged" };
    },
    postOps: async (page: string, body: string): Promise<PostAnswer> => {
      const { ops } = JSON.parse(body) as { ops: { op: string; id?: string; stroke?: { id: string } }[] };
      return ops.length > mac.most ? { kind: "too-large" } : mac.take(page + ": " + ops.map((o) => o.op + " " + (o.stroke?.id ?? o.id)).join(", "));
    },
    canvasCall: async (c: CanvasCall): Promise<CanvasAnswer> => mac.take(c.key),
  };
  return mac;
}

test("everything this device kept of the note goes, its parts of the shared keys too; another note's stays as it was; again, nothing is written", () => {
  const local = memoryLocal(LOCAL);
  forgetLocal(local, ["gone"]);
  expect(values(local.all)).toEqual(LEFT);
  expect(JSON.stringify(values(local.all))).not.toContain("SECRET");
  const writes = local.writes;
  forgetLocal(local, ["gone"]);
  expect(local.writes).toBe(writes);
});

test("a section that left the page is still known as the page's while this device keeps something of its own for it", () => {
  const own = [{ r1: "result", other: "both" }, { r2: { clean: 1 } }, { r1: "words as first read" }];
  expect(notedSections(null, ["r1", "r2", "r9"], own)).toEqual(["r1", "r2"]);
  // Another device deleted r1: the canvas read took it off the page before this is written.
  expect(notedSections('["r1","r2"]', ["r2"], own)).toEqual(["r1", "r2"]);
  expect(notedSections('["r1","r2"]', ["r2"], [{ r2: 1 }])).toEqual(["r2"]);
  expect(notedSections("not a list", [], own)).toEqual([]);
});

test("in a browser: ink, unsent changes, cursor, view and last page go; writing never sent is said once, a scrolled view is not writing", async () => {
  const local = memoryLocal({ ...LOCAL, "lara-last-page": "gone" });
  const store = new MemoryDeviceStore({ lasting: true });
  for (const page of ["gone", "kept"]) {
    await store.write({
      put: [{ page, id: page + "-1", order: 1, stroke: strokeOf(page + "-1"), hidden: false }],
      cursor: { page, cursor: "1.5" }, view: { page, view: { x: 1, y: 2, zoom: 1 } },
      outbox: [add(page, page + "-2"), add(page, page + "-3"), call(page, "region:r9")],
    });
  }
  await store.write({ outbox: [call("seen", "view:seen")] });
  const keep = createDeviceKeep({ kv: () => null, local: () => local });
  const mac = goneMac();
  const notes = createPurgedNotes({ transport: mac, local: () => local, keep, kv: () => null, store: async () => store, lost: () => [] });
  const lost = await notes.take(["gone", "seen"], new Map([["gone", "Vectors"], ["kept", "Kept"]]));
  expect(lost).toEqual([{ page: "gone", title: "Vectors" }]);
  // The Mac was given all of it first, in order; not where a page was scrolled, and nothing of another note.
  expect(mac.given).toEqual(["gone: add gone-2, add gone-3", "region:r9"]);
  expect(lostWords(lost[0]!, "this iPad")).toBe("“Vectors” was deleted for good on your Mac. What you wrote on it on this iPad came too late to be shown. Your Mac keeps it for 30 days.");
  expect(lostHereWords("this iPad")).toBe("What you wrote here on this iPad came too late to be shown. Your Mac keeps it for 30 days.");
  expect(lostWords({ page: "x", title: null }, "this device")).toStartWith("A note was deleted for good on your Mac.");
  expect(await store.loadPage("gone")).toEqual({ ink: [], cursor: null });
  expect(await store.loadView("gone")).toBeNull();
  expect((await store.loadOutbox()).map((e) => e.page)).toEqual(["kept", "kept", "kept"]);
  expect((await store.loadPage("kept")).ink.length).toBe(1);
  expect((await store.loadPage("kept")).cursor).toBe("1.5");
  expect(local.all.has("lara-last-page")).toBe(false);
  // It stays to be said until it is read, over a reload too; then it is not said again.
  const again = createPurgedNotes({ transport: mac, local: () => local, keep: createDeviceKeep({ kv: () => null, local: () => local }), kv: () => null, store: async () => store, lost: () => [] });
  expect(await again.take(["gone", "seen"])).toEqual(lost);
  await again.said();
  expect(await again.take(["gone", "seen"])).toEqual([]);
  // A page left open kept one more stroke: it goes, and is said.
  await store.write({ outbox: [add("gone", "late")] });
  expect(await again.take(["gone"])).toEqual([{ page: "gone", title: null }]);
  expect(mac.given.at(-1)).toBe("gone: add late");
  await again.said("gone");
  expect(parseMemo(local.all.get(PURGED_KEY)!)).toEqual({ cleared: ["gone", "seen"], lost: [] });
  expect(await store.loadOutbox()).toHaveLength(3);
  // Nothing deleted for good: nothing is touched.
  expect(await createPurgedNotes({ transport: mac, local: () => null, keep: createDeviceKeep({ kv: () => null, local: () => null }), kv: () => null, store: () => Promise.reject(new Error("not asked")), lost: () => [] }).take([])).toEqual([]);
});

test("the Mac not answering: nothing of the note is cleared and nothing is said, until it takes what waits here", async () => {
  const local = memoryLocal({ [unsentKey("gone")]: JSON.stringify([{ kind: "add", stroke: strokeOf("older") }]) });
  const store = new MemoryDeviceStore({ lasting: true });
  await store.write({ put: [{ page: "gone", id: "g1", order: 1, stroke: strokeOf("g1"), hidden: false }], outbox: [add("gone", "a"), call("gone", "region:r")] });
  const mac = goneMac();
  const notes = createPurgedNotes({ transport: mac, local: () => local, keep: createDeviceKeep({ kv: () => null, local: () => local }), kv: () => null, store: async () => store, lost: () => [] });
  mac.down = true;
  expect(await notes.take(["gone"])).toEqual([]);
  expect(await store.loadOutbox()).toHaveLength(2);
  expect(local.all.has(unsentKey("gone"))).toBe(true);
  mac.down = false;
  // The connection goes in the middle: what is left stays, and all of it is sent again.
  mac.failAfter = 2;
  expect(await notes.take(["gone"])).toEqual([]);
  expect(await store.loadOutbox()).toHaveLength(2);
  mac.given.length = 0;
  expect(await notes.take(["gone"])).toEqual([{ page: "gone", title: null }]);
  expect(mac.given).toEqual(["gone: add older", "gone: add a", "region:r"]);
  expect(await store.loadOutbox()).toEqual([]);
  expect((await store.loadPage("gone")).ink).toEqual([]);
  expect(local.all.has(unsentKey("gone"))).toBe(false);
});

test("a stroke kept by another tab while the rest is handed over goes too, and a batch too large is halved", async () => {
  const store = new MemoryDeviceStore({ lasting: true });
  await store.write({ outbox: [add("gone", "a")] });
  const mac = goneMac();
  mac.during = async () => void (await store.write({ outbox: [add("gone", "b")] }));
  const notes = createPurgedNotes({ transport: mac, local: () => null, keep: createDeviceKeep({ kv: () => null, local: () => null }), kv: () => null, store: async () => store, lost: () => [] });
  await notes.take(["gone"]);
  expect(mac.given).toEqual(["gone: add a", "gone: add b"]);
  const small = goneMac();
  small.most = 1;
  expect(await handOver(small, "gone", ["a", "b", "c"].map((id) => add("gone", id).op))).toBe(true);
  expect(small.given).toEqual(["gone: add a", "gone: add b", "gone: add c"]);
});

test("inside ro: the purge that arrives in the log says what only this device had, once; the view kept for the note goes from ro's own keys", async () => {
  const host = createFakeHost({ server: () => new Response("{}", { status: 200 }) });
  const board = new LogBoard({ host: host as never, cache: new MemoryBoardCache() });
  await board.open();
  await board.append("page.create", { v: 1, page: "gone", title: "Vectors" });
  const held = await board.append("stroke.add", { v: 1, page: "gone", stroke: strokeOf("a") as unknown as Json });
  await board.append("stroke.add", { v: 1, page: "gone", stroke: strokeOf("b") as unknown as Json });
  await host.log.append({ kind: "page.purge", payload: { v: 1, page: "gone", upto: { [held.entry.device]: held.entry.seq } } as Json });
  await board.refresh();
  expect(board.entries().filter((e) => e.entry.kind === "stroke.add")).toEqual([]);
  const kvAll = new Map<string, unknown>([["lara.view.gone", { x: 1 }], ["lara.view.kept", { x: 2 }]]);
  const kv: KvLike = { get: async (k) => kvAll.get(k) ?? null, set: async (k, v) => void kvAll.set(k, v), delete: async (k) => kvAll.delete(k) };
  const here = (b: LogBoard) => createPurgedNotes({ transport: goneMac(), local: () => null, keep: createDeviceKeep({ kv: () => kv, local: () => null }), kv: () => kv, store: async () => null, lost: () => b.takeLost().map(({ page, title }) => ({ page, title })) });
  const notes = here(board);
  expect(await notes.take(["gone"])).toEqual([{ page: "gone", title: "Vectors" }]);
  expect([...kvAll.keys()].sort()).toEqual(["lara.purged", "lara.view.kept"]);
  await notes.said();
  expect(await notes.take(["gone"])).toEqual([]);
  // The board's cache lost: ro's log is read again, and the same writes are not told a second time.
  const fresh = new LogBoard({ host: host as never, cache: new MemoryBoardCache() });
  await fresh.open();
  expect(await here(fresh).take(["gone"])).toEqual([]);
});

test("the Mac's answer that a page was deleted for good drops all that waits for it, and only it: nothing is tried again or listed as refused", async () => {
  const server = new FakeServer();
  const store = new MemoryDeviceStore();
  const told: [string, string[]][] = [];
  const refused: unknown[] = [];
  const sender = new OutboxSender({
    store, transport: server, clock: new FakeClock(), random: () => 1,
    events: { purged: (page, dropped) => told.push([page, dropped.map((e) => (e.op.op === "add" ? e.op.stroke.id : "call"))]), refused: (e) => refused.push(e) },
  });
  const entries = [add("gone", "a"), call("gone", "region:r"), add("kept", "k"), add("gone", "b")];
  const keys = await store.write({ outbox: entries });
  server.scripted.push({ kind: "purged" });
  sender.accept(entries.map((e, i) => ({ ...e, key: keys[i]! })));
  await settle();
  expect(told).toEqual([["gone", ["a", "call", "b"]]]);
  expect(refused).toEqual([]);
  expect([...server.strokes.keys()]).toEqual(["k"]);
  expect([sender.depth, sender.failure]).toEqual([0, null]);
  // The same from a section's call.
  server.scriptedCalls.push({ kind: "purged" });
  const [key] = await store.write({ outbox: [call("gone", "region:q")] });
  sender.accept([{ ...call("gone", "region:q"), key: key! }]);
  await settle();
  expect(told.at(-1)).toEqual(["gone", ["call"]]);
});

test("409 page-purged is read as that by both ways of sending; another 409 stays a refusal", async () => {
  let code = "page-purged";
  const t = httpTransport(async () => ({ status: 409, text: async () => JSON.stringify({ error: code, message: "no" }) }) as never);
  const section: CanvasCall = { op: "canvas", method: "PUT", path: "/x", key: "region:r" };
  expect(await t.postOps("p", '{"page":"p","ops":[]}')).toEqual({ kind: "purged" });
  expect(await t.canvasCall!(section)).toEqual({ kind: "purged" });
  code = "page-removed";
  expect((await t.postOps("p", '{"page":"p","ops":[]}')).kind).toBe("refused");
  expect((await t.canvasCall!(section)).kind).toBe("refused");
});

test("GET /api/pages names the notes deleted for good by id; an older server's answer has none", () => {
  expect(parsePagesAnswer({ pages: [], removed: [], purged: ["gone", 7, "../x"] }).purged).toEqual(["gone"]);
  expect(parsePagesAnswer({ pages: [] }).purged).toEqual([]);
});
