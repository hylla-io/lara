import { describe, expect, test } from "bun:test";
import { type CaptureEvent, createCaptureCore, type PointerRecord } from "./core.ts";

const style = () => ({ tool: "pen" as const, color: "black", baseWidth: 3 });

function rec(kind: PointerRecord["kind"], pointerType: string, pointerId: number, timeStamp: number, x = 0, extra: Partial<PointerRecord> = {}): PointerRecord {
  return { kind, pointerType, pointerId, timeStamp, x, y: 0, pressure: 0.5, ...extra };
}

function run(records: readonly PointerRecord[], palm = {}): CaptureEvent[] {
  const core = createCaptureCore({ style, seed: 1, palm });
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

  const palmCases: { name: string; records: PointerRecord[]; palm?: object; want: string[] }[] = [
    { name: "a finger draws when no pen was seen", records: [rec("down", "touch", 5, 0), rec("up", "touch", 5, 10)], want: ["start:5", "end:5"] },
    { name: "a finger is ignored soon after a pen hover", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 500), rec("up", "touch", 5, 600)], want: [] },
    { name: "a finger draws again after the grace time", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 2000)], want: ["start:5"] },
    { name: "the grace time is tunable", records: [rec("move", "pen", 1, 0), rec("down", "touch", 5, 500)], palm: { penGraceMs: 100 }, want: ["start:5"] },
    { name: "a pen landing cancels a palm stroke", records: [rec("down", "touch", 5, 0), rec("down", "pen", 1, 20)], want: ["start:5", "cancel:5:palm", "start:1"] },
    { name: "a second finger cancels the first and starts nothing", records: [rec("down", "touch", 5, 0), rec("down", "touch", 6, 5), rec("move", "touch", 6, 9, 3)], want: ["start:5", "cancel:5:gesture"] },
    { name: "touch can be switched off", records: [rec("down", "touch", 5, 0)], palm: { touch: "ignore" }, want: [] },
    { name: "only the main mouse button draws", records: [rec("down", "mouse", 2, 0, 0, { button: 2 }), rec("down", "mouse", 3, 1, 0, { button: 0 })], want: ["start:3"] },
    { name: "an unknown pointer type is ignored", records: [rec("down", "gaze", 9, 0)], want: [] },
    { name: "pointercancel cancels", records: [rec("down", "pen", 1, 0), rec("cancel", "pen", 1, 5)], want: ["start:1", "cancel:1:pointer-cancel"] },
  ];
  for (const c of palmCases) {
    test(c.name, () => {
      expect(summary(run(c.records, c.palm))).toEqual(c.want);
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
