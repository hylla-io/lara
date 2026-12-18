/** Writings in the guide box as plain data, for the trainer's tests. */
import { createRandom } from "../linje.ts";
import { strokeOf } from "../test-fixtures.ts";
import { sampleFromBox } from "./view-model.ts";
import { DEFAULT_METRICS } from "../form.ts";
import type { TrainerSample } from "./state.ts";

export const BOX = 320;

/** An "l" as a person writes it in the box: a stem leaning a little, with a small unsteadiness. */
export function ell(seed: number, options: { lean?: number; noise?: number } = {}): TrainerSample {
  const r = createRandom(seed);
  const lean = Math.tan(((options.lean ?? 8) * Math.PI) / 180);
  const noise = options.noise ?? 3;
  const pts = Array.from({ length: 12 }, (_, i) => {
    const y = 86 + 144 * (i / 11);
    return { x: 100 + (230 - y) * lean + noise * (r.next() - 0.5), y: y + noise * (r.next() - 0.5) };
  });
  return sampleFromBox([strokeOf(pts, `l${seed}`)], DEFAULT_METRICS, BOX);
}

/** A slip: a flat scrawl along the baseline where an "l" was asked for. */
export function scrawl(): TrainerSample {
  const pts = Array.from({ length: 12 }, (_, i) => ({ x: 60 + 20 * i, y: 225 + (i % 2) * 6 }));
  return sampleFromBox([strokeOf(pts, "scrawl")], DEFAULT_METRICS, BOX);
}

/** An "l" in two strokes. */
export function brokenEll(): TrainerSample {
  const top = ell(90).strokes[0]!;
  const half = top.samples.length / 2;
  return { ...ell(90), strokes: [{ ...top, samples: top.samples.slice(0, half) }, { ...top, meta: { ...top.meta, id: "b2" }, samples: top.samples.slice(half).map((s, i) => ({ ...s, t: i * 10 })) }] };
}
