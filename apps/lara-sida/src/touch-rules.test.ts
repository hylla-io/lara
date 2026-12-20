import { expect, test } from "bun:test";
import { defaultTapRule } from "./gestures.ts";
import { createOneFingerTap, FINGER_HINT, FINGER_HINT_PHONE, fingerHintWords, fingerStyle, insideAny, isPhoneSized, nearOutline, showsFingerHint, touchEnvOf } from "./touch-rules.ts";

test("a phone is a touch screen with a short side under 600 CSS px; an iPad, a desktop touch screen or a Mac is not", () => {
  const cases: [string, Parameters<typeof isPhoneSized>[0], boolean][] = [
    ["iPhone", { coarse: true, touchPoints: 5, width: 390, height: 844 }, true],
    ["iPhone turned", { coarse: true, touchPoints: 5, width: 844, height: 390 }, true],
    ["touch points alone", { coarse: false, touchPoints: 5, width: 390, height: 844 }, true],
    ["iPad", { coarse: true, touchPoints: 5, width: 1180, height: 820 }, false],
    ["iPad mini", { coarse: true, touchPoints: 5, width: 744, height: 1133 }, false],
    ["desktop touch screen", { coarse: false, touchPoints: 10, width: 1920, height: 1080 }, false],
    ["small window, no touch", { coarse: false, touchPoints: 0, width: 390, height: 844 }, false],
    ["no screen read", { coarse: true, touchPoints: 5, width: 0, height: 0 }, false],
  ];
  for (const [name, env, phone] of cases) expect([name, isPhoneSized(env)]).toEqual([name, phone]);
});

test("the environment is read from the screen; a scope with nothing reads as no phone", () => {
  expect(touchEnvOf(null)).toEqual({ coarse: false, touchPoints: 0, width: 0, height: 0 });
  const scope = { matchMedia: (q: string) => ({ matches: q === "(pointer: coarse)" }), navigator: { maxTouchPoints: 5 }, screen: { width: 390, height: 844 }, innerWidth: 1200 };
  expect(touchEnvOf(scope)).toEqual({ coarse: true, touchPoints: 5, width: 390, height: 844 });
  expect(touchEnvOf({ matchMedia: () => { throw new Error("no"); } }).coarse).toBe(false);
});

test("a finger's stroke is dropped when cancelled; the Pencil's keeps its own rule", () => {
  const pen = { tool: "pen" as const, color: "currentColor", baseWidth: 2 };
  expect(fingerStyle(pen, true).cancel).toBe("discard");
  expect(fingerStyle(pen, false)).toBe(pen);
  expect(fingerStyle({ ...pen, cancel: "keep" }, true).cancel).toBe("discard");
});

test("the Pencil line shows only where a finger does not draw, before any pen this session, once, and not for a consumed press", () => {
  const base = { fingerDraws: false, penThisSession: false, shown: false, consumed: false };
  expect(showsFingerHint(base)).toBe(true);
  expect(showsFingerHint({ ...base, fingerDraws: true })).toBe(false);
  expect(showsFingerHint({ ...base, penThisSession: true })).toBe(false);
  expect(showsFingerHint({ ...base, shown: true })).toBe(false);
  expect(showsFingerHint({ ...base, consumed: true })).toBe(false);
});

test("one finger tapped, case by case", () => {
  type Row = ["down" | "move" | "up" | "cancel", number, number, number];
  const run = (rows: Row[]): boolean[] => {
    const t = createOneFingerTap(defaultTapRule);
    return rows.map(([kind, pointerId, x, time]) => t.handle({ kind, pointerId, x, y: 0, time }));
  };
  expect(run([["down", 1, 0, 0], ["up", 1, 2, 120]]).at(-1)).toBe(true);
  expect(run([["down", 1, 0, 0], ["move", 1, 40, 60], ["up", 1, 40, 120]]).at(-1)).toBe(false);
  expect(run([["down", 1, 0, 0], ["up", 1, 0, 900]]).at(-1)).toBe(false);
  expect(run([["down", 1, 0, 0], ["down", 2, 50, 20], ["up", 2, 50, 100], ["up", 1, 0, 110]]).at(-1)).toBe(false);
  expect(run([["down", 1, 0, 0], ["cancel", 1, 0, 50]]).at(-1)).toBe(false);
  // After a two-finger touch ends, one finger taps again.
  expect(run([["down", 1, 0, 0], ["down", 2, 50, 20], ["up", 1, 0, 100], ["up", 2, 50, 110], ["down", 3, 0, 300], ["up", 3, 0, 380]]).at(-1)).toBe(true);
});

test("the hint's words: fingers on a phone, the Pencil on a larger screen", () => {
  expect(fingerHintWords(true)).toBe(FINGER_HINT_PHONE);
  expect(FINGER_HINT_PHONE).toBe("Fingers move the page. To draw with a finger: ≡ → More.");
  expect(fingerHintWords(false)).toBe(FINGER_HINT);
  expect(FINGER_HINT).toBe("Write with Apple Pencil. To draw with a finger: ≡ → More.");
});

test("keep-out rects: a point inside any, edges included; none, nothing", () => {
  const rects = [{ x: 10, y: 10, w: 44, h: 44 }, { x: 300, y: 0, w: 20, h: 20 }];
  const cases: [number, number, boolean][] = [[10, 10, true], [54, 54, true], [30, 30, true], [55, 30, false], [310, 10, true], [9.9, 30, false], [200, 200, false]];
  for (const [x, y, inside] of cases) expect([x, y, insideAny(x, y, rects)]).toEqual([x, y, inside]);
  expect(insideAny(30, 30, [])).toBe(false);
});

test("near a box's frame: within the band of any side, inside the box well clear of it is not", () => {
  const box = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
  const cases: [number, number, boolean][] = [[50, 0, true], [50, -5, true], [50, 6, true], [50, 7, false], [50, 25, false], [104, 25, true], [-6, -6, false], [-4, -4, true], [100, 50, true]];
  for (const [x, y, near] of cases) expect([x, y, nearOutline({ x, y }, box, 6)]).toEqual([x, y, near]);
  // A turned box: a diamond.
  const diamond = [{ x: 50, y: 0 }, { x: 100, y: 50 }, { x: 50, y: 100 }, { x: 0, y: 50 }];
  expect(nearOutline({ x: 75, y: 25 }, diamond, 2)).toBe(true);
  expect(nearOutline({ x: 50, y: 50 }, diamond, 2)).toBe(false);
});
