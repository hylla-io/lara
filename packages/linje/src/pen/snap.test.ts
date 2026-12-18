import { describe, expect, test } from "bun:test";
import type { LineShape } from "../shape/types.ts";
import { restoreOriginal } from "../stroke.ts";
import { type CaptureCoreOptions, type CaptureEvent, createCaptureCore, type PenEvent, type PointerRecord } from "./core.ts";

const style = () => ({ tool: "pen" as const, color: "black", baseWidth: 3 });

function pen(kind: PointerRecord["kind"], timeStamp: number, x: number, y = 0, extra: Partial<PointerRecord> = {}): PointerRecord {
  return { kind, pointerType: "pen", pointerId: 1, timeStamp, x, y, pressure: 0.3, buttons: kind === "up" ? 0 : 1, ...extra };
}

function finger(kind: PointerRecord["kind"], timeStamp: number, pointerId = 9): PointerRecord {
  return { kind, pointerType: "touch", pointerId, timeStamp, x: 0, y: 300, pressure: 0.5 };
}

/** A pen line from (0, 0) to (100, 0), one reading every 8 ms; the last at 80 ms. */
const drawLine: PointerRecord[] = [pen("down", 0, 0), ...Array.from({ length: 10 }, (_, i) => pen("move", 8 * (i + 1), 10 * (i + 1), (i % 2) * 0.6))];

/** Snap is off unless asked for, so these tests turn it on, as a caller would. */
const ON = { enabled: true, minSize: 16 } as const;

function core(options: Partial<CaptureCoreOptions> = {}) {
  return createCaptureCore({ style, seed: 1, snap: ON, ...options });
}

const types = (events: readonly PenEvent[]): string[] => events.map((e) => e.type);

describe("hold to clean up", () => {
  test("a pen held still at the end snaps the stroke to a clean shape, through tick", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    expect(c.nextDeadline()).toBe(80 + 600);
    expect(c.tick(679)).toEqual([]);
    const events = c.tick(680);
    expect(types(events)).toEqual(["snap"]);
    const snap = events[0]!;
    if (snap.type !== "snap") throw new Error("no snap");
    expect(snap.shape.kind).toBe("line");
    expect(snap.stroke.shape).toEqual(snap.shape);
    expect(snap.stroke.samples.every((s) => Math.abs(s.y - snap.stroke.samples[0]!.y) < 1)).toBe(true);
    expect(snap.original.samples.length).toBe(11);
    expect(c.nextDeadline()).toBeUndefined();
    // The clean stroke has an id of its own and carries the writing, so it can be given back.
    expect(snap.stroke.meta.id).not.toBe(snap.original.meta.id);
    expect(snap.stroke.written?.id).toBe(snap.original.meta.id);
    expect(restoreOriginal(snap.stroke)).toEqual(snap.original);
  });

  test("small wobbles inside the radius still count as holding, and moves can trigger the snap", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    expect(c.handle(pen("move", 300, 101, 1))).toMatchObject([{ type: "point" }]);
    expect(types(c.handle(pen("move", 700, 99, -1)))).toEqual(["point", "snap"]);
  });

  test("moving on past the radius restarts the hold", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    c.handle(pen("move", 500, 110, 0));
    expect(c.tick(680)).toEqual([]);
    expect(c.nextDeadline()).toBe(1100);
  });

  test("the radius is in screen points, so zooming in shrinks it in stroke units", () => {
    const c = core({ snap: { ...ON, zoom: () => 4 } });
    drawLine.forEach((r) => c.handle(r));
    c.handle(pen("move", 300, 102, 0));
    expect(c.nextDeadline()).toBe(900);
  });

  test("a tiny stroke, the eraser, a style that says no, and the switch never snap", () => {
    const tiny = core();
    tiny.handle(pen("down", 0, 0));
    tiny.handle(pen("move", 8, 3));
    expect(tiny.tick(1000)).toEqual([]);
    const settings: Partial<CaptureCoreOptions>[] = [
      { style: () => ({ tool: "eraser", color: "black", baseWidth: 10 }) },
      { style: () => ({ ...style(), snap: false }) },
      { snap: false },
      { snap: { enabled: false } },
    ];
    for (const s of settings) {
      const c = core(s);
      drawLine.forEach((r) => c.handle(r));
      expect(c.nextDeadline()).toBeUndefined();
      expect(c.tick(5000)).toEqual([]);
    }
  });

  test("while held after the snap, the pen moves the line's end; lifting ends with the clean stroke and the original", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    c.tick(680);
    const adjust = c.handle(pen("move", 700, 100, 30));
    expect(types(adjust)).toEqual(["adjust"]);
    const a = adjust[0]!;
    if (a.type !== "adjust") throw new Error("no adjust");
    const line = a.shape as LineShape;
    expect(Math.round(line.to.y)).toBe(30);
    expect(a.constrained).toBe(false);
    const end = c.handle(pen("up", 720, 100, 30));
    expect(types(end)).toEqual(["snap-end", "end"]);
    const last = end[1]!;
    if (last.type !== "end") throw new Error("no end");
    expect(last.stroke).toBe(a.stroke);
    expect(restoreOriginal(last.stroke)).toEqual(last.original!);
    expect(last.shape).toEqual(line);
    expect(last.original?.samples.length).toBe(11);
    expect(last.original?.samples[10]).toMatchObject({ x: 100, y: 0.6 });
  });

  test("a second finger down after the snap constrains the line to 15 degree steps; lifting it frees it", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    c.tick(680);
    c.handle(pen("move", 700, 100, 30));
    const down = c.handle(finger("down", 710));
    expect(types(down)).toEqual(["adjust"]);
    const constrained = down[0] as Extract<CaptureEvent, { type: "adjust" }>;
    expect(constrained.constrained).toBe(true);
    const l = constrained.shape as LineShape;
    const angle = (Math.atan2(l.to.y - l.from.y, l.to.x - l.from.x) * 180) / Math.PI;
    expect(Math.round(angle * 1e6) / 1e6).toBe(15);
    const up = c.handle(finger("up", 720));
    expect((up[0] as Extract<CaptureEvent, { type: "adjust" }>).constrained).toBe(false);
  });

  test("a finger already down before the snap is a palm, not a constraint", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    expect(c.handle(finger("down", 100))).toEqual([]);
    c.tick(680);
    const a = c.handle(pen("move", 700, 100, 30))[0] as Extract<CaptureEvent, { type: "adjust" }>;
    expect(a.constrained).toBe(false);
  });

  test("cancel after a snap reports the stroke as written", () => {
    const c = core({ style: () => ({ ...style(), cancel: "discard" }) });
    drawLine.forEach((r) => c.handle(r));
    c.tick(680);
    const events = c.handle(pen("cancel", 700, 100));
    expect(types(events)).toEqual(["cancel"]);
  });
});

describe("hold to clean up stays off writing", () => {
  test("it is off unless the caller turns it on", () => {
    const c = createCaptureCore({ style, seed: 1 });
    drawLine.forEach((r) => c.handle(r));
    expect(c.nextDeadline()).toBeUndefined();
    expect(c.tick(5000)).toEqual([]);
    const [end] = c.handle(pen("up", 5001, 100));
    expect(end).toMatchObject({ type: "end" });
    expect(end!.stroke.shape).toBeUndefined();
  });

  test("a hold where the pen went down never snaps, and the stroke drawn after it does not either", () => {
    const c = core();
    c.handle(pen("down", 0, 0));
    for (let t = 50; t <= 2000; t += 50) c.handle(pen("move", t, (t / 50) % 2, 0));
    expect(c.nextDeadline()).toBeUndefined();
    expect(c.tick(3000)).toEqual([]);
    // Then a quick line and a lift: no hold at its end, so it stays as written.
    const events = Array.from({ length: 10 }, (_, i) => c.handle(pen("move", 2008 + 8 * i, 10 * (i + 1), 0))).flat();
    const end = c.handle(pen("up", 2100, 100));
    expect(types([...events, ...end]).filter((t) => t !== "point")).toEqual(["end"]);
  });

  test("ink smaller than the caller's minSize never snaps, held however long", () => {
    const c = core({ snap: { enabled: true, minSize: 120 } });
    drawLine.forEach((r) => c.handle(r));
    expect(c.tick(10_000)).toEqual([]);
  });

  test("a stroke too long for its writing to be kept is left as written", () => {
    const c = core();
    c.handle(pen("down", 0, 0));
    // 20 001 readings, a hundredth of a point apart, then a hold.
    for (let i = 1; i <= 20_001; i++) c.handle(pen("move", i, i / 100, 0));
    expect(c.tick(20_001 + 600)).toEqual([]);
  });
});

describe("pencil signals", () => {
  test("a pen moving with no buttons before contact is hover, with angles and twist", () => {
    const c = core();
    const events = c.handleAll(pen("move", 0, 5, 6, { buttons: 0, pressure: 0, altitudeAngle: 0.8, azimuthAngle: 2, twist: 45 }));
    expect(events).toEqual([{ type: "hover", pointerId: 1, hover: { x: 5, y: 6, timeStamp: 0, altitude: 0.8, azimuth: 2, twist: 45 } }]);
    expect(c.handle(pen("move", 1, 5, 6, { buttons: 0, pressure: 0 }))).toEqual([]);
  });

  test("hover angles come from tilt when the browser gives only tilt", () => {
    const c = core();
    const [e] = c.handleAll(pen("move", 0, 0, 0, { buttons: 0, pressure: 0, tiltX: 45, tiltY: 0 }));
    if (e?.type !== "hover") throw new Error("no hover");
    expect(e.hover.altitude).toBeCloseTo(Math.PI / 4, 6);
    expect(e.hover.azimuth).toBe(0);
    expect(e.hover.twist).toBe(0);
  });

  test("hover ends when the pen touches down or leaves", () => {
    const c = core();
    c.handleAll(pen("move", 0, 0, 0, { buttons: 0, pressure: 0 }));
    expect(types(c.handleAll(pen("down", 5, 0)))).toEqual(["hover-end", "start"]);
    c.handleAll(pen("up", 10, 0));
    c.handleAll(pen("move", 20, 0, 0, { buttons: 0, pressure: 0 }));
    expect(types(c.handleAll(pen("leave", 30, 0)))).toEqual(["hover-end"]);
    expect(c.handleAll(pen("leave", 31, 0))).toEqual([]);
  });

  test("predicted points come with the point event and are never stored", () => {
    const c = core();
    c.handle(pen("down", 0, 0));
    const [p] = c.handle(pen("move", 8, 10, 0, { predicted: [{ x: 20, y: 0, timeStamp: 16, pressure: 0.3 }, { x: 30, y: 0, timeStamp: 24, pressure: 0.3 }] }));
    if (p?.type !== "point") throw new Error("no point");
    expect(p.predicted.map((s) => [s.x, s.t])).toEqual([[20, 16], [30, 24]]);
    const [end] = c.handle(pen("up", 30, 10));
    expect(end!.stroke.samples.map((s) => s.x)).toEqual([0, 10]);
  });

  test("twist is kept as a channel when the pen reports it", () => {
    const c = core({ snap: false });
    c.handle(pen("down", 0, 0, 0, { twist: 10 }));
    c.handle(pen("move", 8, 1, 0, { twist: 20 }));
    const [end] = c.handle(pen("up", 9, 1));
    expect(end!.stroke.samples.map((s) => s.twist)).toEqual([10, 20]);
  });

  test("a twist of 0 throughout means the hardware has none, so no channel is kept", () => {
    const c = core({ snap: false });
    c.handle(pen("down", 0, 0, 0, { twist: 0 }));
    c.handle(pen("move", 8, 1, 0, { twist: 0 }));
    const [end] = c.handle(pen("up", 9, 1));
    expect(end!.stroke.samples.every((s) => !("twist" in s))).toBe(true);
  });
});

describe("the rest check costs nothing for writing", () => {
  test("a stroke past the sample bound is never read as a shape, however long the pen rests", () => {
    const c = core({ snap: { ...ON, maxSamples: 8 } });
    drawLine.forEach((r) => c.handle(r));
    expect(c.tick(680)).toEqual([]);
    expect(c.tick(5000)).toEqual([]);
    expect(c.counters().shapeChecks).toBe(0);
    expect(c.counters().snapped).toBe(0);
  });

  test("a stroke past the path bound, in screen points, is never read either", () => {
    // The line is 100 long; at zoom 2 that is 200 screen points.
    const c = core({ snap: { ...ON, maxPath: 150, zoom: () => 2 } });
    drawLine.forEach((r) => c.handle(r));
    expect(c.tick(5000)).toEqual([]);
    expect(c.counters().shapeChecks).toBe(0);
  });

  test("the same line under the bounds snaps, by the defaults too", () => {
    const c = core();
    drawLine.forEach((r) => c.handle(r));
    expect(types(c.tick(680))).toEqual(["snap"]);
    expect(c.counters().shapeChecks).toBe(1);
  });

  test("one rest is read once, however many ticks and still readings come", () => {
    for (const progressFrom of ["rest", "long-hold"] as const) {
      // A scribble that reads as no shape: each check finds nothing.
      const zig: PointerRecord[] = [pen("down", 0, 0), ...Array.from({ length: 30 }, (_, i) => pen("move", 8 * (i + 1), (i % 3) * 30, (i % 2) * 40))];
      const c = core({ snap: { ...ON, progressFrom } });
      zig.forEach((r) => c.handle(r));
      for (let t = 300; t <= 3000; t += 50) {
        c.tick(t);
        c.handle(pen("move", t + 1, (29 % 3) * 30, (29 % 2) * 40));
      }
      expect(c.counters().shapeChecks).toBeLessThanOrEqual(1);
    }
  });
});
