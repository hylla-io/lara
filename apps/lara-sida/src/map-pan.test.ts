import { expect, test } from "bun:test";
import { createDragPan, type DragInput } from "./map-pan.ts";

const at = (kind: DragInput["kind"], x: number, y: number, pointerType = "mouse", pointerId = 1): DragInput => ({ kind, pointerId, pointerType, x, y });

test("a drag past the threshold pans, content following the pointer, and marks the click as a drag", () => {
  const pan = createDragPan(6);
  expect(pan.handle(at("down", 100, 100))).toBeNull();
  expect(pan.handle(at("move", 103, 100))).toBeNull();
  expect(pan.handle(at("move", 110, 95))).toEqual({ dx: -10, dy: 5 });
  expect(pan.handle(at("move", 120, 95))).toEqual({ dx: -10, dy: 0 });
  expect(pan.handle(at("up", 120, 95))).toBeNull();
  expect(pan.dragged()).toBe(true);
});

test("a press that stays put is a click; touch and other pointers are left alone", () => {
  const pan = createDragPan(6);
  pan.handle(at("down", 0, 0, "pen"));
  pan.handle(at("move", 2, 2, "pen"));
  pan.handle(at("up", 2, 2, "pen"));
  expect(pan.dragged()).toBe(false);
  expect(pan.handle(at("down", 0, 0, "touch"))).toBeNull();
  expect(pan.handle(at("move", 50, 50, "touch"))).toBeNull();
  pan.handle(at("down", 0, 0, "mouse", 1));
  expect(pan.handle(at("move", 50, 50, "mouse", 2))).toBeNull();
  pan.handle(at("cancel", 0, 0, "mouse", 1));
  expect(pan.dragged()).toBe(false);
});
