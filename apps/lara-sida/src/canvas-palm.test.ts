import { expect, test } from "bun:test";
import { PALM_AFTER_MS, PALM_CONTACT_PX, palmSized, PalmGuard, PEN_IN_USE_MS, touchRole } from "./canvas-palm.ts";

test("fingers down when the Pencil lands, while it is down, or just after it lifts are palms", () => {
  const g = new PalmGuard();
  expect(g.touchDown(1, 0)).toBe(false);
  expect(g.penDown(9)).toEqual([1]);
  expect(g.isPalm(1)).toBe(true);
  expect(g.touchDown(2, 10)).toBe(true);
  g.penUp(9, 100);
  expect(g.touchDown(3, 100 + PALM_AFTER_MS - 1)).toBe(true);
  expect(g.touchDown(4, 100 + PALM_AFTER_MS + 1)).toBe(false);
  g.touchUp(1);
  expect(g.isPalm(1)).toBe(false);
  // Still a palm until it lifts, even long after the pen.
  expect(g.isPalm(2)).toBe(true);
});

test("after the Pencil, a finger landing past the palm window is a finger again (two-finger taps undo with the pen in use)", () => {
  const g = new PalmGuard();
  g.penSeen(0);
  g.penDown(9);
  g.penUp(9, 100);
  expect(g.touchDown(1, 100 + PALM_AFTER_MS + 1)).toBe(false);
  expect(g.isPalm(1)).toBe(false);
  expect("tapsUndo" in g).toBe(false);
});

test("a hand that lands long after the pen lifted does not move the page while the pen is in use", () => {
  const g = new PalmGuard();
  g.penSeen(1000);
  g.penDown(9);
  g.penUp(9, 1200);
  // 600 ms after the lift: past the palm window, but the pen is still in use.
  const t = 1200 + PALM_AFTER_MS + 100;
  expect(g.touchDown(5, t)).toBe(false);
  expect(g.penInUse(t)).toBe(true);
  expect(touchRole({ penInUse: g.penInUse(t), oneFingerPans: false, palmSized: false, fingers: 0 })).toBe("held");
  // A second finger with it: the two pan and pinch.
  expect(touchRole({ penInUse: true, oneFingerPans: false, palmSized: false, fingers: 1 })).toBe("pan");
  // The pen idle past the bound: one finger pans again.
  expect(g.penInUse(1000 + PEN_IN_USE_MS + 1)).toBe(false);
  expect(touchRole({ penInUse: false, oneFingerPans: false, palmSized: false, fingers: 0 })).toBe("pan");
});

const roleCases: { name: string; o: Parameters<typeof touchRole>[0]; want: ReturnType<typeof touchRole> }[] = [
  { name: "the setting gives one finger the pan while writing", o: { penInUse: true, oneFingerPans: true, palmSized: false, fingers: 0 }, want: "pan" },
  { name: "a palm-sized contact is a palm, pen or no pen", o: { penInUse: false, oneFingerPans: true, palmSized: true, fingers: 1 }, want: "palm" },
];
for (const c of roleCases) test(c.name, () => expect(touchRole(c.o)).toBe(c.want));

test("contact size: a palm is large; a fingertip, or a browser that gives no size, is not", () => {
  expect(palmSized(PALM_CONTACT_PX, 10)).toBe(true);
  expect(palmSized(18, 22)).toBe(false);
  expect(palmSized(1, 1)).toBe(false);
  expect(palmSized(undefined, Number.NaN)).toBe(false);
});
