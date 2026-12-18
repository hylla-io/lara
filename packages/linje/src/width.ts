/** The width model: how wide the ink is at each sample, and how dark. */
import type { Sample, Stroke, Tool } from "./stroke.ts";
import { createNoise, hashSeed } from "./slump.ts";

/** Plain data, so a user can tune a tool. Every scale multiplies half of the stroke's baseWidth. */
export interface WidthProfile {
  /** Width scale at zero pressure. */
  readonly minScale: number;
  /** Width scale at full pressure. */
  readonly maxScale: number;
  /** Exponent on pressure: above 1 needs a firmer press to widen. */
  readonly pressureCurve: number;
  /** Pressure used for devices that report none worth reading (touch and mouse). */
  readonly fixedPressure: number;
  /** 0..1: share of width removed at `speedReference` and faster. */
  readonly speedThinning: number;
  /** Speed, in units per millisecond, at which speed thinning is full. */
  readonly speedReference: number;
  /** Extra width scale when the pencil lies flat; 0 when upright. */
  readonly tiltWidening: number;
  /** 0..1: opacity removed when the pencil lies flat. */
  readonly tiltLightening: number;
  /** 0..1: how much light pressure lowers opacity. */
  readonly pressureLightening: number;
  /** 0..1: amplitude of the smooth noise on width, for grain. */
  readonly grain: number;
  /** Noise cycles per unit of distance. */
  readonly grainFrequency: number;
  /** Altitude assumed when a sample carries no tilt, in radians. */
  readonly defaultAltitude: number;
  /**
   * Radians: the altitude where tilt shading begins, and where it is full. Between them it eases
   * in, as graphite starts to touch with its side. Left out, shading grows evenly from upright
   * (PI/2) to flat (0).
   */
  readonly tiltFrom?: number;
  readonly tiltFull?: number;
  /**
   * The smallest half-width drawn, as a share of the stroke's baseWidth, so a light touch, a dot
   * or a fast flick never draws thinner than the eye can find. Left out: no floor but 0.05.
   */
  readonly minRadius?: number;
  /**
   * 0..1: the least opacity light pressure can leave, so a light stroke stays readable. Tilt
   * shading still lightens below it, as graphite on its side is meant to be pale. Left out: no floor.
   */
  readonly minPressureAlpha?: number;
}

/**
 * How one input device's raw pressure becomes the 0..1 the tools read: readings at or below
 * `floor` count as none, readings at or above `full` as all, and `gamma` bends the range between
 * (below 1 makes light pressure count for more). Plain data, so a person can tune it per device.
 */
export interface DevicePressure {
  readonly floor: number;
  readonly full: number;
  readonly gamma: number;
}

/**
 * Apple Pencil in everyday writing reads about 0.05 to 0.6 and rarely passes 0.7, so the range
 * is stretched to make that span the whole width range; the gamma lifts light strokes a little.
 */
export const defaultDevicePressure: DevicePressure = { floor: 0.02, full: 0.65, gamma: 0.85 };

/** Leaves pressure as the device gave it. */
export const linearDevicePressure: DevicePressure = { floor: 0, full: 1, gamma: 1 };

/** A raw pressure through the device curve, 0..1. */
export function devicePressure(raw: number, curve: DevicePressure): number {
  const span = curve.full - curve.floor;
  const u = span > 0 ? (raw - curve.floor) / span : raw >= curve.full ? 1 : 0;
  const c = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return c ** Math.max(0.05, curve.gamma);
}

const base: WidthProfile = {
  minScale: 1,
  maxScale: 1,
  pressureCurve: 1,
  fixedPressure: 0.5,
  speedThinning: 0,
  speedReference: 2,
  tiltWidening: 0,
  tiltLightening: 0,
  pressureLightening: 0,
  grain: 0,
  grainFrequency: 0.5,
  defaultAltitude: Math.PI / 2,
};

/** The profile each tool starts with. Spread one and change fields to tune it. */
export const defaultProfiles: Readonly<Record<Tool, WidthProfile>> = {
  // A fine pen: a light touch draws a fine line, but never under 0.4 of the base width across,
  // so at the ink page's 2.6 point pen the thinnest line is about 1.04 points wide.
  pen: { ...base, minScale: 0.3, maxScale: 1.7, speedThinning: 0.15, minRadius: 0.2 },
  // A soft pencil: upright and light it is thin and grey; firm it is darker and a little wider;
  // held low it shades a band several times wider and paler, as graphite on its side does.
  pencil: {
    ...base,
    minScale: 0.45,
    maxScale: 1.3,
    speedThinning: 0.05,
    tiltWidening: 3.5,
    tiltLightening: 0.6,
    pressureLightening: 0.7,
    grain: 0.18,
    grainFrequency: 0.7,
    defaultAltitude: 1.1,
    tiltFrom: 1.05,
    tiltFull: 0.3,
    minRadius: 0.2,
    // Light pressure alone never leaves the pencil paler than half: a light word stays legible.
    minPressureAlpha: 0.5,
  },
  marker: { ...base, minScale: 0.9, maxScale: 1.1, minRadius: 0.4 },
  eraser: { ...base },
};

export interface StrokeWidths {
  /** Half of the ink's width at each sample. */
  readonly halfWidths: readonly number[];
  /** Opacity 0..1 at each sample. */
  readonly alphas: readonly number[];
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/** The pen's altitude in radians: from the sample's own angle, else from its tilt, else the default. */
export function sampleAltitude(sample: Sample, fallback: number): number {
  if (sample.altitude !== undefined) return sample.altitude;
  if (sample.tiltX !== undefined && sample.tiltY !== undefined) {
    const tx = Math.tan((Math.abs(sample.tiltX) * Math.PI) / 180);
    const ty = Math.tan((Math.abs(sample.tiltY) * Math.PI) / 180);
    const spread = Math.hypot(tx, ty);
    return spread === 0 ? Math.PI / 2 : Math.atan(1 / spread);
  }
  return fallback;
}

/**
 * One step of the eased speed: sample `i` between its neighbours `a` and `b`, from the eased
 * speed before it. Shared with the live outline so both give the same widths, bit for bit.
 */
export function easedSpeed(eased: number, i: number, a: Sample, b: Sample): number {
  const dt = b.t - a.t;
  const raw = dt > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / dt : eased;
  return i === 0 ? raw : eased + (raw - eased) * 0.35;
}

/** Speed at each sample from its neighbours, eased so one late event does not jerk the width. */
function speeds(samples: readonly Sample[]): number[] {
  const out: number[] = [];
  let eased = 0;
  for (let i = 0; i < samples.length; i++) {
    eased = easedSpeed(eased, i, samples[Math.max(0, i - 1)]!, samples[Math.min(samples.length - 1, i + 1)]!);
    out.push(eased);
  }
  return out;
}

/** 0 upright .. 1 flat: how much the pen lies down, eased between the profile's two altitudes. */
export function tiltShade(altitude: number, profile: WidthProfile): number {
  const from = profile.tiltFrom ?? Math.PI / 2;
  const full = profile.tiltFull ?? 0;
  if (from <= full) return altitude <= full ? 1 : 0;
  const u = clamp((from - altitude) / (from - full), 0, 1);
  if (profile.tiltFrom === undefined && profile.tiltFull === undefined) return u;
  return u * u * (3 - 2 * u);
}

export interface StrokeWidthsOptions {
  /** Defaults to the stroke tool's profile in `defaultProfiles`. */
  readonly profile?: WidthProfile;
  /** The input device's pressure curve; defaults to `defaultDevicePressure`. */
  readonly pressure?: DevicePressure;
}

/** The width of one sample at a given eased speed: the per-sample half of strokeWidths. */
export type SampleWidth = (s: Sample, speed: number) => { readonly half: number; readonly alpha: number };

/** The width model for one stroke, sample by sample; strokeWidths and the live outline both use it. */
export function sampleWidthFor(meta: Stroke["meta"], options: StrokeWidthsOptions = {}): SampleWidth {
  const profile = options.profile ?? defaultProfiles[meta.tool];
  const curve = options.pressure ?? defaultDevicePressure;
  const noise = profile.grain > 0 ? createNoise({ seed: hashSeed(meta.seed, "grain") }) : undefined;
  const floor = Math.max(0.05, meta.baseWidth * (profile.minRadius ?? 0));
  const alphaFloor = clamp(profile.minPressureAlpha ?? 0, 0, 1);
  return (s, speed) => {
    // The fixed pressure stands in for a reading, so it goes through the device curve too.
    const raw = clamp(meta.device === "pencil" ? s.pressure : profile.fixedPressure, 0, 1);
    const pressure = devicePressure(raw, curve);
    const curved = pressure ** profile.pressureCurve;
    let scale = profile.minScale + (profile.maxScale - profile.minScale) * curved;
    scale *= 1 - profile.speedThinning * clamp(speed / profile.speedReference, 0, 1);
    const flat = tiltShade(sampleAltitude(s, profile.defaultAltitude), profile);
    scale *= 1 + profile.tiltWidening * flat;
    if (noise) {
      const f = profile.grainFrequency;
      scale *= 1 + profile.grain * noise.noise2(s.x * f + 0.5, s.y * f + 0.5);
    }
    const half = Math.max(floor, (meta.baseWidth / 2) * scale);
    const byPressure = Math.max(alphaFloor, 1 - profile.pressureLightening * (1 - curved));
    const alpha = clamp((1 - profile.tiltLightening * flat) * byPressure, 0.05, 1);
    return { half, alpha };
  };
}

/** The half-width and opacity of the ink at each sample of the stroke. */
export function strokeWidths(stroke: Stroke, options: StrokeWidthsOptions = {}): StrokeWidths {
  const width = sampleWidthFor(stroke.meta, options);
  const v = speeds(stroke.samples);
  const halfWidths: number[] = [];
  const alphas: number[] = [];
  stroke.samples.forEach((s, i) => {
    const w = width(s, v[i]!);
    halfWidths.push(w.half);
    alphas.push(w.alpha);
  });
  return { halfWidths, alphas };
}
