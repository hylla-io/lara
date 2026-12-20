import { expect, test } from "bun:test";
import { createTapRecogniser, defaultTapRule, holdInterval, type TapInput, type TapResult } from "./gestures.ts";

type Row = [kind: TapInput["kind"], id: number, type: string, x: number, time: number];

function run(rows: readonly Row[]): (TapResult | null)[] {
  const r = createTapRecogniser();
  return rows.map(([kind, pointerId, pointerType, x, time]) => r.handle({ kind, pointerId, pointerType, x, y: 0, time }));
}

const last = (rows: readonly Row[]): TapResult | null => run(rows).at(-1) ?? null;

test("multi-finger taps, case by case", () => {
  const cases: Array<[string, Row[], TapResult | null]> = [
    ["two-finger tap is undo", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 50, 1110]], { fingers: 2, action: "undo" }],
    [
      "three-finger tap is redo",
      [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1005], ["down", 3, "touch", 90, 1010], ["up", 2, "touch", 50, 1100], ["up", 1, "touch", 0, 1110], ["up", 3, "touch", 90, 1120]],
      { fingers: 3, action: "redo" },
    ],
    ["one finger does nothing", [["down", 1, "touch", 0, 1000], ["up", 1, "touch", 0, 1050]], null],
    ["too slow", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["up", 1, "touch", 0, 1300], ["up", 2, "touch", 50, 1400]], null],
    ["a finger moves", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["move", 2, "touch", 90, 1050], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 90, 1110]], null],
    ["small wobble is fine", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["move", 2, "touch", 56, 1050], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 56, 1110]], { fingers: 2, action: "undo" }],
    ["the browser cancels", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["cancel", 1, "touch", 0, 1100], ["up", 2, "touch", 50, 1110]], null],
    ["pen during the tap", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["move", 9, "pen", 300, 1050], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 50, 1110]], null],
    ["palm right after writing", [["up", 9, "pen", 300, 900], ["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 50, 1110]], null],
    ["tap well after writing", [["up", 9, "pen", 300, 0], ["down", 1, "touch", 0, 2000], ["down", 2, "touch", 50, 2010], ["up", 1, "touch", 0, 2100], ["up", 2, "touch", 50, 2110]], { fingers: 2, action: "undo" }],
    ["a late finger (past 250 ms) voids it", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1260], ["up", 1, "touch", 0, 1300], ["up", 2, "touch", 50, 1310]], null],
    ["a relaxed second finger, 200 ms late, still taps", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1200], ["up", 1, "touch", 0, 1250], ["up", 2, "touch", 50, 1260]], { fingers: 2, action: "undo" }],
    ["a finger landing after one lifted voids it", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["up", 1, "touch", 0, 1050], ["down", 3, "touch", 0, 1060], ["up", 2, "touch", 50, 1100], ["up", 3, "touch", 0, 1110]], null],
    ["a tap soon after the pen lifted, past the grace, undoes", [["up", 9, "pen", 300, 600], ["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 50, 1110]], { fingers: 2, action: "undo" }],
    ["four fingers have no action", [["down", 1, "touch", 0, 1000], ["down", 2, "touch", 9, 1001], ["down", 3, "touch", 19, 1002], ["down", 4, "touch", 29, 1003], ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 9, 1100], ["up", 3, "touch", 19, 1100], ["up", 4, "touch", 29, 1100]], null],
  ];
  for (const [name, rows, want] of cases) expect({ name, got: last(rows) }).toEqual({ name, got: want });
});

test("only the last lift reports, and a new tap starts clean after a void one", () => {
  const got = run([
    ["down", 1, "touch", 0, 1000], ["down", 2, "touch", 50, 1010], ["move", 1, "touch", 80, 1020], ["up", 1, "touch", 80, 1030], ["up", 2, "touch", 50, 1040],
    ["down", 3, "touch", 0, 2000], ["down", 4, "touch", 50, 2010], ["up", 3, "touch", 0, 2050], ["up", 4, "touch", 50, 2060],
  ]);
  expect(got.filter((x) => x !== null)).toEqual([{ fingers: 2, action: "undo" }]);
  expect(got.at(-1)).toEqual({ fingers: 2, action: "undo" });
});

test("the action table is settable", () => {
  const r = createTapRecogniser({ actions: { 2: "redo" } });
  const feed = (kind: TapInput["kind"], pointerId: number, time: number) => r.handle({ kind, pointerId, pointerType: "touch", x: 0, y: 0, time });
  feed("down", 1, 0);
  feed("down", 2, 5);
  feed("up", 1, 50);
  expect(feed("up", 2, 60)).toEqual({ fingers: 2, action: "redo" });
});

test("repeated taps repeat: three two-finger taps undo three times, then a three-finger tap redoes", () => {
  const rows: Row[] = [];
  for (const t of [1000, 1400, 1800]) rows.push(["down", 1, "touch", 0, t], ["down", 2, "touch", 50, t + 10], ["up", 1, "touch", 0, t + 80], ["up", 2, "touch", 50, t + 90]);
  rows.push(["down", 1, "touch", 0, 2200], ["down", 2, "touch", 40, 2205], ["down", 3, "touch", 80, 2210], ["up", 1, "touch", 0, 2290], ["up", 2, "touch", 40, 2295], ["up", 3, "touch", 80, 2300]);
  expect(run(rows).filter((x) => x !== null).map((x) => x!.action)).toEqual(["undo", "undo", "undo", "redo"]);
});

test("the tap's limits are one object: fingers land within 250 ms, the tap lasts 350 ms, moves 14 px, 300 ms clear of the pen", () => {
  expect(defaultTapRule).toEqual({ maxDurationMs: 350, maxMovePx: 14, maxSpreadMs: 250, penGraceMs: 300, actions: { 2: "undo", 3: "redo" }, holdMs: 500, repeatSlowMs: 250, repeatFastMs: 80 });
});

/**
 * Plays events in time order with a clock that wakes at each deadline, as the page's timer does.
 * Returns every result: taps from lifts, a hold's steps from ticks, each with its time.
 */
function play(rows: readonly Row[], until?: number): { at: number; r: TapResult }[] {
  const rec = createTapRecogniser();
  const out: { at: number; r: TapResult }[] = [];
  const wake = (to: number): void => {
    for (let d = rec.nextDeadline(); d !== undefined && d <= to; d = rec.nextDeadline()) {
      const r = rec.tick(d);
      if (r === null) break;
      out.push({ at: d, r });
    }
  };
  for (const [kind, pointerId, pointerType, x, time] of rows) {
    wake(time);
    const r = rec.handle({ kind, pointerId, pointerType, x, y: 0, time });
    if (r !== null) out.push({ at: time, r });
  }
  if (until !== undefined) wake(until);
  return out;
}

const two = (t: number): Row[] => [["down", 1, "touch", 0, t], ["down", 2, "touch", 60, t + 20]];

test("a two-finger hold undoes at 500 ms, then again, faster and faster, until a finger lifts; the lift is no tap", () => {
  const got = play([...two(1000), ["up", 1, "touch", 0, 3000], ["up", 2, "touch", 60, 3010]]);
  expect(got.every((g) => g.r.action === "undo" && g.r.fingers === 2)).toBe(true);
  expect(got.map((g) => g.r.hold)).toEqual(got.map((_, i) => i + 1));
  // The first step 500 ms after the second finger landed.
  expect(got[0]!.at).toBe(1520);
  const gaps = got.slice(1).map((g, i) => g.at - got[i]!.at);
  expect(gaps[0]).toBe(250);
  for (let i = 1; i < gaps.length; i++) expect(gaps[i]!).toBeLessThanOrEqual(gaps[i - 1]!);
  expect(Math.min(...gaps)).toBe(80);
  // About 1.5 s of holding past the start: well over 5 steps, the last no later than the lift.
  expect(got.length).toBeGreaterThan(12);
  expect(got.at(-1)!.at).toBeLessThan(3000);
});

test("hold, case by case: what starts one, what stops one", () => {
  const steps = (rows: Row[], until?: number) => play(rows, until).map((g) => (g.r.hold === undefined ? g.r.action + " tap" : g.r.action + " " + g.r.hold));
  const cases: Array<[string, Row[], number | undefined, string[]]> = [
    ["lifted at 450 ms: neither tap nor hold", [...two(1000), ["up", 1, "touch", 0, 1470], ["up", 2, "touch", 60, 1480]], 4000, []],
    ["held 600 ms: one step, no tap", [...two(1000), ["up", 1, "touch", 0, 1620], ["up", 2, "touch", 60, 1630]], 4000, ["undo 1"]],
    ["three fingers held: redo", [...two(1000), ["down", 3, "touch", 120, 1040], ["up", 1, "touch", 0, 1600], ["up", 2, "touch", 60, 1600], ["up", 3, "touch", 120, 1600]], 4000, ["redo 1"]],
    ["moved past the tap limit first: a pan, no hold", [...two(1000), ["move", 2, "touch", 90, 1200]], 4000, []],
    ["a small wobble still holds", [...two(1000), ["move", 2, "touch", 66, 1200], ["up", 1, "touch", 0, 1600]], 4000, ["undo 1"]],
    ["moving after the hold started changes nothing until a lift", [...two(1000), ["move", 2, "touch", 300, 1530], ["up", 1, "touch", 0, 1800]], 4000, ["undo 1", "undo 2"]],
    ["one finger lifts: the hold stops, the other finger does nothing more", [...two(1000), ["up", 1, "touch", 0, 1600]], 4000, ["undo 1"]],
    ["the browser cancels: it stops", [...two(1000), ["cancel", 1, "touch", 0, 1600]], 4000, ["undo 1"]],
    ["the pen touches: it stops", [...two(1000), ["down", 9, "pen", 300, 1600]], 4000, ["undo 1"]],
    ["a finger lands during the hold: it stops", [...two(1000), ["down", 3, "touch", 200, 1600]], 4000, ["undo 1"]],
    ["one finger held: nothing", [["down", 1, "touch", 0, 1000]], 4000, []],
    ["four fingers held: nothing", [...two(1000), ["down", 3, "touch", 120, 1030], ["down", 4, "touch", 180, 1040]], 4000, []],
    ["a palm-time touch (just after the pen) never holds", [["up", 9, "pen", 300, 900], ...two(1000)], 4000, []],
    ["a quick tap still undoes once", [...two(1000), ["up", 1, "touch", 0, 1100], ["up", 2, "touch", 60, 1110]], 4000, ["undo tap"]],
  ];
  for (const [name, rows, until, want] of cases) expect({ name, got: steps(rows, until) }).toEqual({ name, got: want });
});

test("the hold's pace: 250 ms, then 20% shorter each step, never under 80 ms", () => {
  expect([1, 2, 3, 4, 5, 6, 7, 20].map((n) => holdInterval(n))).toEqual([250, 200, 160, 128, 102, 82, 80, 80]);
});

test("a timer that wakes late makes one step, not a burst", () => {
  const rec = createTapRecogniser();
  rec.handle({ kind: "down", pointerId: 1, pointerType: "touch", x: 0, y: 0, time: 0 });
  rec.handle({ kind: "down", pointerId: 2, pointerType: "touch", x: 60, y: 0, time: 0 });
  expect(rec.tick(400)).toBeNull();
  expect(rec.tick(3000)).toEqual({ fingers: 2, action: "undo", hold: 1 });
  expect(rec.holding).toBe(true);
  expect(rec.nextDeadline()).toBe(3080);
  expect(rec.tick(3000)).toBeNull();
});
