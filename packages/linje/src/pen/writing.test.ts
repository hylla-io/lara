import { describe, expect, test } from "bun:test";
import type { Point } from "../geometry.ts";
import { ellipseAt, through } from "../shape/test-shapes.ts";
import { written } from "../shape/test-letters.ts";
import type { Shape } from "../shape/types.ts";
import { createRandom } from "../slump.ts";
import { createCaptureCore, type PenEvent, type PointerRecord } from "./core.ts";

/**
 * The case table for hold to clean up: strokes as a person writes and draws them, fed through the
 * capture core with snap on, as a page that writes at about 30 points would set it. Every letter
 * and digit, written slowly, paused in, held at the end, or written large, must stay as written.
 */
const SNAP = { enabled: true, minSize: 60 } as const;
const HZ = 120;

interface Writing {
  /** Points per second along the path. */
  readonly speed: number;
  /** Where along the path (0..1) the pen stops for a while, still down. */
  readonly pauseAt?: number;
  readonly pauseMs?: number;
  /** How long the pen rests at the end before it lifts; 0 lifts at once. */
  readonly holdMs: number;
}

/** Pointer records for a pen following f at an even speed, with a little seeded tremor. */
function penRecords(f: (u: number) => Point, w: Writing, seed: number): PointerRecord[] {
  const dense = Array.from({ length: 2001 }, (_, i) => f(i / 2000));
  const along = [0];
  for (let i = 1; i < dense.length; i++) along.push(along[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y));
  const total = along[along.length - 1]!;
  const step = w.speed / HZ;
  const r = createRandom(seed);
  const shake = (p: Point): Point => ({ x: p.x + r.range(-0.3, 0.3), y: p.y + r.range(-0.3, 0.3) });
  const records: PointerRecord[] = [];
  let t = 0;
  const put = (kind: PointerRecord["kind"], p: Point): void => {
    records.push({ kind, pointerType: "pen", pointerId: 1, timeStamp: t, x: p.x, y: p.y, pressure: 0.4, buttons: kind === "up" ? 0 : 1 });
  };
  const rest = (p: Point, ms: number): void => {
    for (let k = 0; k < (ms * HZ) / 1000; k++) {
      t += 1000 / HZ;
      put("move", shake(p));
    }
  };
  put("down", dense[0]!);
  let j = 0;
  let paused = w.pauseAt === undefined;
  let last = dense[0]!;
  for (let d = step; d <= total; d += step) {
    while (j < along.length - 2 && along[j + 1]! < d) j++;
    const k = (d - along[j]!) / (along[j + 1]! - along[j]! || 1);
    last = { x: dense[j]!.x + (dense[j + 1]!.x - dense[j]!.x) * k, y: dense[j]!.y + (dense[j + 1]!.y - dense[j]!.y) * k };
    t += 1000 / HZ;
    put("move", shake(last));
    if (!paused && d / total >= w.pauseAt!) {
      paused = true;
      rest(last, w.pauseMs ?? 900);
    }
  }
  rest(last, w.holdMs);
  t += 1000 / HZ;
  put("up", last);
  return records;
}

/** What the core made of the stroke: the snapped shape's name, or "none". */
function outcome(f: (u: number) => Point, w: Writing, seed = 1): string {
  const core = createCaptureCore({ style: () => ({ tool: "pen", color: "black", baseWidth: 2 }), seed: 1, snap: SNAP });
  const events: PenEvent[] = [];
  for (const r of penRecords(f, w, seed)) {
    // A page's timer wakes the core when a hold may be due, between pointer events.
    const due = core.nextDeadline();
    if (due !== undefined && due <= r.timeStamp) events.push(...core.tick(due));
    events.push(...core.handleAll(r));
  }
  const snaps = events.filter((e) => e.type === "snap");
  const end = events.find((e) => e.type === "end");
  if (end?.type !== "end") throw new Error("the stroke did not end");
  if (snaps.length === 0) {
    expect(end.stroke.shape).toBeUndefined();
    return "none";
  }
  expect(end.original).toBeDefined();
  return nameOf(end.shape!);
}

function nameOf(s: Shape): string {
  if (s.kind === "polyline") return s.name;
  if (s.kind === "ellipse") return Math.abs(s.rx - s.ry) / Math.max(s.rx, s.ry) < 0.12 ? "circle" : "ellipse";
  return s.kind;
}

const SLOW: Writing = { speed: 5, pauseAt: 0.5, pauseMs: 900, holdMs: 1000 };
const SLOW_HELD: Writing = { speed: 5, holdMs: 1500 };
const BRISK_HELD: Writing = { speed: 150, holdMs: 900 };
const SHAPE_SPEED: Writing = { speed: 160, holdMs: 900 };

const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y },
];

const cases: { name: string; f: (u: number) => Point; w: Writing; want: string }[] = [
  // Writing at the page's size, slowly, with a pause in the middle and a hold at the end.
  ...["a", "e", "g", "s", "o", "c", "u", "n", "m", "w", "z", "2", "3", "5", "6", "8", "9", "integral", "tick"].map((k) => ({
    name: `${k}, written slowly at 30 points, paused in and held at the end`,
    f: written(k, 30, { x: 40, y: 40 }),
    w: SLOW,
    want: "none",
  })),
  // Large writing, slowly: the pen never stops after moving, so no hold.
  ...["a", "e", "s", "2", "3", "8", "integral", "o"].map((k) => ({
    name: `${k}, written slowly at 160 points and held`,
    f: written(k, 160, { x: 40, y: 40 }),
    w: SLOW_HELD,
    want: "none",
  })),
  // Large writing at writing speed, held at the end: the recogniser sees writing and declines.
  ...["a", "e", "g", "s", "2", "3", "5", "6", "8", "9", "integral", "tick", "m", "n", "u", "w", "z"].map((k) => ({
    name: `${k}, written briskly at 160 points and held at the end`,
    f: written(k, 160, { x: 40, y: 40 }),
    w: BRISK_HELD,
    want: "none",
  })),
  // Marks a person means as shapes.
  { name: "an underline held at the end", f: through([{ x: 20, y: 200 }, { x: 260, y: 203 }]), w: SHAPE_SPEED, want: "line" },
  { name: "an underline lifted at once", f: through([{ x: 20, y: 200 }, { x: 260, y: 203 }]), w: { speed: 160, holdMs: 0 }, want: "none" },
  { name: "an arrow shaft", f: through([{ x: 30, y: 250 }, { x: 190, y: 90 }]), w: SHAPE_SPEED, want: "line" },
  { name: "a fraction bar", f: through([{ x: 100, y: 120 }, { x: 190, y: 120 }]), w: SHAPE_SPEED, want: "line" },
  { name: "a fraction bar shorter than the caller's size", f: through([{ x: 100, y: 120 }, { x: 140, y: 120 }]), w: SHAPE_SPEED, want: "none" },
  { name: "a slow circle around a word", f: ellipseAt(200, 150, 130, 55, 0, -2, 2 * Math.PI + 0.25), w: { speed: 60, holdMs: 900 }, want: "ellipse" },
  { name: "a circle", f: ellipseAt(200, 200, 70, 70, 0, 0.5), w: SHAPE_SPEED, want: "circle" },
  { name: "a box", f: through(rect(40, 40, 200, 120)), w: SHAPE_SPEED, want: "rectangle" },
  { name: "a triangle", f: through([{ x: 40, y: 200 }, { x: 140, y: 40 }, { x: 240, y: 200 }, { x: 40, y: 200 }]), w: SHAPE_SPEED, want: "triangle" },
  { name: "an arc", f: ellipseAt(150, 150, 100, 100, 0, Math.PI, Math.PI * 0.8), w: SHAPE_SPEED, want: "arc" },
];

describe("hold to clean up, case by case", () => {
  for (const c of cases) {
    test(`${c.name}: ${c.want}`, () => {
      expect(outcome(c.f, c.w)).toBe(c.want);
    });
  }

  test("the table holds at least thirty strokes", () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });

  test("no letter or digit snaps across five tremor seeds", () => {
    const writing = cases.filter((c) => c.want === "none" && !c.name.includes("bar") && !c.name.includes("underline"));
    const snapped = writing.flatMap((c) => [2, 3, 4, 5, 6].filter((seed) => outcome(c.f, c.w, seed) !== "none").map((seed) => `${c.name} (seed ${seed})`));
    expect(snapped).toEqual([]);
  });
});
