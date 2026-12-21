import { expect, test } from "bun:test";
import { strokeToJson } from "linje";
import { BACKOFF_MAX_MS, backoffMs, batchBody, OutboxSender } from "./canvas-sender.ts";
import { FakeClock, FakeServer, settle } from "./canvas-fakes.ts";
import { MemoryDeviceStore, type NewEntry, type OutboxEntry } from "./canvas-store.ts";
import { line } from "./test-strokes.ts";

const addOf = (id: string): NewEntry => ({ page: "p1", op: { op: "add", stroke: strokeToJson(line({ id, from: [0, 0], to: [10, 10] })) } });

async function queued(store: MemoryDeviceStore, entries: NewEntry[]): Promise<OutboxEntry[]> {
  const keys = await store.write({ outbox: entries });
  return entries.map((e, i) => ({ ...e, key: keys[i]! }));
}

test("the wait doubles to a cap, with jitter between half and all of it", () => {
  expect(backoffMs(1, 1)).toBe(1000);
  expect(backoffMs(1, 0)).toBe(500);
  expect(backoffMs(3, 1)).toBe(4000);
  expect(backoffMs(30, 1)).toBe(BACKOFF_MAX_MS);
  expect(backoffMs(30, 0)).toBe(BACKOFF_MAX_MS / 2);
});

test("the batch body is the ops' own JSON text, joined", () => {
  expect(batchBody("p1", ['{"op":"hide","id":"a"}'])).toBe('{"page":"p1","ops":[{"op":"hide","id":"a"}]}');
});

test("coming back online sends at once instead of waiting out the backoff", async () => {
  const store = new MemoryDeviceStore();
  const server = new FakeServer();
  const clock = new FakeClock();
  const sender = new OutboxSender({ store, transport: server, clock, random: () => 1 });
  server.down = true;
  sender.accept(await queued(store, [addOf("a")]));
  await settle();
  sender.wake();
  await settle();
  sender.wake();
  await settle();
  // Three failures in a row: the third wait is four seconds.
  expect(clock.waits).toEqual([4000]);
  server.down = false;
  sender.wake();
  await settle();
  expect(server.strokes.has("a")).toBe(true);
  expect(clock.waits).toEqual([]);
});

test("a batch too large is halved until it passes; a single change the server refuses is kept as refused", async () => {
  const store = new MemoryDeviceStore();
  const server = new FakeServer();
  const clock = new FakeClock();
  const refused: string[] = [];
  const sender = new OutboxSender({ store, transport: server, clock, random: () => 0.5, events: { refused: (es) => refused.push(...es.map((e) => e.refused ?? "")) } });
  server.scripted.push({ kind: "too-large" }, { kind: "too-large" });
  sender.accept(await queued(store, [addOf("a"), addOf("b"), addOf("c"), addOf("d")]));
  await clock.advance(1000);
  expect(server.batches.map((b) => b.ops.length)).toEqual([4, 2, 1, 2, 1]);
  expect(server.strokes.size).toBe(4);
  server.scripted.push({ kind: "results", results: [{ id: "e", ok: false, error: "bad-request", message: "the stroke does not read" }] });
  sender.accept(await queued(store, [addOf("e")]));
  await clock.advance(1000);
  expect(refused).toEqual(["the stroke does not read"]);
  expect(sender.depth).toBe(0);
  expect(sender.refused.length).toBe(1);
  expect((await store.loadOutbox()).map((e) => e.refused)).toEqual(["the stroke does not read"]);
  // Refused ink is ink the server does not hold: it counts as pending, so a pull never takes it away.
  expect(sender.pendingIds("p1").has("e")).toBe(true);
  await sender.dismissRefused();
  expect(await store.loadOutbox()).toEqual([]);
});

test("an answer missing some results leaves those changes queued for the next batch", async () => {
  const store = new MemoryDeviceStore();
  const server = new FakeServer();
  const clock = new FakeClock();
  const sender = new OutboxSender({ store, transport: server, clock, random: () => 0.5 });
  server.scripted.push({ kind: "results", results: [{ id: "a", ok: true }] });
  sender.accept(await queued(store, [addOf("a"), addOf("b")]));
  await clock.advance(1000);
  expect(server.batches.map((b) => b.ops.map((o) => (o.op === "add" ? o.stroke.id : o.id)))).toEqual([["a", "b"], ["b"]]);
  expect(sender.depth).toBe(0);
});

test("an empty answer is a failure, not a success that spins", async () => {
  const store = new MemoryDeviceStore();
  const server = new FakeServer();
  const clock = new FakeClock();
  const sender = new OutboxSender({ store, transport: server, clock, random: () => 1 });
  server.scripted.push({ kind: "results", results: [] });
  sender.accept(await queued(store, [addOf("a")]));
  await settle();
  expect(server.batches.length).toBe(1);
  expect(sender.failure).toBe("unreachable");
  await clock.advance(1000);
  expect(sender.depth).toBe(0);
});

test("a redo of ink the Mac removed for good is let go: not queued, not refused, and the page is told", async () => {
  const store = new MemoryDeviceStore();
  const server = new FakeServer();
  const clock = new FakeClock();
  const purged: string[] = [];
  const refused: string[] = [];
  const sender = new OutboxSender({ store, transport: server, clock, random: () => 0.5, events: { purged: (_p, ids) => purged.push(...ids), refused: (es) => refused.push(...es.map((e) => e.refused ?? "")) } });
  server.scripted.push({ kind: "results", results: [{ id: "a", ok: false, error: "purged", message: "this ink was removed for good" }] });
  sender.accept(await queued(store, [{ page: "p1", op: { op: "show", id: "a" } }]));
  await clock.advance(1000);
  expect(purged).toEqual(["a"]);
  expect(refused).toEqual([]);
  expect(sender.depth).toBe(0);
  expect(await store.loadOutbox()).toEqual([]);
});
