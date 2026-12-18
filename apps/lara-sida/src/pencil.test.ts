import { expect, test } from "bun:test";
import { describePencil, parsePencilDetail } from "./pencil.ts";

test("applet-pencil details, case by case", () => {
  const hover = { x: 10, y: 20, altitude: 1.2, azimuth: 0.5 };
  const cases: Array<[string, unknown, unknown]> = [
    ["full tap", { v: 1, kind: "tap", phase: "ended", preferred: "switch-eraser", hover, time: 12 }, { v: 1, kind: "tap", phase: "ended", preferred: "switch-eraser", hover, time: 12 }],
    ["squeeze without hover", { v: 1, kind: "squeeze", phase: "began", preferred: "show-contextual-palette", time: 3 }, { v: 1, kind: "squeeze", phase: "began", preferred: "show-contextual-palette", hover: null, time: 3 }],
    ["bad hover is dropped", { v: 1, kind: "tap", hover: { x: "a" } }, { v: 1, kind: "tap", phase: "", preferred: "", hover: null, time: 0 }],
    ["unknown kind", { v: 1, kind: "double" }, null],
    ["no version", { kind: "tap" }, null],
    ["not an object", "tap", null],
    ["null", null, null],
    ["overlong preferred", { v: 1, kind: "tap", preferred: "x".repeat(65) }, null],
  ];
  for (const [name, input, want] of cases) expect({ name, got: parsePencilDetail(input) as unknown }).toEqual({ name, got: want });
});

test("a detail reads as one line", () => {
  const d = parsePencilDetail({ v: 1, kind: "tap", phase: "ended", preferred: "switch-eraser", hover: { x: 10, y: 20, altitude: 1.2, azimuth: 0.5 }, time: 12 });
  expect(describePencil(d!)).toBe("v1 tap ended preferred switch-eraser hover (10, 20) alt 1.20 az 0.50 t 12");
});
