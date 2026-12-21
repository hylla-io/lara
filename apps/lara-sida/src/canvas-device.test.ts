import { describe, expect, test } from "bun:test";
import { type Stroke, strokeToJson } from "linje";
import { Board, type Op } from "lara-yta";
import { DeviceInk, mergePull, syncMark } from "./canvas-device.ts";
import { FakeClock, FakeServer, settle } from "./canvas-fakes.ts";
import { MemoryDeviceStore } from "./canvas-store.ts";

function stroke(id: string, x = 0): Stroke {
  return {
    meta: { id, tool: "pen", color: "currentColor", baseWidth: 2.6, seed: 3, device: "pencil" },
    samples: Array.from({ length: 40 }, (_, i) => ({ x: x + i, y: 10 + Math.sin(i / 5), t: i * 8, pressure: 0.5 })),
  };
}

const add = (s: Stroke): Op => ({ kind: "add", strokes: [{ stroke: s }] });

function device(store: MemoryDeviceStore, server: FakeServer, clock: FakeClock, events: ConstructorParameters<typeof DeviceInk>[0]["events"] = {}): DeviceInk {
  return new DeviceInk({ page: "p1", store, transport: server, clock, random: () => 0.5, events });
}

describe("the device owns the ink", () => {
  test("strokes written offline survive a reload and arrive once the server answers", async () => {
    const store = new MemoryDeviceStore({ lasting: true });
    const server = new FakeServer();
    const clock = new FakeClock();
    server.down = true;
    const a = device(store, server, clock);
    await a.open();
    for (let i = 0; i < 5; i++) await a.record(add(stroke("s" + i, i * 50)), "default");
    await settle();
    expect(a.counts.savedOnDevice).toBe(5);
    expect(server.strokes.size).toBe(0);
    expect(a.sender.depth).toBe(5);
    expect(syncMark({ depth: a.sender.depth, failure: a.sender.failure, lasting: true, device: "this iPad" })).toBe("offline: 5 kept on this iPad");
    a.sender.stop();

    // A reload: a new page on the same store, the server still down. The ink paints from the device.
    const b = device(store, server, clock);
    const opened = await b.open();
    expect(opened.visible.map((s) => s.meta.id)).toEqual(["s0", "s1", "s2", "s3", "s4"]);
    expect(await b.pull()).toBeNull();
    // The server comes back; the backoff runs out and the outbox drains.
    server.down = false;
    await clock.advance(60_000);
    expect(server.strokes.size).toBe(5);
    expect(b.sender.depth).toBe(0);
    expect(b.counts.acked).toBe(5);
    expect((await store.loadOutbox()).length).toBe(0);
  });

  test("a failed batch is sent again after a wait that grows, and the same batch twice is harmless", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    server.scripted.push({ kind: "unreachable" }, { kind: "unreachable" });
    await d.record(add(stroke("a")), "default");
    await settle();
    expect(server.batches.length).toBe(1);
    expect(clock.waits).toEqual([750]);
    await clock.advance(750);
    expect(server.batches.length).toBe(2);
    expect(clock.waits).toEqual([1500]);
    await clock.advance(1500);
    expect(server.batches.length).toBe(3);
    expect(server.strokes.has("a")).toBe(true);
    expect(d.sender.depth).toBe(0);
    // The same add again (a reply that was lost): the server says it has it already.
    const again = await server.postOps("p1", JSON.stringify({ page: "p1", ops: server.batches[2]!.ops }));
    expect(again).toEqual({ kind: "results", results: [{ id: "a", ok: true, already: true }] });
  });

  test("a conflict keeps the device's ink, is reported once, and is not sent again", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    server.strokes.set("a", strokeToJson(stroke("a", 500)));
    const conflicts: string[][] = [];
    const d = device(store, server, clock, { conflict: (_p, ids) => conflicts.push([...ids]) });
    await d.open();
    await d.record(add(stroke("a")), "default");
    await clock.advance(60_000);
    expect(conflicts).toEqual([["a"]]);
    expect(d.has("a")).toBe(true);
    expect(d.sender.depth).toBe(0);
    expect(server.batches.length).toBe(1);
    // The pull does not replace the device's own stroke with the server's.
    const pulled = await d.pull();
    expect(pulled?.add.length).toBe(0);
    expect((await store.loadPage("p1")).ink[0]!.stroke.xy[0]).toBe(0);
  });

  test("each stroke is one write to the store, and 200 strokes go to the server in one batch", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    server.down = true;
    const d = device(store, server, clock);
    await d.open();
    for (let i = 0; i < 201; i++) await d.record(add(stroke("q" + i, i)), "default");
    expect(store.writes).toBe(201);
    server.down = false;
    await clock.advance(60_000);
    const sizes = server.batches.map((b) => b.ops.length);
    expect(sizes.slice(-2)).toEqual([200, 1]);
    expect(server.strokes.size).toBe(201);
  });

  test("an undo and a redo travel as hide and show; a reload shows the stroke hidden", async () => {
    const store = new MemoryDeviceStore({ lasting: true });
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    const board = new Board();
    const recorded: Promise<void>[] = [];
    board.listen((op) => recorded.push(d.record(op, "default")));
    board.do(add(stroke("u")));
    board.undo();
    await Promise.all(recorded);
    await clock.advance(10_000);
    expect(server.hidden.has("u")).toBe(true);
    board.redo();
    await Promise.all(recorded);
    await clock.advance(10_000);
    expect(server.hidden.has("u")).toBe(false);
    expect(server.log.map((e) => e.kind)).toEqual(["add", "hide", "show"]);
  });

  test("the stroke on the device is thinned, the one on screen is not", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const d = device(store, server, new FakeClock());
    await d.open();
    const s: Stroke = { ...stroke("t"), samples: Array.from({ length: 300 }, (_, i) => ({ x: i * 0.5, y: 10, t: i * 4, pressure: 0.5 })) };
    await d.record(add(s), "default");
    const kept = (await store.loadPage("p1")).ink[0]!;
    expect(kept.stroke.t.length).toBeLessThan(s.samples.length);
    expect(s.samples.length).toBe(300);
  });

  test("a pull adds other devices' strokes, follows their hides, and leaves unsent ink alone", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    await d.record(add(stroke("mine")), "default");
    await clock.advance(10_000);
    expect(server.strokes.has("mine")).toBe(true);
    // Another device adds one, and hides ours.
    await server.postOps("p1", JSON.stringify({ page: "p1", ops: [{ op: "add", stroke: strokeToJson(stroke("theirs", 300)) }, { op: "hide", id: "mine" }] }));
    // Meanwhile this device writes a stroke the server has not seen.
    server.down = true;
    await d.record(add(stroke("new")), "default");
    server.down = false;
    const r = await d.pull();
    expect(r?.add.map((s) => s.meta.id)).toEqual(["theirs"]);
    expect(r?.hide).toEqual(["mine"]);
    expect(d.has("new")).toBe(true);
    // The next pull asks only for what is new, and there is nothing.
    const next = await d.pull();
    expect(next).toEqual({ add: [], show: [], hide: [] });
  });

  test("a cursor the server did not give is dropped and the pull asks again without it", async () => {
    const store = new MemoryDeviceStore();
    await store.write({ cursor: { page: "p1", cursor: "1.999" } });
    const server = new FakeServer();
    server.strokes.set("x", strokeToJson(stroke("x")));
    const d = device(store, server, new FakeClock());
    await d.open();
    const r = await d.pull();
    expect(r?.add.map((s) => s.meta.id)).toEqual(["x"]);
    expect(server.pulls).toBe(2);
  });
});

describe("merge by id", () => {
  test("only what the device lacks is added; pending ink keeps the device's word", () => {
    const local = new Map([
      ["a", { hidden: false }],
      ["b", { hidden: true }],
      ["c", { hidden: false }],
      ["d", { hidden: true }],
    ]);
    const m = mergePull(local, new Set(["c", "d"]), { strokes: [{ id: "a" }, { id: "b" }, { id: "d" }, { id: "e" }, { id: "e" }], hidden: ["c", "a2"] });
    expect(m).toEqual({ add: ["e"], show: ["b"], hide: [] });
    expect(mergePull(local, new Set(), { strokes: [], hidden: ["c"] }).hide).toEqual(["c"]);
  });
});

describe("the sync mark", () => {
  test("says all saved, saving, or how much waits on the device", () => {
    const m = (o: Partial<Parameters<typeof syncMark>[0]>) => syncMark({ depth: 0, failure: null, lasting: true, device: "this iPad", ...o });
    expect(m({})).toBe("all saved");
    // A change the Mac refused is not saved until the person has dismissed it, whatever else is.
    expect(m({ refused: 1 })).toBe("1 change was not saved");
    expect(m({ refused: 2, depth: 3 })).toBe("2 changes were not saved; saving 3");
    expect(m({ refused: 1, notKept: 1 })).toBe("could not keep 1 on this iPad; 1 change was not saved");
    expect(m({ depth: 3 })).toBe("saving 3");
    expect(m({ depth: 12, failure: "unreachable" })).toBe("offline: 12 kept on this iPad");
    expect(m({ depth: 2, failure: "full" })).toBe("your Mac is full: 2 kept on this iPad");
    expect(m({ depth: 2, failure: "unreachable", lasting: false })).toBe("offline: 2 waiting; keep this page open");
  });
});

describe("sections, text blocks, results and the view go through the outbox", () => {
  test("offline, a section and a result wait in order behind the ink and are replayed in order", async () => {
    const store = new MemoryDeviceStore({ lasting: true });
    const server = new FakeServer();
    const clock = new FakeClock();
    server.down = true;
    const d = device(store, server, clock);
    await d.open();
    await d.record(add(stroke("ink1")), "default");
    await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: '{"r":1}', key: "region:r1" });
    await d.queueCanvas({ method: "POST", path: "/api/canvas/region/r1/result", body: '{"t":1}', key: "result:r1:1" });
    await d.record(add(stroke("ink2")), "default");
    await settle();
    expect(d.depth).toBe(4);
    expect((await store.loadOutbox()).length).toBe(4);
    server.down = false;
    const order: string[] = [];
    const seenBatches = (): number => server.batches.length;
    await clock.advance(60_000);
    order.push(...server.batches.map((b) => b.ops.map((o) => (o.op === "add" ? o.stroke.id : o.id)).join("+")));
    expect(seenBatches()).toBe(2);
    expect(order).toEqual(["ink1", "ink2"]);
    expect(server.calls.map((c) => c.key)).toEqual(["region:r1", "result:r1:1"]);
    expect(d.depth).toBe(0);
    expect((await store.loadOutbox()).length).toBe(0);
  });

  test("a section joined by ten strokes offline is sent once, as it is last", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    server.down = true;
    const d = device(store, server, clock);
    await d.open();
    for (let i = 1; i <= 10; i++) await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: String(i), key: "region:r1" });
    expect(d.depth).toBe(1);
    expect((await store.loadOutbox()).length).toBe(1);
    server.down = false;
    await clock.advance(60_000);
    expect(server.calls.map((c) => c.body)).toEqual(["10"]);
  });

  test("canvasSent answers once the section's write is answered, not before: a conversion sent on it finds the section", async () => {
    const server = new FakeServer();
    let answer!: () => void;
    const gate = new Promise<void>((r) => (answer = r));
    const call = server.canvasCall.bind(server);
    server.canvasCall = async (c) => {
      await gate;
      return call(c);
    };
    const done: string[] = [];
    const d = device(new MemoryDeviceStore(), server, new FakeClock(), { canvasDone: () => done.push("section answered") });
    await d.open();
    expect(await d.canvasSent("region:r1")).toBe(true);
    await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "x", key: "region:r1" });
    void d.canvasSent("region:r1").then((sent) => done.push("sent " + sent));
    await settle();
    expect(done).toEqual([]);
    answer();
    await settle();
    expect(done).toEqual(["section answered", "sent true"]);
  });

  test("canvasSent waits for a section held behind ink not thinned yet", async () => {
    const server = new FakeServer();
    const d = device(new MemoryDeviceStore(), server, new FakeClock());
    await d.open();
    await d.keepNow(add(stroke("ink")));
    await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "x", key: "region:r1" });
    const said: boolean[] = [];
    void d.canvasSent("region:r1").then((sent) => said.push(sent));
    await settle();
    expect(said).toEqual([]);
    await d.thinKept("default");
    await settle();
    expect(said).toEqual([true]);
    expect(server.strokes.has("ink")).toBe(true);
  });

  test("canvasSent tries at once though a wait was set, and says false when the Mac does not answer; the section stays queued", async () => {
    const server = new FakeServer();
    const clock = new FakeClock();
    server.down = true;
    const d = device(new MemoryDeviceStore(), server, clock);
    await d.open();
    await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "x", key: "region:r1" });
    await settle();
    expect(clock.waits.length).toBe(1);
    expect(await d.canvasSent("region:r1")).toBe(false);
    expect(d.depth).toBe(1);
    server.down = false;
    expect(await d.canvasSent("region:r1")).toBe(true);
    expect(server.calls.map((c) => c.key)).toEqual(["region:r1"]);
    expect(d.depth).toBe(0);
  });

  test("a refused canvas call is listed, not dropped, and does not stop the ink behind it", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    server.scriptedCalls.push({ kind: "refused", reason: "no such section" });
    await d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "x", key: "region:gone" });
    await d.record(add(stroke("after")), "default");
    await clock.advance(10_000);
    expect(d.sender.refused.map((e) => e.refused)).toEqual(["no such section"]);
    expect(server.strokes.has("after")).toBe(true);
  });

  test("the view is kept on the device and sent only with the next real change", async () => {
    const store = new MemoryDeviceStore({ lasting: true });
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    await d.keepView({ x: 1, y: 2, zoom: 1.5 });
    await d.keepView({ x: 3, y: 4, zoom: 2 });
    await clock.advance(10_000);
    expect(server.calls.length).toBe(0);
    expect(await d.loadView()).toEqual({ x: 3, y: 4, zoom: 2 });
    await d.record(add(stroke("v")), "default");
    await clock.advance(10_000);
    expect(server.calls.map((c) => [c.method, c.path, c.body])).toEqual([["PUT", "/api/canvas/view", JSON.stringify({ page: "p1", view: { x: 3, y: 4, zoom: 2 } })]]);
  });

  test("the view not sent yet leaves with keepalive as the page goes away", async () => {
    const store = new MemoryDeviceStore();
    const server = new FakeServer();
    const d = device(store, server, new FakeClock());
    await d.open();
    await d.keepView({ x: 5, y: 6, zoom: 1 });
    d.leave();
    expect(server.keepalives.map((k) => [k.method, k.path])).toEqual([["PUT", "/api/canvas/view"]]);
    d.leave();
    expect(server.keepalives.length).toBe(1);
  });
});

describe("the work of keeping one change does not grow with the ink on the device", () => {
  test("record asks about the strokes of its own operation only", async () => {
    const { wireOpsOf } = await import("./canvas-sync.ts");
    let asked = 0;
    const known = { has: (_id: string) => (asked++, false) };
    wireOpsOf({ kind: "batch", ops: [add(stroke("a")), add(stroke("b"))] }, known);
    expect(asked).toBe(2);
  });
});

describe("order while thinning", () => {
  test("a change made while strokes are being thinned waits behind them: the server never hears a hide before its add", async () => {
    const store = new MemoryDeviceStore();
    // The thinning's write (the one that replaces outbox entries) is held until released, as a slow IndexedDB would.
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const write = store.write.bind(store);
    store.write = async (change) => {
      if ((change.replaceOutbox?.length ?? 0) > 0) await gate;
      return write(change);
    };
    const server = new FakeServer();
    const clock = new FakeClock();
    const d = device(store, server, clock);
    await d.open();
    const board = new Board();
    const s = stroke("a");
    board.apply(add(s));
    await d.keepNow(add(s));
    const thinning = d.thinKept("default");
    await settle();
    // Undo while the thinning's write is still on its way.
    await d.keepNow(board.removal(["a"]));
    await settle();
    release();
    await thinning;
    await settle();
    // The hide waited behind the add; a second pass sends it.
    if (d.waitingToThin) await d.thinKept("default");
    await settle();
    expect(server.log.map((e) => e.kind + ":" + e.id)).toEqual(["add:a", "hide:a"]);
    expect(server.hidden.has("a")).toBe(true);
    expect(d.depth).toBe(0);
  });
});

describe("only the ink that shows is loaded", () => {
  test("a converted section's ink is counted, not sent; asked for, it comes, is kept on the device, and is not asked for again", async () => {
    const store = new MemoryDeviceStore({ lasting: true });
    const server = new FakeServer();
    const clock = new FakeClock();
    for (const s of [stroke("loose"), stroke("h1", 50), stroke("h2", 90)]) server.strokes.set(s.meta.id, strokeToJson(s));
    server.held.set("r1", ["h1", "h2"]);
    const d = device(store, server, clock);
    await d.open();
    const pulled = (await d.pull())!;
    expect(pulled.add.map((s) => s.meta.id)).toEqual(["loose"]);
    expect(pulled.held).toEqual([{ region: "r1", count: 2, bytes: 200 }]);
    expect(d.has("h1")).toBe(false);
    // "Show my ink": the device holds none of it, so the server is asked once; then it is on the device.
    expect((await d.sectionInk("r1", ["h1", "h2"])).map((s) => s.meta.id)).toEqual(["h1", "h2"]);
    expect(server.sectionAsks).toEqual(["r1"]);
    expect((await store.loadPage("p1")).ink.map((k) => k.id).sort()).toEqual(["h1", "h2", "loose"]);
    expect((await d.sectionInk("r1", ["h1", "h2"])).map((s) => s.meta.id)).toEqual(["h1", "h2"]);
    expect(server.sectionAsks).toEqual(["r1"]);
    // Offline, what the device does not hold is simply not there yet.
    server.down = true;
    server.strokes.set("h3", strokeToJson(stroke("h3", 120)));
    expect((await d.sectionInk("r1", ["h1", "h3"])).map((s) => s.meta.id)).toEqual(["h1"]);
    d.sender.stop();
  });
});

describe("an ink answer from before a change that was acknowledged meanwhile", () => {
  /** A server whose next pull is read now and answered when let go. */
  class LateServer extends FakeServer {
    #gate: Promise<void> | null = null;
    letGo: () => void = () => undefined;
    hold(): void {
      this.#gate = new Promise((r) => (this.letGo = r));
    }
    override async pullStrokes(page: string, since: string | null): ReturnType<FakeServer["pullStrokes"]> {
      const gate = this.#gate;
      this.#gate = null;
      const answer = await super.pullStrokes(page, since);
      if (gate !== null) await gate;
      return answer;
    }
  }
  const setup = async () => {
    const server = new LateServer();
    const clock = new FakeClock();
    const store = new MemoryDeviceStore();
    const d = device(store, server, clock);
    await d.open();
    await d.record(add(stroke("s")), "default");
    await clock.advance(1000);
    expect(server.log.length).toBe(1);
    return { server, clock, store, d };
  };
  const hide = (id: string): Op => ({ kind: "remove", strokes: [{ stroke: stroke(id) }] });

  test("does not bring back a stroke undone since; the next ask is told the same, and all is taken", async () => {
    const { server, clock, store, d } = await setup();
    server.hold();
    const pull = d.pull();
    await settle();
    await d.record(hide("s"), "default");
    await clock.advance(1000);
    expect([server.hidden.has("s"), d.depth]).toEqual([true, 0]);
    server.letGo();
    expect(await pull).toMatchObject({ add: [], show: [], hide: [], again: true });
    expect((await store.loadPage("p1")).cursor).toBeNull();
    const next = await d.pull();
    expect(next).toEqual({ add: [], show: [], hide: [] });
    expect((await store.loadPage("p1")).cursor).toBe("1.2");
  });

  test("nor one undone before the ask, whose hide was still out when it was sent", async () => {
    const { server, clock, d } = await setup();
    server.down = true;
    await d.record(hide("s"), "default");
    await settle();
    expect(d.depth).toBe(1);
    server.down = false;
    server.hold();
    const pull = d.pull();
    await settle();
    await clock.advance(5000);
    expect(d.depth).toBe(0);
    server.letGo();
    expect((await pull)!.show).toEqual([]);
  });

  test("another device's change right after ours is not lost: the ask after says it", async () => {
    const { server, clock, d } = await setup();
    server.hold();
    const pull = d.pull();
    await settle();
    await d.record(hide("s"), "default");
    await clock.advance(1000);
    // Another device brings the stroke back.
    server.hidden.delete("s");
    server.log.push({ id: "s", kind: "show" });
    server.letGo();
    expect((await pull)!.again).toBe(true);
    expect((await d.pull())!.show.map((x) => x.meta.id)).toEqual(["s"]);
  });

  test("a note deleted for good since: the older answer brings no ink back and leaves no cursor, and it is not asked for again", async () => {
    const { server, store, d } = await setup();
    server.strokes.set("theirs", strokeToJson(stroke("theirs", 90)));
    server.log.push({ id: "theirs", kind: "add" });
    server.hold();
    const pull = d.pull();
    await settle();
    // The page learns it, and what the device kept of the note goes (purged-notes.ts).
    d.pageGone();
    await store.forgetPages(["p1"]);
    server.letGo();
    expect(await pull).toEqual({ add: [], show: [], hide: [] });
    expect(await store.loadPage("p1")).toEqual({ ink: [], cursor: null });
    const asked = server.pulls;
    expect(await d.pull()).toEqual({ add: [], show: [], hide: [] });
    expect(server.pulls).toBe(asked);
  });

  test("the same when the Mac's refusal of a change says that the note is gone, and no section's ink is asked for after it; what is written here still goes to the Mac", async () => {
    const told: string[] = [];
    const server = new LateServer();
    const store = new MemoryDeviceStore();
    const d = device(store, server, new FakeClock(), { purged: (page) => told.push(page) });
    server.strokes.set("h1", strokeToJson(stroke("h1", 50)));
    server.held.set("r1", ["h1"]);
    await d.open();
    server.hold();
    const pull = d.pull();
    server.scripted.push({ kind: "purged" });
    void d.record(add(stroke("late")), "default");
    await settle();
    expect(told).toEqual(["p1"]);
    await store.forgetPages(["p1"]);
    server.letGo();
    expect(await pull).toEqual({ add: [], show: [], hide: [] });
    expect(await d.sectionInk("r1", ["h1"])).toEqual([]);
    expect(server.sectionAsks).toEqual([]);
    expect(await store.loadPage("p1")).toEqual({ ink: [], cursor: null });
    await d.record(add(stroke("later")), "default");
    await settle();
    expect(server.batches.map((b) => b.ops.length)).toEqual([1, 1]);
  });

  test("two asks answered out of order: the older one is not used", async () => {
    const { server, d } = await setup();
    server.hold();
    const older = d.pull();
    await settle();
    server.hidden.add("s");
    server.log.push({ id: "s", kind: "hide" });
    expect((await d.pull())!.hide).toEqual(["s"]);
    server.letGo();
    expect(await older).toEqual({ add: [], show: [], hide: [] });
  });
});

describe("a change the server refused does not hold back what is asked for", () => {
  const hide = (id: string): Op => ({ kind: "remove", strokes: [{ stroke: stroke(id) }] });
  /** A stroke kept by the server, its hide refused for good, and fifty strokes after it; how many each pull downloads. */
  const setup = async (cursor: string | null) => {
    const sizes: number[] = [];
    class Counting extends FakeServer {
      override async pullStrokes(page: string, since: string | null): ReturnType<FakeServer["pullStrokes"]> {
        const answer = since === "bad" ? ({ kind: "bad-cursor" } as const) : await super.pullStrokes(page, since);
        sizes.push(answer.kind === "ok" ? answer.strokes.length : -1);
        return answer;
      }
    }
    const server = new Counting();
    const clock = new FakeClock();
    const store = new MemoryDeviceStore({ lasting: true });
    await store.write({ cursor: { page: "p1", cursor } });
    const d = device(store, server, clock);
    await d.open();
    await d.record(add(stroke("s")), "default");
    await clock.advance(1000);
    server.scripted.push({ kind: "refused", reason: "This page was deleted." });
    await d.record(hide("s"), "default");
    await clock.advance(1000);
    for (let i = 0; i < 50; i++) await d.record(add(stroke("n" + i)), "default");
    await clock.advance(1000);
    expect([d.sender.refused.length, d.depth, server.strokes.size]).toEqual([1, 0, 51]);
    return { server, clock, store, d, sizes };
  };

  test("51 strokes are downloaded once, not at each pull, nor after a reload; the refused change stands here", async () => {
    const { server, clock, store, d, sizes } = await setup(null);
    for (let i = 0; i < 4; i++) expect(await d.pull()).toEqual({ add: [], show: [], hide: [] });
    expect(sizes).toEqual([51, 0, 0, 0]);
    d.sender.stop();
    sizes.length = 0;
    const again = device(store, server, clock);
    expect((await again.open()).visible).toHaveLength(50);
    await again.pull();
    await again.pull();
    expect(sizes).toEqual([0, 0]);
    again.sender.stop();
  });

  test("a cursor the server does not know is asked with once, and never kept again", async () => {
    const { store, d, sizes } = await setup("bad");
    for (let i = 0; i < 3; i++) await d.pull();
    expect(sizes).toEqual([-1, 51, 0, 0]);
    expect((await store.loadPage("p1")).cursor).toMatch(/^1\./);
    d.sender.stop();
  });

  test("nor when a stroke is not followed at the same time", async () => {
    const { server, clock, store, d, sizes } = await setup("bad");
    server.down = true;
    await d.record(hide("n1"), "default");
    await settle();
    server.down = false;
    await d.pull();
    expect((await store.loadPage("p1")).cursor).toBeNull();
    await clock.advance(60_000);
    await d.pull();
    expect(sizes[0]).toBe(-1);
    expect(sizes.slice(1)).not.toContain(-1);
    d.sender.stop();
  });
});

test("the sections with a change not answered: queued, held behind ink not thinned yet, or in flight", async () => {
  const server = new FakeServer();
  const clock = new FakeClock();
  const d = device(new MemoryDeviceStore(), server, clock);
  await d.open();
  server.down = true;
  const put = d.queueCanvas({ method: "PUT", path: "/api/canvas/region", body: "x", key: "region:r1" });
  expect(d.canvasWaiting()).toEqual([{ id: "r1", gone: false }]);
  await put;
  await d.keepNow(add(stroke("a")));
  await d.queueCanvas({ method: "DELETE", path: "/api/canvas/region/r2?page=p1", key: "region:r2" });
  expect(d.canvasWaiting()).toEqual([{ id: "r1", gone: false }, { id: "r2", gone: true }]);
  server.down = false;
  await d.thinKept("default");
  await clock.advance(60_000);
  expect(d.canvasWaiting()).toEqual([]);
});
