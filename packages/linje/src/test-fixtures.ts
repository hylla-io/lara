/** Small stroke builders shared by the tests. */
import type { Sample, Stroke, StrokeMeta } from "./stroke.ts";

export const meta: StrokeMeta = {
  id: "s1",
  tool: "pen",
  color: "#223344",
  baseWidth: 4,
  seed: 42,
  device: "pencil",
};

/** A straight line along x, one sample per unit, 10 ms apart, pressure 0.5. */
export function line(count: number, extra: Partial<Sample> = {}): Sample[] {
  return Array.from({ length: count }, (_, i) => ({ x: i, y: 0, t: i * 10, pressure: 0.5, ...extra }));
}

export function stroke(samples: readonly Sample[], overrides: Partial<StrokeMeta> = {}): Stroke {
  return { meta: { ...meta, ...overrides }, samples };
}
