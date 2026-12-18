import { expect, test } from "bun:test";
import { createTapRecogniser, type TapInput, type TapResult } from "./gestures.ts";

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
