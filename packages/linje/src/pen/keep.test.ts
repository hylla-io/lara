import { describe, expect, test } from "bun:test";
import { restoreOriginal } from "../stroke.ts";
import { type CaptureCoreOptions, createCaptureCore, type PenEvent, type PointerRecord, type StrokeStyle } from "./core.ts";

const pen = (): StrokeStyle => ({ tool: "pen", color: "black", baseWidth: 3 });

function at(kind: PointerRecord["kind"], timeStamp: number, x: number, extra: Partial<PointerRecord> = {}): PointerRecord {
  return { kind, pointerType: "pen", pointerId: 1, timeStamp, x, y: 0, pressure: 0.3, buttons: kind === "up" ? 0 : 1, ...extra };
}

/** A pen line from (0, 0) to (100, 0), one reading every 8 ms, the last at 80 ms; on screen 50 px to the right. */
const drawLine: PointerRecord[] = [at("down", 0, 0, { screenX: 50, screenY: 0 }), ...Array.from({ length: 10 }, (_, i) => at("move", 8 * (i + 1), 10 * (i + 1), { y: (i % 2) * 0.6, screenX: 50 + 10 * (i + 1), screenY: (i % 2) * 0.6 }))];

const ON = { enabled: true, minSize: 16 } as const;

function core(options: Partial<CaptureCoreOptions> = {}) {
  return createCaptureCore({ style: pen, seed: 1, ...options });
}

const kinds = (events: readonly PenEvent[]): string[] => events.map((e) => (e.type === "end" ? `end:${e.ended}` : e.type === "cancel" ? `cancel:${e.reason}` : e.type));

describe("a cancelled stroke keeps its ink", () => {
  for (const tool of ["pen", "pencil", "marker"] as const) {
    test(`${tool}: pointercancel ends the stroke as written, through end`, () => {
      const c = core({ style: () => ({ ...pen(), tool }) });
      const events = [at("down", 0, 0), at("move", 8, 5), at("move", 16, 9), at("cancel", 20, 9)].flatMap((r) => c.handle(r));
      expect(kinds(events)).toEqual(["start", "point", "point", "end:cancel"]);
      const end = events.at(-1)!;
      if (end.type !== "end") throw new Error("no end");
      expect(end.reason).toBe("pointer-cancel");
      expect(end.stroke.samples.map((s) => s.x)).toEqual([0, 5, 9]);
      expect(Object.isFrozen(end.stroke.samples)).toBe(true);
      expect(c.counters()).toMatchObject({ begun: 1, ended: 0, cancelledKept: 1, cancelledDiscarded: 0, lastCancelReason: "pointer-cancel" });
    });
  }

  test("a dot cancelled at once is kept too: one sample is ink", () => {
    const c = core();
    const events = [at("down", 0, 4), at("cancel", 2, 4)].flatMap((r) => c.handle(r));
    expect(kinds(events)).toEqual(["start", "end:cancel"]);
    expect(events[1]!.stroke.samples).toHaveLength(1);
  });

  const dropped: { name: string; style: StrokeStyle }[] = [
    { name: "the eraser", style: { tool: "eraser", color: "black", baseWidth: 12 } },
    { name: "a lasso, a style that says discard", style: { ...pen(), cancel: "discard" } },
  ];
  for (const d of dropped) {
    test(`${d.name} cancelled is dropped`, () => {
      const c = core({ style: () => d.style });
      const events = [at("down", 0, 0), at("move", 8, 5), at("cancel", 9, 5)].flatMap((r) => c.handle(r));
      expect(kinds(events)).toEqual(["start", "point", "cancel:pointer-cancel"]);
      expect(c.counters()).toMatchObject({ cancelledKept: 0, cancelledDiscarded: 1 });
    });
  }

  test("a palm stroke is dropped when the pen lands, whatever the style says", () => {
    const c = core();
    const events = c.handle({ kind: "down", pointerType: "touch", pointerId: 5, timeStamp: 0, x: 0, y: 0, pressure: 0.5 });
    events.push(...c.handle(at("down", 20, 0)));
    expect(kinds(events)).toEqual(["start", "cancel:palm", "start"]);
    expect(c.counters().lastCancelReason).toBe("palm");
  });

  test("a second down for an open stroke ends it as written, then starts the new one", () => {
    const c = core();
    const events = [at("down", 0, 0), at("move", 8, 5), at("down", 40, 30)].flatMap((r) => c.handle(r));
    expect(kinds(events)).toEqual(["start", "point", "end:cancel", "start"]);
    const end = events[2]!;
    if (end.type !== "end") throw new Error("no end");
    expect(end.reason).toBe("repeat-down");
    expect(end.stroke.samples.map((s) => s.x)).toEqual([0, 5]);
    expect(events[3]!.stroke.meta.id).not.toBe(end.stroke.meta.id);
    expect(c.counters()).toMatchObject({ begun: 2, cancelledKept: 1, lastCancelReason: "repeat-down" });
  });

  test("a cancel after a snap keeps the ink as written, not the shape", () => {
    const c = core({ snap: ON });
    drawLine.forEach((r) => c.handle(r));
    expect(kinds(c.tick(680))).toEqual(["snap"]);
    const events = c.handle(at("cancel", 700, 100));
    expect(kinds(events)).toEqual(["end:cancel"]);
    const end = events[0]!;
    if (end.type !== "end") throw new Error("no end");
    expect(end.shape).toBeUndefined();
    expect(end.stroke.samples).toHaveLength(11);
  });

  test("a lift ends with ended: lift", () => {
    const c = core();
    const events = [at("down", 0, 0), at("up", 8, 0)].flatMap((r) => c.handle(r));
    expect(kinds(events)).toEqual(["start", "end:lift"]);
  });
});

describe("counters", () => {
  test("strokes, samples, coalesced samples and snaps are counted", () => {
    const c = core({ snap: ON });
    c.handle(at("down", 0, 0));
    c.handle(at("move", 12, 3, { coalesced: [{ x: 1, y: 0, timeStamp: 4, pressure: 0.3 }, { x: 2, y: 0, timeStamp: 8, pressure: 0.3 }, { x: 3, y: 0, timeStamp: 12, pressure: 0.3 }] }));
    c.handle(at("move", 16, 4));
    c.handle(at("up", 20, 4));
    drawLine.forEach((r) => c.handle({ ...r, timeStamp: r.timeStamp + 100 }));
    c.tick(780);
    c.handle(at("up", 790, 100));
    expect(c.counters()).toEqual({
      begun: 2,
      ended: 2,
      cancelledKept: 0,
      cancelledDiscarded: 0,
      snapped: 1,
      samplesIn: 1 + 3 + 1 + 11,
      coalescedSamples: 2,
      lastCancelReason: "",
      orphaned: 0,
      stale: 0,
      shapeChecks: 1,
    });
  });

  test("the counts are a copy: reading them changes nothing", () => {
    const c = core();
    const a = c.counters();
    c.handle(at("down", 0, 0));
    expect(a.begun).toBe(0);
    expect(c.counters().begun).toBe(1);
  });
});

describe("the hold reads the pen on the glass", () => {
  test("a pen that moves on the screen while the page moves with it never holds", () => {
    const c = core({ snap: ON });
    drawLine.forEach((r) => c.handle(r));
    // The page scrolls along with the pen: the same place on the page, a new place on the glass.
    for (let t = 100; t <= 700; t += 50) c.handle(at("move", t, 100, { screenX: 150 + t / 5, screenY: 0 }));
    expect(c.tick(680)).toEqual([]);
    expect(c.nextDeadline()).toBe(700 + 600);
  });

  test("a pen still on the glass while the page scrolls under it never holds", () => {
    const c = core({ snap: ON });
    drawLine.forEach((r) => c.handle(r));
    for (let t = 100; t <= 700; t += 50) c.handle(at("move", t, 100 + t / 5, { screenX: 150, screenY: 0 }));
    expect(c.tick(680)).toEqual([]);
  });

  test("a pen still on both still holds, as before", () => {
    const c = core({ snap: ON });
    drawLine.forEach((r) => c.handle(r));
    c.handle(at("move", 300, 100.5, { screenX: 150.5, screenY: 0 }));
    expect(kinds(c.tick(680))).toEqual(["snap"]);
  });

  test("a finger or a mouse stroke never snaps", () => {
    for (const pointerType of ["mouse", "touch"]) {
      const c = core({ snap: ON });
      drawLine.forEach((r) => c.handle({ ...r, pointerType }));
      expect(c.nextDeadline()).toBeUndefined();
      expect(c.tick(5000)).toEqual([]);
    }
  });

  test("a second pointer while the pen rests neither fires the hold nor moves it", () => {
    const c = core({ snap: ON });
    drawLine.forEach((r) => c.handle(r));
    const touch = (kind: PointerRecord["kind"], timeStamp: number, x: number): PointerRecord => ({ kind, pointerType: "touch", pointerId: 7, timeStamp, x, y: 300, pressure: 0.5 });
    const events = [touch("down", 100, 0), touch("move", 200, 50), touch("move", 300, 90), touch("up", 400, 90)].flatMap((r) => c.handleAll(r));
    expect(events).toEqual([]);
    expect(c.nextDeadline()).toBe(680);
    expect(c.tick(679)).toEqual([]);
  });
});

describe("the ring from the rest", () => {
  const REST = { ...ON, progressFrom: "rest" } as const;
  const ring = (events: readonly PenEvent[]) => events.flatMap((e) => (e.type === "hold-progress" ? [e.fraction] : []));

  test("it rises from the first step of the rest and the snap comes at the normal hold", () => {
    const c = core({ snap: REST });
    drawLine.forEach((r) => c.handle(r));
    const seen: PenEvent[] = [];
    expect(c.nextDeadline()).toBe(180);
    for (let due = c.nextDeadline(); due !== undefined; due = c.nextDeadline()) seen.push(...c.tickAll(due));
    expect(ring(seen)).toEqual([1 / 6, 2 / 6, 3 / 6, 4 / 6, 5 / 6, 0]);
    expect(seen.at(-1)!.type).toBe("snap");
  });

  test("lifting before the ring fills ends the stroke as written and hides the ring", () => {
    const c = core({ snap: REST });
    drawLine.forEach((r) => c.handle(r));
    c.tickAll(180);
    c.tickAll(280);
    const events = c.handleAll(at("up", 300, 100));
    expect(events.map((e) => e.type)).toEqual(["hold-progress", "end"]);
    expect(ring(events)).toEqual([0]);
    const end = events[1]!;
    if (end.type !== "end") throw new Error("no end");
    expect(end.shape).toBeUndefined();
    expect(c.counters().snapped).toBe(0);
  });

  test("moving on hides the ring and starts the rest again", () => {
    const c = core({ snap: REST });
    drawLine.forEach((r) => c.handle(r));
    c.tickAll(180);
    const moved = c.handleAll(at("move", 200, 130));
    expect(moved.map((e) => e.type)).toEqual(["point", "hold-progress"]);
    expect(ring(moved)).toEqual([0]);
    expect(c.nextDeadline()).toBe(300);
  });

  test("ink that would not snap shows no ring", () => {
    const c = core({ snap: REST });
    c.handle(at("down", 0, 0));
    c.handle(at("move", 8, 3));
    expect(c.tickAll(500)).toEqual([]);
    expect(c.nextDeadline()).toBeUndefined();
  });

  test("after the snap, lifting keeps the shape, and the writing can be given back", () => {
    const c = core({ snap: REST });
    drawLine.forEach((r) => c.handle(r));
    for (let due = c.nextDeadline(); due !== undefined; due = c.nextDeadline()) c.tickAll(due);
    const events = c.handle(at("up", 700, 100));
    const end = events.at(-1)!;
    if (end.type !== "end") throw new Error("no end");
    expect(end.shape?.kind).toBe("line");
    expect(restoreOriginal(end.stroke)).toEqual(end.original!);
  });
});
