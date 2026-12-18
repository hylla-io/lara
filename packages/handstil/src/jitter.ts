/** The smooth seeded jitter: Perlin noise from linje, so nearby letters and points vary together. */
import type { JitterAmounts } from "./form.ts";
import { createNoise, hashSeed, type Noise } from "./linje.ts";
import { arcLengths, type PenPoint } from "./shape.ts";

/** One noise field per thing that wanders, each from its own seed derived from the writing seed. */
export interface NoiseFields {
  readonly gaps: Noise;
  readonly width: Noise;
  readonly wander: Noise;
  readonly starts: Noise;
  readonly ends: Noise;
  readonly curvature: Noise;
  readonly pressure: Noise;
  readonly size: Noise;
  readonly slant: Noise;
  readonly baseline: Noise;
  /** Coefficients along a glyph's shape modes: one row per mode. */
  readonly shape: Noise;
  /** The spread of each stroke's speed profile. */
  readonly speed: Noise;
}

export function noiseFields(seed: number): NoiseFields {
  const field = (name: string): Noise => createNoise({ seed: hashSeed(seed, "handstil", name) });
  return {
    gaps: field("gaps"),
    width: field("width"),
    wander: field("wander"),
    starts: field("starts"),
    ends: field("ends"),
    curvature: field("curvature"),
    pressure: field("pressure"),
    size: field("size"),
    slant: field("slant"),
    baseline: field("baseline"),
    shape: field("shape"),
    speed: field("speed"),
  };
}

/** Noise read off the lattice, where Perlin noise is always 0. */
export function smoothAt(noise: Noise, t: number): number {
  return noise.noise1(t + 0.5);
}

/**
 * Moves a run's start and end, fading over a short reach, and bows its middle along its normal.
 * `index` picks this run's place in the start and end fields; `along` is the distance already
 * written, so the bow continues smoothly from run to run.
 */
export function jitterRun(options: {
  run: readonly PenPoint[];
  amounts: Pick<JitterAmounts, "starts" | "ends" | "curvature">;
  fields: NoiseFields;
  index: number;
  along: number;
}): PenPoint[] {
  const { run, amounts, fields, index, along } = options;
  const lengths = arcLengths(run);
  const total = lengths[lengths.length - 1] ?? 0;
  const k = index * 0.618 + 0.5;
  const sx = amounts.starts * fields.starts.noise2(k, 0.5);
  const sy = amounts.starts * fields.starts.noise2(k, 3.5);
  const ex = amounts.ends * fields.ends.noise2(k, 0.5);
  const ey = amounts.ends * fields.ends.noise2(k, 3.5);
  if (total === 0) return run.map((q) => ({ ...q, x: q.x + sx, y: q.y + sy }));
  const reach = Math.min(0.18, total * 0.4);
  return run.map((q, i) => {
    const d = lengths[i]!;
    const ws = Math.max(0, 1 - d / reach) ** 2;
    const we = Math.max(0, 1 - (total - d) / reach) ** 2;
    const a = run[Math.max(0, i - 1)]!;
    const b = run[Math.min(run.length - 1, i + 1)]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const nx = len === 0 ? 0 : -(b.y - a.y) / len;
    const ny = len === 0 ? 0 : (b.x - a.x) / len;
    const bow = amounts.curvature * smoothAt(fields.curvature, (along + d) * 2.2) * Math.sin((Math.PI * d) / total);
    return { ...q, x: q.x + sx * ws + ex * we + nx * bow, y: q.y + sy * ws + ey * we + ny * bow };
  });
}
