import { expect, test } from "bun:test";
import { createPanRecogniser, type PanInput } from "./pan.ts";

const t = (kind: PanInput["kind"], pointerId: number, x: number, y: number, pointerType = "touch"): PanInput => ({ kind, pointerId, pointerType, x, y });

test("two fingers moving up scroll the page down by their midpoint's move", () => {
  const pan = createPanRecogniser();
  expect(pan.handle(t("down", 1, 100, 300))).toBeNull();
  expect(pan.active()).toBe(false);
  expect(pan.handle(t("down", 2, 200, 300))).toBeNull();
  expect(pan.active()).toBe(true);
  expect(pan.handle(t("move", 1, 100, 260))).toEqual({ dx: 0, dy: 20 });
  expect(pan.handle(t("move", 2, 200, 260))).toEqual({ dx: 0, dy: 20 });
  expect(pan.handle(t("up", 1, 100, 260))).toBeNull();
  expect(pan.active()).toBe(false);
  // One finger left: no scroll.
  expect(pan.handle(t("move", 2, 200, 200))).toBeNull();
});

test("one finger and the Pencil never scroll", () => {
  const pan = createPanRecogniser();
  pan.handle(t("down", 1, 0, 0));
  expect(pan.handle(t("move", 1, 0, 50))).toBeNull();
  pan.handle(t("down", 9, 0, 0, "pen"));
  expect(pan.handle(t("move", 9, 0, 80, "pen"))).toBeNull();
  expect(pan.active()).toBe(false);
});

test("a cancelled finger ends the pan", () => {
  const pan = createPanRecogniser();
  pan.handle(t("down", 1, 0, 0));
  pan.handle(t("down", 2, 10, 0));
  pan.handle(t("cancel", 2, 10, 0));
  expect(pan.handle(t("move", 1, 0, 40))).toBeNull();
});
