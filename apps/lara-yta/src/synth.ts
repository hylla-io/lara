/**
 * Synthetic handwriting for measuring: a seeded page of cursive-like words, sampled as an Apple
 * Pencil reports them (about 230 samples a second, with pressure, tilt, angle and twist). Not a
 * model of any real hand; it only has to move, press and lean the way writing does.
 */
import type { Sample, Stroke, Tool } from "linje";

/** A small seeded generator (mulberry32), so a measure is the same on every run. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SynthOptions {
  readonly words: number;
  readonly rate: number;
  readonly tool: Tool;
  readonly seed: number;
  /** Page width in canvas units. */
  readonly width?: number;
}

export function synthPage(options: SynthOptions): Stroke[] {
  const rand = seeded(options.seed);
  const dt = 1000 / options.rate;
  const width = options.width ?? 640;
  const strokes: Stroke[] = [];
  let x = 20;
  let line = 0;
  let n = 0;
  const baseWidth = options.tool === "pencil" ? 2.4 : 2.2;
  const stroke = (pts: { x: number; y: number }[], seconds: number): void => {
    const count = Math.max(2, Math.round(seconds * options.rate));
    const samples: Sample[] = [];
    const p0 = 0.3 + rand() * 0.15;
    const phase = rand() * 6;
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1);
      const f = u * (pts.length - 1);
      const k = Math.min(pts.length - 2, Math.floor(f));
      const w = f - k;
      const a = pts[k]!;
      const b = pts[k + 1]!;
      // Lift-in and lift-off: pressure rises over the first and falls over the last tenth.
      const ramp = Math.min(1, u / 0.1, (1 - u) / 0.1);
      const pressure = Math.min(1, Math.max(0, (p0 + 0.12 * Math.sin(phase + u * 9)) * (0.4 + 0.6 * ramp) + (rand() - 0.5) * 0.01));
      samples.push({
        x: a.x + (b.x - a.x) * w + (rand() - 0.5) * 0.08,
        y: a.y + (b.y - a.y) * w + (rand() - 0.5) * 0.08,
        t: i * dt,
        pressure,
        tiltX: 32 + 4 * Math.sin(phase + u * 3) + (rand() - 0.5) * 0.4,
        tiltY: -18 + 3 * Math.cos(phase + u * 2) + (rand() - 0.5) * 0.4,
        altitude: 0.9 + 0.05 * Math.sin(phase + u * 3) + (rand() - 0.5) * 0.004,
        azimuth: 2.3 + 0.05 * Math.cos(phase + u * 2) + (rand() - 0.5) * 0.004,
        twist: 90 + 2 * Math.sin(phase + u) + (rand() - 0.5) * 0.2,
      });
    }
    strokes.push({
      meta: { id: "s" + n++, tool: options.tool, color: "#1d1d1f", baseWidth, seed: Math.floor(rand() * 0xffffffff), device: "pencil" },
      samples,
    });
  };
  for (let wd = 0; wd < options.words; wd++) {
    const letters = 2 + Math.floor(rand() * 7);
    const adv = 8 + rand() * 3;
    if (x + letters * adv > width) {
      x = 20;
      line++;
    }
    const base = 40 + line * 34;
    // One cursive stroke per word: each letter a loop or hump, some with an ascender.
    const pts: { x: number; y: number }[] = [];
    const dots: number[] = [];
    for (let l = 0; l < letters; l++) {
      const tall = rand() < 0.3;
      const loops = rand() < 0.5 ? 1 : 2;
      const h = tall ? 20 : 10;
      for (let s = 0; s <= 16; s++) {
        const u = s / 16;
        pts.push({
          x: x + adv * (l + u) + 2.5 * Math.sin(2 * Math.PI * u * loops),
          y: base - h * (0.5 - 0.5 * Math.cos(2 * Math.PI * u)),
        });
      }
      if (rand() < 0.12) dots.push(x + adv * (l + 0.5));
    }
    stroke(pts, letters * (0.22 + rand() * 0.12));
    for (const dx of dots) stroke([{ x: dx, y: base - 16 }, { x: dx + 0.6, y: base - 15.2 }], 0.06);
    x += letters * adv + 8 + rand() * 4;
  }
  return strokes;
}
