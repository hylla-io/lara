/**
 * "Show me variations of what I wrote, or new ones": distinct instances of a glyph or a written
 * sample for the person to pick from, and taking a picked one into the ideal.
 */
import { type AdjustResult, applyAdjustments } from "./adjust.ts";
import { glyphDistance } from "./describe.ts";
import { blendGlyph, type FitSample, normaliseSample } from "./fit.ts";
import { DEFAULT_METRICS, type Glyph, type GlyphPath, HandError, type Hand, type HandMetrics } from "./form.ts";
import { createNoise, createRandom, hashSeed } from "./linje.ts";
import { applyModes } from "./shape-space.ts";
import { validateGlyph } from "./validate.ts";
import { glyphsFor } from "./write.ts";

/** The most instances one call returns. */
export const MAX_VARIATIONS = 32;
/** Spread used when a glyph has no measured spread, in em per unit of spread. */
const DRAWN_SPREAD = 0.03;
/** Tries per instance to find one far enough from those already made. */
const TRIES = 12;

export interface VariationsOptions {
  readonly count: number;
  readonly seed: number;
  /** How far instances stray: 1 about as far as the person's own samples did, 0.5 half, 3 at most. */
  readonly spread: number;
  /** For a sample: the hand's metrics, to put it in em. Default the default metrics. */
  readonly metrics?: HandMetrics;
}

const round = (v: number): number => Math.round(v * 1e4) / 1e4 + 0;

function isGlyph(v: Glyph | FitSample): v is Glyph {
  return "paths" in v;
}

/** A standard normal number from the stream (Box and Muller). */
function normal(next: () => number): number {
  const u = Math.max(next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

function meanSpread(glyph: Glyph): number {
  let sum = 0;
  let n = 0;
  for (const p of glyph.paths) for (const q of p) if (q.s !== undefined) {
    sum += q.s;
    n += 1;
  }
  return n > 0 && sum > 0 ? sum / n : DRAWN_SPREAD;
}

/**
 * One instance: steps along the glyph's shape modes when it has them, plus a smooth bend along
 * each stroke as large as its measured spread. Smooth noise keeps the strokes whole, so an
 * instance looks like another writing of the letter, not a shaken one.
 */
function instanceOf(glyph: Glyph, seed: number, spread: number): Glyph {
  const r = createRandom(seed);
  const next = (): number => r.next();
  const modes = glyph.modes ?? [];
  const moved: GlyphPath[] = modes.length > 0 ? applyModes(glyph.paths, modes, modes.map(() => spread * normal(next))) : [...glyph.paths];
  const noise = createNoise({ seed: hashSeed(seed, "bend") });
  const amp = spread * meanSpread(glyph) * (modes.length > 0 ? 0.5 : 1);
  const paths = moved.map((path, i) => {
    let along = 0;
    return path.map((q, j) => {
      if (j > 0) along += Math.hypot(q.x - path[j - 1]!.x, q.y - path[j - 1]!.y);
      const t = along * 3 + 0.5;
      return { ...q, x: round(q.x + amp * 2 * noise.noise2(t, i * 7 + 0.5)), y: round(q.y + amp * 2 * noise.noise2(t, i * 7 + 3.5)) };
    });
  });
  const first = paths[0]?.[0];
  const lastPath = paths[paths.length - 1];
  const last = lastPath?.[lastPath.length - 1];
  return {
    ...glyph,
    paths,
    ...(glyph.entry && first ? { entry: { x: first.x, y: first.y } } : {}),
    ...(glyph.exit && last ? { exit: { x: last.x, y: last.y } } : {}),
  };
}

/**
 * `count` distinct instances of a glyph, or of one written sample put in em first. Each is at
 * least a share of the spread away from the source and from every other, so the person picks
 * between real choices. The same seed gives the same instances; another seed, new ones.
 */
export function variationsOf(source: Glyph | FitSample, options: VariationsOptions): Glyph[] {
  const { count, seed, spread } = options;
  if (!(Number.isInteger(count) && count >= 1 && count <= MAX_VARIATIONS)) {
    throw new HandError({ path: "count", problem: `must be a whole number from 1 to ${MAX_VARIATIONS}` });
  }
  if (!(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff)) throw new HandError({ path: "seed", problem: "must be an unsigned 32-bit integer" });
  if (!(typeof spread === "number" && spread > 0 && spread <= 3)) throw new HandError({ path: "spread", problem: "must be above 0 and at most 3" });
  const glyph: Glyph = isGlyph(source)
    ? validateGlyph(source)
    : (() => {
        const n = normaliseSample(source, { metrics: options.metrics ?? DEFAULT_METRICS });
        return { paths: n.paths.map((p) => p.map((q) => ({ x: round(q.x), y: round(q.y), p: round(q.p) }))), advance: round(n.width) };
      })();
  // Distinct means apart by a quarter of the typical step, measured as the mean point distance.
  const apart = 0.25 * spread * meanSpread(glyph);
  const out: Glyph[] = [];
  for (let i = 0; i < count; i++) {
    let pick: Glyph | undefined;
    for (let t = 0; t < TRIES && !pick; t++) {
      const candidate = instanceOf(glyph, hashSeed(seed, "variation", i, t), spread);
      const far = [glyph, ...out].every((o) => (glyphDistance(o, candidate) ?? Infinity) >= apart);
      if (far || t === TRIES - 1) pick = candidate;
    }
    out.push(pick!);
  }
  return out;
}

/**
 * Moves the ideal of `char` a share `weight` (0..1) toward a picked instance, on every variant,
 * through blendGlyph, so the spread there widens by how far the pick was. Returns the new hand
 * with the undo, as applyAdjustments does.
 */
export function adoptVariation(hand: Hand, char: string, instance: Glyph, weight: number): AdjustResult {
  if (!(typeof weight === "number" && weight >= 0 && weight <= 1)) throw new HandError({ path: "weight", problem: "must be from 0 to 1" });
  const found = glyphsFor(hand, char);
  if (!found) throw new HandError({ path: "glyph", problem: `the hand has no glyph for "${char.slice(0, 32)}"` });
  const toward = validateGlyph(instance, "instance");
  const restore = found.variants.map((v) => blendGlyph({ glyph: v, toward, weight, metrics: hand.metrics, base: hand.settings.jitter }));
  return applyAdjustments(hand, [{ glyph: found.key, setting: "restore", change: 0, restore }]);
}
