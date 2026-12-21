import { describe, expect, test } from "bun:test";
import type { Stroke } from "linje";
import type { Op } from "lara-yta";
import { DeviceInk } from "./canvas-device.ts";
import { FakeClock, FakeServer, settle } from "./canvas-fakes.ts";
import { CanvasReads, HeldItems, waitingOf } from "./canvas-reads.ts";
import type { CanvasAnswer, PostAnswer } from "./canvas-sender.ts";
import { type CanvasCall, MemoryDeviceStore } from "./canvas-store.ts";
import type { PullAnswer } from "./canvas-transport.ts";
import { SETTLE_MS } from "./library-thumbs.ts";
import { type ReadCame, Rereads, Rest } from "./rereads.ts";

/** Reads answered by hand. */
function byHand() {
  const out: ((came: ReadCame) => void)[] = [];
  let waits = 0;
  const r = new Rereads({ read: () => new Promise((done) => out.push(done)), wait: () => void waits++ });
  return { r, asked: () => out.length, waits: () => waits, answer: async (i: number, came: ReadCame) => (out[i]!(came), settle()) };
}

describe("a read whose answer was overtaken", () => {
  test("is asked again at once, once; the next waits until the page rests", async () => {
    const h = byHand();
    void h.r.read();
    await h.answer(0, "overtaken");
    expect(h.asked()).toBe(2);
    await h.answer(1, "overtaken");
    expect(h.asked()).toBe(2);
    h.r.rested();
    expect(h.asked()).toBe(3);
    await h.answer(2, "taken");
    h.r.rested();
    expect(h.asked()).toBe(3);
  });

  test("refusals while a read is out are one read after it, and an answer taken later owes nothing", async () => {
    const h = byHand();
    void h.r.read();
    void h.r.again();
    void h.r.again();
    expect(h.asked()).toBe(1);
    await h.answer(0, "taken");
    expect(h.asked()).toBe(2);
    void h.r.again();
    await h.answer(1, "taken");
    expect(h.asked()).toBe(2);
    // A read asked for by something else pays what is owed.
    void h.r.read();
    await h.answer(2, "taken");
    h.r.rested();
    expect(h.asked()).toBe(3);
  });

  test("with the Mac away it is owed until the Mac is back, and not asked over and over", async () => {
    const h = byHand();
    h.r.owe();
    expect(h.asked()).toBe(0);
    h.r.wake();
    await h.answer(0, "unanswered");
    // Each stroke the Mac acknowledges is a sign of it: only the first asks, until the page rests.
    for (let i = 0; i < 5; i++) h.r.wake();
    expect(h.asked()).toBe(1);
    h.r.rested();
    await h.answer(1, "unanswered");
    expect(h.asked()).toBe(2);
    h.r.rested();
    await h.answer(2, "taken");
    h.r.wake();
    h.r.rested();
    expect(h.asked()).toBe(3);
  });
});

test("the page rests once its edits have settled, no pointer is on it and nothing waits for the Mac", async () => {
  const clock = new FakeClock();
  let busy = false;
  let rests = 0;
  const rest = new Rest({ now: () => clock.now(), later: (fn, ms) => clock.later(fn, ms), settleMs: 2500, busy: () => busy, rested: () => void rests++ });
  rest.edited();
  await clock.advance(5000);
  // Nobody waits for it: no timer runs.
  expect([rests, clock.waits]).toEqual([0, []]);
  rest.edited();
  rest.wait();
  await clock.advance(2000);
  rest.edited();
  await clock.advance(2000);
  expect(rests).toBe(0);
  busy = true;
  await clock.advance(1000);
  rest.look();
  expect(rests).toBe(0);
  busy = false;
  rest.look();
  rest.look();
  expect(rests).toBe(1);
});

/**
 * A person writes in a section that is not converted, five strokes a second, and the canvas is read once meanwhile (an
 * agent's turn, a poll). The real ink, sender and canvas reads; the Mac answers a write after `writeMs` and a read after
 * `readMs`: with quick writes and a slow read, a stroke is made and acknowledged while the read is out.
 */
const STROKES = 200;
const EVERY_MS = 200;

interface Section {
  readonly id: string;
  readonly by: string;
  readonly strokeIds: readonly string[];
}
interface Counted {
  readonly ops: number;
  readonly regionPuts: number;
  readonly inkGets: number;
  readonly canvasGets: number;
  readonly canvasGetsWriting: number;
  readonly inkGetsWriting: number;
}

async function write(writeMs: number, readMs: number, seed: number | null, erase = false): Promise<Counted> {
  const clock = new FakeClock();
  let s = seed ?? 0;
  const random = (): number => ((s = (s * 1103515245 + 12345) & 0x7fffffff), s / 0x7fffffff);
  /** One way to the Mac or back: perfectly regular without a seed. */
  const way = (ms: number): Promise<void> => new Promise((r) => void clock.later(r, (ms / 2) * (seed === null ? 1 : 0.7 + 0.6 * random())));
  const n = { ops: 0, regionPuts: 0, inkGets: 0, canvasGets: 0 };
  const mac = new Map<string, Section>([["r", { id: "r", by: "mac", strokeIds: [] }]]);
  class SlowMac extends FakeServer {
    override async postOps(page: string, body: string): Promise<PostAnswer> {
      n.ops += 1;
      await way(writeMs);
      const answer = await super.postOps(page, body);
      await way(writeMs);
      return answer;
    }
    override async canvasCall(call: CanvasCall): Promise<CanvasAnswer> {
      n.regionPuts += 1;
      await way(writeMs);
      const next = { ...mac.get("r")!, ...(JSON.parse(call.body!) as { strokeIds: string[] }) };
      mac.set("r", next);
      await way(writeMs);
      return { kind: "ok", body: JSON.stringify(next) };
    }
    override async pullStrokes(page: string, since: string | null): Promise<PullAnswer> {
      n.inkGets += 1;
      await way(readMs);
      const answer = await super.pullStrokes(page, since);
      await way(readMs);
      return answer;
    }
  }
  const server = new SlowMac();
  const reads = new CanvasReads(() => d.canvasWaiting());
  const held = new HeldItems<Section>(reads);
  let down = false;
  let lastAsked = 0;
  const rest = new Rest({
    now: () => clock.now(),
    later: (fn, wait) => clock.later(fn, wait),
    settleMs: SETTLE_MS,
    busy: () => down || d.depth > 0,
    rested: () => {
      canvas.rested();
      ink.rested();
    },
  });
  const d: DeviceInk = new DeviceInk({
    page: "p1",
    store: new MemoryDeviceStore(),
    transport: server,
    clock,
    random: () => 0.5,
    events: {
      change: () => rest.look(),
      canvasDone: (e, body) => {
        const about = e.op.op === "canvas" ? waitingOf(e.op) : null;
        if (about === null || reads.waits(about.id)) return;
        const got = JSON.parse(body) as Section;
        const mine = held.get(got.id)!;
        held.set(got.id, mine.strokeIds.length > got.strokeIds.length ? { ...got, strokeIds: mine.strokeIds } : got);
      },
    },
  });
  await d.open();
  held.take("r", mac.get("r"));
  const canvas = new Rereads({
    wait: () => rest.wait(),
    async read() {
      n.canvasGets += 1;
      lastAsked = clock.now();
      const asked = reads.ask();
      await way(readMs);
      const answer = [...mac.values()];
      await way(readMs);
      const took = reads.take(asked, [{ held, answer }]);
      return took?.again ? "overtaken" : "taken";
    },
  });
  const ink = new Rereads({ wait: () => rest.wait(), read: async () => ((await d.pull())?.again ? "overtaken" : "taken") });
  const stroke = (id: string): Stroke => ({ meta: { id, tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 3, device: "pencil" }, samples: Array.from({ length: 6 }, (_, i) => ({ x: i * 4, y: 10 + (i % 2), t: i * 8, pressure: 0.5 })) }) as Stroke;
  const hide = (id: string): Op => ({ kind: "remove", strokes: [{ stroke: stroke(id) }] });
  for (let i = 0; i < STROKES; i++) {
    const at = 1000 + i * EVERY_MS + (seed === null ? 0 : random() * EVERY_MS * 0.4);
    clock.later(() => {
      down = true;
      rest.edited();
    }, at);
    clock.later(() => {
      down = false;
      rest.edited();
      rest.look();
      void d.keepNow({ kind: "add", strokes: [{ stroke: stroke("s" + i) }] });
      if (erase && i > 0) void d.keepNow(hide("s" + (i - 1)));
    }, at + 100);
    // Idle time: the stroke joins its section, and is thinned and sent.
    clock.later(() => {
      const r = held.get("r")!;
      const next = { ...r, strokeIds: [...r.strokeIds, "s" + i] };
      held.set("r", next);
      void d.queueCanvas({ method: "PUT", path: "/api/canvas/region", key: "region:r", body: JSON.stringify({ strokeIds: next.strokeIds }) });
      void d.thinKept("default");
    }, at + 120);
  }
  clock.later(() => void canvas.read(), 1500);
  clock.later(() => void ink.read(), 1500);
  const otherAt = 1000 + (STROKES * EVERY_MS) / 2;
  // Another device makes a section and a stroke while the person writes.
  clock.later(() => {
    mac.set("other", { id: "other", by: "another device", strokeIds: [] });
    server.strokes.set("theirs", { ...server.strokes.get("s0")!, id: "theirs" } as never);
    server.log.push({ id: "theirs", kind: "add" });
  }, otherAt);
  await clock.advance(1000 + STROKES * EVERY_MS);
  const canvasGetsWriting = n.canvasGets;
  const inkGetsWriting = n.inkGets;
  await clock.advance(60_000);
  // Written, and at rest: what shows is what the Mac holds, with nothing left to ask or to wait for.
  expect(clock.waits).toEqual([]);
  expect(held.get("r")!.strokeIds.length).toBe(STROKES);
  expect(mac.get("r")!.strokeIds.length).toBe(STROKES);
  expect(held.has("other")).toBe(lastAsked > otherAt);
  d.sender.stop();
  return { ...n, canvasGetsWriting, inkGetsWriting };
}

describe("writing 200 strokes in a section while the canvas and the ink are read", () => {
  for (const readMs of [60, 250, 400, 800]) {
    test("answers after " + readMs + " ms: at most two reads of each while the person writes, and the page ends as the Mac is", async () => {
      const seen: Counted[] = [];
      // Regular to the millisecond, and jittered eight ways; writes as slow as reads, and quicker.
      for (const writeMs of new Set([40, 60, readMs])) {
        for (const seed of [null, 1, 2, 3, 4, 5, 6, 7, 8]) for (const erase of [false, true]) seen.push(await write(writeMs, readMs, seed, erase));
      }
      const most = (of: (c: Counted) => number): number => Math.max(...seen.map(of));
      expect(most((c) => c.canvasGetsWriting)).toBeLessThanOrEqual(2);
      expect(most((c) => c.inkGetsWriting)).toBeLessThanOrEqual(2);
      // And one of each once the person rests.
      expect(most((c) => c.canvasGets)).toBeLessThanOrEqual(3);
      expect(most((c) => c.inkGets)).toBeLessThanOrEqual(3);
    }, 60_000);
  }
});
