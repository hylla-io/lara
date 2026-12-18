import { describe, expect, test } from "bun:test";
import type { Stroke } from "linje";
import type { Op } from "lara-yta";
import { DeviceInk, keepaliveBodies, syncMark } from "./canvas-device.ts";
import { FakeClock, FakeServer, settle } from "./canvas-fakes.ts";
import { InkKeeper, type KeepingDevice } from "./canvas-keeper.ts";
import { MemoryDeviceStore } from "./canvas-store.ts";

function stroke(id: string, n = 300): Stroke {
  return {
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 3, device: "pencil" },
    samples: Array.from({ length: n }, (_, i) => ({ x: i * 0.5, y: 10, t: i * 4, pressure: 0.5 })),
  };
}
const add = (s: Stroke): Op => ({ kind: "add", strokes: [{ stroke: s }] });

/** Idle time that comes only when the test says so; it counts what was asked of it. */
class FakeIdle {
  readonly queued: (() => void)[] = [];
  readonly idle = (fn: () => void): void => void this.queued.push(fn);
  runAll(): void {
    for (const fn of this.queued.splice(0)) fn();
  }
}

function setup(store = new MemoryDeviceStore({ lasting: true }), server = new FakeServer()) {
  const clock = new FakeClock();
  const device = new DeviceInk({ page: "p1", store, transport: server, clock, random: () => 0.5 });
  const idle = new FakeIdle();
  let changes = 0;
  const keeper = new InkKeeper({ level: () => "default", idle: idle.idle, changed: () => void changes++ });
  return { store, server, clock, device, idle, keeper, changes: () => changes };
}

describe("keeping at pen-up", () => {
  test("a stroke is handed to the store before any timer or idle callback runs, as drawn", async () => {
    const { store, server, clock, device, idle, keeper } = setup();
    await device.open();
    keeper.attach(device);
    const before = store.writes;
    keeper.hand(add(stroke("a")));
    // Same task: the write has started, and idle time has been asked for but has not run.
    expect(store.writes).toBe(before + 1);
    expect(idle.queued.length).toBe(1);
    expect(clock.waits).toEqual([]);
    await settle();
    const first = (await store.loadPage("p1")).ink[0]!;
    expect(first.stroke.t.length).toBe(300);
    // Nothing reaches the server before the thinning: the server is sent the thinned stroke.
    expect(server.batches.length).toBe(0);
    idle.runAll();
    await settle();
    const thinned = (await store.loadPage("p1")).ink[0]!;
    expect(thinned.stroke.t.length).toBeLessThan(300);
    expect(server.strokes.get("a")!.t.length).toBe(thinned.stroke.t.length);
    expect((await store.loadOutbox()).length).toBe(0);
  });

  test("a stroke made before the store opened is handed over the moment it opens", async () => {
    const { store, device, keeper } = setup();
    keeper.hand(add(stroke("early")));
    expect(keeper.unhanded).toBe(1);
    await device.open();
    const before = store.writes;
    keeper.attach(device);
    expect(store.writes).toBe(before + 1);
    expect(keeper.unhanded).toBe(0);
  });

  test("the page going away sends what is unsent with keepalive, as drawn, and keeps it in the outbox", async () => {
    const { store, server, device, idle, keeper } = setup();
    server.down = true;
    await device.open();
    keeper.attach(device);
    keeper.hand(add(stroke("late")));
    // pagehide in the same task as the lift: the write is still going, idle never came.
    keeper.leave();
    expect(server.keepalives.map((k) => [k.method, k.path])).toEqual([["POST", "/api/ops"]]);
    const sent = JSON.parse(server.keepalives[0]!.body) as { page: string; ops: { op: string; stroke: { id: string } }[] };
    expect(sent.ops.map((o) => o.stroke.id)).toEqual(["late"]);
    await settle();
    expect((await store.loadOutbox()).map((e) => e.op.op)).toEqual(["add"]);
    // Thinning after leaving would change what was sent: it does not happen.
    idle.runAll();
    await settle();
    expect((await store.loadPage("p1")).ink[0]!.stroke.t.length).toBe(300);
  });
});

describe("one failure never stops the keeping", () => {
  test("a store that throws once: that stroke is held in memory, every later one is kept", async () => {
    const { store, server, clock, device, idle, keeper } = setup();
    await device.open();
    keeper.attach(device);
    store.failNext = new Error("quota");
    keeper.hand(add(stroke("x1")));
    keeper.hand(add(stroke("x2")));
    keeper.hand(add(stroke("x3")));
    await settle();
    idle.runAll();
    await settle();
    await clock.advance(1000);
    // The first is kept again with its thinning; the ones after it were never held up.
    expect((await store.loadPage("p1")).ink.map((k) => k.id)).toEqual(["x1", "x2", "x3"]);
    expect([...server.strokes.keys()].sort()).toEqual(["x1", "x2", "x3"]);
    expect(device.storeFailed).toBe(true);
  });

  test("a keep that throws once is counted and shown, and the ones after it are kept", async () => {
    const real = setup();
    await real.device.open();
    let calls = 0;
    const flaky: KeepingDevice = {
      keepNow(op) {
        calls += 1;
        if (calls === 1) throw new Error("bad stroke");
        return real.device.keepNow(op);
      },
      thinKept: (level) => real.device.thinKept(level),
      get waitingToThin() {
        return real.device.waitingToThin;
      },
      leave: () => real.device.leave(),
    };
    real.keeper.attach(flaky);
    real.keeper.hand(add(stroke("bad")));
    real.keeper.hand(add(stroke("good1")));
    real.keeper.hand(add(stroke("good2")));
    await settle();
    real.idle.runAll();
    await settle();
    expect(real.keeper.failed).toBe(1);
    expect((await real.store.loadPage("p1")).ink.map((k) => k.id)).toEqual(["good1", "good2"]);
    expect(syncMark({ depth: 0, failure: null, lasting: true, device: "this iPad", notKept: real.keeper.failed })).toBe("could not keep 1 on this iPad");
    expect(syncMark({ depth: 2, failure: "unreachable", lasting: true, device: "this iPad", notKept: 1 })).toBe("could not keep 1 on this iPad; offline: 2 kept on this iPad");
  });

  test("a thinning that throws is counted and the strokes still go, as drawn", async () => {
    const { store, server, clock, device, idle } = setup();
    await device.open();
    const keeper = new InkKeeper({ level: () => { throw new Error("no level"); }, idle: idle.idle });
    keeper.attach(device);
    keeper.hand(add(stroke("t1")));
    await settle();
    idle.runAll();
    await settle();
    expect(keeper.failed).toBe(1);
    // The page going away still sends it, and the outbox still holds it.
    keeper.leave();
    await clock.advance(1000);
    expect(server.strokes.has("t1")).toBe(true);
    expect(store.writes).toBeGreaterThan(0);
  });
});

describe("the last send fits the browser's keepalive budget", () => {
  test("bodies stop before the limit; canvas calls are left to the outbox", () => {
    const op = (id: string) => ({ page: "p1", op: { op: "hide" as const, id } });
    const entries = [op("a"), op("b"), { page: "p1", op: { op: "canvas" as const, method: "POST" as const, path: "/x", key: "k" } }, op("c")];
    const all = keepaliveBodies(entries, 10_000);
    expect(all.length).toBe(1);
    expect((JSON.parse(all[0]!.body) as { ops: { id: string }[] }).ops.map((o) => o.id)).toEqual(["a", "b", "c"]);
    const small = keepaliveBodies(entries, 60);
    expect(small.every((b) => b.body.length <= 60)).toBe(true);
    expect((JSON.parse(small[0]!.body) as { ops: unknown[] }).ops.length).toBeLessThan(3);
  });
});
