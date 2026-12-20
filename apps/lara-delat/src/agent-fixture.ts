/** Plain-data strokes for the agent's tests here, on the server and in the browser steps: a triangle drawn by hand. */
import type { Json } from "./entry.ts";

/** A stroke in linje's JSON form through these points. */
export const strokeJson = (id: string, pts: readonly (readonly [number, number])[]): Json => ({ v: 1, id, tool: "pen", color: "#222222", baseWidth: 2, seed: 7, device: "pencil", xy: pts.flatMap((p) => [p[0], p[1]]), t: pts.map((_, i) => i * 8), p: pts.map(() => 0.5) });

/** A triangle drawn by hand in one stroke: a little wobble, back to the start. */
export function roughTriangle(x: number, y: number, size = 120): [number, number][] {
  const corners: [number, number][] = [[x, y + size], [x + size / 2, y], [x + size, y + size], [x, y + size]];
  const out: [number, number][] = [];
  for (let i = 0; i < 3; i++) {
    const [a, b] = [corners[i]!, corners[i + 1]!];
    for (let k = 0; k < 16; k++) {
      const t = k / 16;
      const wobble = Math.sin(k * 1.7 + i) * 1.2;
      out.push([Math.round((a[0] + (b[0] - a[0]) * t + wobble) * 100) / 100, Math.round((a[1] + (b[1] - a[1]) * t - wobble) * 100) / 100]);
    }
  }
  out.push([x + 1, y + size - 1]);
  return out;
}
