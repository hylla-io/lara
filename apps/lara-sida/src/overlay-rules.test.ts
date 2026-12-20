import { expect, test } from "bun:test";
import { hintMayShow, meets, pillSide, saidAlready, toastSpot } from "./overlay-rules.ts";

test("a toast never says again what an open sheet or card already shows", () => {
  const sheet = "Turn this into Text LaTeX … Reading handwriting is not set up on your Mac yet. Picture still works. Ask about this";
  expect(saidAlready("Reading handwriting is not set up on your Mac yet. Picture still works.", [sheet])).toBe(true);
  expect(saidAlready("reading handwriting is NOT set up on your Mac yet.  Picture still works", [sheet])).toBe(true);
  expect(saidAlready("The section was not kept. Try again.", [sheet])).toBe(false);
  expect(saidAlready("Anything", [])).toBe(false);
});

test("a toast goes low in the middle, else high, else beside what is open, never over it", () => {
  const screen = { w: 1180, h: 820 };
  const size = { w: 520, h: 48 };
  // Nothing open: low in the middle.
  expect(toastSpot(screen, size, [])).toEqual({ x: 330, y: 694, maxW: 1156 });
  // The ≡ panel down the right side: the toast moves left of it, whole, never under it.
  const panel = { x: 770, y: 60, w: 400, h: 760 };
  const s = toastSpot(screen, size, [panel]);
  expect(meets({ x: s.x, y: s.y, w: Math.min(size.w, s.maxW), h: size.h }, panel)).toBe(false);
  expect(s.x).toBeGreaterThanOrEqual(12);
  // A phone's bottom sheet: the toast goes high, over the paper, not over the sheet's buttons.
  const phone = { w: 390, h: 844 };
  const bottomSheet = { x: 0, y: 220, w: 390, h: 624 };
  const p = toastSpot(phone, { w: 360, h: 72 }, [bottomSheet]);
  expect(p.y).toBe(14);
  expect(meets({ x: p.x, y: p.y, w: 360, h: 72 }, bottomSheet)).toBe(false);
});

test("the pill moves to the side with less writing under it, and only then", () => {
  expect(pillSide("left", { left: 3, right: 0 })).toBe("right");
  expect(pillSide("left", { left: 0, right: 5 })).toBe("left");
  expect(pillSide("left", { left: 3, right: 4 })).toBe("left");
  expect(pillSide("right", { left: 0, right: 2 })).toBe("left");
});

test("the finger hint waits while anything else claims the screen", () => {
  expect(hintMayShow({ sheet: false, card: false, menu: false, toast: false })).toBe(true);
  for (const k of ["sheet", "card", "menu", "toast"] as const) expect(hintMayShow({ sheet: false, card: false, menu: false, toast: false, [k]: true })).toBe(false);
});
