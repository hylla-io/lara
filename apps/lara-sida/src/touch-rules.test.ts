import { expect, test } from "bun:test";
import { defaultTapRule } from "./gestures.ts";
import { createOneFingerTap, fingerStyle, isPhoneSized, showsFingerHint, touchEnvOf } from "./touch-rules.ts";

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
