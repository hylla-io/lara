import { describe, expect, test } from "bun:test";
import type { Point } from "../geometry.ts";
import { ellipseAt, through } from "../shape/test-shapes.ts";
import { written } from "../shape/test-letters.ts";
import type { Shape } from "../shape/types.ts";
import { createRandom } from "../slump.ts";
import { type CaptureCoreOptions, createCaptureCore, type PenEvent, type PointerRecord } from "./core.ts";
import { boxGap, createRecentStrokes, inWritingRun, strokeSize } from "./run.ts";

/**
 * The case table for hold to clean up with context: large writing, letter after letter, held at
 * the normal hold, stays as written; a circle, a line or a box drawn apart from writing snaps at
 * the normal hold; a long hold snaps even inside writing.
 */
const SNAP = { enabled: true, minSize: 60 } as const;
const HZ = 120;
const SIZE = 110;

interface Mark {
  readonly name: string;
  readonly f: (u: number) => Point;
  /** When the pen goes down, in ms on the records' clock. */
  readonly at: number;
  /** Points per second along the path. */
  readonly speed: number;
  /** How long the pen rests at the end before it lifts. */
  readonly holdMs: number;
}

/** Pointer records for a pen following f at an even speed from `at`, with a little seeded tremor. */
function penRecords(m: Mark, seed: number): PointerRecord[] {
  const dense = Array.from({ length: 2001 }, (_, i) => m.f(i / 2000));
  const along = [0];
  for (let i = 1; i < dense.length; i++) along.push(along[i - 1]! + Math.hypot(dense[i]!.x - dense[i - 1]!.x, dense[i]!.y - dense[i - 1]!.y));
  const total = along[along.length - 1]!;
  const r = createRandom(seed);
  const shake = (p: Point): Point => ({ x: p.x + r.range(-0.3, 0.3), y: p.y + r.range(-0.3, 0.3) });
  const records: PointerRecord[] = [];
  let t = m.at;
  const put = (kind: PointerRecord["kind"], p: Point): void => {
    records.push({ kind, pointerType: "pen", pointerId: 1, timeStamp: t, x: p.x, y: p.y, pressure: 0.4, buttons: kind === "up" ? 0 : 1 });
  };
  put("down", dense[0]!);
  let j = 0;
  let last = dense[0]!;
  for (let d = m.speed / HZ; d <= total; d += m.speed / HZ) {
    while (j < along.length - 2 && along[j + 1]! < d) j++;
    const k = (d - along[j]!) / (along[j + 1]! - along[j]! || 1);
    last = { x: dense[j]!.x + (dense[j + 1]!.x - dense[j]!.x) * k, y: dense[j]!.y + (dense[j + 1]!.y - dense[j]!.y) * k };
    t += 1000 / HZ;
    put("move", shake(last));
  }
  for (let k = 0; k < (m.holdMs * HZ) / 1000; k++) {
    t += 1000 / HZ;
    put("move", shake(last));
  }
  t += 1000 / HZ;
  put("up", last);
  return records;
}

function nameOf(s: Shape): string {
  if (s.kind === "polyline") return s.name;
  if (s.kind === "ellipse") return Math.abs(s.rx - s.ry) / Math.max(s.rx, s.ry) < 0.12 ? "circle" : "ellipse";
  return s.kind;
}

/**
 * Feeds the marks through one core, as a page would: a timer wakes the core at each deadline, and
 * every ended stroke is noted as context. Gives each mark's outcome and every event.
 */
function draw(marks: readonly Mark[], options: { context?: boolean; seed?: number; snap?: CaptureCoreOptions["snap"] } = {}) {
  const recent = createRecentStrokes();
  const core = createCaptureCore({
    style: () => ({ tool: "pen", color: "black", baseWidth: 2 }),
    seed: 1,
    snap: options.snap ?? SNAP,
    ...(options.context === false ? {} : { context: recent }),
  });
  const events: PenEvent[] = [];
  const outcomes: string[] = [];
  for (const m of marks) {
    const mine: PenEvent[] = [];
    for (const r of penRecords(m, options.seed ?? 1)) {
      for (let due = core.nextDeadline(); due !== undefined && due <= r.timeStamp; due = core.nextDeadline()) {
        const woke = core.tickAll(due);
        mine.push(...woke);
        if (woke.length === 0) break;
      }
      mine.push(...core.handleAll(r));
      if (r.kind === "up") {
        const end = mine.find((e) => e.type === "end");
        if (end?.type !== "end") throw new Error(`${m.name} did not end`);
        recent.note(end.stroke, r.timeStamp);
        outcomes.push(end.shape ? nameOf(end.shape) : "none");
      }
    }
    events.push(...mine);
  }
  return { outcomes, events };
}

const BRISK = 150;
const HELD = 900;
/** One letter of a word written at SIZE points: letter n sits n letters along the line. */
const stem = (height: number) => (n: number) => through([{ x: 40 + n * 100 + 30, y: 40 + SIZE - height }, { x: 40 + n * 100 + 32, y: 40 + SIZE }]);
const LETTERS: Readonly<Record<string, (n: number) => (u: number) => Point>> = {
  a: (n) => written("a", SIZE, { x: 40 + n * 100, y: 40 }),
  c: (n) => written("c", SIZE, { x: 40 + n * 100, y: 40 }),
  o: (n) => written("o", SIZE, { x: 40 + n * 100, y: 40 }),
  l: stem(SIZE),
  i: stem(SIZE * 0.62),
};

/** A word, letter by letter, each held at the end as a slow writer rests, with a short lift between. */
function word(letters: readonly string[], start = 0, holdMs = HELD, gapMs = 250): Mark[] {
  const marks: Mark[] = [];
  let at = start;
  letters.forEach((k, n) => {
    const m: Mark = { name: k, f: LETTERS[k]!(n), at, speed: BRISK, holdMs };
    marks.push(m);
    const records = penRecords(m, 1);
    at = records[records.length - 1]!.timeStamp + gapMs;
  });
  return marks;
}

const rect = (x: number, y: number, w: number, h: number): Point[] => [
  { x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }, { x, y },
];

describe("the run check, as data", () => {
  const box = (x: number, y: number, w: number, h: number) => ({ minX: x, minY: y, maxX: x + w, maxY: y + h });

  test("size is the larger side, and the gap is zero for touching boxes", () => {
    expect(strokeSize(box(0, 0, 80, 20))).toBe(80);
    expect(boxGap(box(0, 0, 10, 10), box(10, 0, 10, 10))).toBe(0);
    expect(boxGap(box(0, 0, 10, 10), box(13, 14, 5, 5))).toBe(5);
  });

  const cases: { name: string; prev: { box: ReturnType<typeof box>; endedAt: number }[]; want: boolean }[] = [
    { name: "nothing before it", prev: [], want: false },
    { name: "a letter just before, beside it, at its size", prev: [{ box: box(0, 0, 80, 100), endedAt: 900 }], want: true },
    { name: "the same letter, too long ago", prev: [{ box: box(0, 0, 80, 100), endedAt: 400 }], want: false },
    { name: "the same letter, far away", prev: [{ box: box(0, 400, 80, 100), endedAt: 900 }], want: false },
    { name: "small writing just before, inside it", prev: [{ box: box(130, 40, 20, 20), endedAt: 900 }], want: false },
    { name: "one of several recent strokes fits", prev: [{ box: box(0, 400, 80, 100), endedAt: 900 }, { box: box(20, 0, 70, 110), endedAt: 950 }], want: true },
  ];
  for (const c of cases) {
    test(`${c.name}: ${c.want ? "writing" : "alone"}`, () => {
      expect(inWritingRun({ box: box(100, 0, 90, 110), startedAt: 2000 }, c.prev)).toBe(c.want);
    });
  }

  test("the recent store keeps the latest strokes, forgets by id and clears", () => {
    const r = createRecentStrokes(2);
    const s = (id: string, x: number) => ({ meta: { id, tool: "pen" as const, color: "k", baseWidth: 2, seed: 1, device: "pencil" as const }, samples: [{ x, y: 0, t: 0, pressure: 0.5 }, { x: x + 5, y: 5, t: 1, pressure: 0.5 }] });
    r.note(s("a", 0), 1);
    r.note(s("b", 10), 2);
    r.note(s("c", 20), 3);
    expect(r.recent().map((x) => x.endedAt)).toEqual([2, 3]);
    r.forget("b");
    expect(r.recent()).toEqual([{ box: { minX: 20, minY: 0, maxX: 25, maxY: 5 }, endedAt: 3 }]);
    r.clear();
    expect(r.recent()).toEqual([]);
  });
});

describe("hold to clean up with context, case by case", () => {
  test("without context, the reviewer's large letters snap at the normal hold", () => {
    const { outcomes } = draw(word(["a", "c", "o", "l", "i"]), { context: false });
    expect(outcomes).toEqual(["none", "arc", "circle", "line", "line"]);
  });

  const words: readonly (readonly string[])[] = [
    ["a", "c", "o", "l", "i"],
    ["a", "o", "c", "i", "l"],
    ["a", "l", "i", "c", "o"],
    ["a", "i", "o", "l", "c"],
  ];
  for (const w of words) {
    test(`a big word written letter by letter, ${w.join(" ")}, never snaps at the normal hold`, () => {
      for (const seed of [1, 2, 3, 4, 5]) {
        const { outcomes, events } = draw(word(w), { seed });
        expect(outcomes).toEqual(w.map(() => "none"));
        // A ring may show while a letter is held; it always goes away again.
        const progress = events.filter((e) => e.type === "hold-progress");
        if (progress.length > 0) expect(progress[progress.length - 1]).toMatchObject({ fraction: 0 });
      }
    });
  }

  const LONG_AGO = 10_000;
  const shapes: { name: string; f: (u: number) => Point; want: string }[] = [
    { name: "a circle", f: ellipseAt(260, 420, 70, 70, 0, 0.5), want: "circle" },
    { name: "a line", f: through([{ x: 20, y: 420 }, { x: 260, y: 423 }]), want: "line" },
    { name: "a box", f: through(rect(40, 360, 200, 120)), want: "rectangle" },
  ];
  for (const s of shapes) {
    test(`${s.name} drawn after a pause, apart from the writing, snaps at the normal hold`, () => {
      const marks = [...word(["a", "c", "o"]), { name: s.name, f: s.f, at: LONG_AGO, speed: 160, holdMs: HELD }];
      expect(draw(marks).outcomes.at(-1)).toBe(s.want);
    });
    test(`${s.name} alone on the page snaps at the normal hold`, () => {
      expect(draw([{ name: s.name, f: s.f, at: 0, speed: 160, holdMs: HELD }]).outcomes).toEqual([s.want]);
    });
  }

  test("a circle round a word, drawn straight after it, is not writing: it is too big", () => {
    const marks = word(["a", "c", "o"]);
    const end = penRecords(marks[2]!, 1).at(-1)!.timeStamp;
    const ring = { name: "ring", f: ellipseAt(190, 95, 220, 110, 0, -2, 2 * Math.PI + 0.25), at: end + 200, speed: 220, holdMs: HELD };
    expect(draw([...marks, ring]).outcomes.at(-1)).toBe("ellipse");
  });

  test("the long hold snaps even inside writing, with a rising ring that ends at the snap", () => {
    const marks = word(["a", "c", "o", "l"], 0, HELD);
    const last = { ...marks[3]!, holdMs: 1500 };
    const { outcomes, events } = draw([...marks.slice(0, 3), last]);
    expect(outcomes).toEqual(["none", "none", "none", "line"]);
    const tail = events.slice(events.map((e) => e.type).lastIndexOf("start"));
    const ring = tail.filter((e) => e.type === "hold-progress").map((e) => (e.type === "hold-progress" ? e.fraction : -1));
    expect(ring.length).toBeGreaterThan(3);
    const rising = ring.slice(0, -1);
    expect(rising.every((f, i) => f > 0 && f < 1 && (i === 0 || f > rising[i - 1]!))).toBe(true);
    expect(ring.at(-1)).toBe(0);
    const types = tail.map((e) => e.type).filter((t) => t !== "point");
    expect(types.indexOf("snap")).toBe(types.lastIndexOf("hold-progress") + 1);
  });

  test("lifting during the long hold cancels the snap and hides the ring", () => {
    const marks = word(["a", "c", "o", "l"], 0, 1000);
    const { outcomes, events } = draw(marks);
    expect(outcomes).toEqual(["none", "none", "none", "none"]);
    const tail = events.slice(events.map((e) => e.type).lastIndexOf("start"));
    const types = tail.map((e) => e.type).filter((t) => t !== "point");
    expect(types).toContain("hold-progress");
    expect(types.slice(-2)).toEqual(["hold-progress", "end"]);
    expect(tail.filter((e) => e.type === "hold-progress").at(-1)).toMatchObject({ fraction: 0 });
  });

  test("moving on during the long hold hides the ring and starts the hold again", () => {
    const recent = createRecentStrokes();
    recent.note({ meta: { id: "x", tool: "pen", color: "k", baseWidth: 2, seed: 1, device: "pencil" as const }, samples: [{ x: -10, y: 0, t: 0, pressure: 0.5 }, { x: -90, y: 80, t: 1, pressure: 0.5 }] }, 0);
    const c = createCaptureCore({ style: () => ({ tool: "pen", color: "k", baseWidth: 2 }), seed: 1, snap: SNAP, context: recent });
    c.handleAll({ kind: "down", pointerType: "pen", pointerId: 1, timeStamp: 100, x: 0, y: 0, pressure: 0.4, buttons: 1 });
    for (let i = 1; i <= 10; i++) c.handleAll({ kind: "move", pointerType: "pen", pointerId: 1, timeStamp: 100 + 8 * i, x: 0.3 * (i % 2), y: 9 * i, pressure: 0.4, buttons: 1 });
    expect(c.nextDeadline()).toBe(180 + 600);
    expect(c.tickAll(780)).toEqual([]);
    expect(c.nextDeadline()).toBe(880);
    expect(c.tickAll(880)).toEqual([{ type: "hold-progress", pointerId: 1, fraction: 1 / 6 }]);
    expect(c.tick(980)).toEqual([]);
    const moved = c.handleAll({ kind: "move", pointerType: "pen", pointerId: 1, timeStamp: 990, x: 0, y: 120, pressure: 0.4, buttons: 1 });
    expect(moved.map((e) => e.type)).toEqual(["point", "hold-progress"]);
    expect(moved[1]).toMatchObject({ fraction: 0 });
    expect(c.nextDeadline()).toBe(990 + 600);
  });

  test("without context nothing changes: one normal hold, no ring", () => {
    const { events } = draw(word(["a", "c", "o", "l"], 0, 1500), { context: false });
    expect(events.some((e) => e.type === "hold-progress")).toBe(false);
  });
});
