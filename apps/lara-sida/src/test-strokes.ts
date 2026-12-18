/** Small hand-made strokes for the tests. */
import type { Stroke } from "linje";

export function line(options: { id: string; from: [number, number]; to: [number, number]; baseWidth?: number }): Stroke {
  const [x0, y0] = options.from;
  const [x1, y1] = options.to;
  return {
    meta: { id: options.id, tool: "pen", color: "currentColor", baseWidth: options.baseWidth ?? 2, seed: 7, device: "pencil" },
    samples: [0, 0.5, 1].map((f, i) => ({ x: x0 + (x1 - x0) * f, y: y0 + (y1 - y0) * f, t: i * 8, pressure: 0.5 })),
  };
}
