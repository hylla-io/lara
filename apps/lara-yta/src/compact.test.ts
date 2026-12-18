import { describe, expect, test } from "bun:test";
import { StrokeFormatError } from "linje";
import { decodeCompact, encodeCompact, fromCompactJson, stepsOf, toCompactJson } from "./compact.ts";
import { synthPage } from "./synth.ts";
import { THIN_LEVELS, thinStroke } from "./thin.ts";

const page = synthPage({ words: 10, rate: 230, tool: "pencil", seed: 11 });

describe("compact form", () => {
  for (const level of ["full", "default", "least"] as const) {
    test(`a thinned stroke at ${level} reads back exactly, binary and JSON`, () => {
      const steps = stepsOf(THIN_LEVELS[level]);
      for (const s of page.slice(0, 5)) {
        const t = thinStroke(s, THIN_LEVELS[level]).stroke;
        const fromBin = decodeCompact(encodeCompact(t, steps));
        const fromJson = fromCompactJson(JSON.parse(JSON.stringify(toCompactJson(t, steps))));
        expect(fromBin).toEqual(t);
        expect(fromJson).toEqual(t);
      }
    });
  }

  test("binary is far smaller than the JSON of the same thinned stroke", () => {
    const steps = stepsOf(THIN_LEVELS.default);
    const t = thinStroke(page[0]!, THIN_LEVELS.default).stroke;
    expect(encodeCompact(t, steps).length * 2).toBeLessThan(JSON.stringify(toCompactJson(t, steps)).length);
  });

  test("large coordinates and negative ones survive the variable-length integers", () => {
    const steps = stepsOf(THIN_LEVELS.full);
    const s = { meta: page[0]!.meta, samples: [{ x: -9_999_999.99, y: 9_999_999.99, t: 0, pressure: 1 }, { x: 0, y: -0.01, t: 999_999, pressure: 0 }] };
    expect(decodeCompact(encodeCompact(s, steps))).toEqual(s);
  });

  test("damaged input is refused with a format error", () => {
    const steps = stepsOf(THIN_LEVELS.default);
    const bytes = encodeCompact(thinStroke(page[0]!, THIN_LEVELS.default).stroke, steps);
    expect(() => decodeCompact(bytes.slice(0, bytes.length - 3))).toThrow(StrokeFormatError);
    expect(() => decodeCompact(new Uint8Array([1, 2, 3]))).toThrow(StrokeFormatError);
    const extra = new Uint8Array(bytes.length + 1);
    extra.set(bytes);
    expect(() => decodeCompact(extra)).toThrow(StrokeFormatError);
    expect(() => fromCompactJson({ f: 1 })).toThrow(StrokeFormatError);
    expect(() => fromCompactJson({ ...toCompactJson(page[0]!, steps), x: [1] })).toThrow(StrokeFormatError);
    expect(() => fromCompactJson({ ...toCompactJson(page[0]!, steps), tool: "brush" })).toThrow(StrokeFormatError);
  });

  test("a step that is not a whole number of units is refused", () => {
    expect(() => encodeCompact(page[0]!, { ...stepsOf(THIN_LEVELS.default), grid: 0.0001 })).toThrow(RangeError);
  });
});
