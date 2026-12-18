/** Plain-data helpers shared by the tests. */
import type { Sample, Stroke } from "./linje.ts";

export function strokeOf(points: readonly { x: number; y: number; p?: number }[], id = "s"): Stroke {
  return {
    meta: { id, tool: "pen", color: "#000", baseWidth: 2, seed: 1, device: "pencil" },
    samples: points.map((q, i): Sample => ({ x: q.x, y: q.y, t: i * 10, pressure: q.p ?? 0.5 })),
  };
}
