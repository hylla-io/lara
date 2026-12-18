import { describe, expect, test } from "bun:test";
import { BUTTON_MARGIN, BUTTON_SIZE, buttonPosition, chromeStep, INITIAL_CHROME, loadChrome, nearestCorner, saveChrome } from "./chrome.ts";

const vp = { width: 1000, height: 800 };
const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe("chrome", () => {
  test("zen is the default, closed, in a corner", () => {
    expect(INITIAL_CHROME).toMatchObject({ mode: "zen", open: false, drag: null });
  });
  test("a tap opens and a second tap closes; Escape closes", () => {
    let s = chromeStep(INITIAL_CHROME, { type: "press", x: 30, y: 30 });
    s = chromeStep(s, { type: "drag", x: 33, y: 31 });
    s = chromeStep(s, { type: "release", x: 33, y: 31, viewport: vp });
    expect(s.open).toBe(true);
    expect(s.corner).toBe("top-left");
    s = chromeStep(s, { type: "escape" });
    expect(s.open).toBe(false);
  });
  test("Enter or Space on the button toggles", () => {
    const s = chromeStep(INITIAL_CHROME, { type: "activate" });
    expect(s.open).toBe(true);
    expect(chromeStep(s, { type: "activate" }).open).toBe(false);
  });
  test("a drag snaps to the nearest corner and does not toggle", () => {
    let s = chromeStep(INITIAL_CHROME, { type: "press", x: 30, y: 30 });
    s = chromeStep(s, { type: "drag", x: 700, y: 700 });
    expect(buttonPosition(s, vp, none)).toEqual({ x: 700 - BUTTON_SIZE / 2, y: 700 - BUTTON_SIZE / 2 });
    s = chromeStep(s, { type: "release", x: 700, y: 700, viewport: vp });
    expect(s).toMatchObject({ corner: "bottom-right", open: false, drag: null });
    expect(nearestCorner(900, 100, vp)).toBe("top-right");
    expect(nearestCorner(100, 700, vp)).toBe("bottom-left");
  });
  test("the button stays inside the safe area, clear of notch and home indicator", () => {
    const insets = { top: 47, right: 0, bottom: 34, left: 0 };
    const top = buttonPosition({ ...INITIAL_CHROME, corner: "top-left" }, vp, insets);
    expect(top).toEqual({ x: BUTTON_MARGIN, y: 47 + BUTTON_MARGIN });
    const bottom = buttonPosition({ ...INITIAL_CHROME, corner: "bottom-right" }, vp, insets);
    expect(bottom.y + BUTTON_SIZE).toBeLessThanOrEqual(vp.height - 34);
    expect(bottom.x + BUTTON_SIZE).toBeLessThanOrEqual(vp.width);
    const dragged = buttonPosition({ ...INITIAL_CHROME, drag: { startX: 0, startY: 0, x: 999, y: 799, moved: true } }, vp, insets);
    expect(dragged.y + BUTTON_SIZE).toBeLessThanOrEqual(vp.height - 34);
  });
  test("standard mode closes the panel; mode and corner are remembered, nothing else", () => {
    const s = chromeStep({ ...INITIAL_CHROME, open: true, corner: "bottom-left" }, { type: "mode", mode: "standard" });
    expect(s.open).toBe(false);
    const back = loadChrome(saveChrome(s));
    expect(back).toEqual({ ...INITIAL_CHROME, mode: "standard", corner: "bottom-left" });
    expect(loadChrome("not json")).toEqual(INITIAL_CHROME);
    expect(loadChrome(JSON.stringify({ corner: "middle" }))).toEqual(INITIAL_CHROME);
    expect(loadChrome(null)).toEqual(INITIAL_CHROME);
  });
});
