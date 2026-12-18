import { describe, expect, test } from "bun:test";
import { line, stroke } from "./test-fixtures.ts";
import { defaultProfiles, sampleAltitude, strokeWidths, type WidthProfile } from "./width.ts";

const plainPencil: WidthProfile = { ...defaultProfiles.pencil, grain: 0 };

describe("width model", () => {
  test("pen: more pressure is wider", () => {
    const light = strokeWidths(stroke(line(5, { pressure: 0.2 })));
    const hard = strokeWidths(stroke(line(5, { pressure: 0.9 })));
    expect(hard.halfWidths[2]!).toBeGreaterThan(light.halfWidths[2]!);
    expect(light.alphas.every((a) => a === 1)).toBe(true);
  });

  test("pen: a faster stroke is a little thinner", () => {
    const slow = line(5).map((s) => ({ ...s, t: s.t * 10 }));
    const fast = line(5).map((s) => ({ ...s, t: s.t / 10 }));
    const a = strokeWidths(stroke(slow)).halfWidths[2]!;
    const b = strokeWidths(stroke(fast)).halfWidths[2]!;
    expect(b).toBeLessThan(a);
    expect(b).toBeGreaterThan(a * 0.7);
  });

  test("pencil: flatter is wider and lighter", () => {
    const upright = strokeWidths(stroke(line(3, { altitude: 1.5, azimuth: 0 }), { tool: "pencil" }), { profile: plainPencil });
    const flat = strokeWidths(stroke(line(3, { altitude: 0.3, azimuth: 0 }), { tool: "pencil" }), { profile: plainPencil });
    expect(flat.halfWidths[1]!).toBeGreaterThan(upright.halfWidths[1]! * 1.5);
    expect(flat.alphas[1]!).toBeLessThan(upright.alphas[1]!);
  });

  test("pencil: tilt angles stand in for altitude", () => {
    const cases = [
      { name: "upright", tiltX: 0, tiltY: 0, want: Math.PI / 2 },
      { name: "45 degrees on x", tiltX: 45, tiltY: 0, want: Math.PI / 4 },
      { name: "flat", tiltX: 90, tiltY: 0, want: 0 },
    ];
    for (const c of cases) {
      const got = sampleAltitude({ x: 0, y: 0, t: 0, pressure: 0.5, tiltX: c.tiltX, tiltY: c.tiltY }, 1);
      expect({ name: c.name, got: Math.round(got * 1e6) / 1e6 }).toEqual({ name: c.name, got: Math.round(c.want * 1e6) / 1e6 });
    }
    expect(sampleAltitude({ x: 0, y: 0, t: 0, pressure: 0.5 }, 1.1)).toBe(1.1);
  });

  test("pencil: grain varies the width, the same way for the same seed", () => {
    const samples = Array.from({ length: 40 }, (_, i) => ({ x: i * 0.9, y: i * 0.3, t: i * 8, pressure: 0.5 }));
    const a = strokeWidths(stroke(samples, { tool: "pencil", seed: 5 })).halfWidths;
    const b = strokeWidths(stroke(samples, { tool: "pencil", seed: 5 })).halfWidths;
    const c = strokeWidths(stroke(samples, { tool: "pencil", seed: 6 })).halfWidths;
    expect(a).toEqual(b);
    expect(a).not.toEqual(c);
    expect(Math.max(...a) - Math.min(...a)).toBeGreaterThan(0.01);
  });

  test("touch and mouse use the profile's fixed pressure", () => {
    const touch = strokeWidths(stroke(line(3, { pressure: 0 }), { device: "touch" })).halfWidths;
    const half = strokeWidths(stroke(line(3, { pressure: 0.5 }))).halfWidths;
    expect(touch).toEqual(half);
  });
});
