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
  pen: { ...base, minScale: 0.35, maxScale: 1.25, pressureCurve: 0.8, speedThinning: 0.2 },
  pencil: {
    ...base,
    minScale: 0.5,
    maxScale: 1.1,
    speedThinning: 0.05,
    tiltWidening: 2.5,
    tiltLightening: 0.55,
    pressureLightening: 0.6,
    grain: 0.18,
    grainFrequency: 0.7,
    defaultAltitude: 1.1,
  },
  marker: { ...base, minScale: 0.9, maxScale: 1.1 },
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

/** Speed at each sample from its neighbours, eased so one late event does not jerk the width. */
function speeds(samples: readonly Sample[]): number[] {
  const out: number[] = [];
  let eased = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)]!;
    const b = samples[Math.min(samples.length - 1, i + 1)]!;
    const dt = b.t - a.t;
    const raw = dt > 0 ? Math.hypot(b.x - a.x, b.y - a.y) / dt : eased;
    eased = i === 0 ? raw : eased + (raw - eased) * 0.35;
    out.push(eased);
  }
  return out;
}

/** The half-width and opacity of the ink at each sample of the stroke. */
export function strokeWidths(stroke: Stroke, options: { profile?: WidthProfile } = {}): StrokeWidths {
  const { meta, samples } = stroke;
  const profile = options.profile ?? defaultProfiles[meta.tool];
  const noise = profile.grain > 0 ? createNoise({ seed: hashSeed(meta.seed, "grain") }) : undefined;
  const v = speeds(samples);
  const halfWidths: number[] = [];
  const alphas: number[] = [];
  samples.forEach((s, i) => {
    const pressure = clamp(meta.device === "pencil" ? s.pressure : profile.fixedPressure, 0, 1);
    const curved = pressure ** profile.pressureCurve;
    let scale = profile.minScale + (profile.maxScale - profile.minScale) * curved;
    scale *= 1 - profile.speedThinning * clamp(v[i]! / profile.speedReference, 0, 1);
    const flat = 1 - clamp(sampleAltitude(s, profile.defaultAltitude) / (Math.PI / 2), 0, 1);
    scale *= 1 + profile.tiltWidening * flat;
    if (noise) {
      const f = profile.grainFrequency;
      scale *= 1 + profile.grain * noise.noise2(s.x * f + 0.5, s.y * f + 0.5);
    }
    halfWidths.push(Math.max(0.05, (meta.baseWidth / 2) * scale));
    const alpha = (1 - profile.tiltLightening * flat) * (1 - profile.pressureLightening * (1 - pressure));
    alphas.push(clamp(alpha, 0.05, 1));
  });
  return { halfWidths, alphas };
}
