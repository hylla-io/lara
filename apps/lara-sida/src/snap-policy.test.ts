import { expect, test } from "bun:test";
import { createCaptureCore, type PointerRecord } from "linje/pen";
import { canvasSnap, LINE_PITCH, NOTEBOOK_SNAP, parseSnapSetting, SNAP_MIN_SIZE, snapFor, snapSettingText, snapWords } from "./snap-policy.ts";

test("hold-to-clean-up is on for the notebook's pen and pencil only, and never in the trainer", () => {
  const cases: Array<[Parameters<typeof snapFor>[0], boolean]> = [
    [{ place: "notebook", tool: "pen", on: true }, true],
    [{ place: "notebook", tool: "pencil", on: true }, true],
    [{ place: "notebook", tool: "select", on: true }, false],
    [{ place: "notebook", tool: "eraser", on: true }, false],
    [{ place: "notebook", tool: "pen", on: false }, false],
    [{ place: "trainer", tool: "pen", on: true }, false],
    [{ place: "trainer", tool: "pencil", on: true }, false],
  ];
  for (const [input, want] of cases) expect({ input, got: snapFor(input) }).toEqual({ input, got: want });
});

/** A pen stroke as records: down, moves along `points` at `msPerPoint`, a hold of `holdMs` at the end, up. */
function penRecords(points: readonly [number, number][], msPerPoint: number, holdMs: number): PointerRecord[] {
  const out: PointerRecord[] = [];
  const base = { pointerId: 1, pointerType: "pen", pressure: 0.5, buttons: 1 } as const;
  points.forEach(([x, y], i) => out.push({ ...base, kind: i === 0 ? "down" : "move", button: 0, x, y, timeStamp: i * msPerPoint }));
  const [lx, ly] = points[points.length - 1]!;
  const end = (points.length - 1) * msPerPoint;
  for (let t = 50; t <= holdMs; t += 50) out.push({ ...base, kind: "move", x: lx, y: ly, timeStamp: end + t });
  out.push({ ...base, kind: "up", x: lx, y: ly, timeStamp: end + holdMs + 10, buttons: 0 });
  return out;
}

function snaps(records: readonly PointerRecord[], snap: boolean, setting: Parameters<typeof createCaptureCore>[0]["snap"] = NOTEBOOK_SNAP, baseWidth = 2.6): boolean {
  let id = 0;
  const core = createCaptureCore({ style: () => ({ tool: "pen", color: "currentColor", baseWidth, snap }), seed: 1, snap: setting, makeId: () => "s" + ++id });
  return records.some((r) => core.handleAll(r).some((e) => e.type === "snap"));
}

test("with the notebook's setting a long straight line held still snaps, and a letter written slowly with pauses does not", () => {
  const line = Array.from({ length: 21 }, (_, i) => [40 + i * 10, 100] as [number, number]);
  expect(snaps(penRecords(line, 8, 900), true)).toBe(true);
  // The same line drawn with the select tool or the switch off never snaps.
  expect(snaps(penRecords(line, 8, 900), false)).toBe(false);
  // An "l" one line tall, written slowly, held at its foot.
  const letter = Array.from({ length: 16 }, (_, i) => [60 + i * 0.6, 60 + i * 2] as [number, number]);
  expect(snaps(penRecords(letter, 120, 900), true)).toBe(false);
  expect(SNAP_MIN_SIZE).toBeGreaterThan(LINE_PITCH * 2);
});

test("on the canvas a snap is shown coming by a ring from the rest, and lifting before it ends keeps the ink as written", () => {
  const line = Array.from({ length: 21 }, (_, i) => [40 + i * 10, 100] as [number, number]);
  const run = (holdMs: number) => {
    const core = createCaptureCore({ style: () => ({ tool: "pen", color: "currentColor", baseWidth: 2.6, snap: true }), seed: 1, snap: canvasSnap(() => 1) });
    return penRecords(line, 8, holdMs).flatMap((r) => core.handleAll(r));
  };
  const short = run(400);
  const ring = short.filter((e) => e.type === "hold-progress");
  expect(ring.some((e) => e.type === "hold-progress" && e.fraction > 0)).toBe(true);
  expect(short.some((e) => e.type === "snap")).toBe(false);
  expect(ring[ring.length - 1]).toEqual({ type: "hold-progress", pointerId: 1, fraction: 0 });
  expect(run(900).some((e) => e.type === "snap")).toBe(true);
});

test("the switch is on until the person turns it off, and the words name the shape and the way back", () => {
  expect(parseSnapSetting(null)).toBe(true);
  expect(parseSnapSetting("on")).toBe(true);
  expect(parseSnapSetting("off")).toBe(false);
  expect(parseSnapSetting(snapSettingText(false))).toBe(false);
  expect(snapWords("line")).toContain("a straight line");
  expect(snapWords("curve")).toContain("Undo brings back your ink as written");
});

test("on the canvas the size rule is in screen points: zoomed in, a held line snaps and a slow letter written at hand size does not", () => {
  const zoom = 4;
  const setting = canvasSnap(() => zoom);
  // In canvas units, as the page feeds linje: a line 200 screen points long is 50 units at zoom 4.
  const line = Array.from({ length: 21 }, (_, i) => [10 + (i * 10) / zoom, 25] as [number, number]);
  expect(snaps(penRecords(line, 8, 900), true, setting, 2.6 / zoom)).toBe(true);
  // Without the zoom the same 50 units are taken for writing size and never snap.
  expect(snaps(penRecords(line, 8, 900), true, NOTEBOOK_SNAP, 2.6 / zoom)).toBe(false);
  const letter = Array.from({ length: 16 }, (_, i) => [15 + (i * 0.6) / zoom, 15 + (i * 2) / zoom] as [number, number]);
  expect(snaps(penRecords(letter, 120, 900), true, setting, 2.6 / zoom)).toBe(false);
  // Zoomed out, a letter written at hand size is big in canvas units, and still never snaps.
  const far = canvasSnap(() => 0.25);
  const bigLetter = Array.from({ length: 16 }, (_, i) => [15 + i * 0.6 * 4, 15 + i * 2 * 4] as [number, number]);
  expect(snaps(penRecords(bigLetter, 120, 900), true, far, 2.6 * 4)).toBe(false);
});
