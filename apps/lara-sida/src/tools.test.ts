import { expect, test } from "bun:test";
import { createCaptureCore } from "linje/pen";
import { afterPencilTap, choose, INK_TOOLS, palmRuleFor, styleFor, type ToolChoice } from "./tools.ts";

test("Pencil taps switch tools, case by case", () => {
  const cases: Array<[string, ToolChoice, string, ToolChoice]> = [
    ["switch-eraser from pen", { current: "pen", previous: "select" }, "switch-eraser", { current: "eraser", previous: "pen" }],
    ["switch-eraser back from eraser", { current: "eraser", previous: "select" }, "switch-eraser", { current: "select", previous: "eraser" }],
    ["switch-previous swaps", { current: "pen", previous: "select" }, "switch-previous", { current: "select", previous: "pen" }],
    ["other preferred changes nothing", { current: "pen", previous: "select" }, "show-color-palette", { current: "pen", previous: "select" }],
    ["empty preferred changes nothing", { current: "select", previous: "pen" }, "", { current: "select", previous: "pen" }],
  ];
  for (const [name, from, preferred, want] of cases) expect({ name, got: afterPencilTap(from, preferred) }).toEqual({ name, got: want });
});

test("choosing the current tool keeps the previous one", () => {
  const c: ToolChoice = { current: "pen", previous: "eraser" };
  expect(choose(c, "pen")).toBe(c);
  expect(choose(c, "select")).toEqual({ current: "select", previous: "pen" });
});

test("each tool has a linje style", () => {
  expect(styleFor("pen").tool).toBe("pen");
  expect(styleFor("eraser").tool).toBe("eraser");
});

test("a finger draws only when finger draws is on; the Pencil always draws", () => {
  const starts = (fingerDraws: boolean, pointerType: string): boolean => {
    const core = createCaptureCore({ style: () => styleFor("pen"), seed: 1, palm: palmRuleFor({ fingerDraws }) });
    const events = core.handle({ kind: "down", pointerId: 1, pointerType, button: 0, x: 5, y: 5, timeStamp: 10, pressure: 0.5 });
    return events.some((e) => e.type === "start");
  };
  expect([starts(false, "touch"), starts(true, "touch"), starts(false, "pen"), starts(true, "pen")]).toEqual([false, true, true, true]);
});

test("the pencil is a tip of the pen (pen-profile.ts), not a tool of its own", () => {
  expect(INK_TOOLS).toEqual(["pen", "eraser", "select"]);
});
