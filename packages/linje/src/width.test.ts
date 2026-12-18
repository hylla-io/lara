import { describe, expect, test } from "bun:test";
import { strokePath } from "./render.ts";
import { line, stroke } from "./test-fixtures.ts";
import { defaultDevicePressure, defaultProfiles, devicePressure, linearDevicePressure, sampleAltitude, strokeWidths, tiltShade, type WidthProfile } from "./width.ts";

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

  // Apple Pencil in everyday writing reads about 0.05 to 0.6. A light stroke (0.1) and a firm one
  // (0.5) must look plainly different at the ink page's 2.6 point pen: twice the width or more
  // is a difference the eye reads at a glance, as a fine pen pressed down does on paper.
  const LIGHT_TO_FIRM = 2;

  test("pen: a light and a firm stroke differ in width by at least twice", () => {
    const light = strokeWidths(stroke(line(5, { pressure: 0.1 }), { baseWidth: 2.6 })).halfWidths[2]!;
    const firm = strokeWidths(stroke(line(5, { pressure: 0.5 }), { baseWidth: 2.6 })).halfWidths[2]!;
    expect(firm / light).toBeGreaterThanOrEqual(LIGHT_TO_FIRM);
  });

  test("pen: width keeps rising across the pressures real writing gives", () => {
    const widths = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((p) => strokeWidths(stroke(line(3, { pressure: p }))).halfWidths[1]!);
    widths.slice(1).forEach((w, i) => expect(w).toBeGreaterThan(widths[i]! * 1.05));
  });

  test("pencil: a firm stroke is wider and darker than a light one", () => {
    const at = (pressure: number) => strokeWidths(stroke(line(3, { pressure, altitude: 1.4, azimuth: 0 }), { tool: "pencil" }), { profile: plainPencil });
    const light = at(0.1);
    const firm = at(0.5);
    expect(firm.halfWidths[1]! / light.halfWidths[1]!).toBeGreaterThanOrEqual(1.5);
    expect(firm.alphas[1]! / light.alphas[1]!).toBeGreaterThanOrEqual(1.6);
  });

  test("pencil: held low it shades a wide pale band; upright it draws narrow and dark", () => {
    const at = (altitude: number) => strokeWidths(stroke(line(3, { pressure: 0.2, altitude, azimuth: 0 }), { tool: "pencil" }), { profile: plainPencil });
    const upright = at(1.4);
    const low = at(0.35);
    expect(low.halfWidths[1]! / upright.halfWidths[1]!).toBeGreaterThanOrEqual(3);
    expect(low.alphas[1]!).toBeLessThan(upright.alphas[1]! * 0.6);
    // A pencil at 54 degrees, as people often write, barely shades: writing stays crisp.
    expect(at(0.94).halfWidths[1]! / upright.halfWidths[1]!).toBeLessThan(1.3);
  });

  test("tilt shading eases in between the profile's two altitudes", () => {
    const p = defaultProfiles.pencil;
    expect(tiltShade(1.3, p)).toBe(0);
    expect(tiltShade(0.2, p)).toBe(1);
    expect(tiltShade(0.675, p)).toBeCloseTo(0.5, 6);
    // A profile without the two altitudes shades evenly from upright to flat, as before.
    expect(tiltShade(Math.PI / 4, defaultProfiles.pen)).toBeCloseTo(0.5, 6);
  });

  test("the device pressure curve: a floor, a full point and a gamma", () => {
    const curve = { floor: 0.1, full: 0.6, gamma: 1 };
    expect([0, 0.1, 0.35, 0.6, 0.9].map((p) => Math.round(devicePressure(p, curve) * 1e9) / 1e9)).toEqual([0, 0, 0.5, 1, 1]);
    expect(devicePressure(0.25, { floor: 0, full: 1, gamma: 0.5 })).toBe(0.5);
    expect(devicePressure(0.3, linearDevicePressure)).toBe(0.3);
    expect(devicePressure(0.65, defaultDevicePressure)).toBe(1);
  });

  // The visible minimum. At the ink page's 2.6 point pen, ink is never under 0.52 in half-width
  // (1.04 points across), however light or fast; a 3 point pencil never under 0.6 (1.2 across).
  // Light pressure alone never leaves a pencil under 0.5 opacity; only lying it flat shades lower.
  test("pen: the lightest, fastest stroke keeps a visible width", () => {
    const fast = line(5, { pressure: 0 }).map((s) => ({ ...s, t: s.t / 100 }));
    const halfs = strokeWidths(stroke(fast, { baseWidth: 2.6 })).halfWidths;
    halfs.forEach((h) => expect(h).toBeCloseTo(0.52, 9));
    const pencil = strokeWidths(stroke(fast, { tool: "pencil", baseWidth: 3 }), { profile: plainPencil }).halfWidths;
    pencil.forEach((h) => expect(h).toBeGreaterThanOrEqual(0.6 - 1e-9));
  });

  test("pencil: light pressure leaves at least half opacity, upright", () => {
    const at = (pressure: number) => strokeWidths(stroke(line(3, { pressure, altitude: 1.4, azimuth: 0 }), { tool: "pencil" }), { profile: plainPencil }).alphas[1]!;
    expect(at(0)).toBeCloseTo(0.5, 9);
    expect(at(0.05)).toBeCloseTo(0.5, 9);
    expect(at(0.5)).toBeGreaterThan(0.8);
  });

  test("a single sample is a filled dot of at least the minimum radius", () => {
    const one = strokePath(stroke([{ x: 3, y: 3, t: 0, pressure: 0.02 }], { baseWidth: 2.6 }));
    expect(one.d.startsWith("M")).toBe(true);
    expect(one.d.endsWith("Z")).toBe(true);
    expect(one.bounds!.maxX - one.bounds!.minX).toBeCloseTo(1.04, 9);
  });

  test("a stroke can be drawn with another device's curve", () => {
    const s = stroke(line(3, { pressure: 0.3 }));
    const soft = strokeWidths(s, { pressure: { floor: 0, full: 0.3, gamma: 1 } }).halfWidths[1]!;
    const hard = strokeWidths(s, { pressure: linearDevicePressure }).halfWidths[1]!;
    expect(soft).toBeGreaterThan(hard);
  });
});
