import { describe, expect, test } from "bun:test";
import { type CaptureEvent, createCaptureCore, type PointerRecord } from "./core.ts";

const style = () => ({ tool: "pen" as const, color: "black", baseWidth: 3 });

function rec(kind: PointerRecord["kind"], pointerType: string, pointerId: number, timeStamp: number, x = 0, extra: Partial<PointerRecord> = {}): PointerRecord {
  return { kind, pointerType, pointerId, timeStamp, x, y: 0, pressure: 0.5, ...extra };
}

function run(records: readonly PointerRecord[], palm = {}, cancel?: "keep" | "discard"): CaptureEvent[] {
  const core = createCaptureCore({ style: () => ({ ...style(), ...(cancel ? { cancel } : {}) }), seed: 1, palm });
  return records.flatMap((r) => core.handle(r));
}

const summary = (events: readonly CaptureEvent[]) =>
  events.map((e) => `${e.type}:${e.pointerId}${e.type === "cancel" ? `:${e.reason}` : ""}`);

describe("capture core", () => {
  test("a pen stroke: start, points, end, with times from stroke start", () => {
    const events = run([
      rec("down", "pen", 1, 1000, 0, { tiltX: 10, tiltY: 5, altitudeAngle: 1, azimuthAngle: 2 }),
      rec("move", "pen", 1, 1008, 1, { tiltX: 12, tiltY: 5, altitudeAngle: 1, azimuthAngle: 2 }),
      rec("up", "pen", 1, 1016, 1, { pressure: 0 }),
    ]);
    expect(summary(events)).toEqual(["start:1", "point:1", "end:1"]);
    const end = events[2]!;
    expect(end.stroke.meta.device).toBe("pencil");
    expect(end.stroke.meta.tool).toBe("pen");
    expect(end.stroke.samples).toEqual([
      { x: 0, y: 0, t: 0, pressure: 0.5, tiltX: 10, tiltY: 5, altitude: 1, azimuth: 2 },
      { x: 1, y: 0, t: 8, pressure: 0.5, tiltX: 12, tiltY: 5, altitude: 1, azimuth: 2 },
    ]);
    expect(Object.isFrozen(end.stroke.samples)).toBe(true);
  });

  test("coalesced readings replace the move's own reading", () => {
    const events = run([
      rec("down", "pen", 1, 0),
      rec("move", "pen", 1, 12, 3, {
        coalesced: [
          { x: 1, y: 0, timeStamp: 4, pressure: 0.4 },
          { x: 2, y: 0, timeStamp: 8, pressure: 0.6 },
          { x: 3, y: 0, timeStamp: 12, pressure: 0.7 },
        ],
      }),
    ]);
    const point = events[1]!;
    expect(point.type).toBe("point");
    if (point.type === "point") expect(point.added.map((s) => [s.x, s.t, s.pressure])).toEqual([[1, 4, 0.4], [2, 8, 0.6], [3, 12, 0.7]]);
  });

  const palmCases: { name: string; records: PointerRecord[]; palm?: object; cancel?: "discard"; want: string[] }[] = [
    { name: "a finger draws when no pen was seen", records: [rec("down", "touch", 5, 0), rec("up", "touch", 5, 10)], want: ["start:5", "end:5"] },
    { name: "a finger is ignored soon after a pen hover", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 500), rec("up", "touch", 5, 600)], want: [] },
    { name: "a finger draws again after the grace time", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 2000)], want: ["start:5"] },
    { name: "the grace time is tunable", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 500)], palm: { penGraceMs: 100 }, want: ["start:5"] },
    { name: "a pen landing cancels a palm stroke", records: [rec("down", "touch", 5, 0), rec("down", "pen", 1, 20)], want: ["start:5", "cancel:5:palm", "start:1"] },
    { name: "a second finger cancels the first and starts nothing", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("move", "touch", 6, 9, 3)], want: ["start:5", "cancel:5:gesture"] },
    // After a second finger cancels a finger stroke, the hand is a gesture until every finger lifts: no finger starts ink.
    { name: "a third finger after a gesture starts nothing", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("down", "touch", 7, 10), rec("move", "touch", 7, 14, 3)], want: ["start:5", "cancel:5:gesture"] },
    { name: "a finger lifted and put down again while another stays starts nothing", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("up", "touch", 6, 9), rec("down", "touch", 6, 20)], want: ["start:5", "cancel:5:gesture"] },
    { name: "once every finger lifts, a finger draws again", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("up", "touch", 5, 9), rec("cancel", "touch", 6, 10), rec("down", "touch", 7, 20)], want: ["start:5", "cancel:5:gesture", "start:7"] },
    { name: "a finger whose lift was lost blocks drawing only until it is stale", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("down", "touch", 7, 4000)], want: ["start:5", "cancel:5:gesture", "start:7"] },
    { name: "touch can be switched off", records: [rec("down", "touch", 5, 0)], palm: { touch: "ignore" }, want: [] },
    { name: "only the main mouse button draws", records: [rec("down", "mouse", 2, 0, 0, { button: 2 }), rec("down", "mouse", 3, 1, 0, { button: 0 })], want: ["start:3"] },
    { name: "an unknown pointer type is ignored", records: [rec("down", "gaze", 9, 0)], want: [] },
    { name: "pointercancel cancels", records: [rec("down", "pen", 1, 0), rec("cancel", "pen", 1, 5)], cancel: "discard", want: ["start:1", "cancel:1:pointer-cancel"] },
  ];
  for (const c of palmCases) {
    test(c.name, () => {
      expect(summary(run(c.records, c.palm, c.cancel))).toEqual(c.want);
    });
  }

  test("each stroke gets its own id and a seed that repeats for the same core seed", () => {
    const seeds = () => {
      const core = createCaptureCore({ style, seed: 77 });
      const a = core.handle(rec("down", "pen", 1, 0))[0]!;
      core.handle(rec("up", "pen", 1, 1));
      const b = core.handle(rec("down", "pen", 1, 2))[0]!;
      return [a.stroke.meta, b.stroke.meta].map((m) => [m.id, m.seed]);
    };
    const first = seeds();
    expect(first).toEqual(seeds());
    expect(first[0]![0]).not.toBe(first[1]![0]);
    expect(first[0]![1]).not.toBe(first[1]![1]);
  });

  test("time never runs backwards and duplicates are dropped", () => {
    const events = run([rec("down", "pen", 1, 100), rec("move", "pen", 1, 90, 1), rec("move", "pen", 1, 90, 1)]);
    const s = events[events.length - 1]!.stroke.samples;
    expect(s.map((x) => x.t)).toEqual([0, 0]);
  });

  test("cancelAll ends every stroke in progress", () => {
    const core = createCaptureCore({ style, seed: 1 });
    core.handle(rec("down", "pen", 1, 0));
    expect(core.activeCount).toBe(1);
    expect(summary(core.cancelAll("detached"))).toEqual(["cancel:1:detached"]);
    expect(core.activeCount).toBe(0);
  });
});

describe("one open pen stroke: a missed lift never leaves ink open", () => {
  const keptSummary = (events: readonly CaptureEvent[]) =>
    events.map((e) => `${e.type}:${e.pointerId}${e.type === "end" ? ":" + e.ended + (e.reason ? ":" + e.reason : "") : e.type === "cancel" ? ":" + e.reason : ""}`);

  test("a pen down with another pointer id ends the open pen stroke, its ink kept as written", () => {
    const core = createCaptureCore({ style, seed: 1 });
    const events = [rec("down", "pen", 1, 0), rec("move", "pen", 1, 8, 5), rec("down", "pen", 2, 40, 50)].flatMap((r) => core.handle(r));
    expect(keptSummary(events)).toEqual(["start:1", "point:1", "end:1:cancel:orphaned", "start:2"]);
    const end = events[2]!;
    expect(end.stroke.samples.map((s) => s.x)).toEqual([0, 5]);
    expect(core.activeCount).toBe(1);
    const c = core.counters();
    expect([c.orphaned, c.cancelledKept, c.lastCancelReason]).toEqual([1, 1, "orphaned"]);
  });

  test("a pen hovering again with its stroke open ends that stroke and keeps it", () => {
    const core = createCaptureCore({ style, seed: 1 });
    const events = [rec("down", "pen", 1, 0, 0, { buttons: 1 }), rec("move", "pen", 1, 8, 5, { buttons: 1 }), rec("move", "pen", 1, 30, 9, { buttons: 0, pressure: 0 })].flatMap((r) => core.handle(r));
    expect(keptSummary(events)).toEqual(["start:1", "point:1", "end:1:cancel:orphaned"]);
    expect(events[2]!.stroke.samples.map((s) => s.x)).toEqual([0, 5]);
    expect(core.activeCount).toBe(0);
  });

  test("orphan(): a lost pointer capture ends the stroke through the end path, ink kept", () => {
    const core = createCaptureCore({ style, seed: 1 });
    core.handle(rec("down", "pen", 1, 0));
    core.handle(rec("move", "pen", 1, 8, 5));
    expect(keptSummary(core.orphan(1))).toEqual(["end:1:cancel:orphaned"]);
    expect(core.orphan(1)).toEqual([]);
    expect(core.counters().orphaned).toBe(1);
  });

  test("a lasso orphaned is still dropped, as its style says", () => {
    const core = createCaptureCore({ style: () => ({ ...style(), cancel: "discard" as const }), seed: 1 });
    const events = [rec("down", "pen", 1, 0), rec("down", "pen", 2, 10)].flatMap((r) => core.handle(r));
    expect(keptSummary(events)).toEqual(["start:1", "cancel:1:orphaned", "start:2"]);
  });

  const staleCases: { name: string; records: PointerRecord[]; staleMs?: number; want: string[] }[] = [
    {
      name: "an open stroke silent for the bound is ended and kept when another event comes",
      records: [rec("down", "mouse", 3, 0), rec("move", "mouse", 3, 10, 4), rec("move", "pen", 1, 3010, 0, { buttons: 0 })],
      want: ["start:3", "point:3", "end:3:cancel:stale"],
    },
    {
      name: "just under the bound it stays open",
      records: [rec("down", "mouse", 3, 0), rec("move", "mouse", 3, 10, 4), rec("move", "pen", 1, 3009, 0, { buttons: 0 })],
      want: ["start:3", "point:3"],
    },
    {
      name: "the bound is the caller's",
      records: [rec("down", "mouse", 3, 0), rec("move", "touch", 7, 500)],
      staleMs: 400,
      want: ["start:3", "end:3:cancel:stale"],
    },
    {
      name: "a stroke's own late event is no reason to end it",
      records: [rec("down", "mouse", 3, 0), rec("move", "mouse", 3, 5000, 4)],
      want: ["start:3", "point:3"],
    },
  ];
  for (const c of staleCases) {
    test(c.name, () => {
      const core = createCaptureCore({ style, seed: 1, ...(c.staleMs !== undefined ? { staleMs: c.staleMs } : {}) });
      expect(keptSummary(c.records.flatMap((r) => core.handle(r)))).toEqual(c.want);
    });
  }

  test("the stale count is kept", () => {
    const core = createCaptureCore({ style, seed: 1 });
    [rec("down", "mouse", 3, 0), rec("move", "mouse", 3, 10, 4), rec("move", "pen", 1, 4000, 0, { buttons: 0 })].forEach((r) => core.handle(r));
    const c = core.counters();
    expect([c.stale, c.cancelledKept, c.lastCancelReason]).toEqual([1, 1, "stale"]);
  });
});
