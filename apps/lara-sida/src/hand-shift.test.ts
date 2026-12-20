import { expect, test } from "bun:test";
import { createLiftShift, type Shift, SHIFT_WAIT_MS, shiftAfterLift } from "./hand-shift.ts";
import { WALK_X_HEIGHT } from "./hand-surface.ts";
import { walkLines } from "./hand-walk-layout.ts";

const X = WALK_X_HEIGHT;
const lines = walkLines("the quick brown fox jumps over", 600, X);
const box = (minX: number, maxX: number, line = 0) => ({ minX, maxX, minY: lines[line]!.baseline - X, maxY: lines[line]!.baseline });

test("the prompt is on two lines of 600", () => expect(lines.map((l) => l.text)).toEqual(["the quick brown fox", "jumps over"]));

test("writing in the middle of what shows moves nothing", () => {
  const visible = { x: -40, y: -200, w: 590, h: 410 };
  expect(shiftAfterLift({ visible, last: box(100, 140), lines, margin: 40 })).toBeNull();
});

test("near the right edge with the line going on past it, the view slides along the line, never past its end", () => {
  const visible = { x: -40, y: -200, w: 300, h: 410 };
  const s = shiftAfterLift({ visible, last: box(200, 230), lines, margin: 40 })!;
  expect(s.why).toBe("along");
  expect(s.dy).toBe(0);
  expect(visible.x + s.dx).toBeCloseTo(230 - 100, 6);
  const far = shiftAfterLift({ visible: { ...visible, x: 290 }, last: box(540, 560), lines, margin: 40 })!;
  expect(far.why).toBe("next-line");
});

test("at the end of a line, the view goes to the start of the next, one line down", () => {
  const visible = { x: -40, y: -200, w: 660, h: 410 };
  const s = shiftAfterLift({ visible, last: box(560, 590), lines, margin: 40 })!;
  expect(s).toEqual({ dx: lines[1]!.x0 - 40 - visible.x, dy: lines[1]!.baseline - lines[0]!.baseline, why: "next-line" });
  // The last line's end has nowhere to go.
  expect(shiftAfterLift({ visible: { ...visible, y: 0 }, last: box(560, 590, 1), lines, margin: 40 })).toBeNull();
});

test("a line low on the screen is brought up", () => {
  const visible = { x: -40, y: -380, w: 660, h: 410 };
  const s = shiftAfterLift({ visible, last: box(100, 130), lines, margin: 40 })!;
  expect(s.why).toBe("up");
  expect(visible.y + s.dy + visible.h * 0.45).toBeCloseTo(lines[0]!.baseline, 6);
});

/** A clock that moves only when told. */
function fakeClock() {
  let now = 0;
  let id = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    set(fn: () => void, ms: number) {
      timers.set(++id, { at: now + ms, fn });
      return id;
    },
    clear(i: number) {
      timers.delete(i);
    },
    advance(ms: number) {
      now += ms;
      for (const [i, t] of [...timers]) if (t.at <= now) {
        timers.delete(i);
        t.fn();
      }
    },
  };
}

test("the view moves only after the pen has stayed up for the wait; a pen coming down again keeps it still", () => {
  const clock = fakeClock();
  const glides: Shift[] = [];
  let stops = 0;
  const shift = createLiftShift({ clock, decide: () => ({ dx: 10, dy: 0, why: "along" }), glide: (s) => glides.push(s), stop: () => stops++ });
  shift.penUp();
  clock.advance(SHIFT_WAIT_MS - 1);
  shift.penDown();
  clock.advance(SHIFT_WAIT_MS * 2);
  expect(glides.length).toBe(0);
  expect(stops).toBe(1);
  shift.penUp();
  clock.advance(SHIFT_WAIT_MS);
  expect(glides.length).toBe(1);
  // A pen landing during a glide stops it; a finger taking the page stops the wait.
  shift.penDown();
  expect(stops).toBe(2);
  shift.penUp();
  shift.cancel();
  clock.advance(SHIFT_WAIT_MS);
  expect(glides.length).toBe(1);
});
