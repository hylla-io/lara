/**
 * Seeded randomness and smooth noise: the one source of randomness for every Lära library.
 * Everything here is deterministic for a seed, so a stroke redraws the same on every device.
 */

/** A seeded stream of numbers. */
export interface Random {
  /** The next number in [0, 1). */
  next(): number;
  /** The next number in [min, max). */
  range(min: number, max: number): number;
  /** The next integer in [0, maxExclusive). */
  int(maxExclusive: number): number;
  /** The current 32-bit state; `createRandom(state)` continues the same stream. */
  readonly state: number;
}

/** Mulberry32: tiny, fast, passes common statistical tests, and its whole state is one 32-bit number. */
export function createRandom(seed: number): Random {
  let a = seed >>> 0;
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (min, max) => min + (max - min) * next(),
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    get state() {
      return a;
    },
  };
}

/** FNV-1a over the parts: derives a stable 32-bit seed, for example from a stroke seed and a purpose. */
export function hashSeed(...parts: readonly (string | number)[]): number {
  let h = 0x811c9dc5;
  for (const part of parts) {
    const text = `${typeof part}:${String(part)}|`;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  }
  return h >>> 0;
}

/** Smooth gradient noise. Values lie in [-1, 1] and are 0 at every integer lattice point. */
export interface Noise {
  noise1(x: number): number;
  noise2(x: number, y: number): number;
}

const GRAD2: readonly (readonly [number, number])[] = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
];

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function clamp1(v: number): number {
  return v < -1 ? -1 : v > 1 ? 1 : v;
}

/** Perlin-style gradient noise with a permutation table shuffled by the seed. */
export function createNoise(options: { seed: number }): Noise {
  const random = createRandom(options.seed);
  const table = Array.from({ length: 256 }, (_, i) => i);
  for (let i = 255; i > 0; i--) {
    const j = random.int(i + 1);
    const swap = table[i]!;
    table[i] = table[j]!;
    table[j] = swap;
  }
  const perm = new Uint8Array(512);
  for (let i = 0; i < 512; i++) perm[i] = table[i & 255]!;
  const grad1 = (h: number, d: number): number => (((h & 7) + 1) / 8) * (h & 8 ? -d : d);
  return {
    noise1(x) {
      const xi = Math.floor(x);
      const f = x - xi;
      const i = xi & 255;
      const a = grad1(perm[i]!, f);
      const b = grad1(perm[i + 1]!, f - 1);
      // Raw 1D gradient noise stays within about [-0.5, 0.5]; doubling spreads it over [-1, 1].
      return clamp1(2 * (a + (b - a) * fade(f)));
    },
    noise2(x, y) {
      const xi = Math.floor(x);
      const yi = Math.floor(y);
      const fx = x - xi;
      const fy = y - yi;
      const i = xi & 255;
      const j = yi & 255;
      const dot = (h: number, dx: number, dy: number): number => {
        const g = GRAD2[h & 7]!;
        return g[0] * dx + g[1] * dy;
      };
      const n00 = dot(perm[i + perm[j]!]!, fx, fy);
      const n10 = dot(perm[i + 1 + perm[j]!]!, fx - 1, fy);
      const n01 = dot(perm[i + perm[j + 1]!]!, fx, fy - 1);
      const n11 = dot(perm[i + 1 + perm[j + 1]!]!, fx - 1, fy - 1);
      const u = fade(fx);
      const v = fade(fy);
      const nx0 = n00 + (n10 - n00) * u;
      const nx1 = n01 + (n11 - n01) * u;
      return clamp1(nx0 + (nx1 - nx0) * v);
    },
  };
}
