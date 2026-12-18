/** A demo scene: a point on the unit circle draws the sine curve. */
import type { Scene } from "../scene.ts";
import { narrationTimeline } from "../scene.ts";
import { linear, seg } from "../time.ts";
import { polar, type Vec2 } from "../vec.ts";

const narration = [
  "Here is the unit circle: every point on it is one unit from the centre.",
  "A point travels around it, and the angle theta grows as it goes.",
  "The height of the point is the sine of theta.",
  "Carry that height to the right, and the moving point draws a wave.",
  "One full turn draws one full period of the sine curve.",
] as const;

const t = narrationTimeline(narration);
const O: Vec2 = [0, 0];
/** Where the graph's axis starts, and math units per radian along it. */
const GRAPH_X = 1.7;
const GRAPH_K = 4.4 / (2 * Math.PI);

const arcPoints = (radius: number, from: number, to: number, steps: number): Vec2[] => {
  const out: Vec2[] = [];
  for (let i = 0; i <= steps; i += 1) out.push(polar(O, radius, from + ((to - from) * i) / steps));
  return out;
};

export const unitCircleScene: Scene = {
  title: "The unit circle draws a sine wave",
  description: "A point moves around a circle of radius one. Its height is carried to the right, where it traces the sine curve over one full turn.",
  narration,
  view: { origin: [190, 260], scale: 110 },
  draw(pen, p) {
    const c = pen.palette;
    const axes = seg(p, 0, t.at(1) * 0.5);
    pen.line([-1.4, 0], [1.4, 0], { color: c.muted, width: 1.5, opacity: axes });
    pen.line([0, -1.4], [0, 1.4], { color: c.muted, width: 1.5, opacity: axes });

    const circle = seg(p, 0.02, t.at(1) * 0.9);
    pen.path(arcPoints(1, 0, 2 * Math.PI * circle, 96), { color: c.ink, width: 3, opacity: circle > 0 ? 1 : 0 });

    const theta = 2 * Math.PI * seg(p, t.at(1), 0.94, linear);
    const point = polar(O, 1, theta);
    const show = seg(p, t.at(1), t.at(1) + 0.04);
    pen.line(O, point, { color: c.blue, width: 3, opacity: show });
    pen.path(arcPoints(0.25, 0, theta, 32), { color: c.gold, width: 2.5, opacity: show * (theta > 0.02 ? 1 : 0) });
    pen.text(polar(O, 0.42, theta / 2), "θ", { color: c.gold, size: 22, opacity: show });

    const height = seg(p, t.at(2), t.at(2) + 0.05);
    pen.line([point[0], 0], point, { color: c.yellow, width: 4, opacity: height });
    pen.text([3.8, 1.95], "y = sin θ", { color: c.yellow, size: 30, opacity: height, anchor: "start", tex: "y = \\sin\\theta" });

    const wave = seg(p, t.at(3), t.at(3) + 0.04);
    pen.line([GRAPH_X, 0], [GRAPH_X + 2 * Math.PI * GRAPH_K + 0.2, 0], { color: c.muted, width: 1.5, opacity: Math.max(axes * 0.6, wave) });
    const graphPoint: Vec2 = [GRAPH_X + theta * GRAPH_K, Math.sin(theta)];
    pen.line(point, graphPoint, { color: c.yellow, width: 1.5, dashed: true, opacity: wave * 0.8 });
    const curve: Vec2[] = [];
    for (let i = 0; i <= 120; i += 1) {
      const a = (theta * i) / 120;
      curve.push([GRAPH_X + a * GRAPH_K, Math.sin(a)]);
    }
    pen.path(curve, { color: c.teal, width: 3.5, opacity: wave });
    pen.dot(graphPoint, { color: c.teal, radius: 6, opacity: wave });
    pen.dot(point, { color: c.blue, radius: 7, opacity: show });

    const period = seg(p, t.at(4), t.at(4) + 0.06);
    pen.text([GRAPH_X + Math.PI * GRAPH_K, -1.4], "one period: 2π", { color: c.ink, size: 22, opacity: period });
  },
};

export const demoScenes: readonly Scene[] = [unitCircleScene];
