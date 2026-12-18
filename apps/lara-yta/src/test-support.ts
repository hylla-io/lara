import type { Sample, Stroke, Tool } from "linje";

/** A stroke through the points, one sample every 4 ms, firm pressure, from a stylus. */
export function strokeOf(id: string, points: readonly [number, number][], options: { tool?: Tool; baseWidth?: number; pressure?: (i: number) => number } = {}): Stroke {
  const samples: Sample[] = points.map(([x, y], i) => ({ x, y, t: i * 4, pressure: options.pressure ? options.pressure(i) : 0.5 }));
  return { meta: { id, tool: options.tool ?? "pen", color: "#1d1d1f", baseWidth: options.baseWidth ?? 2, seed: 1, device: "pencil" }, samples };
}

/** A straight line of n samples from a to b. */
export function line(a: [number, number], b: [number, number], n: number): [number, number][] {
  return Array.from({ length: n }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / (n - 1), a[1] + ((b[1] - a[1]) * i) / (n - 1)] as [number, number]);
}
