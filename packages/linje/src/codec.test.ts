import { describe, expect, test } from "bun:test";
import { decodeStroke, encodeStroke, strokeFromJson, strokeToJson } from "./codec.ts";
import { StrokeFormatError } from "./stroke.ts";
import { createRandom } from "./slump.ts";
import { type Sample, type Stroke } from "./stroke.ts";
import { line, stroke } from "./test-fixtures.ts";
import { MAX_WRITTEN_SAMPLES, restoreOriginal } from "./stroke.ts";

/** A version 1 stroke written by the version 1 encoder before version 2 existed: a pencil "a". */
const V1_FILE = (await Bun.file(`${import.meta.dir}/fixtures/stroke-v1.json`).text()).trim();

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
    { name: "an unknown version", input: { ...good, v: 3 }, path: "v" },
    { name: "a version 2 field in version 1", input: { ...good, twist: [0, 0] }, path: "twist" },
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

  // Every channel at, and just inside, the ends of its valid range.
  const HALF_PI = Math.PI / 2;
  const TWO_PI = 2 * Math.PI;
  const edges: { name: string; sample: Sample }[] = [
    { name: "upright pencil, altitude exactly pi/2", sample: { x: 0, y: 0, t: 0, pressure: 1, altitude: HALF_PI, azimuth: 0 } },
    { name: "altitude a hair below pi/2", sample: { x: 0, y: 0, t: 0, pressure: 1, altitude: HALF_PI - 1e-9, azimuth: 0 } },
    { name: "azimuth exactly 2 pi", sample: { x: 0, y: 0, t: 0, pressure: 1, altitude: 0, azimuth: TWO_PI } },
    { name: "azimuth a hair below 2 pi", sample: { x: 0, y: 0, t: 0, pressure: 1, altitude: 0, azimuth: TWO_PI - 1e-6 } },
    { name: "pressure 1 and 0.99996", sample: { x: 0, y: 0, t: 0, pressure: 0.99996 } },
    { name: "tilt at 90 and -90", sample: { x: 0, y: 0, t: 0, pressure: 0, tiltX: 90, tiltY: -90 } },
    { name: "tilt a hair inside 90", sample: { x: 0, y: 0, t: 0, pressure: 0, tiltX: 89.96, tiltY: -89.96 } },
    { name: "x and y at the range ends", sample: { x: 1e7, y: -1e7, t: 1e9, pressure: 0.5 } },
    { name: "x and y a hair inside", sample: { x: 1e7 - 0.001, y: -1e7 + 0.001, t: 1e9 - 0.01, pressure: 0.5 } },
  ];
  for (const e of edges) {
    test(`encode then decode keeps a stroke whose sample has ${e.name}`, () => {
      const s = stroke([e.sample]);
      const back = decodeStroke(encodeStroke(s));
      expect(back.samples.length).toBe(1);
      // Rounding moves a value by at most half a step of its channel.
      const got = back.samples[0]!;
      expect(Math.abs(got.x - e.sample.x)).toBeLessThanOrEqual(0.01);
      expect(Math.abs(got.pressure - e.sample.pressure)).toBeLessThanOrEqual(0.001);
      if (e.sample.altitude !== undefined) expect(Math.abs(got.altitude! - e.sample.altitude)).toBeLessThanOrEqual(1e-4);
      if (e.sample.azimuth !== undefined) expect(Math.abs(got.azimuth! - e.sample.azimuth)).toBeLessThanOrEqual(1e-4);
    });
  }

  function randomStroke(seed: number): Stroke {
    const r = createRandom(seed);
    // Half the values sit on a range end, so the edges are hit often.
    const pick = (min: number, max: number): number => {
      const k = r.int(4);
      return k === 0 ? min : k === 1 ? max : r.range(min, max);
    };
    const n = 1 + r.int(40);
    const withTilt = r.next() < 0.5;
    const withAngle = r.next() < 0.5;
    let t = 0;
    const samples: Sample[] = [];
    for (let i = 0; i < n; i++) {
      t = Math.min(1e9, t + r.range(0, 20));
      samples.push({
        x: pick(-1e7, 1e7), y: pick(-1e7, 1e7), t, pressure: pick(0, 1),
        ...(withTilt ? { tiltX: pick(-90, 90), tiltY: pick(-90, 90) } : {}),
        ...(withAngle ? { altitude: pick(0, HALF_PI), azimuth: pick(0, TWO_PI) } : {}),
      });
    }
    return stroke(samples, { seed: seed >>> 0 });
  }

  test("encode then decode keeps every one of 2000 seeded random strokes", () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const s = randomStroke(seed);
      const back = decodeStroke(encodeStroke(s));
      expect(back.samples.length).toBe(s.samples.length);
      // A second pass changes nothing: the rounded form is a fixed point.
      expect(encodeStroke(back)).toBe(encodeStroke(s));
    }
  });

  test("reads a version 1 stroke as it was written before version 2", () => {
    const v1 = '{"v":1,"id":"old","tool":"pencil","color":"#000","baseWidth":3,"seed":7,"device":"pencil","xy":[0,0,1,1],"t":[0,8],"p":[0.2,0.4],"angle":[1,2,1.1,2]}';
    const s = decodeStroke(v1);
    expect(s.samples[1]).toEqual({ x: 1, y: 1, t: 8, pressure: 0.4, altitude: 1.1, azimuth: 2 });
    expect(encodeStroke(s)).toBe(v1);
  });

  test("writes version 2 with a twist channel, and reads it back", () => {
    const s = stroke([
      { x: 0, y: 0, t: 0, pressure: 0.5, twist: 359.96 },
      { x: 1, y: 0, t: 8, pressure: 0.5, twist: 12.34 },
    ]);
    const json = strokeToJson(s);
    expect(json.v).toBe(2);
    expect(json).toMatchObject({ twist: [360, 12.3] });
    const back = decodeStroke(encodeStroke(s));
    expect(back.samples.map((x) => x.twist)).toEqual([360, 12.3]);
    expect(encodeStroke(back)).toBe(encodeStroke(s));
  });

  test("a stroke with neither twist nor shape is still written as version 1", () => {
    expect(strokeToJson(stroke(line(2))).v).toBe(1);
  });

  test("refuses twist on some samples only, and twist of the wrong length", () => {
    const s = stroke([{ x: 0, y: 0, t: 0, pressure: 0.5, twist: 1 }, { x: 1, y: 0, t: 1, pressure: 0.5 }]);
    expect(() => encodeStroke(s)).toThrow("twist must be given on every sample or on none");
    const good2 = { ...strokeToJson(stroke(line(2))), v: 2 };
    expect(() => strokeFromJson({ ...good2, twist: [1] })).toThrow(StrokeFormatError);
    expect(() => strokeFromJson({ ...good2, twist: [1, 400] })).toThrow("samples[1].twist");
  });

  test("a version 2 stroke may carry a shape; a bad shape is refused by its path", () => {
    const good2 = { ...strokeToJson(stroke(line(2))), v: 2 };
    const shape = { kind: "line" as const, from: { x: 0, y: 0 }, to: { x: 1, y: 0 } };
    expect(strokeFromJson({ ...good2, shape }).shape).toEqual(shape);
    let caught: unknown;
    try {
      strokeFromJson({ ...good2, shape: { ...shape, to: { x: 0 } } });
    } catch (error) {
      caught = error;
    }
    expect((caught as StrokeFormatError).path).toBe("shape.to.y");
  });

  test("reads the stored version 1 file, and writes it back byte for byte", () => {
    const s = decodeStroke(V1_FILE);
    expect(s.meta).toEqual({ id: "w-a-1", tool: "pencil", color: "#1d1d1f", baseWidth: 2.5, seed: 3141592653, device: "pencil" });
    expect(s.samples.length).toBe(64);
    expect([typeof s.samples[0]!.tiltX, typeof s.samples[0]!.altitude]).toEqual(["number", "number"]);
    expect(s.shape).toBeUndefined();
    expect(encodeStroke(s)).toBe(V1_FILE);
  });

  describe("the written ink beside a clean stroke", () => {
    const shape = { kind: "line" as const, from: { x: 0, y: 0 }, to: { x: 2, y: 0 } };
    const writing = stroke([
      { x: 0.004, y: 0.3, t: 0, pressure: 0.21, twist: 10 },
      { x: 1.2, y: -0.4, t: 7.96, pressure: 0.4, twist: 12 },
      { x: 2.01, y: 0.1, t: 16, pressure: 0.3, twist: 14 },
    ], { id: "w1" });
    const clean = { ...stroke(line(3), { id: "c1" }), shape, written: { id: "w1", samples: writing.samples } };

    test("goes into version 2 with its own channels, and restoreOriginal of the decoded stroke is what was written", () => {
      const json = strokeToJson(clean);
      expect(json.v).toBe(2);
      expect(json).toMatchObject({ id: "c1", written: { id: "w1", xy: [0, 0.3, 1.2, -0.4, 2.01, 0.1], t: [0, 8, 16], twist: [10, 12, 14] } });
      const back = decodeStroke(encodeStroke(clean));
      expect(encodeStroke(restoreOriginal(back))).toBe(encodeStroke(writing));
      expect(restoreOriginal(back)).toEqual(decodeStroke(encodeStroke(writing)));
    });

    test("a stroke that was never cleaned is its own original", () => {
      expect(restoreOriginal(writing)).toBe(writing);
    });

    const good2 = JSON.parse(encodeStroke(clean)) as Record<string, unknown>;
    const w = good2.written as Record<string, unknown>;
    const bad: { name: string; input: unknown; path: string }[] = [
      { name: "written ink in version 1", input: { ...strokeToJson(stroke(line(2))), written: w }, path: "written" },
      { name: "written ink with no shape", input: { ...good2, shape: undefined }, path: "written" },
      { name: "written ink under the clean stroke's own id", input: { ...good2, written: { ...w, id: "c1" } }, path: "written.id" },
      { name: "written ink that is not an object", input: { ...good2, written: [1] }, path: "written" },
      { name: "an unknown field in the written ink", input: { ...good2, written: { ...w, shape } }, path: "written.shape" },
      { name: "written ink of the wrong length", input: { ...good2, written: { ...w, p: [0.5] } }, path: "written.p" },
      {
        name: "written ink over the cap",
        input: { ...good2, written: { id: "w1", xy: new Array(2 * (MAX_WRITTEN_SAMPLES + 1)).fill(0), t: new Array(MAX_WRITTEN_SAMPLES + 1).fill(0), p: new Array(MAX_WRITTEN_SAMPLES + 1).fill(0.5) } },
        path: "written.t",
      },
    ];
    for (const c of bad) {
      test(`refuses ${c.name}`, () => {
        let caught: unknown;
        try {
          strokeFromJson(JSON.parse(JSON.stringify(c.input)));
        } catch (error) {
          caught = error;
        }
        expect(caught).toBeInstanceOf(StrokeFormatError);
        expect((caught as StrokeFormatError).path).toBe(c.path);
      });
    }
  });
});
