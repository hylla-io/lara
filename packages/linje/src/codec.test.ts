import { describe, expect, test } from "bun:test";
import { decodeStroke, encodeStroke, strokeFromJson, strokeToJson } from "./codec.ts";
import { StrokeFormatError } from "./stroke.ts";
import { line, stroke } from "./test-fixtures.ts";

describe("stroke JSON form", () => {
  test("round-trips a stroke with every channel, rounded", () => {
    const s = stroke([
      { x: 1.23456, y: 2.5, t: 0, pressure: 0.12345, tiltX: 10.04, tiltY: -20, altitude: 0.7, azimuth: 1.23456 },
      { x: 3, y: 4, t: 8.33, pressure: 1, tiltX: 0, tiltY: 0, altitude: 1.5, azimuth: 6 },
    ]);
    const back = decodeStroke(encodeStroke(s));
    expect(back.meta).toEqual(s.meta);
    expect(back.samples[0]).toEqual({
      x: 1.23, y: 2.5, t: 0, pressure: 0.123, tiltX: 10, tiltY: -20, altitude: 0.7, azimuth: 1.2346,
    });
    expect(back.samples[1]?.t).toBe(8.3);
  });

  test("writes flat arrays and leaves out absent channels", () => {
    const json = strokeToJson(stroke(line(2)));
    expect(json).toEqual({
      v: 1, id: "s1", tool: "pen", color: "#223344", baseWidth: 4, seed: 42, device: "pencil",
      xy: [0, 0, 1, 0], t: [0, 10], p: [0.5, 0.5],
    });
  });

  const good = strokeToJson(stroke(line(2)));
  const cases: { name: string; input: unknown; path: string }[] = [
    { name: "not an object", input: [1], path: "(root)" },
    { name: "wrong version", input: { ...good, v: 2 }, path: "v" },
    { name: "unknown field", input: { ...good, extra: 1 }, path: "extra" },
    { name: "unknown tool", input: { ...good, tool: "crayon" }, path: "tool" },
    { name: "unknown device", input: { ...good, device: "glove" }, path: "device" },
    { name: "empty stroke", input: { ...good, xy: [], t: [], p: [] }, path: "t" },
    { name: "xy too short", input: { ...good, xy: [0, 0, 1] }, path: "xy" },
    { name: "string in xy", input: { ...good, xy: [0, 0, "1", 0] }, path: "xy[2]" },
    { name: "pressure above 1", input: { ...good, p: [0.5, 1.5] }, path: "samples[1].pressure" },
    { name: "time going back", input: { ...good, t: [10, 0] }, path: "samples[1].t" },
    { name: "negative seed", input: { ...good, seed: -1 }, path: "seed" },
    { name: "zero width", input: { ...good, baseWidth: 0 }, path: "baseWidth" },
    { name: "empty id", input: { ...good, id: "" }, path: "id" },
    { name: "tilt wrong length", input: { ...good, tilt: [0, 0] }, path: "tilt" },
    { name: "altitude out of range", input: { ...good, angle: [2, 0, 1, 0] }, path: "samples[0].altitude" },
  ];
  for (const c of cases) {
    test(`refuses ${c.name}`, () => {
      let caught: unknown;
      try {
        strokeFromJson(c.input);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(StrokeFormatError);
      expect((caught as StrokeFormatError).path).toBe(c.path);
    });
  }

  test("refuses text that is not JSON", () => {
    expect(() => decodeStroke("{")).toThrow(StrokeFormatError);
  });

  test("encode refuses a stroke whose samples mix tilt and no tilt", () => {
    const s = stroke([{ x: 0, y: 0, t: 0, pressure: 0.5, tiltX: 1, tiltY: 1 }, { x: 1, y: 0, t: 1, pressure: 0.5 }]);
    expect(() => encodeStroke(s)).toThrow("on every sample or on none");
  });
});
