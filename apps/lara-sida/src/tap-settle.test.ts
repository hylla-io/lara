import { expect, test } from "bun:test";
import { questionTop, tapSettle } from "./tap-settle.ts";

function clock() {
  let now = 0;
  let n = 0;
  const due = new Map<number, { at: number; run: () => void }>();
  return {
    later: (run: () => void, ms: number) => (due.set(++n, { at: now + ms, run }), n),
    cancel: (h: unknown) => void due.delete(h as number),
    pass(ms: number) {
      now += ms;
      for (const [h, d] of [...due]) if (d.at <= now) (due.delete(h), d.run());
    },
  };
}

test("a question takes a tap only after every pointer is let go and a quiet time has passed; any touch starts it again", () => {
  const c = clock();
  let told = 0;
  const s = tapSettle({ ...c, onSettled: () => (told += 1), quietMs: 700 });
  // The second tap of a double tap, 300 ms on: its down and its up both start the quiet again.
  c.pass(300);
  s.down(1);
  c.pass(80);
  s.up(1);
  expect(s.settled).toBe(false);
  c.pass(699);
  expect(s.settled).toBe(false);
  c.pass(1);
  expect([s.settled, told]).toEqual([true, 1]);
  // It stays so: the tap that answers is not refused by itself.
  s.down(2);
  s.up(2);
  c.pass(5000);
  expect([s.settled, told]).toEqual([true, 1]);
});

test("a finger held down never settles it, nor a second one let go while the first rests; a stopped one tells nothing", () => {
  const c = clock();
  const s = tapSettle({ ...c, onSettled: () => undefined, quietMs: 700 });
  s.down(1);
  c.pass(60_000);
  expect(s.settled).toBe(false);
  s.down(2);
  s.up(2);
  c.pass(60_000);
  expect(s.settled).toBe(false);
  s.up(1);
  c.pass(700);
  expect(s.settled).toBe(true);
  let told = false;
  const t = tapSettle({ ...c, onSettled: () => (told = true), quietMs: 700 });
  t.stop();
  c.pass(60_000);
  expect([t.settled, told]).toEqual([false, false]);
});

test("the question opens with Keep it over the tapped row; with no room for that, clear of the row; with none at all, says so", () => {
  // A row in the middle of an iPad: the button's middle lies on the row's middle.
  expect(questionTop({ row: { top: 400, height: 48 }, keepAt: 260, height: 290, viewport: 820 })).toEqual({ top: 164, over: "keep" });
  // Near the top it would leave the screen: below the row instead. The same near the bottom of a menu that opened upward.
  expect(questionTop({ row: { top: 60, height: 48 }, keepAt: 260, height: 290, viewport: 820 })).toEqual({ top: 112, over: "clear" });
  expect(questionTop({ row: { top: 760, height: 48 }, keepAt: 260, height: 290, viewport: 820 })).toEqual({ top: 466, over: "clear" });
  expect(questionTop({ row: { top: 700, height: 48 }, keepAt: 260, height: 290, viewport: 820 })).toEqual({ top: 464, over: "keep" });
  // A window with room for neither.
  expect(questionTop({ row: { top: 150, height: 48 }, keepAt: 260, height: 290, viewport: 360 })).toBeNull();
});
